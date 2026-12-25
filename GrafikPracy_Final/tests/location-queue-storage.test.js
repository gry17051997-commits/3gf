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

test('incomplete staging preserves old committed index and journal, leaving staged bytes inactive',async()=>{
  const first={id:'00000001',items:[point('a',100)]};
  const second={id:'00000002',items:[point('b',200)]};
  const storage=await makeStorage([first,second]);
  storage.failSetKey=PREFIX+'00000004';
  await assert.rejects(()=>persist(storage,[
    {id:first.id,items:[...first.items,point('a2',110)]},
    {id:second.id,items:[...second.items,point('b2',210)]}
  ],[first,second]),/injected setItem failure/);
  const tx=await storage.getItem(TX);
  await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_SEGMENT_MISSING/);
  assert.equal(await storage.getItem(TX),tx);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)).segmentIds,[first.id,second.id]);
  assert.notEqual(await storage.getItem(PREFIX+'00000003'),null);
  assert.notEqual(await storage.getItem(PREFIX+first.id),null);
  assert.notEqual(await storage.getItem(PREFIX+second.id),null);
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


test('fresh runtime rejects unverifiable legacy journal and preserves all bytes',async()=>{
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
  const rawTransaction=await storage.getItem(TX);
  await assert.rejects(()=>freshRuntime.readQueueSegmentsFromIndex({
    storage,indexKey:INDEX,segmentPrefix:PREFIX,transactionKey:TX,
    normalizeQueue:normalizePendingGpsQueue
  }),/GPS_QUEUE_TRANSACTION_INTEGRITY_MISSING/);
  assert.equal(await storage.getItem(PREFIX+'00000002'),corruptRaw);
  assert.deepEqual(JSON.parse(await storage.getItem(INDEX)),{
    version:3,generation:7,segmentIds:[active.id]
  });
  assert.equal(await storage.getItem(TX),rawTransaction);
  assert.deepEqual(JSON.parse(await storage.getItem(PREFIX+active.id)),active.items);
});


test('P0: truncated syntactically valid next segment before commit must retain previous bytes and journal',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failSetKey=INDEX;
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=JSON.parse(await storage.getItem(TX));
 await storage.setItem(PREFIX+tx.stagedIds[0],encode([point('b',200)]));
 await assert.rejects(()=>read(storage),/GPS_QUEUE/);
 assert.notEqual(await storage.getItem(TX),null); assert.notEqual(await storage.getItem(PREFIX+old.id),null);
 assert.deepEqual(JSON.parse(await storage.getItem(INDEX)).segmentIds,[old.id]);
});
test('P0: missing new segment after committed index must retain previous bytes and journal',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failRemoveKey=PREFIX+old.id;
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=JSON.parse(await storage.getItem(TX));
 await storage.removeItem(PREFIX+tx.stagedIds[0]);
 await assert.rejects(()=>read(storage),/GPS_QUEUE/);
 assert.notEqual(await storage.getItem(TX),null); assert.notEqual(await storage.getItem(PREFIX+old.id),null);
});
test('P0: valid-looking wrong bytes substituted after index commit must retain old bytes and journal',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failRemoveKey=PREFIX+old.id;
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=JSON.parse(await storage.getItem(TX));
 await storage.setItem(PREFIX+tx.stagedIds[0],encode([point('x',300),point('y',400)]));
 await assert.rejects(()=>read(storage),/GPS_QUEUE/);
 assert.notEqual(await storage.getItem(TX),null); assert.notEqual(await storage.getItem(PREFIX+old.id),null);
});

