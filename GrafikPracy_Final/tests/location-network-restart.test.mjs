import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as policy from '../locationQueuePolicy.js';
import {shouldStopTrackingTask} from '../locationLifecyclePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';

const source = readFileSync(new URL('../LocationService.js', import.meta.url), 'utf8')
  .replace(/^(import .*|export \{.*)$/gm, '').replace(/^export /gm, '');
const sample = n => ({timestamp:1700000000000 + n*10000, coords:{latitude:0, longitude:0}});
const ids = [1,2,3].map(n => policy.buildGpsPointId({...sample(n).coords, observedAt:sample(n).timestamp}));
let bootId = 0;

// Restart JS with only the storage file surviving on the client.
async function boot(file, apiPostGps, now) {
  const bytes = new Map(JSON.parse(readFileSync(file, 'utf8')));
  const persist = () => writeFileSync(file, JSON.stringify([...bytes]));
  let task;
  const scope = {
    AsyncStorage:{
      async getItem(k){ return bytes.get(k) ?? null; },
      async getAllKeys(){ return [...bytes.keys()]; },
      async setItem(k,v){ bytes.set(k,v); persist(); },
      async removeItem(k){ bytes.delete(k); persist(); }
    },
    Date:class extends Date { static now(){ return now; } },
    Platform:{OS:'android'}, Location:{Accuracy:{High:1},hasStartedLocationUpdatesAsync:async()=>false},shouldStopTrackingTask,setTimeout,
    TaskManager:{isTaskDefined:()=>false, defineTask:(_,fn)=>{task=fn;}},
    API_BASE_URL:'https://synthetic.invalid', apiPostGps, ...geo, ...policy,
    ...await import('../locationQueueStorage.js?network='+ ++bootId), createLocationOptions
  };
  const {read,stop} = new Function(...Object.keys(scope), source+'\nreturn {read:readPendingGpsQueueSegments,stop:stopVehicleLocationTracking};')(...Object.values(scope));
  return {
    stop,store:scope.AsyncStorage,
    send:(...numbers)=>task({data:{locations:numbers.map(sample)}}),
    items:async()=> (await read()).segments.flatMap(s=>s.items),
    pending:async()=> (await read()).segments.flatMap(s=>s.items.map(i=>i.payload.pointId))
  };
}

for (const lostReply of [false,true]) {
  test(lostReply ? 'response lost after mock insert' : 'disconnect before mock insert', {timeout:5000}, async t=>{
    const dir = mkdtempSync(join(tmpdir(),'gps-retry-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,'storage.json');
    writeFileSync(file, JSON.stringify([
      ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
      ['3gf-location-device-token-v1','synthetic']
    ]));
    const requests=[], writes=[], unique=new Set();
    let signalStart, release;
    const started=new Promise(resolve=>{signalStart=resolve;});
    const resume=new Promise(resolve=>{release=resolve;});
    async function post(p) {
      requests.push([p.pointId,p.observedAt]);
      if(requests.length===1 && !lostReply) throw Error('offline');
      if(requests.length===2){ signalStart(); await resume; }
      // Compare unconditional writes with a mock deduplicating by stable ID.
      writes.push(p.pointId);
      unique.add(p.pointId);
      if(requests.length===1) throw Error('lost response');
      return {ok:true,pointId:p.pointId};
    }
    const before=await boot(file,post,sample(1).timestamp);
    await before.send(1);
    assert.deepEqual(await before.pending(),[ids[0]]);
    const after=await boot(file,post,sample(1).timestamp+3600000);
    assert.deepEqual(await after.pending(),[ids[0]]);
    const retry=after.send(2);
    await started;
    const incoming=after.send(3);
    try {
      await waitForCommit(file);
      assert.deepEqual(await after.pending(),ids);
    } finally { release(); await Promise.all([retry,incoming]); }
    assert.deepEqual(requests,[1,1,2,3].map(n=>[ids[n-1],sample(n).timestamp]));
    assert.deepEqual(writes,lostReply ? [ids[0],...ids] : ids);
    assert.deepEqual([...unique],ids);
    assert.deepEqual(await (await boot(file,post,sample(1).timestamp+7200000)).pending(),[]);
  });
}

// Observe the persisted bytes, not an in-memory callback or a guessed delay.
const prefix='3gf-location-pending-queue-';
async function waitForCommit(file){
  for(let i=0;i<100;i++){
    await new Promise(resolve=>setImmediate(resolve));
    const bytes=new Map(JSON.parse(readFileSync(file,'utf8')));
    if(bytes.has(prefix+'transaction-v1'))continue;
    const items=[...bytes].filter(([key])=>key.startsWith(prefix+'segment-v2-')).flatMap(([,raw])=>JSON.parse(raw));
    if(items.some(i=>i.vehicleId==='A' && i.payload.pointId===ids[2]))return;
  }
  assert.fail('P3 was not committed while HTTP was pending');
}

function barrier(){
  let enter,release;
  const entered=new Promise(resolve=>{enter=resolve;});
  const wait=new Promise(resolve=>{release=resolve;});
  return {entered,release,hold(){enter();return wait;}};
}

for(const batch of [true,false]){
  for(const failed of [true,false]){
    test((batch?'batch':'two callbacks')+' retains new writes across late '+(failed?'failure':'ACK'),{timeout:5000},async t=>{
      const dir=mkdtempSync(join(tmpdir(),'gps-interrupt-'));
      t.after(()=>rmSync(dir,{recursive:true,force:true}));
      const file=join(dir,'storage.json'), snapshot=join(dir,'interrupted.json');
      const foreign={vehicleId:'B',payload:{...sample(1).coords,observedAt:sample(1).timestamp,pointId:ids[0]}};
      writeFileSync(file, JSON.stringify([
        ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
        ['3gf-location-device-token-v1','synthetic'],
        [prefix+'v1',JSON.stringify([foreign])]
      ]));
      const first=await boot(file,async()=>{throw Error('offline');},sample(1).timestamp);
      await first.send(1);
      const p1=barrier(),p2=barrier(),requests=[];
      const now=sample(1).timestamp+3600000;
      const client=await boot(file,async p=>{
        requests.push(p.pointId);
        if(requests.length===1){
          await p1.hold();
          if(failed)throw Error('offline');
        }else if(requests.length===2)await p2.hold();
        return {ok:true,pointId:p.pointId};
      },now);
      const work=[batch?client.send(2,3):client.send(2)];
      const inspect=async()=>{
        copyFileSync(file,snapshot);
        const restarted=await boot(snapshot,null,now);
        const all=await restarted.items();
        const others=all.filter(i=>i.vehicleId==='B');
        assert.deepEqual(others,policy.normalizePendingGpsQueue([foreign]));
        return all.filter(i=>i.vehicleId==='A').map(i=>[i.payload.pointId,i.payload.observedAt,i.attempts]);
      };
      const expected=ids.map((id,i)=>[id,sample(i+1).timestamp,i===0?1:0]);
      try{
        await p1.entered;
        if(!batch)work.push(client.send(3));
        await waitForCommit(file);
        assert.deepEqual(await inspect(),expected);
        assert.deepEqual(requests,[ids[0]]);
        p1.release();
        if(!failed){
          await p2.entered;
          assert.deepEqual(await inspect(),expected.slice(1));
          assert.deepEqual(requests,ids.slice(0,2));
        }
      }finally{
        p1.release();
        p2.release();
        await Promise.all(work);
      }
      expected[0][2]=2;
      assert.deepEqual(await inspect(),failed?expected:[]);
      assert.deepEqual(requests,failed?[ids[0]]:ids);
    });
  }
}

for(const mode of ['drain','failure','stop','vehicle','token']){
  test('late intake at the 20th POST: '+mode,{timeout:10000},async t=>{
    const dir=mkdtempSync(join(tmpdir(),'gps-pass-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'storage.json');
    const config='3gf-location-config-v2',token='3gf-location-device-token-v1';
    const points=Array.from({length:42},(_,i)=>sample(i+1));
    const keys=points.map(p=>policy.buildGpsPointId({...p.coords,observedAt:p.timestamp}));
    const backlog=points.slice(0,19).map((p,i)=>({
      vehicleId:'A',payload:{...p.coords,observedAt:p.timestamp,pointId:keys[i]}
    }));
    writeFileSync(file,JSON.stringify([
      [config,JSON.stringify({enabled:true,vehicleId:'A'})],[token,'synthetic'],
      [prefix+'v1',JSON.stringify(backlog)]
    ]));
    const gate=barrier(),calls=[];
    let active=0,peak=0;
    const client=await boot(file,async p=>{
      peak=Math.max(peak,++active);
      calls.push(p.pointId);
      try{
        if(calls.length===20){
          await gate.hold();
          if(mode==='failure')throw Error('offline');
        }
        return {ok:true,pointId:p.pointId};
      }finally{active--;}
    },points[41].timestamp);
    const work=[client.send(20)];
    await gate.entered;
    try{
      work.push(client.send(...Array.from({length:22},(_,i)=>21+i)));
      await new Promise(resolve=>setImmediate(resolve));
      assert.deepEqual(await client.pending(),keys.slice(19));
      if(mode==='stop')await client.stop();
      if(mode==='vehicle')await client.store.setItem(config,JSON.stringify({enabled:true,vehicleId:'B'}));
      if(mode==='token')await client.store.setItem(token,'replacement');
    }finally{
      gate.release();
      await Promise.all(work);
    }
    assert.equal(peak,1);
    assert.deepEqual(calls,mode==='drain'?keys:keys.slice(0,20));
    assert.deepEqual(await client.pending(),mode==='drain'?[]:keys.slice(mode==='failure'?19:20));
    if(mode==='failure'){
      await client.send(42);
      assert.equal(calls.length,20);
      assert.equal((await client.items())[0].attempts,1);
    }
    if(mode==='stop')assert.equal(await client.store.getItem('3gf-location-current-v2'),null);
  });
}
