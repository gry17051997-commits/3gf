import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizePendingGpsQueue as normalizeQueue,
  normalizePendingGpsQueueSegments as normalizeSegments,
  removePendingGpsQueueSegmentItem,
  updatePendingGpsQueueSegmentItem
} from '../locationQueuePolicy.js';

let runtime = 0;
const restart = () => import('../locationQueueStorage.js?restart=' + ++runtime);
const keys = {indexKey:'index', transactionKey:'journal', segmentPrefix:'seg-'};
const point = (n,vehicleId='A') => ({
  vehicleId, payload:{pointId:'p'+n, observedAt:1700000000000+n*10000, latitude:0, longitude:0}
});
const old = [{id:'00000001',items:[point(1),point(2)]},
             {id:'00000002',items:[point(3,'B')]}];
// One ACK, two outstanding points and one new sample in a single transaction.
const next = [{id:old[0].id,items:[point(2)]},
              {id:old[1].id,items:[point(3,'B'),point(4)]}];

function snapshot(segments=old,version=3) {
  return new Map([
    ['index',JSON.stringify({version,generation:1,segmentIds:segments.map(s=>s.id)})],
    ...segments.map(s=>['seg-'+s.id,JSON.stringify(s.items)])
  ]);
}

// Each key operation is atomic. Only stored bytes survive a simulated restart.
async function open(bytes, failAt=Infinity, after=false) {
  const api = await restart();
  let step = 0;
  function mutate(action) {
    const fail = ++step === failAt;
    if (fail && !after) throw new Error('ENOSPC');
    action();
    if (fail) throw new Error('INTERRUPTED');
  }
  const storage = {
    async getItem(k) { return bytes.get(k) ?? null; },
    async getAllKeys() { return [...bytes.keys()]; },
    async setItem(k,v) { mutate(()=>bytes.set(k,v)); },
    async removeItem(k) { mutate(()=>bytes.delete(k)); }
  };
  const args = {...keys,storage,normalizeQueue,normalizeSegments};
  return {
    read:()=>api.readQueueSegmentsFromIndex(args),
    write:(previousSegments,nextSegments)=>api.persistQueueSegmentsTransaction({
      ...args,previousSegments,nextSegments
    })
  };
}

const records = segments => segments.flatMap(s=>s.items.map(p=>[p.vehicleId,p.payload.pointId,p.payload.observedAt]));
async function verify(bytes,expected,generation) {
  for (let i=0;i<2;i++) {
    const state = await (await open(bytes)).read();
    assert.equal(state.generation,generation);
    assert.deepEqual(records(state.segments),records(expected));
    assert.equal(bytes.has('journal'),false);
  }
}

const operations = ['journal','stage A','stage B','index','retire A','retire B','clear journal'];
for (const [i,name] of operations.entries()) {
  for (const after of [false,true]) {
    test((after?'interrupt after ':'fail before ')+name,async()=>{
      const bytes = snapshot();
      const writer = await open(bytes,i+1,after);
      await assert.rejects(writer.write(old,next),after?/INTERRUPTED/:/ENOSPC/);
      const completed = i+Number(after);
      const partial = bytes.get('seg-00000003');
      await verify(bytes,completed>=3?next:old,completed>=3?2:1);
      if (completed===2) {
        assert.ok(partial);
        assert.equal(bytes.get('seg-00000003'),partial);
        assert.deepEqual((await (await open(bytes)).read()).orphanIds,['00000003']);
      }
    });
  }
}

for (const [i,name] of operations.slice(3).entries()) {
  test('second interruption during recovery at '+name,async()=>{
    const bytes = snapshot();
    await assert.rejects((await open(bytes,4)).write(old,next),/ENOSPC/);
    await assert.rejects((await open(bytes,i+1,true)).read(),/INTERRUPTED/);
    await verify(bytes,next,2);
  });
}

for (const raw of [null,'[']) {
  test('preserve remaining bytes with missing or malformed active segment '+String(raw),async()=>{
    const bytes = snapshot();
    if (raw===null) bytes.delete('seg-00000002');
    else bytes.set('seg-00000002',raw);
    const before = new Map(bytes);
    await assert.rejects((await open(bytes)).read(),/MISSING_SEGMENT|SEGMENT_INVALID/);
    assert.deepEqual(bytes,before);
  });
}

test('migration retry preserves 72 hours of samples across six segments',async()=>{
  const segments = Array.from({length:6},(_,s)=>({
    id:String(s+1).padStart(8,'0'),items:Array.from({length:4320},(_,i)=>point(s*4320+i))
  }));
  const bytes = snapshot(segments,2);
  const original = new Map(bytes);
  await assert.rejects((await open(bytes,1)).read(),/ENOSPC/);
  assert.deepEqual(bytes,original);
  await verify(bytes,segments,0);
  assert.equal(JSON.parse(bytes.get('index')).version,3);
});

test('retry racing a partial ACK must reload before removing a confirmed point',async()=>{
  const bytes = snapshot();
  const client = await open(bytes);
  const retry = updatePendingGpsQueueSegmentItem(old,'A','p1',{attempts:1});
  const ack = removePendingGpsQueueSegmentItem(old,'A','p1');
  const results = await Promise.allSettled([client.write(old,retry.segments),client.write(old,ack.segments)]);
  assert.equal(results[0].status,'fulfilled');
  assert.match(results[1].reason.message,/INDEX_CHANGED_DURING_WRITE/);
  const latest = (await client.read()).segments;
  assert.deepEqual(records(latest),records(old));
  assert.equal(latest[0].items[0].attempts,1);
  await client.write(latest,removePendingGpsQueueSegmentItem(latest,'A','p1').segments);
  await verify(bytes,ack.segments,3);
});

// Keep the desired safety property explicit while production changes await review.
test('an empty replacement must not retire an unacknowledged sample',
  {todo:'GPS-03 / #136: reject empty staged segments before publishing the index'},async()=>{
    const base = [old[0]];
    const bytes = snapshot(base);
    await assert.rejects((await open(bytes,3)).write(base,[{...base[0],items:[...base[0].items,point(4)]}]),/ENOSPC/);
    const journal = JSON.parse(bytes.get('journal'));
    bytes.set('seg-'+journal.stagedIds[0],'[]');
    const recovered = await (await open(bytes)).read();
    assert.ok(records(recovered.segments).some(([,id])=>id==='p2'),'pending p2 missing');
  });
