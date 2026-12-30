// Local, observational diagnostics only. No location objects, identifiers,
// network activity, clock reads, persistence or tracking decisions.
const timestamp=value=>Number.isSafeInteger(value)&&value>0?value:null;
const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const add=(value,increment)=>Math.min(Number.MAX_SAFE_INTEGER,value+increment);
const newest=(previous,value)=>previous===null||value>previous?value:previous;
const outcomes=new Set(['observed','empty','error','unknown']);

export function createGpsHealthEvidence(){
  return {
    version:1,
    callbackCount:0,fixCount:0,unknownObservationCount:0,outOfOrderObservationCount:0,
    lastCallbackAtMs:null,lastCallbackOutcome:'unknown',newestObservedAtMs:null,
    lastQueueCommitAtMs:null,lastQueueErrorAtMs:null,lastAckAtMs:null,lastTransportErrorAtMs:null
  };
}

// Normalize only the allowlisted fields so an older or contaminated local
// snapshot cannot carry unrelated metadata into the next diagnostic record.
function normalize(previous){
  const result=createGpsHealthEvidence();
  if(previous?.version!==1)return result;
  for(const key of ['callbackCount','fixCount','unknownObservationCount','outOfOrderObservationCount'])
    result[key]=count(previous[key]);
  for(const key of ['lastCallbackAtMs','newestObservedAtMs','lastQueueCommitAtMs','lastQueueErrorAtMs','lastAckAtMs','lastTransportErrorAtMs'])
    result[key]=timestamp(previous[key]);
  if(result.lastCallbackAtMs===null||result.newestObservedAtMs>result.lastCallbackAtMs)
    result.newestObservedAtMs=null;
  if(result.lastCallbackAtMs!==null&&outcomes.has(previous.lastCallbackOutcome))
    result.lastCallbackOutcome=previous.lastCallbackOutcome;
  return result;
}

/**
 * Event inputs include only type, actual delivery/event time and, for callbacks,
 * the original native observation timestamps (one entry per received fix,
 * missing/invalid entries included). A queue 'committed' event is supplied only
 * after actual durable commit; transport 'ack' only after confirmed server ACK.
 * The policy does not infer a fix or ACK from activity, and never deduplicates
 * points: counters describe callback processing, not unique GPS history.
 */
export function recordGpsHealthEvidence(previous,event){
  const result=normalize(previous);
  const at=timestamp(event?.atMs);
  if(at===null)return result;
  if(event.type==='callback'){
    result.callbackCount=add(result.callbackCount,1);
    let outcome='unknown';
    if(event.outcome==='error'){
      outcome='error';
    }else if(Array.isArray(event.observedTimes)){
      const observedTimes=event.observedTimes;
      outcome=observedTimes.length===0?'empty':'unknown';
      result.fixCount=add(result.fixCount,observedTimes.length);
      for(const value of observedTimes){
        const observed=timestamp(value);
        // A sample recorded after its delivery (clock disagreement) is not
        // usable time evidence. Do not repair it with the arrival timestamp.
        if(observed===null||observed>at){
          result.unknownObservationCount=add(result.unknownObservationCount,1);
          continue;
        }
        outcome='observed';
        if(result.newestObservedAtMs!==null&&observed<result.newestObservedAtMs)
          result.outOfOrderObservationCount=add(result.outOfOrderObservationCount,1);
        result.newestObservedAtMs=newest(result.newestObservedAtMs,observed);
      }
    }
    if(result.lastCallbackAtMs===null||at>=result.lastCallbackAtMs){
      result.lastCallbackAtMs=at;
      result.lastCallbackOutcome=outcome;
    }
  }else if(event.type==='queue'){
    if(event.outcome==='committed')result.lastQueueCommitAtMs=newest(result.lastQueueCommitAtMs,at);
    else if(event.outcome==='error')result.lastQueueErrorAtMs=newest(result.lastQueueErrorAtMs,at);
  }else if(event.type==='transport'){
    if(event.outcome==='ack')result.lastAckAtMs=newest(result.lastAckAtMs,at);
    else if(event.outcome==='error')result.lastTransportErrorAtMs=newest(result.lastTransportErrorAtMs,at);
  }
  return result;
}

function readAge(at,now,limit){
  if(at===null||now===null||at>now)return {ageMs:null,status:'unknown'};
  const ageMs=now-at;
  return {ageMs,status:ageMs>limit?'stale':'fresh'};
}

// Display-only threshold labels. In particular a 'stale' sample or ACK is
// not proof of device shutdown, motion, GPS loss, or a request to restart.
export function readGpsHealthAges(previous,nowMs){
  const result=normalize(previous),now=timestamp(nowMs);
  return {
    callback:readAge(result.lastCallbackAtMs,now,240000),
    observation:readAge(result.newestObservedAtMs,now,120000),
    queueCommit:readAge(result.lastQueueCommitAtMs,now,300000),
    serverAck:readAge(result.lastAckAtMs,now,300000)
  };
}
