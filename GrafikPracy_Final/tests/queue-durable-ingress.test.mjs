import test from 'node:test';
import assert from 'node:assert/strict';
import * as policy from '../locationQueuePolicy.js';

// Prototype only: one writer serializes storage mutations, never the network.
async function open(bytes, name) {
  const db = await import('../locationQueueStorage.js?boot='+name);
  const args = {
    storage:{
      async getItem(k){return bytes.get(k) ?? null;},
      async setItem(k,v){bytes.set(k,v);},
      async removeItem(k){bytes.delete(k);},
      async getAllKeys(){return [...bytes.keys()];}
    },
    indexKey:'index', transactionKey:'journal', segmentPrefix:'seg-',
    normalizeQueue:policy.normalizePendingGpsQueue,
    normalizeSegments:policy.normalizePendingGpsQueueSegments
  };
  const read = async()=> (await db.readQueueSegmentsFromIndex(args)).segments;
  let tail = Promise.resolve();
  function change(edit) {
    const run = tail.then(async()=>{
      const previousSegments = await read();
      const nextSegments = edit(previousSegments);
      await db.persistQueueSegmentsTransaction({...args,previousSegments,nextSegments});
    });
    tail = run.catch(()=>{});
    return run;
  }
  return {
    ids:async()=> (await read()).flatMap(s=>s.items.map(i=>i.payload.pointId)),
    add:n=>change(s=>policy.appendPendingGpsQueueSegment(s,{
      vehicleId:'A',payload:{pointId:'P'+n,observedAt:1700000000000+n,latitude:0,longitude:0}
    }).segments),
    async sendFirst(post) {
      const {vehicleId,payload} = (await read())[0].items[0];
      await post(payload);
      // Re-read under the writer lock instead of committing the pre-HTTP snapshot.
      await change(s=>policy.removePendingGpsQueueSegmentItem(s,vehicleId,payload.pointId).segments);
    }
  };
}

test('prototype: durable ingress during HTTP and late P1 completion',async()=>{
  const bytes = new Map();
  const client = await open(bytes,'live');
  await client.add(1);
  let release, signal;
  const started = new Promise(resolve=>{signal=resolve;});
  const response = new Promise(resolve=>{release=resolve;});
  const pending = client.sendFirst(p=>{signal(p.pointId);return response;});
  assert.equal(await started,'P1');
  await Promise.all([client.add(2),client.add(3)]);
  const all = ['P1','P2','P3'];
  assert.deepEqual(await client.ids(),all);
  // Independent crash snapshot. The live path receives the delayed response.
  assert.deepEqual(await (await open(new Map(bytes),'crash')).ids(),all);
  release();
  await pending;
  assert.deepEqual(await (await open(new Map(bytes),'after')).ids(),['P2','P3']);
});
