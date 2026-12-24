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
  const expose='\nreturn {read:readPendingGpsQueueSegments,add:enqueuePendingGps,flush:flushPendingGpsQueue,assign:saveVehicleLocationAssignment,save:saveLocation};';
  const client=new Function(...Object.keys(scope),source+expose)(...Object.values(scope));
  client.items=async()=> (await client.read()).segments.flatMap(s=>s.items);
  return client;
}

test('offline A to B across restarts: equal IDs remain scoped to their vehicle',async()=>{
  const bytes=new Map([['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']]);
  const sample=n=>({timestamp:now+n,coords:{latitude:0,longitude:0}});
  const id=n=>policy.buildGpsPointId({...sample(n).coords,observedAt:now+n});
  const stored=async()=> (await (await boot(new Map(bytes))).items())
    .map(i=>[i.vehicleId,i.payload.pointId,i.payload.observedAt]);
  const row=(v,n)=>[v,id(n),now+n];
  const a=[row('A',1),row('A',2)];
  const offline=async()=>{throw Error('offline');};
  const first=await boot(bytes,offline);
  await first.save(sample(1));
  await first.save(sample(2));
  assert.deepEqual(await stored(),a);
  await first.assign('B');
  const second=await boot(bytes,offline,now+60000);
  assert.deepEqual(await stored(),a);
  await second.save(sample(2)); // intentional same ID as the last A sample
  await second.save(sample(3));
  const b=[row('B',2),row('B',3)];
  assert.deepEqual(await stored(),[...a,...b]);

  const sent=[];
  const online=async p=>{sent.push(p.pointId);return {ok:true,pointId:p.pointId};};
  const third=await boot(bytes,online,now+120000);
  await third.save(sample(4));
  assert.deepEqual(sent,[id(2),id(3),id(4)]);
  assert.deepEqual(await stored(),a);

  // Now reverse the order of confirmations with an equal ID still pending on B.
  const fourth=await boot(bytes,offline,now+180000);
  await fourth.save(sample(1));
  assert.deepEqual(await stored(),[row('A',1),row('B',1),row('A',2)]);
  await fourth.assign('A');
  sent.length=0;
  const fifth=await boot(bytes,online,now+240000);
  await fifth.save(sample(5));
  assert.deepEqual(sent,[id(1),id(2),id(5)]);
  assert.deepEqual(await stored(),[row('B',1)]);
});
