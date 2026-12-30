import test from 'node:test';
import assert from 'node:assert/strict';
import {createGpsHealthEvidence,recordGpsHealthEvidence,readGpsHealthAges} from '../gpsHealthEvidence.mjs';

const T=Date.parse('2030-01-01T10:00:00Z');
const callback=(atMs,observedTimes)=>({type:'callback',atMs,observedTimes});
const reduce=(...events)=>events.reduce(recordGpsHealthEvidence,createGpsHealthEvidence());

test('no events means unknown, not zero age or successful telemetry',()=>{
  const state=createGpsHealthEvidence(),ages=readGpsHealthAges(state,T);
  assert.equal(state.callbackCount,0);
  for(const key of ['callback','observation','queueCommit','serverAck']){
    assert.deepEqual(ages[key],{ageMs:null,status:'unknown'});
  }
});

test('delayed real observation is stale even when callback and ACK just arrived',()=>{
  const state=reduce(callback(T-1000,[T-1800000]),{type:'transport',atMs:T-500,outcome:'ack'});
  const ages=readGpsHealthAges(state,T);
  assert.deepEqual(ages.callback,{ageMs:1000,status:'fresh'});
  assert.deepEqual(ages.observation,{ageMs:1800000,status:'stale'});
  assert.deepEqual(ages.serverAck,{ageMs:500,status:'fresh'});
  assert.equal(state.newestObservedAtMs,T-1800000);
});

test('empty, error and unknown callbacks update delivery evidence without inventing a fix',()=>{
  let state=reduce(callback(T-5000,[T-6000]));
  state=recordGpsHealthEvidence(state,callback(T-4000,[]));
  assert.equal(state.lastCallbackOutcome,'empty');
  state=recordGpsHealthEvidence(state,{type:'callback',atMs:T-3000,outcome:'error',observedTimes:[T-3100]});
  assert.equal(state.lastCallbackOutcome,'error');
  state=recordGpsHealthEvidence(state,{type:'callback',atMs:T-2000});
  assert.equal(state.lastCallbackOutcome,'unknown');
  assert.equal(state.callbackCount,4);
  assert.equal(state.fixCount,1);
  assert.equal(state.newestObservedAtMs,T-6000);
});

test('invalid, future and missing native observation timestamps never become delivery timestamps',()=>{
  const invalid=[null,undefined,'2030-01-01T09:00:00Z',0,-1,true,NaN,Infinity,T+1,{}];
  const state=reduce(callback(T,invalid));
  assert.equal(state.fixCount,invalid.length);
  assert.equal(state.unknownObservationCount,invalid.length);
  assert.equal(state.newestObservedAtMs,null);
  assert.equal(state.lastCallbackOutcome,'unknown');
  assert.equal(readGpsHealthAges(state,T).observation.status,'unknown');
});

test('mixed and out-of-order callback data preserves newest real timestamp and latest delivery outcome',()=>{
  const state=reduce(callback(T-5000,[T-8000,T-7000]),callback(T-2000,[null,T-9000,T-3000,T-3000]),callback(T-4000,[T-6000]));
  assert.equal(state.newestObservedAtMs,T-3000);
  assert.equal(state.lastCallbackAtMs,T-2000);
  assert.equal(state.lastCallbackOutcome,'observed');
  assert.equal(state.fixCount,7);
  assert.equal(state.unknownObservationCount,1);
  assert.equal(state.outOfOrderObservationCount,2);
});

test('queue commit and ACK are separate; transport errors do not freshen ACK or observation',()=>{
  const state=reduce(callback(T-1000,[T-2000]),{type:'queue',atMs:T-900,outcome:'committed'},
    {type:'transport',atMs:T-600000,outcome:'ack'},{type:'transport',atMs:T-500,outcome:'error'},
    {type:'queue',atMs:T-400,outcome:'error'},{type:'transport',atMs:T-100,outcome:'rejected'});
  const ages=readGpsHealthAges(state,T);
  assert.deepEqual(ages.queueCommit,{ageMs:900,status:'fresh'});
  assert.deepEqual(ages.serverAck,{ageMs:600000,status:'stale'});
  assert.equal(ages.observation.status,'fresh');
  assert.equal(state.lastQueueErrorAtMs,T-400);
  assert.equal(state.lastTransportErrorAtMs,T-500);
});

