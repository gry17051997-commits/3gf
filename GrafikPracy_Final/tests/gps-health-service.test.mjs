import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as policy from '../locationQueuePolicy.js';
import * as geo from '../locationGeo.js';
import * as queueStorage from '../locationQueueStorage.js';
import {createLocationOptions} from '../locationOptions.js';
import {createGpsHealthDiagnostics,confirmedGpsAckKind,GPS_HEALTH_KEY} from '../gpsHealthDiagnostics.mjs';

const source=readFileSync(new URL('../LocationService.js',import.meta.url),'utf8')
  .replace(/^(import .*|export \{.*)$/gm,'').replace(/^export /gm,'');
const T=Date.parse('2030-01-01T10:00:00Z');
const taskName='3gf-location-pending-queue-transaction-v1';
const point=timestamp=>({timestamp,coords:{latitude:41.234567,longitude:10.123456,accuracy:10,speed:5}});
const ack=(payload,extra={})=>({ok:true,vehicleId:'SYNTH',pointId:payload.pointId,
  observedAt:new Date(payload.observedAt).toISOString(),inserted:true,duplicate:false,...extra});

function boot({post=async p=>ack(p),fault=async()=>{},registered=true}={}){
  let now=T,task,health;
  const bytes=new Map([
    ['3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled:true,vehicleId:'SYNTH'})],
    ['3gf-location-device-token-v1','PRIVATE_TOKEN']
  ]);
  const calls=[];
  const storage={
    async getItem(k){return bytes.get(k)??null;},
    async setItem(k,v){await fault(k,v);bytes.set(k,v);},
    async removeItem(k){bytes.delete(k);},
    async getAllKeys(){return [...bytes.keys()];}
  };
  const scope={consent:{transport:()=>null,active:()=> 'g1',observationFloor:()=>T-10000,stop:()=>true,disarmIfCurrent:()=>{}},AsyncStorage:storage,Date:class extends Date{static now(){return now;}},
    TaskManager:{isTaskDefined:()=>false,defineTask:(_,fn)=>{task=fn;}},
    Platform:{OS:'android'},Location:{Accuracy:{High:4},hasStartedLocationUpdatesAsync:async()=>registered},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps:async(p,t)=>{calls.push(p);return post(p,t);},
    ...policy,...geo,...queueStorage,createLocationOptions,confirmedGpsAckKind,
    createGpsHealthDiagnostics:options=>(health=createGpsHealthDiagnostics({...options,now:()=>now})),
    setTimeout
  };
  const service=new Function(...Object.keys(scope),source+'\nreturn {saveLocation,getGpsHealthEvidence,getGpsTaskRegistration};')(...Object.values(scope));
  return {bytes,calls,service,health,storage,advance:ms=>{now+=ms;},send:(locations,error)=>task({data:{locations},error}),
    snapshot:()=>JSON.parse(bytes.get(GPS_HEALTH_KEY)||'null'),view:async()=>{await health.whenIdle();return service.getGpsHealthEvidence();}};
}

test('actual background callback: missing timestamp stays unknown and cannot fabricate a point, queue commit or ACK',async()=>{
  const client=boot();
  await client.send([point(undefined)]);
  const v=await client.view(),snapshot=client.snapshot();
  assert.equal(v.callbackCount,1);assert.equal(v.unknownObservationCount,1);
  assert.equal(v.ages.observation.status,'unknown');assert.equal(v.ages.serverAck.status,'unknown');
  assert.equal(v.ages.queueCommit.status,'unknown');assert.equal(client.calls.length,0);
  assert.equal(snapshot.evidence.newestObservedAtMs,null);
  assert.doesNotMatch(JSON.stringify(snapshot),/PRIVATE_TOKEN|41\.234567|10\.123456|SYNTH|gps-/);
  assert.equal(await client.service.getGpsTaskRegistration(),true);
  assert.equal(await boot({registered:null}).service.getGpsTaskRegistration(),null);
  assert.equal(await boot({registered:false}).service.getGpsTaskRegistration(),false);
});

test('actual empty and error callbacks remain distinct, one-shot save does not count as background observation',async()=>{
  const client=boot();
  await client.send([]);assert.equal((await client.view()).lastCallbackOutcome,'empty');
  client.advance(1000);await client.send([point(T)],Error('PRIVATE_ERROR'));
  assert.equal((await client.view()).lastCallbackOutcome,'error');
  client.advance(1000);await client.service.saveLocation(point(T+1),"g1");
  const v=await client.view();
  assert.equal(v.callbackCount,2);assert.equal(v.fixCount,0);assert.equal(v.ages.observation.status,'unknown');
  assert.equal(v.ages.serverAck.status,'fresh');assert.doesNotMatch(JSON.stringify(client.snapshot()),/PRIVATE_ERROR/);
});

test('actual duplicate while backed off does not create a new durable commit or ACK',async()=>{
  const client=boot({post:async()=>{throw Error('PRIVATE_NET');}});
  await client.send([point(T-1000)]);let v=await client.view();
  assert.equal(v.ages.queueCommit.ageMs,0);assert.equal(v.ages.serverAck.status,'unknown');
  assert.equal(v.lastCategory,'transport-error');
  client.advance(1000);await client.send([point(T-1000)]);v=await client.view();
  assert.equal(client.calls.length,1);assert.equal(v.ages.queueCommit.ageMs,1000);
  assert.equal(v.lastCategory,'transport-backoff');assert.equal(v.ages.serverAck.status,'unknown');
});

test('actual accepted and duplicate server responses are confirmed; mismatched response remains diagnostic-only unverified',async()=>{
  const client=boot({post:async p=>ack(p,{inserted:false,duplicate:true})});
  await client.send([point(T-500)]);assert.equal((await client.view()).lastCategory,'transport-ack-duplicate');
  const malformed=boot({post:async p=>ack(p,{pointId:'OTHER'})});
  await malformed.send([point(T-500)]);
  const v=await malformed.view();
  assert.equal(v.lastCategory,'transport-unverified');assert.equal(v.ages.serverAck.status,'unknown');
  assert.equal(JSON.parse(malformed.bytes.get('3gf-location-pending-queue-index-v2')).segmentIds.length,0);
});

test('actual journal write fault and post-ACK deletion fault are separate diagnostic categories',async()=>{
  const failed=boot({fault:async k=>{if(k===taskName)throw Error('PRIVATE_JOURNAL');}});
  await failed.send([point(T-100)]);
  let v=await failed.view();
  assert.equal(v.lastCategory,'queue-error');assert.equal(v.ages.queueCommit.status,'unknown');
  assert.equal(failed.calls.length,0);
  let sent=false;
  const deletion=boot({post:async p=>{sent=true;return ack(p);},fault:async k=>{if(sent&&k===taskName)throw Error('PRIVATE_DELETE');}});
  await deletion.send([point(T-100)]);v=await deletion.view();
  assert.equal(v.lastCategory,'queue-delete-error');assert.equal(v.ages.serverAck.status,'fresh');
  assert.equal(deletion.calls.length,1);
  assert.doesNotMatch(JSON.stringify(deletion.snapshot()),/PRIVATE_DELETE/);
});

test('actual GPS queue and ACK complete while diagnostics storage is held',async()=>{
  let release;
  const paused=new Promise(r=>{release=r;});
  const client=boot({fault:async k=>{if(k===GPS_HEALTH_KEY)await paused;}});
  try{
    await client.send([point(T-100)]);
    assert.equal(client.calls.length,1);
    assert.equal(client.service.getGpsHealthEvidence().availability,'unknown');
  }finally{release();await client.health.whenIdle();}
  assert.equal((await client.view()).ages.serverAck.status,'fresh');
});

test('actual oversized native callback skips diagnostic timestamp inspection but sender receives the unchanged full batch',async()=>{
  const client=boot();let reads=0;
  const locations=Array.from({length:513},()=>({coords:point(T-100).coords,get timestamp(){reads++;return T-100;}}));
  await client.send(locations);
  const v=await client.view();
  // Admission reads the actual timestamp once per row; the admitted value is
  // reused for payload and diagnostics (no fallback getter on an oversized batch).
  assert.equal(reads,locations.length);
  assert.equal(client.calls.length,1); // identical points deduplicated by legacy queue
  assert.equal(v.callbackOmission,'oversized');
  assert.equal(v.ages.callback.status,'unknown');assert.equal(v.ages.observation.status,'unknown');
  assert.equal(v.ages.serverAck.status,'fresh');
  client.advance(1000);await client.send([point(T+100)]);
  const next=await client.view();assert.equal(next.callbackOmission,null);assert.equal(next.ages.observation.status,'fresh');
});
