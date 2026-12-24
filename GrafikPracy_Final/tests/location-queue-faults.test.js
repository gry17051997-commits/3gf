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
async function open(bytes, failAt=Infinity, after=false, onSet=()=>{}) {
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
    async setItem(k,v) { mutate(()=>{ bytes.set(k,v); onSet(k); }); },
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

test('an empty replacement must not retire an unacknowledged sample',
  async()=>{
    const base = [old[0]];
    const bytes = snapshot(base);
    await assert.rejects((await open(bytes,3)).write(base,[{...base[0],items:[...base[0].items,point(4)]}]),/ENOSPC/);
    const journal = JSON.parse(bytes.get('journal'));
    bytes.set('seg-'+journal.stagedIds[0],'[]');
    const recovered = await (await open(bytes)).read();
    assert.ok(records(recovered.segments).some(([,id])=>id==='p2'),'pending p2 missing');
  });

for (const [label,raw] of [
  ['empty','[]'], ['malformed','['], ['missing',null],
  ['invalid entry','[{}]'], ['valid subset',JSON.stringify(normalizeQueue([point(4)]))]
]) {
  for (const published of [false,true]) {
    test(label+' second replacement '+(published?'after':'before')+' index publication',async()=>{
      const bytes = snapshot();
      await assert.rejects((await open(bytes,published?5:4)).write(old,next),/ENOSPC/);
      const key = 'seg-'+JSON.parse(bytes.get('journal')).stagedIds[1];
      if (raw===null) bytes.delete(key);
      else bytes.set(key,raw);
      const before = new Map(bytes);
      if (published) {
        for (let i=0;i<2;i++) {
          const client = await open(bytes);
          await assert.rejects(client.read(),/SEGMENT_INVALID|MISSING_SEGMENT/);
          await assert.rejects(client.write(old,next),/RECOVERY_REQUIRED/);
          assert.deepEqual(bytes,before);
        }
      } else {
        await assert.rejects((await open(bytes,1)).read(),/ENOSPC/);
        assert.deepEqual(bytes,before);
        await verify(bytes,old,1);
        before.delete('journal');
        assert.deepEqual(bytes,before);
      }
    });
  }
}

test('legacy journal without checksums cannot promote an empty segment',async()=>{
  const bytes = snapshot();
  await assert.rejects((await open(bytes,4)).write(old,next),/ENOSPC/);
  const journal = JSON.parse(bytes.get('journal'));
  delete journal.stagedChecksums;
  bytes.set('journal',JSON.stringify(journal));
  bytes.set('seg-'+journal.stagedIds[0],'[]');
  await verify(bytes,old,1);
});

test('reject an empty active segment and an empty write without modifying storage',async()=>{
  const bytes = snapshot();
  const client = await open(bytes);
  await assert.rejects(client.write(old,[{id:old[0].id,items:[]}]),/SEGMENT_EMPTY/);
  assert.deepEqual(bytes,snapshot());
  bytes.set('seg-'+old[0].id,'[]');
  const before = new Map(bytes);
  await assert.rejects(client.read(),/SEGMENT_INVALID/);
  assert.deepEqual(bytes,before);
});

test('restart after ACK replacing first segment retains later segment in order',async()=>{
  const bytes = snapshot();
  const ack = removePendingGpsQueueSegmentItem(old,'A','p1');
  await assert.rejects((await open(bytes,3)).write(old,ack.segments),/ENOSPC/);
  await verify(bytes,ack.segments,2);
});

for (const failAt of [2,3,4]) {
  test('last ACK leaves a valid empty queue after interruption at '+failAt,async()=>{
    const base = [old[1]];
    const bytes = snapshot(base);
    const ack = removePendingGpsQueueSegmentItem(base,'B','p3');
    assert.deepEqual(ack.segments,[]);
    await assert.rejects((await open(bytes,failAt)).write(base,ack.segments),/ENOSPC/);
    await verify(bytes,[],2);
    assert.deepEqual([...bytes.keys()],['index']);
  });
}

for (const trigger of ['seg-00000004','index']) {
  test('silent corruption at '+trigger+' stops live writer before cleanup',async()=>{
    const bytes = snapshot();
    const writer = await open(bytes,Infinity,false,key=>{
      if (key===trigger) bytes.set('seg-00000003','[]');
    });
    await assert.rejects(writer.write(old,next),/SEGMENT_INVALID/);
    assert.ok(bytes.has('journal'));
    for (const {id} of old) assert.equal(bytes.get('seg-'+id),snapshot().get('seg-'+id));
    assert.equal(bytes.get('seg-00000003'),'[]');
    assert.equal(JSON.parse(bytes.get('index')).generation,trigger==='index'?2:1);
  });
}

// Fixture from the actual 3a0d1f0 writer interrupted before mutation 4 or 5.
// Keep it independent of the current writer and its checksums.
function legacySnapshot(published) {
  const bytes = snapshot();
  const journal = {
    version:1,baseGeneration:1,targetGeneration:2,
    previousIds:['00000001','00000002'],nextIds:['00000003','00000004'],
    stagedIds:['00000003','00000004'],retiredIds:['00000001','00000002']
  };
  bytes.set('journal',JSON.stringify(journal));
  bytes.set('seg-00000003',JSON.stringify(normalizeQueue([point(2)])));
  bytes.set('seg-00000004',JSON.stringify(normalizeQueue([point(4)])));
  if (published) bytes.set('index',JSON.stringify({version:3,generation:2,segmentIds:journal.nextIds}));
  return bytes;
}

test('legacy valid subset before publication retains both generations across two restarts',async()=>{
  const bytes = legacySnapshot(false);
  const original = new Map(bytes);
  await assert.rejects((await open(bytes,1)).read(),/ENOSPC/);
  assert.deepEqual(bytes,original);
  original.delete('journal');
  for (let i=0;i<2;i++) {
    const state = await (await open(bytes)).read();
    assert.deepEqual(records(state.segments),records(old));
    assert.deepEqual(state.orphanIds,['00000003','00000004']);
    assert.deepEqual(bytes,original);
  }
});

test('legacy ambiguous published replacement blocks cleanup and writes on both restarts',async()=>{
  const bytes = legacySnapshot(true);
  const original = new Map(bytes);
  for (let i=0;i<2;i++) {
    const client = await open(bytes);
    await assert.rejects(client.read(),/LEGACY_REPLACEMENT_AMBIGUOUS/);
    await assert.rejects(client.write(old,next),/RECOVERY_REQUIRED/);
    assert.deepEqual(bytes,original);
  }
});

test('legacy append retaining every sample can finish after restart',async()=>{
  const bytes = legacySnapshot(false);
  bytes.set('seg-00000003',JSON.stringify(normalizeQueue(old[0].items)));
  bytes.set('seg-00000004',JSON.stringify(normalizeQueue(next[1].items)));
  await verify(bytes,[old[0],next[1]],2);
});

for (const published of [false,true]) {
  test('legacy final ACK before/after publication: '+published,async()=>{
    const bytes = snapshot([old[1]]);
    bytes.set('journal',JSON.stringify({
      version:1,baseGeneration:1,targetGeneration:2,previousIds:[old[1].id],
      nextIds:[],stagedIds:[],retiredIds:[old[1].id]
    }));
    if (published) bytes.set('index',JSON.stringify({version:3,generation:2,segmentIds:[]}));
    await verify(bytes,[],2);
    assert.deepEqual([...bytes.keys()],['index']);
  });
}

// Execute the production task registration, callback and save path. Only the
// native boundary, HTTP and storage are substituted. Each boot gets fresh JS.
import {readFileSync} from 'node:fs';
import * as policy from '../locationQueuePolicy.js';
import * as geo from '../locationGeo.js';
import {createLocationOptions} from '../locationOptions.js';
const source = readFileSync(new URL('../LocationService.js',import.meta.url),'utf8')
  .replace(/^(import .*|export \{.*)$/gm,'').replace(/^export /gm,'');
const prefix = '3gf-location-pending-queue-';
const nativeKeys = {
  indexKey:prefix+'index-v2',segmentPrefix:prefix+'segment-v2-',transactionKey:prefix+'transaction-v1'
};
const bufferKeys = bytes=>[...bytes.keys()].filter(k=>k.startsWith('3gf-location-deferred-'));
const sample = n=>({timestamp:point(n).payload.observedAt,coords:{latitude:0,longitude:0}});
async function boot(bytes,sent,vehicleId='A',fault=()=>{}) {
  let callback;
  const AsyncStorage = {
    async getItem(k){fault('read',k);return bytes.get(k)??null;},
    async getAllKeys(){return [...bytes.keys()];},
    async setItem(k,v){fault('before',k);bytes.set(k,v);fault('after',k);},
    async removeItem(k){fault('remove',k);bytes.delete(k);}
  };
  bytes.set('3gf-location-config-v2',JSON.stringify({enabled:true,vehicleId}));
  bytes.set('3gf-location-device-token-v1','synthetic');
  const scope = {
    AsyncStorage,Platform:{OS:'android'},Location:{Accuracy:{High:1}},
    TaskManager:{isTaskDefined:()=>false,defineTask:(_,fn)=>{callback=fn;}},
    API_BASE_URL:'https://synthetic.invalid',apiPostGps:async p=>{sent.push(p);return {ok:true};},
    ...geo,...policy,...await restart(),createLocationOptions
  };
  new Function(...Object.keys(scope),source)(...Object.values(scope));
  return (...locations)=>callback({data:{locations}});
}

// Published index after ACK p1, before the legacy writer retired segment 1.
function afterLegacyAck() {
  const {indexKey,segmentPrefix,transactionKey}=nativeKeys;
  return new Map([
    [indexKey,JSON.stringify({version:3,generation:2,segmentIds:['00000002']})],
    [segmentPrefix+'00000001',JSON.stringify(old[0].items)],
    [segmentPrefix+'00000002',JSON.stringify(normalizeQueue([point(2)]))],
    [transactionKey,JSON.stringify({version:1,baseGeneration:1,targetGeneration:2,
      previousIds:['00000001'],nextIds:['00000002'],stagedIds:['00000002'],retiredIds:['00000001']})]
  ]);
}

// Simulate an external decision confirming the published generation.
// The application must never make this decision for an ambiguous journal.
function resolveAck(bytes) {
  bytes.delete(nativeKeys.transactionKey);
  bytes.delete(nativeKeys.segmentPrefix+'00000001');
}

test('legacy partial ACK: callback persists across two boots and resumes in order',async()=>{
  const bytes=afterLegacyAck(), original=new Map(bytes), sent=[];
  await (await boot(bytes,sent))(sample(3));
  assert.equal(bufferKeys(bytes).length,1);
  await (await boot(bytes,sent))(sample(3),sample(4));
  for (const [k,v] of original) assert.equal(bytes.get(k),v);
  assert.deepEqual(sent,[]);
  resolveAck(bytes);
  await (await boot(bytes,sent))(sample(5));
  assert.deepEqual(sent.map(p=>p.observedAt),[2,3,4,5].map(n=>sample(n).timestamp));
  assert.equal(bufferKeys(bytes).length,0);
});

for(const phase of ['before','after']){
  test('interruption '+phase+' deferred write preserves original and previously buffered samples',async()=>{
    const bytes=afterLegacyAck(), sent=[];
    await (await boot(bytes,sent))(sample(3));
    const saved=new Map(bytes);
    const fail=(op,k)=>{
      if(op===phase && k.startsWith('3gf-location-deferred-'))throw Error('ENOSPC');
    };
    await (await boot(bytes,sent,'A',fail))(sample(4));
    for(const [k,v] of saved)if(k!=='3gf-location-diagnostics-v1')assert.equal(bytes.get(k),v);
    assert.equal(JSON.parse(bytes.get('3gf-location-diagnostics-v1')).lastSaveError,'ENOSPC');
    assert.equal(bufferKeys(bytes).length,phase==='before'?1:2);
    assert.deepEqual(sent,[]);
    resolveAck(bytes);
    await (await boot(bytes,sent))(sample(5));
    const expected=phase==='before'?[2,3,5]:[2,3,4,5];
    assert.deepEqual(sent.map(p=>p.observedAt),expected.map(n=>sample(n).timestamp));
  });
}

test('restart between promotion and buffer cleanup does not send duplicate samples',async()=>{
  const bytes=afterLegacyAck(), sent=[];
  await (await boot(bytes,sent))(sample(3));
  resolveAck(bytes);
  const fail=(op,k)=>{
    if(op==='remove' && bufferKeys(bytes).includes(k))throw Error('INTERRUPTED');
  };
  await (await boot(bytes,sent,'A',fail))(sample(4));
  assert.equal(bufferKeys(bytes).length,1);
  assert.deepEqual(sent,[]);
  await (await boot(bytes,sent))(sample(5));
  assert.equal(bufferKeys(bytes).length,0);
  assert.deepEqual(sent.map(p=>p.observedAt),[2,3,4,5].map(n=>sample(n).timestamp));
});

test('same observation on two vehicles stays isolated through deferred replay',async()=>{
  const bytes=afterLegacyAck(), sent=[];
  await (await boot(bytes,sent,'A'))(sample(3));
  await (await boot(bytes,sent,'B'))(sample(3));
  resolveAck(bytes);
  await (await boot(bytes,sent,'B'))(sample(4));
  assert.deepEqual(sent.map(p=>p.observedAt),[3,4].map(n=>sample(n).timestamp));
  assert.equal(bufferKeys(bytes).length,1);
  assert.equal(JSON.parse(bytes.get(bufferKeys(bytes)[0])).vehicleId,'A');
  await (await boot(bytes,sent,'A'))(sample(5));
  assert.deepEqual(sent.map(p=>p.observedAt),[3,4,2,3,5].map(n=>sample(n).timestamp));
  assert.equal(bufferKeys(bytes).length,0);
});

function emptyActiveSegment(published) {
  const bytes=afterLegacyAck();
  if(!published) resolveAck(bytes);
  bytes.set(nativeKeys.segmentPrefix+'00000002','[]');
  return bytes;
}

const diagnostics = bytes=>JSON.parse(bytes.get('3gf-location-diagnostics-v1'));
for (const published of [true,false]) {
  const scenario=published?'empty published replacement':'empty active segment';
  test(scenario+': preserve 60 samples across two restarts and interrupted promotion',async()=>{
    const bytes=emptyActiveSegment(published), original=new Map(bytes), sent=[];
    const samples=Array.from({length:60},(_,i)=>sample(i+3));
    for(let i=0;i<3;i++){
      const callback=await boot(bytes,sent);
      await callback(...samples.slice(i*20,i*20+20));
      for(const [key,value] of original)assert.equal(bytes.get(key),value);
      assert.deepEqual(sent,[]);
    }
    const saved=bufferKeys(bytes).map(k=>JSON.parse(bytes.get(k)));
    assert.equal(saved.length,60,diagnostics(bytes).lastSaveError);
    assert.ok(saved.every(item=>item.vehicleId==='A'));
    assert.deepEqual(saved.map(item=>item.payload.observedAt).sort((a,b)=>a-b),samples.map(s=>s.timestamp));
    assert.equal(diagnostics(bytes).lastUploadAt,undefined);
    await (await boot(bytes,sent,'B'))(sample(3));
    assert.equal(bufferKeys(bytes).length,61);
    assert.deepEqual(sent,[]);
    for(const [key,value] of original)assert.equal(bytes.get(key),value);

    // External reconciliation restores the verified segment, not an inferred ACK.
    if(published)resolveAck(bytes);
    bytes.set(nativeKeys.segmentPrefix+'00000002',JSON.stringify(normalizeQueue([point(2)])));
    let removals=0;
    const interrupt=(op,key)=>{
      if(op==='remove' && bufferKeys(bytes).includes(key) && ++removals===2)throw Error('INTERRUPTED');
    };
    await (await boot(bytes,sent,'A',interrupt))(sample(63));
    assert.equal(diagnostics(bytes).lastSaveError,'INTERRUPTED');
    assert.equal(bufferKeys(bytes).length,60);
    assert.deepEqual(sent,[]);
    // Existing HTTP policy sends at most twenty samples per pass.
    await (await boot(bytes,sent))(sample(64),sample(65),sample(66),sample(67));
    assert.deepEqual(sent.map(p=>p.observedAt),Array.from({length:66},(_,i)=>sample(i+2).timestamp));
    assert.equal(new Set(sent.map(p=>p.pointId)).size,66);
    assert.equal(bufferKeys(bytes).length,1);
    assert.equal(JSON.parse(bytes.get(bufferKeys(bytes)[0])).vehicleId,'B');
    await (await boot(bytes,sent,'B'))(sample(68));
    assert.deepEqual(sent.slice(66).map(p=>p.observedAt),[sample(3).timestamp,sample(68).timestamp]);
    assert.equal(bufferKeys(bytes).length,0);
  });

  for(const reason of ['ENOSPC','EIO']){
    test(scenario+' rejects deferred write without false success: '+reason,async()=>{
      const bytes=emptyActiveSegment(published), original=new Map(bytes), sent=[];
      const fail=(op,k)=>{
        if(op==='before' && k.startsWith('3gf-location-deferred-'))throw Error(reason);
      };
      await (await boot(bytes,sent,'A',fail))(sample(3));
      for(const [key,value] of original)assert.equal(bytes.get(key),value);
      assert.deepEqual(sent,[]);
      assert.equal(bufferKeys(bytes).length,0);
      assert.equal(diagnostics(bytes).lastSaveError,reason);
      assert.equal(diagnostics(bytes).lastDeferredGpsAt,undefined);
      assert.equal(diagnostics(bytes).lastUploadAt,undefined);
    });
  }
}

test('native read error defers the sample and only logs the category',async()=>{
  const bytes=new Map(), sent=[];
  const fail=(op,k)=>{
    if(op==='read' && k===nativeKeys.indexKey)throw Error('synthetic native failure');
  };
  await (await boot(bytes,sent,'A',fail))(sample(3));
  assert.equal(bufferKeys(bytes).length,1);
  assert.deepEqual(sent,[]);
  assert.equal(diagnostics(bytes).pendingGpsQueueReadError,'GPS_QUEUE_READ_FAILED');
  await (await boot(bytes,sent))(sample(4));
  assert.deepEqual(sent.map(p=>p.observedAt),[sample(3).timestamp,sample(4).timestamp]);
});

test('a silent dropped write cannot be reported as durable',async()=>{
  const bytes=emptyActiveSegment(true), sent=[];
  const drop=(op,k)=>{
    if(op==='after' && k.startsWith('3gf-location-deferred-'))bytes.delete(k);
  };
  await (await boot(bytes,sent,'A',drop))(sample(3));
  assert.equal(diagnostics(bytes).lastSaveError,'GPS_DEFERRED_WRITE_FAILED');
  assert.equal(diagnostics(bytes).lastDeferredGpsAt,undefined);
  assert.equal(diagnostics(bytes).lastUploadAt,undefined);
  assert.deepEqual(sent,[]);
});
