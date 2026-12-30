import {createGpsHealthEvidence,recordGpsHealthEvidence,readGpsHealthAges} from './gpsHealthEvidence.mjs';

export const GPS_HEALTH_KEY='3gf-gps-health-evidence-v1';
const time=value=>Number.isSafeInteger(value)&&value>0?value:null;
const categories=new Set(['callback-observed','callback-empty','callback-error','callback-unknown',
  'queue-committed','queue-error','queue-delete-error','queue-retry-error',
  'transport-ack-inserted','transport-ack-duplicate','transport-unverified','transport-error',
  'transport-backoff','transport-blocked','one-shot','session-begin','session-confirmed','unknown']);

// Diagnostic validation only: the existing sender's ACK/dequeue semantics are
// intentionally untouched. The central GP API includes both insertion flags,
// the exact point ID, vehicle and original observed timestamp.
export function confirmedGpsAckKind(response,expected){
  if(response?.ok!==true||expected?.vehicleMatches!==true||
    typeof expected.pointId!=='string'||!expected.pointId||response.pointId!==expected.pointId||
    time(expected.observedAt)===null||typeof response.observedAt!=='string'||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(response.observedAt)||
    Date.parse(response.observedAt)!==expected.observedAt||new Date(expected.observedAt).toISOString()!==response.observedAt)return 'unverified';
  if(response.inserted===true&&response.duplicate===false)return 'inserted';
  if(response.inserted===false&&response.duplicate===true)return 'duplicate';
  return 'unverified';
}

const fresh=at=>({version:1,epochAtMs:at,manualStartedAtMs:null,lastEventAtMs:null,
  lastCategory:'unknown',lastOneShotAtMs:null,evidence:createGpsHealthEvidence()});
function normalize(value){
  if(value?.version!==1||time(value.epochAtMs)===null||time(value.lastEventAtMs)===null||
    value.lastEventAtMs<value.epochAtMs)return null;
  const evidence=recordGpsHealthEvidence(value.evidence,null);
  for(const key of ['lastCallbackAtMs','newestObservedAtMs','lastQueueCommitAtMs','lastQueueErrorAtMs','lastAckAtMs','lastTransportErrorAtMs'])
    if(evidence[key]!==null&&evidence[key]>value.lastEventAtMs)return null;
  const manual=time(value.manualStartedAtMs),oneShot=time(value.lastOneShotAtMs);
  return {version:1,epochAtMs:value.epochAtMs,manualStartedAtMs:manual!==null&&manual>=value.epochAtMs&&manual<=value.lastEventAtMs?manual:null,
    lastEventAtMs:value.lastEventAtMs,lastCategory:categories.has(value.lastCategory)?value.lastCategory:'unknown',
    lastOneShotAtMs:oneShot!==null&&oneShot>=value.epochAtMs&&oneShot<=value.lastEventAtMs?oneShot:null,evidence};
}

function safeEvent(event){
  const atMs=time(event?.atMs);
  if(atMs===null)return null;
  if(event.type==='queue'&&['committed','error','delete-error','retry-error'].includes(event.outcome))
    return {type:'queue',outcome:event.outcome,atMs};
  if(event.type==='transport'){
    if(event.outcome==='ack'&&['inserted','duplicate'].includes(event.ackKind))return {type:'transport',outcome:'ack',ackKind:event.ackKind,atMs};
    if(['unverified','error','backoff','blocked'].includes(event.outcome))return {type:'transport',outcome:event.outcome,atMs};
  }
  if(event.type==='session'&&['begin','confirmed'].includes(event.outcome))return {type:'session',outcome:event.outcome,atMs};
  if(event.type==='one-shot')return {type:'one-shot',atMs};
  return null;
}

function applyEvent(state,event){
  const result={...state,lastEventAtMs:event.atMs,evidence:recordGpsHealthEvidence(state.evidence,event)};
  if(event.type==='callback')result.lastCategory='callback-'+result.evidence.lastCallbackOutcome;
  else if(event.type==='transport'&&event.outcome==='ack')result.lastCategory='transport-ack-'+event.ackKind;
  else if(event.type==='one-shot'){result.lastCategory='one-shot';result.lastOneShotAtMs=event.atMs;}
  else result.lastCategory=event.type+'-'+event.outcome;
  if(event.type==='session'&&event.outcome==='confirmed')result.manualStartedAtMs=event.atMs;
  return result;
}

