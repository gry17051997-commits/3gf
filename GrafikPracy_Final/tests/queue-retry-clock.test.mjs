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

for(const shift of [-3600000,3600000]){
  test('wall clock shift after failed post: '+shift+' ms',async()=>{
    const bytes=new Map(), attempts=[];
    const first=await boot(bytes,async p=>{attempts.push(p.pointId);throw Error('offline');});
    await first.add(point(1),'A');
    await first.add(point(2),'A');
    await first.flush('synthetic','A');
    const before=await first.items();
    assert.equal(before[0].nextAttemptAt,now+15000);
    assert.deepEqual(attempts,['P1']);
    const accepted=[];
    const post=async p=>{
      attempts.push(p.pointId);
      accepted.push([p.pointId,p.observedAt]);
      return {ok:true,pointId:p.pointId};
    };
    // Only wall time changes. The test never sleeps and forces a flush on each boot.
    for(const delta of shift<0 ? [shift,14999,15000] : [shift]){
      const client=await boot(bytes,post,now+delta);
      await client.flush('synthetic','A');
      if(delta<15000){
        assert.deepEqual(attempts,['P1']);
        assert.deepEqual(await client.items(),before);
      }
    }
    assert.deepEqual(attempts,['P1','P1','P2']);
    assert.deepEqual(accepted,[['P1',now+1],['P2',now+2]]);
    assert.deepEqual(await (await boot(new Map(bytes))).items(),[]);
  });
}
