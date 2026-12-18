import test from 'node:test';
import assert from 'node:assert/strict';
import {
  persistQueueSegmentsTransaction,
  readQueueSegmentsFromIndex,
  recoverQueueSegmentsTransaction
} from '../locationQueueStorage.js';
import {
  normalizePendingGpsQueue,
  normalizePendingGpsQueueSegments
} from '../locationQueuePolicy.js';

const INDEX='queue-index';
const PREFIX='queue-segment-';
const TX='queue-transaction';

class MemoryStorage {
  constructor(entries={}) {
    this.values=new Map(Object.entries(entries));
    this.failSetKey=null;
    this.failRemoveKey=null;
  }
  async getItem(key) { return this.values.has(key)?this.values.get(key):null; }
  async setItem(key,value) {
    if(this.failSetKey===key){this.failSetKey=null;throw new Error('injected setItem failure');}
    this.values.set(key,String(value));
  }
  async removeItem(key) {
    if(this.failRemoveKey===key){this.failRemoveKey=null;throw new Error('injected removeItem failure');}
    this.values.delete(key);
  }
  async getAllKeys() { return [...this.values.keys()]; }
}

const point=(id,observedAt)=>({
  vehicleId:'TRUCK-1',
  payload:{pointId:id,observedAt,latitude:51,longitude:17},
  queuedAt:observedAt,
  attempts:0
});
const encode=value=>JSON.stringify(value);
const makeStorage=async(segments,generation=1)=>{
  const storage=new MemoryStorage();
  const ids=segments.map(segment=>segment.id);
  for(const segment of segments)await storage.setItem(PREFIX+segment.id,encode(segment.items));
  await storage.setItem(INDEX,encode({version:3,generation,segmentIds:ids}));
  return storage;
};
const persist=(storage,next,previous)=>persistQueueSegmentsTransaction({
  storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
  nextSegments:next,previousSegments:previous,
  normalizeQueue:normalizePendingGpsQueue,
  normalizeSegments:normalizePendingGpsQueueSegments
});
const read=storage=>readQueueSegmentsFromIndex({
  storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
  normalizeQueue:normalizePendingGpsQueue
});

test('queue write commits a new immutable segment generation and retires the old key',async()=>{
  const old={id:'00000001',items:[point('a',100)]};
  const storage=await makeStorage([old]);
  const committed=await persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]);
  assert.equal(committed.length,1);
  assert.notEqual(committed[0].id,old.id);
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items).map(x=>x.payload.pointId),['a','b']);
  assert.equal(await storage.getItem(PREFIX+old.id),null);
  assert.equal(await storage.getItem(TX),null);
});

test('restart after staged segment write but before index commit completes the transaction',async()=>{
  const old={id:'00000001',items:[point('a',100)]};
  const storage=await makeStorage([old]);
  storage.failSetKey=INDEX;
  await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]),/injected setItem failure/);
  const recovered=await read(storage);
  assert.equal(recovered.recovery.committed,true);
  assert.deepEqual(recovered.segments.flatMap(s=>s.items).map(x=>x.payload.pointId),['a','b']);
  assert.equal(await storage.getItem(TX),null);
});

test('restart after index commit but before old-segment cleanup never resurrects an ACKed point',async()=>{
  const acknowledged=point('acked',100);
  const pending=point('pending',200);
  const old={id:'00000001',items:[acknowledged,pending]};
  const storage=await makeStorage([old]);
  storage.failRemoveKey=PREFIX+old.id;
  await assert.rejects(()=>persist(storage,[{id:old.id,items:[pending]}],[old]),/injected removeItem failure/);
  const recovered=await read(storage);
  assert.deepEqual(recovered.segments.flatMap(s=>s.items).map(x=>x.payload.pointId),['pending']);
  assert.equal(await storage.getItem(PREFIX+old.id),null);
  assert.equal(await storage.getItem(TX),null);
  const secondRecovery=await recoverQueueSegmentsTransaction({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue
  });
  assert.equal(secondRecovery.recovered,false);
});