test('P0: verification detects storage silently truncating staged bytes before index commit',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]);
 const write=storage.setItem.bind(storage);
 storage.setItem=async(k,v)=>write(k,k===PREFIX+'00000002'?encode([point('b',200)]):v);
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]),/GPS_QUEUE_TRANSACTION_SEGMENT_INTEGRITY/);
 assert.equal(JSON.parse(await storage.getItem(INDEX)).generation,1);
 assert.notEqual(await storage.getItem(TX),null); assert.notEqual(await storage.getItem(PREFIX+old.id),null);
});
test('P0: retained segment substitution also blocks recovery and preserves old bytes',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const retained={id:'00000002',items:[point('b',200)]};
 const storage=await makeStorage([retained,old]); storage.failSetKey=INDEX;
 await assert.rejects(()=>persist(storage,[retained,{id:old.id,items:[...old.items,point('c',300)]}],[retained,old]));
 const tx=JSON.parse(await storage.getItem(TX));
 assert.equal(tx.integrity.length,2);
 await storage.setItem(PREFIX+retained.id,encode([point('x',100)]));
 await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_SEGMENT_INTEGRITY/);
 assert.notEqual(await storage.getItem(TX),null); assert.notEqual(await storage.getItem(PREFIX+old.id),null);
});
test('P0: committed legacy journal cannot delete old data or silently accept new generation',async()=>{
 const storage=new MemoryStorage({
 [INDEX]:encode({version:3,generation:2,segmentIds:['00000002']}),
 [PREFIX+'00000001']:encode([point('a',100)]),
 [PREFIX+'00000002']:encode([point('b',200)]),
 [TX]:encode({version:1,baseGeneration:1,targetGeneration:2,previousIds:['00000001'],nextIds:['00000002'],stagedIds:['00000002'],retiredIds:['00000001']})
 });
 const tx=await storage.getItem(TX);
 await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_INTEGRITY_MISSING/);
 assert.equal(await storage.getItem(TX),tx);
 assert.notEqual(await storage.getItem(PREFIX+'00000001'),null);
});

test('one-shot interruption before any staged write archives exact journal and accepts later points',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failSetKey=PREFIX+'00000002';
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=await storage.getItem(TX);
 const recovered=await read(storage);
 assert.equal(recovered.recovery.archivedUnwritten,true);
 assert.equal(await storage.getItem(TX),null);
 const archive=(await storage.getAllKeys()).find(key=>key.startsWith(TX+'-unwritten-'));
 assert.equal(await storage.getItem(archive),tx);
 assert.deepEqual(recovered.segments.flatMap(s=>s.items).map(p=>p.payload.pointId),['a']);
 await persist(storage,[{id:old.id,items:[...old.items,point('c',300)]}],[old]);
 assert.deepEqual((await read(storage)).segments.flatMap(s=>s.items).map(p=>p.payload.pointId),['a','c']);
 assert.equal(await storage.getItem(archive),tx);
});
test('unwritten transaction with changed previous bytes stays blocked; no archive or cleanup',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failSetKey=PREFIX+'00000002';
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=await storage.getItem(TX);
 await storage.setItem(PREFIX+old.id,encode([point('z',100)]));
 await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_SEGMENT_INTEGRITY/);
 assert.equal(await storage.getItem(TX),tx);
 assert.equal((await storage.getAllKeys()).some(key=>key.startsWith(TX+'-unwritten-')),false);
});
test('unwritten intent must remain active if archived journal write is not verified',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]); storage.failSetKey=PREFIX+'00000002';
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]));
 const tx=await storage.getItem(TX);
 const original=storage.setItem.bind(storage);
 storage.setItem=async(k,v)=>original(k,k.startsWith(TX+'-unwritten-')?'truncated':v);
 await assert.rejects(()=>read(storage),/GPS_QUEUE_TRANSACTION_ARCHIVE_UNVERIFIED/);
 assert.equal(await storage.getItem(TX),tx);
 assert.notEqual(await storage.getItem(PREFIX+old.id),null);
});

