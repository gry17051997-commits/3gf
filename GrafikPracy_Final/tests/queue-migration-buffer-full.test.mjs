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
  let task;
  const scope={
    AsyncStorage:{
      async getItem(k){return bytes.get(k)??null;},
      async getAllKeys(){return [...bytes.keys()];},
      async setItem(k,v){bytes.set(k,v);afterWrite(k);},
      async removeItem(k){bytes.delete(k);}
    },
    Date:class extends Date {static now(){return clock;}},
    Platform:{OS:'android'},Location:{Accuracy:{High:1}},
    TaskManager:{isTaskDefined:()=>false,defineTask:(_,fn)=>{task=fn;}},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps,...geo,...policy,
    ...await import('../locationQueueStorage.js?isolated='+ ++bootId),createLocationOptions
  };
  const expose='\nreturn {read:readPendingGpsQueueSegments,add:enqueuePendingGps,flush:flushPendingGpsQueue,save:saveLocation};';
  const client=new Function(...Object.keys(scope),source+expose)(...Object.values(scope));
  client.items=async()=> (await client.read()).segments.flatMap(s=>s.items);
  return {...client,task};
}

for(const full of [false,true]){
  test('migration blocked, ENOSPC on '+(full?'all writes':'buffer only'),async()=>{
    const legacy='3gf-location-pending-queue-v1';
    const diag='3gf-location-diagnostics-v1';
    const prefix='3gf-location-deferred-v1-';
    const original=JSON.stringify(Array.from({length:5001},(_,n)=>({vehicleId:'A',payload:point(n)})));
    let snapshot;
    // Snapshot the first staged segment before the index exists.
    const bytes=new Map([[legacy,original],['3gf-location-device-token-v1','synthetic'],
      ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})]]);
    const first=await boot(bytes,undefined,now,k=>{
      if(!snapshot && k.startsWith('3gf-location-pending-queue-segment-v2-')){
        snapshot=new Map(bytes);
        throw Error('interrupted');
      }
    });
    await assert.rejects(first.read(),/interrupted/);
    const sent=[];
    const post=async p=>sent.push(p.pointId);
    const fix=n=>({data:{locations:[{timestamp:now+10000+n,coords:{latitude:0,longitude:0}}]}});
    await (await boot(snapshot,post)).task(fix(1));
    const buffered=map=>[...map].filter(([k])=>k.startsWith(prefix));
    const saved=buffered(snapshot);
    assert.equal(saved.length,1);
    let rejected=0;
    const storage=new Map(snapshot);
    storage.set=(k,v)=>{
      if(full||k.startsWith(prefix)){
        if(k.startsWith(prefix)) rejected++;
        throw Error('ENOSPC');
      }
      return Map.prototype.set.call(storage,k,v);
    };
    await (await boot(storage,post,now+20000)).task(fix(2));
    assert.equal(rejected,1);
    const reopened=new Map(storage);
    assert.deepEqual(buffered(reopened),saved);
    assert.equal(reopened.get(legacy),original);
    const error=JSON.parse(reopened.get(diag)).lastSaveError;
    if(full) assert.equal(reopened.get(diag),snapshot.get(diag));
    else assert.equal(error,'ENOSPC');
    await (await boot(reopened,post,now+30000)).task(fix(3));
    assert.deepEqual(buffered(reopened).map(([,v])=>JSON.parse(v).payload.observedAt),
      [now+10001,now+10003]);
    assert.deepEqual(sent,[]);
  });
}