test('incomplete staging rolls back to the old committed index and leaves staged bytes inactive',async()=>{
  const first={id:'00000001',items:[point('a',100)]};
  const second={id:'00000002',items:[point('b',200)]};
  const storage=await makeStorage([first,second]);
  storage.failSetKey=PREFIX+'00000004';
  await assert.rejects(()=>persist(storage,[
    {id:first.id,items:[...first.items,point('a2',110)]},
    {id:second.id,items:[...second.items,point('b2',210)]}
  ],[first,second]),/injected setItem failure/);
  const state=await read(storage);
  assert.equal(state.recovery.rolledBack,true);
  assert.deepEqual(state.segments.flatMap(s=>s.items).map(x=>x.payload.pointId),['a','b']);
  assert.deepEqual(state.orphanIds,['00000003']);
});

test('legacy v2 index is authoritative and an unindexed old segment is never reactivated',async()=>{
  const active=point('still-pending',100);
  const acknowledged=point('already-acked',50);
  const storage=new MemoryStorage({
    [INDEX]:encode({version:2,segmentIds:['00000001']}),
    [PREFIX+'00000001']:encode([active]),
    [PREFIX+'00000002']:encode([acknowledged])
  });
  const state=await read(storage);
  assert.deepEqual(state.segments.flatMap(s=>s.items).map(x=>x.payload.pointId),['still-pending']);
  assert.deepEqual(state.orphanIds,['00000002']);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{version:3,generation:0,segmentIds:['00000001']});
});

test('missing index with orphan segments fails closed even if caller requests orphan tolerance',async()=>{
  const orphan=point('possibly-pending-or-acked',100);
  const storage=new MemoryStorage({[PREFIX+'00000001']:encode([orphan])});
  await assert.rejects(()=>readQueueSegmentsFromIndex({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue,allowOrphansWithoutIndex:true
  }),/GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS/);
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+'00000001')),[orphan]);
  assert.equal(await storage.getItem(INDEX),null);
});

test('missing index with orphan segment keys fails closed instead of silently emptying the queue',async()=>{
  const storage=new MemoryStorage({[PREFIX+'00000001']:encode([point('unknown',100)])});
  await assert.rejects(()=>read(storage),/GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS/);
});

test('semantically inconsistent transaction cannot activate an unrelated orphan segment',async()=>{
  const active=point('committed',100);
  const orphan=point('orphan-ack',50);
  const storage=new MemoryStorage({
    [INDEX]:encode({version:3,generation:4,segmentIds:['00000001']}),
    [PREFIX+'00000001']:encode([active]),
    [PREFIX+'00000002']:encode([orphan]),
    [TX]:encode({
      version:1,
      baseGeneration:4,
      targetGeneration:5,
      previousIds:['00000001'],
      nextIds:['00000002'],
      stagedIds:[],
      retiredIds:['00000001']
    })
  });
  await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_ORDER_MISMATCH/);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{version:3,generation:4,segmentIds:['00000001']});
  assert.equal(await storage.getItem(TX)!==null,true);
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+'00000001')).map(x=>x.payload.pointId),['committed']);
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+'00000002')).map(x=>x.payload.pointId),['orphan-ack']);
});


test('concurrent writers serialize and reject a stale snapshot without losing committed points',async()=>{
  const old={id:'00000001',items:[point('base',100)]};
  const storage=await makeStorage([old]);
  const firstNext=[{id:old.id,items:[...old.items,point('writer-a',200)]}];
  const secondNext=[{id:old.id,items:[...old.items,point('writer-b',300)]}];

  const results=await Promise.allSettled([
    persist(storage,firstNext,[old]),
    persist(storage,secondNext,[old])
  ]);

  assert.equal(results.filter(result=>result.status==='fulfilled').length,1);
  const rejected=results.find(result=>result.status==='rejected');
  assert.match(String(rejected.reason?.message||rejected.reason),/GPS_QUEUE_INDEX_CHANGED_DURING_WRITE/);

  const state=await read(storage);
  const pointIds=state.segments.flatMap(segment=>segment.items).map(item=>item.payload.pointId);
  assert.equal(state.total,2);
  assert.ok(pointIds.includes('writer-a')||pointIds.includes('writer-b'));
  assert.ok(pointIds.includes('base'));
  assert.equal(await storage.getItem(TX),null);
});


