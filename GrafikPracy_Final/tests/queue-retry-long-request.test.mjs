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
    Date:class extends Date {static now(){return clock.valueOf();}},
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

for(const elapsed of [12000,15000,20000]){
  test('first retry deadline after '+elapsed+' ms simulated request',async()=>{
    const bytes=new Map(), attempts=[];
    let time=now;
    const client=await boot(bytes,async p=>{
      attempts.push([p.pointId,time]);
      if(attempts.length===1){
        time+=elapsed;
        throw Error('synthetic delayed failure');
      }
      return {ok:true,pointId:p.pointId};
    },{valueOf:()=>time});
    await client.add(point(1),'A');
    await client.flush('synthetic','A');
    const [head]=await client.items();
    assert.equal(head.nextAttemptAt,now+15000);
    assert.equal(head.lastErrorAt,now);
    assert.equal(head.attempts,1);
    // A new fix triggers another pass. No automatic HTTP loop is implied.
    await client.add(point(2),'A');
    await client.flush('synthetic','A');
    if(elapsed<15000){
      assert.equal(attempts.length,1);
      time=now+15000;
      await client.flush('synthetic','A');
    }
    const retry=now+Math.max(elapsed,15000);
    assert.deepEqual(attempts,[['P1',now],['P1',retry],['P2',retry]]);
    assert.deepEqual(await client.items(),[]);
  });
}
