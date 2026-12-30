import test from 'node:test';
import assert from 'node:assert/strict';
import {createGpsHealthDiagnostics,confirmedGpsAckKind,GPS_HEALTH_KEY} from '../gpsHealthDiagnostics.mjs';

const T=Date.parse('2030-01-01T10:00:00Z');
const memory=()=>{
  const bytes=new Map();
  return {bytes,storage:{getItem:async k=>bytes.get(k)??null,setItem:async(k,v)=>bytes.set(k,v)}};
};
const callback=(atMs,times)=>({type:'callback',atMs,observedTimes:times});
test('diagnostic ACK requires exact response identity, observed time and mutually exclusive accepted/duplicate flags',()=>{
  const expected={pointId:'SYNTH',observedAt:T,vehicleMatches:true};
  const good={ok:true,pointId:'SYNTH',observedAt:new Date(T).toISOString(),inserted:true,duplicate:false};
  assert.equal(confirmedGpsAckKind(good,expected),'inserted');
  assert.equal(confirmedGpsAckKind({...good,inserted:false,duplicate:true},expected),'duplicate');
  for(const [response,context] of [[{},expected],[{...good,pointId:'OTHER'},expected],[{...good,observedAt:new Date(T-1).toISOString()},expected],[{...good,duplicate:true},expected],[{...good,inserted:false},expected],[good,{...expected,vehicleMatches:false}]])
    assert.equal(confirmedGpsAckKind(response,context),'unverified');
  const normalized=Date.parse('2030-02-31T10:00:00.000Z');
  assert.equal(confirmedGpsAckKind({...good,observedAt:'2030-02-31T10:00:00.000Z'},{...expected,observedAt:normalized}),'unverified');
});

test('serial persistence stores only approved diagnostics and differentiates observations, callbacks and ACK',async()=>{
  const {storage,bytes}=memory();let now=T;
  const h=createGpsHealthDiagnostics({storage,now:()=>now});
  h.record(callback(T,[T-1800000]));
  h.record({type:'queue',outcome:'committed',atMs:T+1,coords:[1,2],token:'PRIVATE'});
  h.record({type:'transport',outcome:'ack',ackKind:'duplicate',atMs:T+2,vehicleId:'PRIVATE'});
  h.record({type:'queue',outcome:'delete-error',atMs:T+3,error:'PRIVATE'});
  await h.whenIdle();now=T+4;
  const view=h.read();
  assert.equal(view.availability,'ready');
  assert.equal(view.ages.callback.ageMs,4);
  assert.equal(view.ages.observation.status,'stale');
  assert.equal(view.ages.queueCommit.ageMs,3);
  assert.equal(view.ages.serverAck.ageMs,2);
  assert.equal(view.lastCategory,'queue-delete-error');
  const raw=bytes.get(GPS_HEALTH_KEY);
  assert.doesNotMatch(raw,/PRIVATE|coords|vehicleId|token/);
  const restored=createGpsHealthDiagnostics({storage,now:()=>now});
  assert.equal(restored.read().availability,'unknown');await restored.whenIdle();
  assert.equal(restored.read().ages.serverAck.ageMs,2);
});

test('a clock rollback and a new manual session mask old evidence',async()=>{
  const {storage}=memory();let now=T;
  const h=createGpsHealthDiagnostics({storage,now:()=>now});
  h.record(callback(T,[T-100]));await h.whenIdle();
  now=T-500;assert.equal(h.read().ages.callback.status,'unknown');
  now=T+500;assert.equal(h.read().ages.callback.status,'unknown');
  h.record({type:'transport',outcome:'error',atMs:now});await h.whenIdle();
  assert.equal(h.read().ages.callback.status,'unknown');
  now+=100;h.record(callback(now,[now-10]));await h.whenIdle();
  assert.equal(h.read(now+1).ages.callback.status,'unknown');
  now+=100;h.record({type:'session',outcome:'begin',atMs:now});
  h.record({type:'session',outcome:'confirmed',atMs:now+1});await h.whenIdle();
  now+=1;assert.equal(h.read(now).ages.callback.status,'unknown');
});

test('storage fault is isolated, no stale evidence claimed; recovery requires successful new write',async()=>{
  const {storage}=memory();let fail=true;
  const original=storage.setItem;storage.setItem=async(k,v)=>{if(fail)throw Error('PRIVATE');return original(k,v);};
  const h=createGpsHealthDiagnostics({storage,now:()=>T+100});
  assert.equal(h.record(callback(T,[T-1])),undefined);await h.whenIdle();
  assert.equal(h.read().availability,'unknown');assert.equal(h.read().ages.observation.status,'unknown');
  fail=false;h.record({type:'transport',outcome:'error',atMs:T+10});await h.whenIdle();
  assert.equal(h.read().availability,'ready');assert.equal(h.read().ages.callback.status,'unknown');
});

test('held diagnostic write never awaits on record; backlog is bounded and shown unknown',async()=>{
  const {storage}=memory();let release;
  const paused=new Promise(r=>{release=r;});
  const original=storage.setItem;storage.setItem=async(k,v)=>{await paused;return original(k,v);};
  const h=createGpsHealthDiagnostics({storage,now:()=>T+100,maxPending:2});
  assert.equal(h.record(callback(T,[T])),undefined);
  h.record(callback(T+1,[T+1]));h.record(callback(T+2,[T+2]));
  assert.equal(h.read().availability,'unknown');
  release();await h.whenIdle();assert.equal(h.read().availability,'unknown');
  h.record(callback(T+3,[T+3]));await h.whenIdle();assert.equal(h.read().availability,'ready');
  assert.equal(h.read().callbackCount,1);
});
