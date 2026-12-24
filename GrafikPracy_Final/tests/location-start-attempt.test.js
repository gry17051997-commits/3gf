import test from 'node:test';
import assert from 'node:assert/strict';
import {attemptStart,invalidateStartAttempt} from '../locationStartAttempt.js';

function setup() {
  const state = {
    platform:'android',enabled:true,consent:true,loggedIn:true,role:'locator',
    sessionId:'session-a',assignmentVerified:true,assignmentVehicleId:'A',
    appActive:true,apiConfigured:true,tokenPresent:true,androidStartAllowed:true,
    foreground:'granted',background:'granted',servicesEnabled:true,
    stopped:false,running:false
  };
  const store = {stopped:false,running:false,starts:0};
  const calls = {
    getState:()=>state,
    readStopped:async()=>store.stopped,
    readRunning:async()=>store.running,
    simulateStart:async()=>{store.starts++;store.running=true;}
  };
  return {state,store,calls};
}

function latch() {
  let release;
  const promise=new Promise(resolve=>{release=resolve;});
  return {promise,release};
}

test('restart consults persisted STOP even with a stale enabled snapshot',async()=>{
  const {calls,store}=setup();
  store.stopped=true;
  const fresh=await import('../locationStartAttempt.js?restart');
  assert.equal(await fresh.attemptStart(calls),'blocked');
  assert.equal(store.starts,0);
});

for (const change of [
  {loggedIn:false},{foreground:'denied'},{background:'denied'},{consent:false},
  {sessionId:'session-b'},{assignmentVehicleId:'B'},{assignmentVerified:false},
  {appActive:false},{androidStartAllowed:false},{servicesEnabled:false}
]) {
  test('live change during second native query: '+Object.keys(change)[0],async()=>{
    const {calls,state,store}=setup();
    let reads=0;
    calls.readRunning=async()=>{
      if (++reads===2) Object.assign(state,change);
      return false;
    };
    assert.equal(await attemptStart(calls),'cancelled');
    assert.equal(store.starts,0);
  });
}

for (const method of ['readRunning','readStopped']) {
  for (const pass of [1,2]) {
    for (const value of [true,undefined,'error']) {
      test(method+' pass '+pass+' rejects '+String(value),async()=>{
        const {calls,store}=setup();
        let reads=0;
        calls[method]=async()=>{
          if (++reads!==pass) return false;
          if (value==='error') throw Error('unavailable');
          return value;
        };
        assert.notEqual(await attemptStart(calls),'started');
        assert.equal(store.starts,0);
      });
    }
  }
}

for (const pass of [1,2]) {
  test('STOP cancels pending read '+pass+' before storage catches up',async()=>{
    const {calls,store}=setup();
    const entered=latch(), resume=latch();
    let reads=0;
    calls.readStopped=async()=>{
      if (++reads===pass) {entered.release();await resume.promise;}
      return false;
    };
    const pending=attemptStart(calls);
    await entered.promise;
    invalidateStartAttempt();
    assert.equal(await attemptStart(calls),'busy');
    resume.release();
    assert.equal(await pending,'cancelled');
    assert.equal(store.starts,0);
  });
}

test('20 simultaneous callers reserve once through dispatch and recheck native status',async()=>{
  const {calls,store}=setup();
  const entered=latch(),resume=latch();
  calls.simulateStart=async()=>{store.starts++;entered.release();await resume.promise;store.running=true;};
  const pending=Promise.all(Array.from({length:20},()=>attemptStart(calls)));
  await entered.promise;
  assert.equal(await attemptStart(calls),'busy');
  resume.release();
  const results=await pending;
  assert.equal(results.filter(x=>x==='started').length,1);
  assert.equal(results.filter(x=>x==='busy').length,19);
  assert.equal(await attemptStart(calls),'blocked');
  assert.equal(store.starts,1);
});

test('failed dispatch releases reservation and next attempt checks native state',async()=>{
  const {calls,store}=setup();
  const fail=async()=>{store.running=true;throw Error('response lost');};
  assert.equal(await attemptStart({...calls,simulateStart:fail}),'start-failed');
  assert.equal(await attemptStart(calls),'blocked');
  assert.equal(store.starts,0);
});

test('STOP after dispatch is reported separately',async()=>{
  const {calls}=setup();
  calls.simulateStart=async()=>invalidateStartAttempt();
  assert.equal(await attemptStart(calls),'invalidated-after-dispatch');
});

test('mutable caller state cannot retroactively enable a blocked attempt',async()=>{
  const {calls,state,store}=setup();
  state.enabled=false;
  calls.readRunning=async()=>{state.enabled=true;return false;};
  assert.equal(await attemptStart(calls),'blocked');
  assert.equal(store.starts,0);
});