// Persistent snapshots are explicitly historical after rehydration. A process
// cannot prove an earlier write failure or clock rollback survived process death.
// Only real events durably written by the current process/epoch supply current
// evidence; this also keeps each channel independent of other new events.
export function createGpsHealthDiagnostics({storage,now=()=>Date.now(),maxPending=128,maxObservedPerCallback=512}){
  let state=null,historical=null,loaded=false,pending=0,tail=Promise.resolve(),overflow=false,generation=0,stateGeneration=0;
  let unknownReason='no-current-evidence',callbackOmission=null;
  const limit=Number.isSafeInteger(maxPending)&&maxPending>0?Math.min(maxPending,128):128;
  const batchLimit=Number.isSafeInteger(maxObservedPerCallback)&&maxObservedPerCallback>0?Math.min(maxObservedPerCallback,512):512;
  async function load(){
    if(loaded)return;
    loaded=true;
    try{const raw=await storage.getItem(GPS_HEALTH_KEY);historical=raw?normalize(JSON.parse(raw)):null;}catch{historical=null;}
    // Never hydrate current process evidence from disk, even if it is recent.
  }
  function invalidate(reason){
    generation++;
    state=null;
    unknownReason=reason;
  }
  function schedule(operation){
    pending++;
    tail=tail.then(operation).catch(()=>{invalidate('storage-error');loaded=true;}).finally(()=>{pending--;});
  }
  // Admission happens before touching any native timestamp getter or mapping
  // a batch. Overflow is diagnostic-only; the GPS sender is unaffected.
  function admit(){
    if(overflow&&pending>0)return false;
    if(pending>=limit){
      overflow=true;invalidate('backlog');return false;
    }
    if(overflow)overflow=false;
    return true;
  }
  function enqueue(event){
    if(!event)return;
    const eventGeneration=generation;
    schedule(async()=>{
      await load();
      // Events queued before an invalidating fault are not new epoch evidence.
      if(eventGeneration!==generation)return;
      const base=!state||eventGeneration!==stateGeneration||event.atMs<state.lastEventAtMs||
        event.type==='session'&&event.outcome==='begin'?fresh(event.atMs):state;
      const candidate=applyEvent(base,event);
      await storage.setItem(GPS_HEALTH_KEY,JSON.stringify(candidate));
      historical=candidate;
      // A newer overflow/rollback can occur while a write is pending.
      if(eventGeneration!==generation)return;
      state=candidate;stateGeneration=eventGeneration;unknownReason='no-current-evidence';
      if(event.type==='callback')callbackOmission=null;
    });
  }
  function record(raw){
    try{
      if(!admit()){if(raw?.type==='callback')callbackOmission='backlog';return;}
      if(raw?.type==='callback'){
        const atMs=time(raw.atMs);if(atMs===null)return;
        const failed=raw.outcome==='error',times=failed?undefined:raw.observedTimes;
        if(Array.isArray(times)&&times.length>batchLimit){callbackOmission='oversized';invalidate('oversized');return;}
        enqueue({type:'callback',atMs,outcome:failed?'error':undefined,observedTimes:Array.isArray(times)?times.map(time):undefined});
        return;
      }
      enqueue(safeEvent(raw));
    }catch{invalidate('diagnostic-error');}
  }
  // Raw location objects never escape this synchronous, bounded projection.
  // The caller supplies the original batch separately to the existing sender.
  function recordCallback(atMs,locations,failed=false){
    try{
      if(!admit()){callbackOmission='backlog';return;}
      if(time(atMs)===null)return;
      if(!failed&&Array.isArray(locations)&&locations.length>batchLimit){
        callbackOmission='oversized';invalidate('oversized');return;
      }
      const observedTimes=!failed&&Array.isArray(locations)?locations.map(location=>time(location?.timestamp)):undefined;
      enqueue({type:'callback',atMs,outcome:failed?'error':undefined,observedTimes});
    }catch{invalidate('diagnostic-error');}
  }
  function read(expectedManualStartAtMs){
    if(!loaded&&pending===0)schedule(load);
    const at=time(now()),expected=time(expectedManualStartAtMs);
    if(state&&at!==null&&at<state.lastEventAtMs&&generation===stateGeneration)invalidate('clock-rollback');
    const current=pending===0&&state&&!overflow&&generation===stateGeneration&&at!==null&&
      (expected===null||state.manualStartedAtMs===expected||state.epochAtMs>=expected)?state:null;
    const e=current?.evidence||createGpsHealthEvidence();
    const previous=historical&&at!==null&&historical.lastEventAtMs<=at?
      {lastPersistedAtMs:historical.lastEventAtMs,lastCategory:historical.lastCategory}:null;
    return {availability:current?'ready':'unknown',readAtMs:at,pending:pending>0,
      unknownReason:current?null:pending>0?'pending':unknownReason,callbackOmission,historical:previous,ages:readGpsHealthAges(e,at),
      callbackCount:e.callbackCount,fixCount:e.fixCount,unknownObservationCount:e.unknownObservationCount,
      outOfOrderObservationCount:e.outOfOrderObservationCount,lastCallbackOutcome:e.lastCallbackOutcome,
      lastCategory:current?.lastCategory||'unknown',lastOneShotAtMs:current?.lastOneShotAtMs??null};
  }
  return {record,recordCallback,read,whenIdle:()=>tail};
}
