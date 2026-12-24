import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as policy from '../locationQueuePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';

const source = readFileSync(new URL('../LocationService.js', import.meta.url), 'utf8')
  .replace(/^(import .*|export \{.*)$/gm, '').replace(/^export /gm, '');
const sample = n => ({timestamp:1700000000000 + n*10000, coords:{latitude:0, longitude:0}});
const ids = [1,2,3,4,5,6].map(n => policy.buildGpsPointId({...sample(n).coords, observedAt:sample(n).timestamp}));
let bootId = 0;

// Restart JS with only the storage file surviving on the client.
async function boot(file, apiPostGps, now) {
  const bytes = new Map(JSON.parse(readFileSync(file, 'utf8')));
  const persist = () => writeFileSync(file, JSON.stringify([...bytes]));
  let task;
  const scope = {
    AsyncStorage:{
      async getItem(k){ return bytes.get(k) ?? null; },
      async getAllKeys(){ return [...bytes.keys()]; },
      async setItem(k,v){ bytes.set(k,v); persist(); },
      async removeItem(k){ bytes.delete(k); persist(); }
    },
    Date:class extends Date { static now(){ return now; } },
    Platform:{OS:'android'}, Location:{Accuracy:{High:1}},
    TaskManager:{isTaskDefined:()=>false, defineTask:(_,fn)=>{task=fn;}},
    API_BASE_URL:'https://synthetic.invalid', apiPostGps, ...geo, ...policy,
    ...await import('../locationQueueStorage.js?network='+ ++bootId), createLocationOptions
  };
  const read = new Function(...Object.keys(scope), source+'\nreturn readPendingGpsQueueSegments;')(...Object.values(scope));
  return {
    send:n=>task({data:{locations:[sample(n)]}}),
    pending:async()=> (await read()).segments.flatMap(s=>s.items.map(i=>[i.payload.pointId,i.payload.observedAt]))
  };
}

test('two outages with fresh JS between failures, partial success and final drain',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gps-cycles-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json');
  writeFileSync(file, JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  const attempts=[], inserts=[];
  const point=n=>[ids[n-1],sample(n).timestamp];
  // Faults at the apiPostGps boundary, before the simulated insert.
  const outcomes=['offline','timeout',503,'ok','ok','offline',503,'ok','ok','ok','ok'];
  async function post(p) {
    const row=[p.pointId,p.observedAt];
    const outcome=outcomes[attempts.length];
    attempts.push(row);
    if(outcome!== 'ok') throw Object.assign(new Error(String(outcome)),{status:outcome});
    inserts.push(row);
    return {ok:true,pointId:p.pointId};
  }
  const backlog=[[1],[1,2],[1,2,3],[3,4],[3,4,5],[]];
  const expectedAttempts=[[1],[1],[1],[1,2,3],[3],[3,4,5,6]];
  for(let i=0;i<backlog.length;i++){
    const client=await boot(file,post,sample(1).timestamp+i*3600000);
    assert.deepEqual(await client.pending(),(backlog[i-1]??[]).map(point));
    await client.send(i+1);
    assert.deepEqual(await client.pending(),backlog[i].map(point));
    assert.deepEqual(attempts,expectedAttempts.slice(0,i+1).flat().map(point));
    assert.deepEqual(inserts,ids.slice(0,i+1-backlog[i].length).map((_,k)=>point(k+1)));
  }
  const final=await boot(file,post,sample(1).timestamp+6*3600000);
  assert.deepEqual(await final.pending(),[]);
});
