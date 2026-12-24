import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as policy from '../locationQueuePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';

const source = readFileSync(new URL('../LocationService.js', import.meta.url), 'utf8')
  .replace(/^(import .*|export \{.*)$/gm, '').replace(/^export /gm, '');
const sample = n => ({timestamp:1700000000000 + n*10000, coords:{latitude:0, longitude:0}});
const ids = [1,2,3].map(n => policy.buildGpsPointId({...sample(n).coords, observedAt:sample(n).timestamp}));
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
    pending:async()=> (await read()).segments.flatMap(s=>s.items.map(i=>i.payload.pointId))
  };
}

for (const lostReply of [false,true]) {
  test(lostReply ? 'response lost after mock insert' : 'disconnect before mock insert', {timeout:5000}, async t=>{
    const dir = mkdtempSync(join(tmpdir(),'gps-retry-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file = join(dir,'storage.json');
    writeFileSync(file, JSON.stringify([
      ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
      ['3gf-location-device-token-v1','synthetic']
    ]));
    const requests=[], writes=[], unique=new Set();
    let signalStart, release;
    const started=new Promise(resolve=>{signalStart=resolve;});
    const resume=new Promise(resolve=>{release=resolve;});
    async function post(p) {
      requests.push([p.pointId,p.observedAt]);
      if(requests.length===1 && !lostReply) throw Error('offline');
      if(requests.length===2){ signalStart(); await resume; }
      // Compare unconditional writes with a mock deduplicating by stable ID.
      writes.push(p.pointId);
      unique.add(p.pointId);
      if(requests.length===1) throw Error('lost response');
      return {ok:true,pointId:p.pointId};
    }
    const before=await boot(file,post,sample(1).timestamp);
    await before.send(1);
    assert.deepEqual(await before.pending(),[ids[0]]);
    const after=await boot(file,post,sample(1).timestamp+3600000);
    assert.deepEqual(await after.pending(),[ids[0]]);
    const retry=after.send(2);
    await started;
    const incoming=after.send(3);
    try {
      assert.deepEqual(await after.pending(),ids.slice(0,2));
    } finally { release(); }
    await Promise.all([retry,incoming]);
    assert.deepEqual(requests,[1,1,2,3].map(n=>[ids[n-1],sample(n).timestamp]));
    assert.deepEqual(writes,lostReply ? [ids[0],...ids] : ids);
    assert.deepEqual([...unique],ids);
    assert.deepEqual(await (await boot(file,post,sample(1).timestamp+7200000)).pending(),[]);
  });
}

// Characterization only. A second process death discards the queued JS callback.
test('RISK: incoming sample is still volatile while retry waits for HTTP', async t=>{
  const dir=mkdtempSync(join(tmpdir(),'gps-interrupt-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const file=join(dir,'storage.json'), snapshot=join(dir,'interrupted.json');
  writeFileSync(file, JSON.stringify([
    ['3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId:'A'})],
    ['3gf-location-device-token-v1','synthetic']
  ]));
  const first=await boot(file,async()=>{throw Error('offline');},sample(1).timestamp);
  await first.send(1);
  let release, signalStart;
  const started=new Promise(resolve=>{signalStart=resolve;});
  const gate=new Promise(resolve=>{release=resolve;});
  const second=await boot(file,async()=>{signalStart(); await gate; return {ok:true};},sample(1).timestamp+3600000);
  const retry=second.send(2);
  await started;
  const incoming=second.send(3);
  try {
    await new Promise(resolve=>setImmediate(resolve));
    copyFileSync(file,snapshot);
  } finally { release(); }
  await Promise.all([retry,incoming]);
  const restarted=await boot(snapshot,async()=>{throw Error('offline');},sample(1).timestamp+7200000);
  assert.deepEqual(await restarted.pending(),ids.slice(0,2));
  assert.deepEqual(await second.pending(),[]);
});