test('diagnostic thresholds are exact, future clock evidence remains unknown',()=>{
  const state=reduce(callback(T-240000,[T-300000]),{type:'queue',atMs:T-300000,outcome:'committed'},
    {type:'transport',atMs:T-300000,outcome:'ack'});
  const ages=readGpsHealthAges(state,T);
  assert.equal(ages.callback.status,'fresh');
  assert.equal(ages.observation.status,'stale');
  assert.equal(ages.queueCommit.status,'fresh');
  assert.equal(ages.serverAck.status,'fresh');
  assert.equal(readGpsHealthAges(state,T+1).callback.status,'stale');
  const backward=readGpsHealthAges(state,T-310000);
  for(const evidence of Object.values(backward))assert.equal(evidence.status,'unknown');
  const sample=reduce(callback(T-1000,[T-120000]));
  assert.equal(readGpsHealthAges(sample,T).observation.status,'fresh');
  assert.equal(readGpsHealthAges(sample,T+1).observation.status,'stale');
});

test('plain snapshot survives JSON round-trip; input metadata cannot leak into output',()=>{
  const source={...createGpsHealthEvidence(),vehicleId:'DO_NOT_STORE',token:'DO_NOT_STORE',latitude:42};
  const before=JSON.stringify(source);
  const result=recordGpsHealthEvidence(source,{type:'callback',atMs:T,observedTimes:[T-100],token:'DO_NOT_STORE',longitude:13});
  assert.equal(JSON.stringify(source),before);
  assert.ok(!JSON.stringify(result).includes('DO_NOT_STORE'));
  for(const key of ['vehicleId','token','latitude','longitude'])assert.ok(!(key in result));
  const restored=JSON.parse(JSON.stringify(result));
  assert.deepEqual(recordGpsHealthEvidence(restored,{type:'queue',atMs:T+1,outcome:'committed'}),
    recordGpsHealthEvidence(result,{type:'queue',atMs:T+1,outcome:'committed'}));
  const corrupt={version:99,lastCallbackAtMs:T};
  assert.deepEqual(readGpsHealthAges(corrupt,T).callback,{status:'unknown',ageMs:null});
  assert.deepEqual(recordGpsHealthEvidence(result,{type:'callback',atMs:'invalid',observedTimes:[T]}),result);
});

test('older commit/ACK and corrupted persisted evidence cannot regress or fabricate freshness',()=>{
  const state=reduce({type:'queue',atMs:T-100,outcome:'committed'},{type:'queue',atMs:T-500,outcome:'committed'},
    {type:'transport',atMs:T-200,outcome:'ack'},{type:'transport',atMs:T-600,outcome:'ack'});
  assert.equal(state.lastQueueCommitAtMs,T-100);
  assert.equal(state.lastAckAtMs,T-200);
  const corrupt={...state,lastCallbackAtMs:T-100,newestObservedAtMs:T+1,lastCallbackOutcome:{token:'hidden'},
    callbackCount:-4,fixCount:Infinity};
  const normalized=recordGpsHealthEvidence(corrupt,{type:'unsupported',atMs:T});
  assert.equal(normalized.newestObservedAtMs,null);
  assert.equal(normalized.lastCallbackOutcome,'unknown');
  assert.equal(normalized.callbackCount,0);
  assert.equal(normalized.fixCount,0);
  assert.ok(!JSON.stringify(normalized).includes('hidden'));
  const saturated=recordGpsHealthEvidence({...state,callbackCount:Number.MAX_SAFE_INTEGER},callback(T,[]));
  assert.equal(saturated.callbackCount,Number.MAX_SAFE_INTEGER);
});
