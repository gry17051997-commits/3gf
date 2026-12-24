import test from 'node:test';
import assert from 'node:assert/strict';

// Connectivity is a retry trigger, not a permission or a gate input.
// Offline, this fixture cannot refresh assignment verification.
for (const event of ['control','STOP','logout','foreground','background']) {
  test('retry after failed dispatch, offline interval and reconnect: '+event,async()=>{
    const model=await import('../locationStartAttempt.js?transition='+event);
    const state={
      platform:'android',enabled:true,consent:true,loggedIn:true,role:'locator',
      sessionId:'first',assignmentVerified:true,assignmentVehicleId:'A',
      appActive:true,apiConfigured:true,tokenPresent:true,androidStartAllowed:true,
      foreground:'granted',background:'granted',servicesEnabled:true
    };
    let stopped=false, running=false;
    const calls=[];
    const deps={
      getState:()=>({...state}),readStopped:async()=>stopped,readRunning:async()=>running,
      simulateStart:async()=>{
        calls.push(state.sessionId);
        if(calls.length===1) throw Error('synthetic dispatch failure');
        running=true;
      }
    };
    const retry=()=>model.attemptStart(deps);
    assert.equal(await retry(),'start-failed');
    state.assignmentVerified=false;
    assert.equal(await retry(),'blocked');
    if(event==='STOP') await model.requestStop(async value=>{stopped=value.stopped;});
    if(event==='logout') Object.assign(state,{loggedIn:false,sessionId:null});
    if(['foreground','background'].includes(event)) state[event]='denied';
    state.assignmentVerified=true;
    if(event!=='control'){
      assert.equal(await retry(),'blocked');
      if(event==='logout') Object.assign(state,{loggedIn:true,sessionId:'second'});
      state.foreground=state.background='granted';
      assert.equal(await retry(),'blocked');
      assert.deepEqual(calls,['first']);
      const writeResume=async request=>{
        stopped=false;
        return {...request,committed:true};
      };
      assert.equal(await model.confirmResume({...deps,writeResume,explicit:false}),false);
      assert.equal(await retry(),'blocked');
      assert.equal(await model.confirmResume({...deps,writeResume,explicit:true}),true);
    }
    assert.equal(await retry(),'started');
    assert.equal(await retry(),'blocked');
    assert.deepEqual(calls,['first',event==='logout'?'second':'first']);
  });
}
