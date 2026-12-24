import test from 'node:test';
import assert from 'node:assert/strict';
let attemptStart, invalidateStartAttempt, confirmResume, requestStop;
let runtime=0;
// Each scenario models an independent runtime. Retries share the same module.
test.beforeEach(async()=>{
  ({attemptStart,invalidateStartAttempt,confirmResume,requestStop}=await import('../locationStartAttempt.js?case='+ ++runtime));
});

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

test('idle STOP blocks retries before and after the STOP write, even on stale reads',async()=>{
  const {calls,store}=setup();
  const write=latch();
  const pending=requestStop(async intent=>{
    await write.promise;
    store.stopped=intent.stopped;
  });
  await attemptStart(calls);
  assert.equal(await confirmResume(resumeRequest(calls,store)),false);
  write.release();
  await pending;
  await attemptStart(calls);
  calls.readStopped=async()=>false;
  await attemptStart(calls);
  assert.equal(store.starts,0);
});

test('first read cancelled by STOP cannot unlock the next attempt in finally',async()=>{
  const {calls,store}=setup();
  const entered=latch(), resume=latch();
  calls.readRunning=async()=>{entered.release();await resume.promise;return false;};
  const pending=attemptStart(calls);
  await entered.promise;
  invalidateStartAttempt();
  resume.release();
  assert.equal(await pending,'cancelled');
  await attemptStart(calls);
  assert.equal(store.starts,0);
});

function resumeRequest(calls,store) {
  return {...calls,explicit:true,writeResume:async request=>{
    store.stopped=false;
    return {...request,committed:true};
  }};
}

for (const change of [{loggedIn:false},{foreground:'denied'},{background:'denied'},{consent:false}]) {
  test('restoring stale state cannot undo '+Object.keys(change)[0],async()=>{
    const {calls,state,store}=setup();
    const previous={...state};
    Object.assign(state,change);
    await attemptStart(calls);
    Object.assign(state,previous);
    await attemptStart(calls);
    assert.equal(store.starts,0);
  });
}

test('rejected STOP write, implicit resume, failed write and stale receipts stay blocked',async()=>{
  const {calls,store}=setup();
  await assert.rejects(requestStop(async()=>{throw Error('STOP write failed');}),/STOP write failed/);
  await attemptStart(calls);
  assert.equal(store.starts,0);
  const request=resumeRequest(calls,store);
  for(const override of [
    {explicit:false},
    {writeResume:async()=>{throw Error('write failed');}},
    {writeResume:async r=>({...r,committed:false})},
    {writeResume:async r=>({...r,committed:true,requestId:r.requestId-1})},
    {writeResume:async r=>({...r,committed:true,sessionId:'other'})},
    {readStopped:async()=>true},
    {readStopped:async()=>undefined}
  ]) {
    assert.equal(await confirmResume({...request,...override}),false);
    await attemptStart(calls);
    assert.equal(store.starts,0);
  }
});

for(const change of [null,{loggedIn:false},{background:'denied'},{sessionId:'other'},{assignmentVehicleId:'B'}]){
  test('pending resume rejected after '+(change?Object.keys(change)[0]:'newer STOP'),async()=>{
    const {calls,store,state}=setup();
    invalidateStartAttempt();
    const entered=latch(),release=latch();
    const pending=confirmResume({...resumeRequest(calls,store),writeResume:async r=>{
      entered.release();
      await release.promise;
      return {...r,committed:true};
    }});
    await entered.promise;
    await attemptStart(calls);
    if(change)Object.assign(state,change);
    else invalidateStartAttempt();
    release.release();
    assert.equal(await pending,false);
    await attemptStart({...calls,getState:()=>setup().state});
    assert.equal(store.starts,0);
  });
}

test('only explicit verified resume permits one dispatch across twenty retries',async()=>{
  const {calls,store}=setup();
  invalidateStartAttempt();
  store.stopped=true;
  await attemptStart(calls);
  assert.equal(store.starts,0);
  assert.equal(await confirmResume(resumeRequest(calls,store)),true);
  const results=await Promise.all(Array.from({length:20},()=>attemptStart(calls)));
  assert.equal(results.filter(x=>x==='started').length,1);
  assert.equal(store.starts,1);
});