for(const path of ['persist','recover'])for(const fault of ['drop','corrupt']){
 test('P0: '+path+' silently '+fault+' index write retains previous bytes and journal',async()=>{
  const old={id:'00000001',items:[point('a',100)]};
  const next=[{id:old.id,items:[...old.items,point('b',200)]}];
  const storage=await makeStorage([old]);
  const oldRaw=await storage.getItem(PREFIX+old.id);
  let journalBefore;
  if(path==='recover'){
   storage.failSetKey=INDEX;
   await assert.rejects(()=>persist(storage,next,[old]),/injected setItem failure/);
   journalBefore=await storage.getItem(TX);
  }
  const write=storage.setItem.bind(storage);
  storage.setItem=async(k,v)=>{
   if(k===INDEX){
    if(fault==='drop')return;
    if(fault==='corrupt')return write(k,encode({version:3,generation:2,segmentIds:[]}));
   }
   return write(k,v);
  };
  const result=await Promise.allSettled([path==='persist'?persist(storage,next,[old]):read(storage)]);
  assert.equal(await storage.getItem(PREFIX+old.id),oldRaw);
  const journal=await storage.getItem(TX);
  assert.notEqual(journal,null);
  if(journalBefore!==undefined)assert.equal(journal,journalBefore);
  assert.equal(result[0].status,'rejected');
  const stagedId=JSON.parse(journal).stagedIds[0];
  assert.notEqual(await storage.getItem(PREFIX+stagedId),null);
  storage.setItem=write;
  if(fault==='drop'){
   assert.deepEqual((await read(storage)).segments.flatMap(s=>s.items).map(p=>p.payload.pointId),['a','b']);
   assert.equal(await storage.getItem(TX),null);
  }else{
   await assert.rejects(()=>read(storage),/GPS_QUEUE/);
   assert.equal(await storage.getItem(PREFIX+old.id),oldRaw);
   assert.equal(await storage.getItem(TX),journal);
  }
 });
}
for(const fault of ['drop','corrupt']){
 test('P0: silently '+fault+' journal write must not stage or activate a new segment',async()=>{
  const old={id:'00000001',items:[point('a',100)]};
  const storage=await makeStorage([old]);const oldRaw=await storage.getItem(PREFIX+old.id);
  const oldIndex=await storage.getItem(INDEX);const write=storage.setItem.bind(storage);
  storage.setItem=async(k,v)=>{
   if(k===TX){if(fault==='drop')return;return write(k,'{}');}
   return write(k,v);
  };
  const result=await Promise.allSettled([persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old])]);
  assert.equal(await storage.getItem(PREFIX+old.id),oldRaw);
  assert.equal(await storage.getItem(INDEX),oldIndex);
  assert.equal(await storage.getItem(PREFIX+'00000002'),null);
  assert.equal(result[0].status,'rejected');
  storage.setItem=write;
  if(fault==='drop')assert.deepEqual((await read(storage)).segments.flatMap(s=>s.items).map(p=>p.payload.pointId),['a']);
  else await assert.rejects(()=>read(storage),/GPS_QUEUE/);
 });
}
test('P0: committed index changed during verification does not permit cleanup',async()=>{
 const old={id:'00000001',items:[point('a',100)]};
 const storage=await makeStorage([old]);const oldRaw=await storage.getItem(PREFIX+old.id);
 storage.failRemoveKey=PREFIX+old.id;
 await assert.rejects(()=>persist(storage,[{id:old.id,items:[...old.items,point('b',200)]}],[old]),/injected removeItem failure/);
 const journal=await storage.getItem(TX);const stagedId=JSON.parse(journal).stagedIds[0];
 const get=storage.getItem.bind(storage),write=storage.setItem.bind(storage);
 storage.getItem=async(k)=>{const raw=await get(k);if(k===PREFIX+stagedId)await write(INDEX,encode({version:3,generation:2,segmentIds:[]}));return raw;};
 await assert.rejects(()=>read(storage),/GPS_QUEUE/);
 assert.equal(await storage.getItem(PREFIX+old.id),oldRaw);
 assert.equal(await storage.getItem(TX),journal);
});
