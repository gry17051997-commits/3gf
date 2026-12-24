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
async function boot(bytes,apiPostGps,clock=now,afterWrite=()=>{}){
  const scope={
    AsyncStorage:{
      async getItem(k){return bytes.get(k)??null;},
      async getAllKeys(){return [...bytes.keys()];},
      async setItem(k,v){bytes.set(k,v);afterWrite(k);},
      async removeItem(k){bytes.delete(k);}
    },
    Date:class extends Date {static now(){return clock;}},
    Platform:{OS:'android'},Location:{Accuracy:{High:1}},
    TaskManager:{isTaskDefined:()=>false,defineTask:()=>{}},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps,...geo,...policy,
    ...await import('../locationQueueStorage.js?isolated='+ ++bootId),createLocationOptions
  };
  const expose='\nreturn {read:readPendingGpsQueueSegments,add:enqueuePendingGps,flush:flushPendingGpsQueue,save:saveLocation};';
  const client=new Function(...Object.keys(scope),source+expose)(...Object.values(scope));
  client.items=async()=> (await client.read()).segments.flatMap(s=>s.items);
  return client;
}

function delayed(){
  let signal,fail;
  const started=new Promise(resolve=>{signal=resolve;});
  const response=new Promise((_,reject)=>{fail=()=>reject(Error('HTTP 503'));});
  return {started,fail,post:p=>{signal(p.pointId);return response;}};
}
const rows=items=>items.map(i=>[i.payload.pointId,i.attempts,i.nextAttemptAt]);
const initial=['P1','P2','P3'].map(id=>[id,0,0]);

test('Q01 unchanged: rejection keeps the three records but schedules no retry',async()=>{
  const text=readFileSync(new URL('./queue-durable-ingress.test.mjs',import.meta.url),'utf8');
  const open=new Function('policy',text.slice(text.indexOf('async function open('),text.indexOf("test('prototype:"))+'\nreturn open;')(policy);
  const bytes=new Map(), gate=delayed();
  const model=await open(bytes,'late');
  await model.add(1);
  const sending=model.sendFirst(gate.post);
  assert.equal(await gate.started,'P1');
  await Promise.all([model.add(2),model.add(3)]);
  const snapshot=new Map(bytes);
  gate.fail();
  await assert.rejects(sending,/503/);
  assert.deepEqual(bytes,snapshot);
  assert.deepEqual(await (await open(new Map(bytes),'late-restart')).ids(),initial.map(r=>r[0]));
  const stored=[...bytes].filter(([k])=>k.startsWith('seg-')).flatMap(([,v])=>JSON.parse(v));
  assert.deepEqual(rows(stored),initial);
});

test('direct concurrent enqueue: late failure versus newer persisted generation',async()=>{
  const bytes=new Map(), gate=delayed();
  const client=await boot(bytes,gate.post);
  await client.add(point(1),'A');
  const sending=client.flush('synthetic','A');
  assert.equal(await gate.started,'P1');
  // Force concurrency explicitly. Normal saveLocation serializes these operations.
  for(const n of [2,3]) await client.add(point(n),'A');
  assert.deepEqual(rows(await (await boot(new Map(bytes))).items()),initial);
  gate.fail();
  await assert.rejects(sending,/INDEX_CHANGED_DURING_WRITE/);
  assert.deepEqual(rows(await (await boot(new Map(bytes))).items()),initial);
});

test('serialized save: two waiting samples are volatile until rejection',async()=>{
  const bytes=new Map([['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']]);
  const gate=delayed(), client=await boot(bytes,gate.post);
  const save=n=>client.save({timestamp:now+n,coords:{latitude:0,longitude:0}});
  const id=n=>policy.buildGpsPointId({...point(n),pointId:null});
  const first=save(1);
  assert.equal(await gate.started,id(1));
  const pending=[first,save(2),save(3)];
  await new Promise(resolve=>setImmediate(resolve));
  const snapshot=new Map(bytes);
  gate.fail();
  await Promise.all(pending);
  assert.deepEqual(rows(await (await boot(snapshot)).items()),[[id(1),0,0]]);
  assert.deepEqual(rows(await (await boot(new Map(bytes))).items()),
    [[id(1),1,now+15000],[id(2),0,0],[id(3),0,0]]);
});
