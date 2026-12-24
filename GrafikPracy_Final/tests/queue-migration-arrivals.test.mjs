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

test('blocked flat migration: incoming samples survive two restarts outside the index',async()=>{
  const legacy='3gf-location-pending-queue-v1';
  const original=JSON.stringify(Array.from({length:policy.MAX_PENDING_GPS_POINTS+1},
    (_,n)=>({vehicleId:'A',payload:point(n)})));
  const bytes=new Map([[legacy,original],
    ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']]);
  let snapshot;
  const migrating=await boot(bytes,undefined,now,key=>{
    if(!snapshot && key.startsWith('3gf-location-pending-queue-segment-v2-')){
      snapshot=new Map(bytes);
      throw Error('interrupted');
    }
  });
  await assert.rejects(migrating.read(),/interrupted/);
  const sent=[], expected=[];
  for(let i=0;i<3;i++){
    const client=await boot(snapshot,async p=>{sent.push(p.pointId);},now+10000+i);
    await assert.rejects(client.read(),/GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS/);
    if(i<2){
      const timestamp=now+10000+i, coords={latitude:0,longitude:0};
      await client.save({timestamp,coords});
      expected.push(['A',policy.buildGpsPointId({...coords,observedAt:timestamp}),timestamp]);
    }
    const buffered=[...snapshot].filter(([key])=>key.startsWith('3gf-location-deferred-v1-'))
      .map(([,raw])=>JSON.parse(raw)).map(i=>[i.vehicleId,i.payload.pointId,i.payload.observedAt]);
    assert.deepEqual(buffered,expected);
    assert.equal(snapshot.get(legacy),original);
    assert.deepEqual(sent,[]);
    snapshot=new Map(snapshot);
  }
});
