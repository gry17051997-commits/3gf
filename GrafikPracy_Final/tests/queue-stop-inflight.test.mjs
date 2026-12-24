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
  let stopped=false;
  const scope={
    ...await import('../locationLifecyclePolicy.js'),
    AsyncStorage:{
      async getItem(k){return bytes.get(k)??null;},
      async getAllKeys(){return [...bytes.keys()];},
      async setItem(k,v){bytes.set(k,v);afterWrite(k);},
      async removeItem(k){bytes.delete(k);}
    },
    Date:class extends Date {static now(){return clock;}},
    Platform:{OS:'android'},Location:{Accuracy:{High:1},hasStartedLocationUpdatesAsync:async()=>true,
      stopLocationUpdatesAsync:async()=>{stopped=true;}},
    TaskManager:{isTaskDefined:()=>false,defineTask:()=>{}},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps,...geo,...policy,
    ...await import('../locationQueueStorage.js?isolated='+ ++bootId),createLocationOptions
  };
  const expose='\nreturn {read:readPendingGpsQueueSegments,add:enqueuePendingGps,flush:flushPendingGpsQueue,save:saveLocation,stop:stopVehicleLocationTracking};';
  const client=new Function(...Object.keys(scope),source+expose)(...Object.values(scope));
  client.items=async()=> (await client.read()).segments.flatMap(s=>s.items);
  return {...client,stopped:()=>stopped};
}

for(const success of [true,false]){
  test(success?'RISK: STOP does not cancel the next post or late current-location write':'STOP and failed post preserve both items',async()=>{
    const config='3gf-location-config-v2', current='3gf-location-current-v2';
    const bytes=new Map([[config,JSON.stringify({enabled:true,vehicleId:'A'})],
      ['3gf-location-device-token-v1','synthetic'],[current,'{}']]);
    const calls=[];
    let signal,release;
    const started=new Promise(resolve=>{signal=resolve;});
    const gate=new Promise(resolve=>{release=resolve;});
    const client=await boot(bytes,async p=>{
      calls.push([p.pointId,JSON.parse(bytes.get(config)).enabled]);
      if(calls.length===1){
        signal();
        await gate;
        if(!success)throw Error('offline');
      }
      return {ok:true,pointId:p.pointId};
    });
    await client.add(point(1),'A');
    const coords={latitude:0,longitude:0};
    const id=policy.buildGpsPointId({...coords,observedAt:now+2});
    const saving=client.save({timestamp:now+2,coords});
    await started;
    try{
      await client.stop();
      assert.equal(client.stopped(),true);
      assert.equal(bytes.has(current),false);
      assert.deepEqual(calls,[['P1',true]]);
    }finally{release();}
    await saving;
    await client.save({timestamp:now+3,coords});
    assert.equal(JSON.parse(bytes.get(config)).enabled,false);
    assert.deepEqual(calls,success?[['P1',true],[id,false]]:[['P1',true]]);
    assert.equal(bytes.has(current),success);
    if(success)assert.equal(JSON.parse(bytes.get(current)).pointId,id);
    const reopened=await boot(new Map(bytes));
    assert.deepEqual((await reopened.items()).map(i=>i.payload.pointId),success?[]:['P1',id]);
  });
}
