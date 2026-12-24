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
async function boot(bytes,apiPostGps,clock=now,onWrite=()=>{}){
  const scope={
    AsyncStorage:{
      async getItem(k){return bytes.get(k)??null;},
      async getAllKeys(){return [...bytes.keys()];},
      async setItem(k,v){onWrite(k,'before');bytes.set(k,v);onWrite(k,'after');},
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

const prefix='3gf-location-pending-queue-';
const input=Array.from({length:policy.MAX_PENDING_GPS_POINTS+1},(_,n)=>({
  vehicleId:n%2?'A':'B',payload:point(n)
}));
const project=items=>items.map(i=>[i.vehicleId,i.payload.pointId,i.payload.observedAt]);
const expected=project(input);

for(const stage of ['first segment','second segment','index']){
  for(const edge of ['before','after']){
    const blocked=(stage==='first segment' && edge==='after') ||
      (stage==='second segment' && edge==='before');
    test((blocked?'RISK: blocked migration ':'')+'flat v1 migration: process loss '+edge+' '+stage+' and two restarts',async()=>{
      const bytes=new Map([[prefix+'v1',JSON.stringify(input)]]);
      let segments=0, crash;
      const client=await boot(bytes,undefined,now,(key,when)=>{
        if(when!==edge || crash) return;
        if(key.startsWith(prefix+'segment-v2-')) segments++;
        const target=stage==='index' ? key===prefix+'index-v2' :
          key.startsWith(prefix+'segment-v2-') && segments===(stage==='first segment'?1:2);
        // Freeze at the boundary, excluding any cleanup by the interrupted runtime.
        if(target){crash=new Map(bytes); throw Error('interrupted');}
      });
      await assert.rejects(client.read());
      assert.ok(crash);
      assert.equal(crash.has(prefix+'index-v2'),stage==='index' && edge==='after');
      for(let restart=1;restart<=2;restart++){
        const reopened=await boot(crash);
        if(blocked){
          // Characterization, not recovery: source data survives but remains inaccessible.
          await assert.rejects(reopened.items(),/GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS/);
          assert.equal(crash.get(prefix+'v1'),JSON.stringify(input));
          assert.deepEqual(project(JSON.parse(crash.get(prefix+'v1'))),expected);
          continue;
        }
        const items=await reopened.items();
        assert.equal(items.length,input.length);
        assert.equal(new Set(items.map(i=>i.payload.pointId)).size,input.length);
        assert.deepEqual(project(items),expected);
        assert.equal(crash.has(prefix+'v1'),false);
      }
    });
  }
}
