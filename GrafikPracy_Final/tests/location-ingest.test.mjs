import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as policy from '../locationQueuePolicy.js';
import {shouldStopTrackingTask,evaluateTrackingStart,evaluateTrackingPermissions} from '../locationLifecyclePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';
import {createGpsHealthDiagnostics,confirmedGpsAckKind} from '../gpsHealthDiagnostics.mjs';

const source = readFileSync(new URL('../LocationService.js', import.meta.url), 'utf8')
  .replace(/^(import .*|export \{.*)$/gm, '').replace(/^export /gm, '');
const sample = n => ({timestamp:1700000000000 + n*10000, coords:{latitude:0, longitude:0}});
const ids = [1,2,3].map(n => policy.buildGpsPointId({...sample(n).coords, observedAt:sample(n).timestamp}));
let bootId = 0;

// Fresh JS adapter with file-backed queue. Default active g1 is a synthetic
// explicitly authorized process; cold process tests inject a separate inactive native port.
async function boot(file, apiPostGps, now, committed=()=>{},native=null) {
  const bytes = new Map(JSON.parse(readFileSync(file, 'utf8')));
  const persist = () => writeFileSync(file, JSON.stringify([...bytes]));
  let task,clock=now;
  const scope = {consent:{transport:()=>null,invalidate:()=> 't',finishStop:()=>{},active:()=> 'g1',observationFloor:()=>1700000000000,stop:()=>true,disarmIfCurrent:()=>{},beginOrphanCleanup:()=>null,...native},
    AsyncStorage:{
      async getItem(k){ return bytes.get(k) ?? null; },
      async getAllKeys(){ return [...bytes.keys()]; },
      async setItem(k,v){ bytes.set(k,v); persist(); },
      async removeItem(k){ bytes.delete(k); persist(); if(k.endsWith('transaction-v1'))committed(); }
    },
    Date:class extends Date { static now(){ return clock; } },
    Platform:{OS:'android'},AppState:{currentState:'active'}, Location:{Accuracy:{High:1},hasStartedLocationUpdatesAsync:async()=>false,
      requestForegroundPermissionsAsync:async()=>({status:'granted',android:{accuracy:'fine'}}),requestBackgroundPermissionsAsync:async()=>({status:'granted'}),
      hasServicesEnabledAsync:async()=>true,startLocationUpdatesAsync:async()=>{},getCurrentPositionAsync:async()=>null},
    fetch:async()=>({ok:true,json:async()=>({vehicleId:'A'})}),AbortController,clearTimeout,shouldStopTrackingTask,evaluateTrackingStart,evaluateTrackingPermissions,setTimeout,
    TaskManager:{isTaskDefined:()=>false, defineTask:(_,fn)=>{task=fn;}},
    API_BASE_URL:'https://synthetic.invalid', apiPostGps, ...geo, ...policy,
    ...await import('../locationQueueStorage.js?network='+ ++bootId), createLocationOptions,
    createGpsHealthDiagnostics:options=>createGpsHealthDiagnostics({...options,now:()=>clock}),confirmedGpsAckKind
  };
  const {read,stop,start} = new Function(...Object.keys(scope), source+'\nreturn {read:readPendingGpsQueueSegments,stop:stopVehicleLocationTracking,start:startVehicleLocationTracking};')(...Object.values(scope));
  return {
    stop,start,store:scope.AsyncStorage,setClock:value=>{clock=value;},
    send:(...numbers)=>task({data:{locations:numbers.map(sample)}}),
    sendLocations:locations=>task({data:{locations}}),
    items:async()=> (await read()).segments.flatMap(s=>s.items),
    pending:async()=> (await read()).segments.flatMap(s=>s.items.map(i=>i.payload.pointId))
  };
}

// File-backed adapter from #157. Freeze storage at the first commit, not
// after the JS event loop has had time to persist the rest of the callback.
for(const failed of [false,true])test('one native batch survives first commit and blocked HTTP, failure='+failed,{timeout:5000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gps-ingest-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json'),snapshot=join(dir,'restart.json');
  writeFileSync(file,JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  let enter,release,first;
  const started=new Promise(resolve=>{enter=resolve;});
  const paused=new Promise(resolve=>{release=resolve;});
  const requests=[],now=sample(3).timestamp;
  const client=await boot(file,async p=>{
    requests.push(p.pointId);
    enter();
    await paused;
    if(failed)throw Error('offline');
    return {ok:true,pointId:p.pointId};
  },now,()=>{first??=readFileSync(file);});
  const work=client.send(1,2,3);
  try{
    await started;
    for(const bytes of [first,readFileSync(file)]){
      writeFileSync(snapshot,bytes);
      const replay=[];
      const restarted=await boot(snapshot,async p=>{replay.push(p.pointId);return {ok:true,pointId:p.pointId};},now+60000);
      assert.deepEqual(await restarted.pending(),ids);
      await restarted.send(3);
      assert.deepEqual(replay,ids);
      assert.deepEqual(await restarted.pending(),[]);
    }
    assert.deepEqual(requests,[ids[0]]);
  }finally{release();await work;}
  assert.deepEqual(await client.pending(),failed?ids:[]);
  assert.deepEqual(requests,failed?[ids[0]]:ids);
});

for(const mode of ['stop','vehicle','token','drain'])test('native batch across ACK and pass boundary: '+mode,async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gps-batch-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json');
  writeFileSync(file,JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  const requests=[];
  const client=await boot(file,async p=>{
    requests.push(p.pointId);
    if(requests.length===1){
      if(mode==='stop')await client.stop();
      if(mode==='vehicle')await client.store.setItem('3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'B'}));
      if(mode==='token')await client.store.setItem('3gf-location-device-token-v1','synthetic-2');
    }
    return {ok:true,pointId:p.pointId};
  },sample(22).timestamp);
  const numbers=Array.from({length:22},(_,i)=>i+1);
  const expected=numbers.map(n=>policy.buildGpsPointId({...sample(n).coords,observedAt:sample(n).timestamp}));
  await client.send(2,1,2,...numbers.slice(2));
  assert.deepEqual(requests,mode==='drain'?expected:expected.slice(0,1));
  assert.deepEqual(await client.pending(),mode==='drain'?[]:expected.slice(1));
});

for(const mode of ['ack','offline','storage','stop','vehicle','token'])test('two native callbacks while HTTP blocked: '+mode,{timeout:5000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gps-two-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json'),snapshot=join(dir,'restart.json');
  writeFileSync(file,JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  const expected=[...ids,policy.buildGpsPointId({...sample(4).coords,observedAt:sample(4).timestamp})];
  const requests=[],now=sample(4).timestamp;
  let enter,release,active=0,peak=0,commits=0;
  const started=new Promise(resolve=>{enter=resolve;});
  const paused=new Promise(resolve=>{release=resolve;});
  const client=await boot(file,async p=>{
    requests.push(p.pointId);
    peak=Math.max(peak,++active);
    enter();
    await paused;
    active--;
    if(mode==='offline')throw Error('offline');
    return {ok:true,pointId:p.pointId};
  },now,()=>commits++);
  const first=client.send(1,2);
  await started;
  if(mode==='storage'){
    const write=client.store.setItem;
    client.store.setItem=async(k,v)=>{
      if(k.endsWith('transaction-v1'))throw Error('SYNTHETIC_STORAGE_FAILURE');
      return write(k,v);
    };
  }
  const second=client.send(3,4);
  const diagnostics=async()=>JSON.parse(await client.store.getItem('3gf-location-diagnostics-v1'));
  try{
    for(let i=0;i<100&&commits<2&&!(await diagnostics()).lastSaveError;i++)
      await new Promise(resolve=>setImmediate(resolve));
    writeFileSync(snapshot,readFileSync(file));
    const replay=[];
    const restarted=await boot(snapshot,async p=>{replay.push(p.pointId);return {ok:true,pointId:p.pointId};},now+60000);
    if(mode==='storage'){
      assert.match((await diagnostics()).lastSaveError,/SYNTHETIC_STORAGE_FAILURE/);
      assert.deepEqual(await restarted.pending(),ids.slice(0,2));
    }else{
      assert.deepEqual(await restarted.pending(),expected);
      await restarted.send(4);
      assert.deepEqual(replay,expected);
      assert.deepEqual(await restarted.pending(),[]);
    }
    assert.deepEqual(requests,[ids[0]]);
    if(mode==='stop')await client.stop();
    if(mode==='vehicle')await client.store.setItem('3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'B'}));
    if(mode==='token')await client.store.setItem('3gf-location-device-token-v1','synthetic-2');
  }finally{release();await Promise.all([first,second]);}
  assert.equal(peak,1);
  assert.deepEqual(requests,mode==='ack'?expected:[ids[0]]);
  if(mode==='storage'){
    assert.deepEqual(await client.pending(),ids.slice(0,2));
    assert.match((await diagnostics()).lastQueueFlushError,/SYNTHETIC_STORAGE_FAILURE/);
  }else assert.deepEqual(await client.pending(),mode==='ack'?[]:mode==='offline'?expected:expected.slice(1));
});

for(const mode of ['crash','stop','native-failure','config-failure','both','uncertain','mismatch']){
  test('GPS154 fresh process after '+mode+' requires explicit START',async t=>{
    const dir=mkdtempSync(join(tmpdir(),'consent-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'storage.json'),key='3gf-location-config-v2';
    writeFileSync(file,JSON.stringify([[key,JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
      ['3gf-location-device-token-v1','synthetic']]));
    let record='g1',posts=0;
    const nativeProcess=initial=>{
      let admitted=initial;
      return {
        active:()=>{if(admitted!==null&&record!==admitted)admitted=null;return admitted;},
        disarmIfCurrent:id=>{if(admitted===id)admitted=null;},
        invalidate:()=>{admitted=null;return 'stop';},
        stop:()=>{
          if(['both','native-failure'].includes(mode))return false;
          record=null;return true;
        }
      };
    };
    const restart=admitted=>boot(file,async()=>{posts++;return {ok:true};},sample(2).timestamp,undefined,nativeProcess(admitted));
    const client=await restart('g1');
    if(['both','config-failure'].includes(mode)){
      client.store.setItem=client.store.removeItem=async k=>{if(k===key)throw Error('ENOSPC');};
    }
    if(mode==='both'){
      await assert.rejects(client.stop(),/STOP_NOT_PERSISTED/);
      await client.send(1);
      assert.equal(record,'g1');
      assert.equal(JSON.parse(new Map(JSON.parse(readFileSync(file))).get(key)).enabled,true);
    }
    if(mode==='stop'||mode==='native-failure'||mode==='config-failure')await client.stop();
    if(mode==='mismatch'||mode==='uncertain'){
      record=mode==='mismatch'?'g2':null;
      await client.send(1);
      record='g1';
      await client.send(2); // restored durable bytes cannot reauthorize that process.
    }
    const fresh=await restart(null); // new native process, even with old durable consent
    await fresh.send(1);
    record='g1';
    await fresh.send(2);
    assert.equal(posts,0);
    assert.deepEqual(await fresh.pending(),[]);
  });
}

test('GPS154 STOP→new START excludes delayed old and invalid observations; rollback disarms the process',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'observation-floor-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json'),key='3gf-location-config-v2';
  writeFileSync(file,JSON.stringify([[key,JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
    ['3gf-location-device-token-v1','synthetic']]));
  let admitted='g1',epoch='g1',floor=sample(1).timestamp,stopping=false,activation=0,clock=sample(3).timestamp;
  const native={active:()=>admitted,observationFloor:id=>id===admitted?floor:null,
    fence:()=>stopping?null:epoch,generation:()=> 'g'+(++activation+1),
    invalidate:()=>{admitted=null;stopping=true;epoch='stop';return epoch;},
    finishStop:t=>{if(t===epoch)stopping=false;},
    activate:async(t,id)=>{if(t!==epoch||stopping)return false;admitted=id;epoch=id;floor=clock;return true;},
    disarmIfCurrent:id=>{if(id===admitted)admitted=null;}};
  const posts=[],client=await boot(file,async p=>{posts.push(p.observedAt);return {ok:true,pointId:p.pointId};},clock,undefined,native);
  await client.stop();
  assert.equal((await client.start()).ok,true);
  await client.send(1,2); // delayed event from the previous registration
  await client.sendLocations([undefined,null,NaN,Infinity,'1700000030000',0,1.5,sample(4).timestamp].map(timestamp=>({timestamp,coords:{latitude:0,longitude:0}})));
  assert.deepEqual(posts,[]);
  assert.deepEqual(await client.pending(),[]);
  await client.send(3);
  assert.deepEqual(posts,[sample(3).timestamp]);
  clock=sample(2).timestamp;client.setClock(clock);
  await client.send(2); // rollback below consent floor; neither observation accepted nor authority retained
  clock=sample(4).timestamp;client.setClock(clock);
  await client.send(4); // clock recovery alone cannot resurrect
  assert.deepEqual(posts,[sample(3).timestamp]);
  assert.equal(admitted,null);
  assert.equal((await client.start()).ok,true);
  await client.send(4);
  assert.deepEqual(posts,[sample(3).timestamp,sample(4).timestamp]);
});

test('GPS154 durable old queue remains replayable under new explicit consent; old callback alone creates no row',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'observation-queue-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json'),key='3gf-location-config-v2';
  writeFileSync(file,JSON.stringify([[key,JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
    ['3gf-location-device-token-v1','synthetic']]));
  let admitted='g1',epoch='g1',floor=sample(1).timestamp,stopping=false,clock=floor,offline=true;
  const native={active:()=>admitted,observationFloor:id=>id===admitted?floor:null,
    fence:()=>stopping?null:epoch,generation:()=> 'g2',
    invalidate:()=>{admitted=null;stopping=true;epoch='stop';return epoch;},
    finishStop:t=>{if(t===epoch)stopping=false;},
    activate:async(t,id)=>{if(t!==epoch||stopping)return false;admitted=id;epoch=id;floor=clock;return true;}};
  const posts=[],client=await boot(file,async p=>{if(offline)throw Error('offline');posts.push(p.observedAt);return {ok:true,pointId:p.pointId};},clock,undefined,native);
  await client.send(1);
  assert.deepEqual(await client.pending(),[ids[0]]);
  await client.stop();
  clock=sample(12).timestamp;client.setClock(clock);offline=false;
  assert.equal((await client.start()).ok,true);
  await client.send(2);
  assert.deepEqual(posts,[]);
  assert.deepEqual(await client.pending(),[ids[0]]);
  await client.send(12);
  assert.deepEqual(posts,[sample(1).timestamp,sample(12).timestamp]);
  assert.deepEqual(await client.pending(),[]);
});

test('GPS154 STOP between JS selection and native enqueue rejects stale POST and retains point',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'admission-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json');
  writeFileSync(file,JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A',trackingGeneration:'g1'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  let generation='g1',signal,resume,admitted=0;
  const entered=new Promise(resolve=>{signal=resolve;});
  const gate=new Promise(resolve=>{resume=resolve;});
  const native={
    active:()=>generation,observationFloor:id=>id===generation?1700000000000:null,
    stop:()=>true,finishStop:()=>{},
    invalidate:()=>{generation=null;return 'stop';},
    post:async(id,url,token,body)=>{
      assert.equal(id,'g1');
      assert.equal(url,'https://synthetic.invalid/gps');
      assert.equal(token,'synthetic');
      assert.equal(JSON.parse(body).pointId,ids[0]);
      signal();
      await gate;
      if(generation!==id)throw Error('GPS_NOT_ADMITTED');
      admitted++;
      return {status:200,text:'{"ok":true}'};
    }
  };
  const adapter=readFileSync(new URL('../trackingConsentStore.js',import.meta.url),'utf8')
    .replace(/^import .*$/gm,'').replace('export const consent=','return ');
  const consent=new Function('requireOptionalNativeModule',adapter)(()=>native);
  const api=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
  const post=new Function('API_BASE_URL','fetch','return '+api.slice(api.indexOf('async function apiPostGps'),api.indexOf('export const serverTimestamp')))('https://synthetic.invalid',()=>assert.fail('unexpected fetch'));
  const client=await boot(file,post,sample(2).timestamp,undefined,consent);
  const sending=client.send(1);
  await entered;
  const stopping=client.stop();
  assert.equal(generation,null);
  await stopping;
  resume();
  await sending;
  assert.equal(admitted,0);
  assert.deepEqual(await client.pending(),[ids[0]]);
});