test('fresh runtime recovers a fully staged transaction after the writer process disappears',async()=>{
  const old={id:'00000001',items:[point('before-restart',100)]};
  const storage=await makeStorage([old]);
  storage.failSetKey=INDEX;
  await assert.rejects(()=>persist(storage,[{
    id:old.id,items:[...old.items,point('staged-before-restart',200)]
  }],[old]),/injected setItem failure/);

  const freshRuntime=await import('../locationQueueStorage.js?fresh-runtime-before-index-commit');
  const recovered=await freshRuntime.readQueueSegmentsFromIndex({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue
  });

  assert.equal(recovered.recovery.committed,true);
  assert.deepEqual(recovered.segments.flatMap(segment=>segment.items).map(item=>item.payload.pointId),[
    'before-restart','staged-before-restart'
  ]);
  assert.equal(await storage.getItem(TX),null);
});

test('fresh runtime never resurrects an ACKed point after commit and interrupted cleanup',async()=>{
  const acknowledged=point('acked-before-restart',100);
  const pending=point('pending-after-restart',200);
  const old={id:'00000001',items:[acknowledged,pending]};
  const storage=await makeStorage([old]);
  storage.failRemoveKey=PREFIX+old.id;
  await assert.rejects(()=>persist(storage,[{
    id:old.id,items:[pending]
  }],[old]),/injected removeItem failure/);

  const freshRuntime=await import('../locationQueueStorage.js?fresh-runtime-after-index-commit');
  const recovered=await freshRuntime.readQueueSegmentsFromIndex({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue
  });

  assert.deepEqual(recovered.segments.flatMap(segment=>segment.items).map(item=>item.payload.pointId),[
    'pending-after-restart'
  ]);
  assert.equal(await storage.getItem(PREFIX+old.id),null);
  assert.equal(await storage.getItem(TX),null);
});


test('truncated transaction journal fails closed and preserves the exact bytes for recovery',async()=>{
  const active=point('committed-before-corruption',100);
  const rawTransaction='{"version":1,"baseGeneration":1,"targetGeneration":2';
  const storage=new MemoryStorage({
    [INDEX]:encode({version:3,generation:1,segmentIds:['00000001']}),
    [PREFIX+'00000001']:encode([active]),
    [TX]:rawTransaction
  });

  await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_INVALID_JSON/);

  assert.equal(await storage.getItem(TX),rawTransaction);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{
    version:3,generation:1,segmentIds:['00000001']
  });
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+'00000001')),[active]);
});


test('fresh runtime rolls back a transaction with a corrupt staged segment and preserves its bytes',async()=>{
  const active={id:'00000001',items:[point('committed-before-corrupt-stage',100)]};
  const corruptRaw='[{"pointId":"broken","observedAt":200';
  const storage=new MemoryStorage({
    [INDEX]:encode({version:3,generation:7,segmentIds:[active.id]}),
    [PREFIX+active.id]:encode(active.items),
    [PREFIX+'00000002']:corruptRaw,
    [TX]:encode({
      version:1,
      baseGeneration:7,
      targetGeneration:8,
      previousIds:[active.id],
      nextIds:[active.id,'00000002'],
      stagedIds:['00000002'],
      retiredIds:[]
    })
  });

  const freshRuntime=await import('../locationQueueStorage.js?fresh-runtime-corrupt-staged-segment');
  const recovered=await freshRuntime.readQueueSegmentsFromIndex({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue
  });

  assert.equal(recovered.recovery.rolledBack,true);
  assert.deepEqual(recovered.segments.flatMap(segment=>segment.items).map(item=>item.payload.pointId),[
    'committed-before-corrupt-stage'
  ]);
  assert.equal(await storage.getItem(PREFIX+'00000002'),corruptRaw);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{
    version:3,generation:7,segmentIds:[active.id]
  });
  assert.equal(await storage.getItem(TX),null);
  assert.deepEqual(recovered.orphanIds,['00000002']);
});
