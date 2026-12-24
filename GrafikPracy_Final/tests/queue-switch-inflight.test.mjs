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

for(const ok of [true,false]){
  test(ok?'RISK: A2 dispatched after local switch to B':'failed A1 stops the old pass',async()=>{
    const config='3gf-location-config-v2';
    const bytes=new Map([[config,JSON.stringify({enabled:true,vehicleId:'A'})],
      ['3gf-location-device-token-v1','synthetic']]);
    let release,signal;
    const gate=new Promise(resolve=>{release=resolve;});
    const started=new Promise(resolve=>{signal=resolve;});
    const calls=[];
    const client=await boot(bytes,async p=>{
      calls.push([p.pointId,JSON.parse(bytes.get(config)).vehicleId]);
      if(calls.length===1){
        signal();
        await gate;
        if(!ok) throw Error('offline');
      }
      return {ok:true,pointId:p.pointId};
    });
    await client.add(point(1),'A');
    await client.add(point(2),'A');
    await client.add(point(3),'B');
    const sending=client.flush('synthetic','A');
    await started;
    try{
      await client.assign('B');
      assert.equal(JSON.parse(bytes.get(config)).vehicleId,'B');
      assert.deepEqual(calls,[['P1','A']]);
    } finally {release();}
    await sending;
    // The second column is local configuration at dispatch, not server attribution.
    assert.deepEqual(calls,ok?[['P1','A'],['P2','B']]:[['P1','A']]);
    const remaining=await (await boot(new Map(bytes))).items();
    const rows=remaining.map(i=>[i.payload.pointId,i.vehicleId,i.attempts]);
    const b=['P3','B',0];
    assert.deepEqual(rows,ok?[b]:[['P1','A',1],['P2','A',0],b]);
  });
}
