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
  if(event.type==='callback')return {type:'callback',atMs,outcome:event.outcome==='error'?'error':undefined,
    observedTimes:Array.isArray(event.observedTimes)?event.observedTimes.map(time):undefined};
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

// A dedicated key and limited, serialized best-effort writes. No tracking
// operation awaits this tail. Until durable persistence succeeds, or if the
// backlog overflows, the UI sees unknown rather than invented freshness.
export function createGpsHealthDiagnostics({storage,now=()=>Date.now(),maxPending=128}){
  let state=null,loaded=false,pending=0,tail=Promise.resolve(),overflow=false,generation=0,stateGeneration=0;
  const limit=Number.isSafeInteger(maxPending)&&maxPending>0?maxPending:128;
  async function load(){
    if(loaded)return;
    loaded=true;
    try{const raw=await storage.getItem(GPS_HEALTH_KEY);state=raw?normalize(JSON.parse(raw)):null;}catch{state=null;}
  }
  function schedule(operation){
    pending++;
    tail=tail.then(operation).catch(()=>{state=null;loaded=true;}).finally(()=>{pending--;});
  }
  function record(raw){
    try{
      const event=safeEvent(raw);if(!event)return;
      if(overflow&&pending>0)return;
      if(pending>=limit){overflow=true;generation++;return;}
      if(overflow)overflow=false;
      const eventGeneration=generation;
      schedule(async()=>{
        await load();
        const base=!state||eventGeneration!==stateGeneration||event.atMs<state.lastEventAtMs||
          event.type==='session'&&event.outcome==='begin'?fresh(event.atMs):state;
        const candidate=applyEvent(base,event);
        await storage.setItem(GPS_HEALTH_KEY,JSON.stringify(candidate));
        state=candidate;stateGeneration=eventGeneration;
      });
    }catch{state=null;loaded=true;}
  }
  function read(expectedManualStartAtMs){
    if(!loaded&&pending===0)schedule(load);
    const at=time(now()),expected=time(expectedManualStartAtMs);
    if(state&&at!==null&&at<state.lastEventAtMs&&generation===stateGeneration)generation++;
    const current=state&&!overflow&&generation===stateGeneration&&at!==null&&
      (expected===null||state.manualStartedAtMs===expected||state.epochAtMs>=expected)?state:null;
    const e=current?.evidence||createGpsHealthEvidence();
    return {availability:current?'ready':'unknown',ages:readGpsHealthAges(e,at),
      callbackCount:e.callbackCount,fixCount:e.fixCount,unknownObservationCount:e.unknownObservationCount,
      outOfOrderObservationCount:e.outOfOrderObservationCount,lastCallbackOutcome:e.lastCallbackOutcome,
      lastCategory:current?.lastCategory||'unknown',lastOneShotAtMs:current?.lastOneShotAtMs??null};
  }
  return {record,read,whenIdle:()=>tail};
}
