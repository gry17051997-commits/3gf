import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as policy from '../locationQueuePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';

const source=readFileSync(new URL('../LocationService.js',import.meta.url),'utf8')
  .replace(/^(import .*|export \{.*)$/gm,'').replace(/^export /gm,'');
const now=1700000000000;
const point=n=>({observedAt:now+n,latitude:0,longitude:0,pointId:'P'+n});
let bootId=0;
async function boot(bytes,apiPostGps,hooks={}){
  let stopped=false;
  const durable=hooks.durable||{record:{version:1,generation:'g1',enabled:true}};
  const scope={
    readTrackingConsent:async()=>{await hooks.beforeConsentRead?.();return durable.record;},
    writeTrackingConsent:async record=>{await hooks.beforeConsentWrite?.(record);durable.record={...record};},
    revokeTrackingConsent:async()=>{await hooks.beforeConsentRevoke?.();if(!hooks.leaveConsentOnRevoke)durable.record=null;},
    createTrackingGeneration:()=>`g-${++bootId}`,
    ...await import('../locationLifecyclePolicy.js'),
    ...await import("../locationRecoveryPolicy.js"),
    AsyncStorage:{
      async getItem(k){return bytes.get(k)??null;},
      async getAllKeys(){return [...bytes.keys()];},
      async setItem(k,v){await hooks.beforeWrite?.(k);bytes.set(k,v);},
      async removeItem(k){hooks.beforeRemove?.(k);bytes.delete(k);}
    },
    Date:class extends Date {static now(){return now;}},
    AppState:{currentState:'active'},Platform:{OS:'android'},
    fetch:async()=>({ok:true,json:async()=>({vehicleId:'A'})}),
    AbortController,setTimeout,clearTimeout,
    Location:{Accuracy:{High:1},hasStartedLocationUpdatesAsync:async()=>!stopped,
      stopLocationUpdatesAsync:async()=>{await hooks.onStop?.();stopped=true;},
      getForegroundPermissionsAsync:async()=>({status:"granted"}),getBackgroundPermissionsAsync:async()=>({status:"granted"}),
      requestForegroundPermissionsAsync:async()=>({status:'granted'}),
      requestBackgroundPermissionsAsync:async()=>({status:'granted'}),
      hasServicesEnabledAsync:async()=>true,
      startLocationUpdatesAsync:async()=>{stopped=false;},
      getCurrentPositionAsync:async()=>{hooks.onFix?.();return null;}},
    TaskManager:{isTaskDefined:()=>false,defineTask:(_,task)=>{hooks.task=task;}},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps,...geo,...policy,
    ...await import('../locationQueueStorage.js?isolated='+ ++bootId),createLocationOptions
  };
  const expose='\nreturn {ensure:ensureVehicleLocationTracking,force:forceRestartVehicleLocationTracking,read:readPendingGpsQueueSegments,add:enqueuePendingGps,flush:flushPendingGpsQueue,save:saveLocation,start:startVehicleLocationTracking,stop:stopVehicleLocationTracking,config:getVehicleLocationConfig};';
  const client=new Function(...Object.keys(scope),source+expose)(...Object.values(scope));
  client.items=async()=> (await client.read()).segments.flatMap(s=>s.items);
  return {...client,stopped:()=>stopped};
}

for(const success of [true,false]){
  test(success?'STOP allows only the in-flight ACK and prevents late current-location writes':'STOP and failed post preserve both items',async()=>{
    const config='3gf-location-config-v2', current='3gf-location-current-v2';
    const bytes=new Map([[config,JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
      ['3gf-location-device-token-v1','synthetic'],[current,'{}']]);
    const calls=[];
    let signal,release;
    const started=new Promise(resolve=>{signal=resolve;});
    const gate=new Promise(resolve=>{release=resolve;});
    const client=await boot(bytes,async p=>{
      calls.push([p.pointId,JSON.parse(bytes.get(config)).enabled]);
      if(calls.length===1){
        signal();
        await gate;
        if(!success)throw Error('offline');
      }
      return {ok:true,pointId:p.pointId};
    });
    await client.add(point(1),'A');
    const coords={latitude:0,longitude:0};
    const id=policy.buildGpsPointId({...coords,observedAt:now+2});
    const saving=client.save({timestamp:now+2,coords});
    await started;
    try{
      await client.stop();
      assert.equal(client.stopped(),true);
      assert.equal(bytes.has(current),false);
      assert.deepEqual(calls,[['P1',true]]);
    }finally{release();}
    await saving;
    await client.save({timestamp:now+3,coords});
    assert.equal(JSON.parse(bytes.get(config)).enabled,false);
    assert.deepEqual(calls,[['P1',true]]);
    assert.equal(bytes.has(current),false);

    const reopened=await boot(new Map(bytes));
    assert.deepEqual((await reopened.items()).map(i=>i.payload.pointId),success?[id]:['P1',id]);
  });
}

const config='3gf-location-config-v2';
const current='3gf-location-current-v2';
const seed=()=>new Map([[config,JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
  ['3gf-location-device-token-v1','synthetic'],[current,'{}']]);
const fix=n=>({timestamp:now+n,coords:{latitude:0,longitude:0}});
function barrier(){
  let signal,release;
  const entered=new Promise(resolve=>{signal=resolve;});
  const waiting=new Promise(resolve=>{release=resolve;});
  return {entered,release,hold(){signal();return waiting;}};
}

test('explicit resume cannot revive the old pass, only a new fix drains remaining points',async()=>{
  const bytes=seed(), calls=[], gate=barrier(), resumed=barrier();
  const client=await boot(bytes,async p=>{
    calls.push(p.observedAt);
    if(calls.length===1)await gate.hold();
    return {ok:true,pointId:p.pointId};
  },{onFix:resumed.hold});
  await client.add(point(1),'A');
  const saving=client.save(fix(2));
  await gate.entered;
  try{
    await client.stop();
    const restarted=await boot(new Map(bytes),async()=>calls.push('unexpected'));
    await restarted.save(fix(3));
    assert.equal((await restarted.items()).length,2);
    const starting=client.start();
    await Promise.race([resumed.entered,starting]);
    gate.release();
    assert.equal((await starting).ok,true);
  }finally{gate.release();}
  await saving;
  assert.deepEqual(calls,[now+1]);
  assert.equal(bytes.has(current),false);
  await client.save(fix(4));
  assert.deepEqual(calls,[now+1,now+2,now+4]);
  assert.deepEqual(await client.items(),[]);
  assert.equal(JSON.parse(bytes.get(current)).observedAt,now+4);
});

test('STOP cleanup follows an already dispatched current write',async()=>{
  const gate=barrier(), bytes=seed();
  const client=await boot(bytes,async()=>({ok:true}),{
    beforeWrite:key=>key===current?gate.hold():undefined
  });
  const saving=client.save(fix(1));
  await gate.entered;
  const stopping=client.stop();
  gate.release();
  await Promise.all([saving,stopping]);
  assert.equal(bytes.has(current),false);
  assert.equal(JSON.parse(bytes.get(config)).enabled,false);
});

test('native stop failure reaches logout, but cannot reopen the queue',async()=>{
  const bytes=seed(), calls=[];
  const client=await boot(bytes,async p=>calls.push(p.pointId),{
    onStop:()=>{throw Error('native-stop-failed');}
  });
  await client.add(point(1),'A');
  await assert.rejects(client.stop(),/native-stop-failed/);
  await client.save(fix(2));
  assert.deepEqual(calls,[]);
  assert.equal(bytes.has(current),false);
  assert.equal(JSON.parse(bytes.get(config)).enabled,false);
  assert.deepEqual((await client.items()).map(i=>i.payload.pointId),['P1']);
});

test('failed STOP persistence still invalidates work in this runtime',async()=>{
  const bytes=seed(), calls=[];
  const client=await boot(bytes,async p=>calls.push(p.pointId),{
    beforeWrite:key=>{if(key===config)throw Error('ENOSPC');}
  });
  await assert.rejects(client.stop(),/ENOSPC/);
  assert.equal(client.stopped(),true);
  await client.save(fix(2));
  assert.deepEqual(calls,[]);
  assert.equal(bytes.has(current),false);
});

for(const mode of ['ensure','force']){
  test(mode+' delayed native stop cannot cross manual STOP and resume',async()=>{
    const gate=barrier(), bytes=seed();
    const client=await boot(bytes,null,{onStop:gate.hold});
    const recovery=client[mode]();
    await Promise.race([gate.entered,recovery.then(()=>assert.fail('stop not entered'))]);
    let completed=false;
    const stopping=client.stop().then(()=>{completed=true;});
    try{
      await new Promise(resolve=>setImmediate(resolve));
      assert.equal(completed,false);
      assert.equal((await client.start()).reason,'stopping');
    }finally{gate.release();}
    await stopping;
    assert.equal((await recovery).reason,'disabled');
    assert.equal(client.stopped(),true);
    assert.equal((await client.start()).ok,true);
    assert.equal(client.stopped(),false);
  });
}

test('ENOSPC fallback survives headless restart with queue intact',async()=>{
  const bytes=seed(), calls=[], hooks={};
  const client=await boot(bytes,null,{beforeWrite:k=>{if(k===config)throw Error('ENOSPC');}});
  await client.add(point(1),'A');
  await assert.rejects(client.stop(),/ENOSPC/);
  const reopened=await boot(new Map(bytes),async p=>calls.push(p.pointId),hooks);
  await hooks.task({data:{locations:[fix(2)]}});
  assert.equal((await reopened.ensure()).reason,'disabled');
  assert.deepEqual(calls,[]);
  assert.deepEqual((await reopened.items()).map(i=>i.payload.pointId),['P1']);
});

test('no durable STOP claim if deletion also fails',async()=>{
  const bytes=seed();
  const fail=k=>{if(k===config)throw Error('ENOSPC');};
  const client=await boot(bytes,null,{beforeWrite:fail,beforeRemove:fail,beforeConsentWrite:()=>{throw Error('ENOSPC');},beforeConsentRevoke:()=>{throw Error('ENOSPC');}});
  await assert.rejects(client.stop(),/STOP_NOT_PERSISTED/);
  assert.equal(JSON.parse(bytes.get(config)).enabled,true);
  assert.equal(client.stopped(),true);
  assert.equal((await client.ensure()).reason,'disabled');
});


test('native STOP proof survives both AsyncStorage config operations failing and a fresh headless VM',async()=>{
  const bytes=seed(), calls=[], durable={record:{version:1,generation:'g1',enabled:true}};
  const fail=k=>{if(k===config)throw Error('ENOSPC');};
  const client=await boot(bytes,async p=>calls.push(p.pointId),{durable,beforeWrite:fail,beforeRemove:fail});
  await client.add(point(1),'A');
  try{await client.stop();}catch(error){assert.match(error.message,/ENOSPC/);}
  assert.equal(durable.record.enabled,false);
  assert.equal(JSON.parse(bytes.get(config)).enabled,true);
  const hooks={durable};
  const reopened=await boot(new Map(bytes),async p=>calls.push(p.pointId),hooks);
  await hooks.task({data:{locations:[fix(2)]}});
  assert.equal((await reopened.ensure()).ok,false);
  assert.deepEqual(calls,[]);
  assert.deepEqual((await reopened.items()).map(i=>i.payload.pointId),['P1']);
});

test('a temporary native consent read failure blocks sends, then recovery resumes with same generation',async()=>{
  const bytes=seed(), calls=[], durable={record:{version:1,generation:'g1',enabled:true}};
  let fail=true;
  const client=await boot(bytes,async p=>{calls.push(p.pointId);return {ok:true};},{durable,beforeConsentRead:()=>{if(fail)throw Error('IO');}});
  await client.add(point(1),'A');
  await client.save(fix(2));
  assert.equal((await client.ensure()).ok,false);
  assert.deepEqual(calls,[]);
  fail=false;
  await client.save(fix(3));
  assert.equal(calls.length,2);
});

for(const record of [null,{version:1,generation:'g2',enabled:true},{version:1,generation:'g1',enabled:false}]){
  test(`consent record ${JSON.stringify(record)} cannot authorize previous config`,async()=>{
    const bytes=seed(), calls=[], durable={record};
    const client=await boot(bytes,async p=>calls.push(p.pointId),{durable});
    await client.add(point(1),'A');
    await client.save(fix(2));
    assert.equal((await client.ensure()).ok,false);
    assert.deepEqual(calls,[]);
    assert.deepEqual((await client.items()).map(i=>i.payload.pointId),['P1']);
  });
}


test('failed native STOP write plus verified JS disable never resumes after fresh boot',async()=>{
  const bytes=seed(), calls=[], durable={record:{version:1,generation:'g1',enabled:true}};
  const client=await boot(bytes,async p=>calls.push(p.pointId),{durable,beforeConsentWrite:()=>{throw Error('IO');},beforeConsentRevoke:()=>{throw Error('IO');}});
  await client.add(point(1),'A');
  await assert.rejects(client.stop(),/STOP_NATIVE_WRITE_FAILED/);
  assert.equal(JSON.parse(bytes.get(config)).enabled,false);
  const reopened=await boot(new Map(bytes),async p=>calls.push(p.pointId),{durable});
  await reopened.save(fix(2));
  assert.equal((await reopened.ensure()).ok,false);
  assert.deepEqual(calls,[]);
});

test('legacy enabled flag without generation cannot authorize tracking',async()=>{
  const bytes=seed(), calls=[], durable={record:null};
  bytes.set(config,JSON.stringify({enabled:true,vehicleId:'A'}));
  const client=await boot(bytes,async p=>calls.push(p.pointId),{durable});
  assert.equal((await client.config()).trackingStatus,'legacy-unconfirmed');
  await client.save(fix(2));
  assert.equal((await client.ensure()).ok,false);
  assert.deepEqual(calls,[]);
});

test('double independent persistence failure is reported as unconfirmed, not stopped',async()=>{
  const bytes=seed(), fail=k=>{if(k===config)throw Error('ENOSPC');};
  const client=await boot(bytes,null,{beforeWrite:fail,beforeRemove:fail,beforeConsentWrite:()=>{throw Error('ENOSPC');},beforeConsentRevoke:()=>{throw Error('ENOSPC');}});
  await assert.rejects(client.stop(),/STOP_NOT_PERSISTED/);
  assert.equal((await client.config()).trackingStatus,'stop-unconfirmed');
});

test('STOP wins even when explicit START is awaiting the native record write',async()=>{
  const bytes=seed(), calls=[], gate=barrier(), durable={record:{version:1,generation:'g1',enabled:false}};
  bytes.set(config,JSON.stringify({enabled:false,vehicleId:'A',trackingGeneration:'g1'}));
  const client=await boot(bytes,async p=>calls.push(p.pointId),{durable,beforeConsentWrite:record=>record.enabled?gate.hold():undefined});
  const starting=client.start();
  await Promise.race([gate.entered,starting.then(()=>assert.fail('native start write not entered'))]);
  const stopping=client.stop();
  gate.release();
  assert.equal((await starting).ok,false);
  await stopping;
  assert.equal(durable.record.enabled,false);
  assert.equal(JSON.parse(bytes.get(config)).enabled,false);
  const restarted=await boot(new Map(bytes),async p=>calls.push(p.pointId),{durable});
  await restarted.save(fix(3));
  assert.deepEqual(calls,[]);
});

test('JS disables independently while native STOP persistence is delayed',async()=>{
  const bytes=seed(), gate=barrier(), durable={record:{version:1,generation:'g1',enabled:true}};
  const client=await boot(bytes,null,{durable,beforeConsentWrite:()=>gate.hold()});
  const stopping=client.stop();
  await gate.entered;
  try{
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(JSON.parse(bytes.get(config)).enabled,false);
  }finally{gate.release();await stopping;}
});

test('STOP persists consent and stops the task while a current-position write is pending',async()=>{
  const bytes=seed(), gate=barrier(), durable={record:{version:1,generation:'g1',enabled:true}};
  const client=await boot(bytes,async()=>({ok:true}),{
    durable,beforeWrite:key=>key===current?gate.hold():undefined
  });
  const saving=client.save(fix(1));
  await gate.entered;
  const stopping=client.stop();
  try{
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(durable.record.enabled,false);
    assert.equal(JSON.parse(bytes.get(config)).enabled,false);
    assert.equal(client.stopped(),true);

    const sent=[];
    const reopened=await boot(new Map(bytes),async p=>sent.push(p.pointId),{durable});
    await reopened.save(fix(2));
    assert.deepEqual(sent,[]);
  }finally{
    gate.release();
    await Promise.all([saving,stopping]);
  }
  assert.equal(bytes.has(current),false);
});

for(const leaveConsentOnRevoke of [false,true]){
  test('native STOP fallback verifies deletion, residual old record: '+leaveConsentOnRevoke,async()=>{
    const bytes=seed(), calls=[], durable={record:{version:1,generation:'g1',enabled:true}};
    const fail=k=>{if(k===config)throw Error('ENOSPC');};
    const client=await boot(bytes,async p=>calls.push(p.pointId),{
      durable,beforeWrite:fail,beforeRemove:fail,
      beforeConsentWrite:()=>{throw Error('ENOSPC');},leaveConsentOnRevoke
    });
    await client.add(point(1),'A');
    await assert.rejects(client.stop(),leaveConsentOnRevoke?/STOP_NOT_PERSISTED/:/STOP_CONFIG_WRITE_FAILED/);
    assert.equal(client.stopped(),true);
    if(leaveConsentOnRevoke){
      assert.equal(durable.record.enabled,true);
      assert.equal((await client.config()).trackingStatus,'stop-unconfirmed');
    }else{
      assert.equal(durable.record,null);
      const reopened=await boot(new Map(bytes),async p=>calls.push(p.pointId),{durable});
      await reopened.save(fix(2));
      assert.equal((await reopened.ensure()).ok,false);
      assert.deepEqual(calls,[]);
      assert.deepEqual((await reopened.items()).map(i=>i.payload.pointId),['P1']);
    }
  });
}

test('a late failed current write cannot cancel a persisted STOP',async()=>{
  const bytes=seed(), gate=barrier(), durable={record:{version:1,generation:'g1',enabled:true}};
  const client=await boot(bytes,async()=>({ok:true}),{
    durable,beforeWrite:async key=>{
      if(key===current){
        await gate.hold();
        throw Error('current-write-failed');
      }
    }
  });
  const saving=client.save(fix(1));
  await gate.entered;
  const stopping=client.stop();
  try{
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(durable.record.enabled,false);
    assert.equal(client.stopped(),true);
  }finally{
    gate.release();
    await Promise.all([saving,stopping]);
  }
  assert.equal(bytes.has(current),false);
  assert.equal(JSON.parse(bytes.get(config)).enabled,false);
});
