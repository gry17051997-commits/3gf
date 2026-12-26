const parseQueueIndex = raw => {
  if (raw === null) return {exists:false,version:3,generation:0,segmentIds:[]};
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error('GPS_QUEUE_INDEX_INVALID_JSON'); }
  if (!value || ![2,3].includes(value.version) || !Array.isArray(value.segmentIds) ||
      value.segmentIds.some(id => typeof id !== 'string' || !id) ||
      new Set(value.segmentIds).size !== value.segmentIds.length) {
    throw new Error('GPS_QUEUE_INDEX_INVALID');
  }
  const generation = value.version === 3 ? Number(value.generation) : 0;
  if (!Number.isSafeInteger(generation) || generation < 0) throw new Error('GPS_QUEUE_INDEX_GENERATION_INVALID');
  return {exists:true,version:value.version,generation,segmentIds:value.segmentIds};
};

const sameIds = (a,b) => Array.isArray(a) && Array.isArray(b) &&
  a.length === b.length && a.every((id,index) => id === b[index]);

const isUniqueIdList = ids => Array.isArray(ids) &&
  ids.every(id => typeof id === 'string' && id.length > 0) &&
  new Set(ids).size === ids.length;

function validateQueueTransaction(transaction,current) {
  const {baseGeneration,targetGeneration,previousIds,nextIds,stagedIds,retiredIds} = transaction;
  if (!Number.isSafeInteger(baseGeneration) || baseGeneration < 0 ||
      !Number.isSafeInteger(targetGeneration) || targetGeneration !== baseGeneration + 1 ||
      !isUniqueIdList(previousIds) || !isUniqueIdList(nextIds) ||
      !isUniqueIdList(stagedIds) || !isUniqueIdList(retiredIds)) {
    throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  }
  if (!sameIds(current.segmentIds,previousIds) &&
      !(current.exists && current.generation === targetGeneration && sameIds(current.segmentIds,nextIds))) {
    throw new Error('GPS_QUEUE_TRANSACTION_INDEX_MISMATCH');
  }
  const previous = new Set(previousIds);
  const next = new Set(nextIds);
  const staged = new Set(stagedIds);
  const retired = new Set(retiredIds);
  if (stagedIds.some(id => previous.has(id) || !next.has(id)) ||
      retiredIds.some(id => !previous.has(id) || next.has(id))) {
    throw new Error('GPS_QUEUE_TRANSACTION_SET_MISMATCH');
  }
  const expectedNext = previousIds.filter(id => !retired.has(id)).concat(stagedIds);
  if (!sameIds(expectedNext,nextIds)) {
    throw new Error('GPS_QUEUE_TRANSACTION_ORDER_MISMATCH');
  }
}

const segmentKey = (prefix,id) => prefix + id;

// Compact deterministic integrity check over exact stored bytes (UTF-16 code
// units). This protects against accidental truncation/substitution, not a
// malicious writer with access to both storage and journal.
function segmentIntegrity(raw) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i=0;i<raw.length;i++) {
    const c=raw.charCodeAt(i);
    a=Math.imul(a ^ c,0x01000193);
    b=Math.imul(b ^ c,0x85ebca6b);
    b ^= b >>> 13;
  }
  return {length:raw.length, checksum:(a>>>0).toString(16).padStart(8,'0') +
    (b>>>0).toString(16).padStart(8,'0')};
}

function validateProofs(proofs,ids) {
  if (!Array.isArray(proofs) || !sameIds(proofs.map(p=>p?.id),ids)) {
    throw new Error('GPS_QUEUE_TRANSACTION_INTEGRITY_MISSING');
  }
  for (const proof of proofs) {
    if (!Number.isSafeInteger(proof.length) || proof.length<=0 ||
        typeof proof.checksum!=='string' || !/^[0-9a-f]{16}$/.test(proof.checksum)) {
      throw new Error('GPS_QUEUE_TRANSACTION_INTEGRITY_INVALID');
    }
  }
}

async function verifySegments(storage,prefix,proofs,ids,normalizeQueue) {
  validateProofs(proofs,ids);
  for (const proof of proofs) {
    const raw=await storage.getItem(segmentKey(prefix,proof.id));
    if (raw===null) throw new Error('GPS_QUEUE_TRANSACTION_SEGMENT_MISSING_'+proof.id);
    const actual=segmentIntegrity(raw);
    if (actual.length!==proof.length || actual.checksum!==proof.checksum) {
      throw new Error('GPS_QUEUE_TRANSACTION_SEGMENT_INTEGRITY_'+proof.id);
    }
    normalizeQueue(JSON.parse(raw));
  }
}


async function verifyNextSegments(storage,prefix,transaction,normalizeQueue) {
  if (transaction.version!==2) throw new Error('GPS_QUEUE_TRANSACTION_INTEGRITY_MISSING');
  await verifySegments(storage,prefix,transaction.integrity,transaction.nextIds,normalizeQueue);
}

// If no staged segment exists at recovery and the base snapshot still
// matches, archive the exact intent before releasing it. No segment is deleted,
// and an uncertain partial staging or already committed index never uses this path.
async function archiveUnwrittenTransaction(storage,indexKey,prefix,transactionKey,raw,currentRaw,transaction,normalizeQueue) {
  if (transaction.version!==2 || !transaction.stagedIds.length) return false;
  validateProofs(transaction.integrity,transaction.nextIds);
  for (const id of transaction.stagedIds) {
    if (await storage.getItem(segmentKey(prefix,id))!==null) return false;
  }
  await verifySegments(storage,prefix,transaction.previousIntegrity,transaction.previousIds,normalizeQueue);
  const archiveKey=transactionKey+'-unwritten-'+transaction.targetGeneration+'-'+segmentIntegrity(raw).checksum;
  const existing=await storage.getItem(archiveKey);
  if (existing!==null && existing!==raw) throw new Error('GPS_QUEUE_TRANSACTION_ARCHIVE_CONFLICT');
  if (existing===null) await storage.setItem(archiveKey,raw);
  if (await storage.getItem(archiveKey)!==raw) throw new Error('GPS_QUEUE_TRANSACTION_ARCHIVE_UNVERIFIED');
  // Recheck the active transaction and index before clearing only the active intent.
  if (await storage.getItem(transactionKey)!==raw ||
      await storage.getItem(indexKey)!==currentRaw) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');
  for (const id of transaction.stagedIds) {
    if (await storage.getItem(segmentKey(prefix,id))!==null) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');
  }
  await verifySegments(storage,prefix,transaction.previousIntegrity,transaction.previousIds,normalizeQueue);
  await storage.removeItem(transactionKey);
  return true;
}

const queueStorageLocks = new WeakMap();

function withQueueStorageLock(storage, transactionKey, operation) {
  if (!storage || (typeof storage !== 'object' && typeof storage !== 'function')) {
    throw new Error('GPS_QUEUE_STORAGE_INVALID');
  }
  let locks = queueStorageLocks.get(storage);
  if (!locks) {
    locks = new Map();
    queueStorageLocks.set(storage, locks);
  }
  const key = String(transactionKey || '');
  const previous = locks.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  locks.set(key, current);
  return current.finally(() => {
    if (locks.get(key) === current) locks.delete(key);
    if (locks.size === 0) queueStorageLocks.delete(storage);
  });
}

async function cleanupRetiredSegments(storage,prefix,retiredIds,nextIds) {
  const active = new Set(nextIds);
  for (const id of retiredIds) {
    if (!active.has(id)) await storage.removeItem(segmentKey(prefix,id));
  }
}

async function recoverQueueSegmentsTransactionUnlocked({
  storage,indexKey,segmentPrefix,transactionKey,normalizeQueue
}) {
  const transactionRaw = await storage.getItem(transactionKey);
  if (transactionRaw === null) return {recovered:false,rolledBack:false};
  let transaction;
  try { transaction = JSON.parse(transactionRaw); }
  catch { throw new Error('GPS_QUEUE_TRANSACTION_INVALID_JSON'); }
  if (!transaction || ![1,2].includes(transaction.version)) {
    throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  }

  const currentRaw=await storage.getItem(indexKey);
  const current = parseQueueIndex(currentRaw);
  validateQueueTransaction(transaction,current);
  const committed = current.exists &&
    current.generation === transaction.targetGeneration &&
    sameIds(current.segmentIds,transaction.nextIds);

  const baseMatches = current.generation === transaction.baseGeneration &&
    sameIds(current.segmentIds,transaction.previousIds);
  if (!committed && !baseMatches) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');

  if (!committed && baseMatches && await archiveUnwrittenTransaction(storage,indexKey,segmentPrefix,transactionKey,transactionRaw,currentRaw,transaction,normalizeQueue)) {
    return {recovered:true,rolledBack:true,committed:false,archivedUnwritten:true};
  }

  // Never delete old bytes or the journal on an unverifiable transaction,
  // even when an index already claims the new generation.
  await verifyNextSegments(storage,segmentPrefix,transaction,normalizeQueue);
  let expectedIndexRaw=currentRaw;
  if (!committed) {
    expectedIndexRaw=JSON.stringify({
      version:3,
      generation:transaction.targetGeneration,
      segmentIds:transaction.nextIds
    });
    await storage.setItem(indexKey,expectedIndexRaw);
    await verifyNextSegments(storage,segmentPrefix,transaction,normalizeQueue);
  }
  // An acknowledged storage write is not evidence that the index is durable.
  // Never retire old segments if either the index or intent cannot be verified.
  if (await storage.getItem(indexKey)!==expectedIndexRaw) {
    throw new Error('GPS_QUEUE_TRANSACTION_INDEX_UNVERIFIED');
  }
  if (await storage.getItem(transactionKey)!==transactionRaw) {
    throw new Error('GPS_QUEUE_TRANSACTION_JOURNAL_UNVERIFIED');
  }
  await cleanupRetiredSegments(storage,segmentPrefix,transaction.retiredIds,transaction.nextIds);
  await storage.removeItem(transactionKey);
  return {recovered:true,rolledBack:false,committed:true};
}

export function recoverQueueSegmentsTransaction(args) {
  return withQueueStorageLock(args.storage, args.transactionKey, () =>
    recoverQueueSegmentsTransactionUnlocked(args)
  );
}

async function readQueueSegmentsFromIndexUnlocked({
  storage,indexKey,segmentPrefix,transactionKey,normalizeQueue
}) {
  const recovery = await recoverQueueSegmentsTransactionUnlocked({
    storage,indexKey,segmentPrefix,transactionKey,normalizeQueue
  });
  const index = parseQueueIndex(await storage.getItem(indexKey));
  const allKeys = await storage.getAllKeys();
  const known = new Set(index.segmentIds);
  const orphanIds = allKeys
    .filter(key => key.startsWith(segmentPrefix))
    .map(key => key.slice(segmentPrefix.length))
    .filter(id => !known.has(id))
    .sort();

  if (!index.exists && orphanIds.length) {
    throw new Error('GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS');
  }

  const segments = [];
  for (const id of index.segmentIds) {
    const raw = await storage.getItem(segmentKey(segmentPrefix,id));
    if (raw === null) throw new Error('GPS_QUEUE_INDEX_REFERENCES_MISSING_SEGMENT_' + id);
    let items;
    try { items = normalizeQueue(JSON.parse(raw)); }
    catch { throw new Error('GPS_QUEUE_SEGMENT_INVALID_' + id); }
    if (items.length) segments.push({id,items});
  }

  // Upgrade the old index format without changing its active segment set.
  if (index.exists && index.version === 2) {
    await storage.setItem(indexKey,JSON.stringify({
      version:3,generation:0,segmentIds:index.segmentIds
    }));
  }

  return {
    segments,
    total:segments.reduce((sum,segment)=>sum+segment.items.length,0),
    generation:index.generation,
    initialized:index.exists,
    orphanIds,
    recovery
  };
}

export function readQueueSegmentsFromIndex(args) {
  return withQueueStorageLock(args.storage, args.transactionKey, () =>
    readQueueSegmentsFromIndexUnlocked(args)
  );
}

async function persistQueueSegmentsTransactionUnlocked({
  storage,indexKey,segmentPrefix,transactionKey,nextSegments,previousSegments,
  normalizeQueue,normalizeSegments
}) {
  const index = parseQueueIndex(await storage.getItem(indexKey));
  if (await storage.getItem(transactionKey) !== null) {
    throw new Error('GPS_QUEUE_TRANSACTION_PENDING');
  }
  const previous = normalizeSegments(previousSegments);
  const next = normalizeSegments(nextSegments);
  const previousIds = previous.map(segment=>segment.id);

  if (!index.exists && previousIds.length) throw new Error('GPS_QUEUE_INDEX_MISSING_DURING_WRITE');
  if (index.exists && !sameIds(index.segmentIds,previousIds)) {
    throw new Error('GPS_QUEUE_INDEX_CHANGED_DURING_WRITE');
  }

  const allKeys = await storage.getAllKeys();
  const usedIds = new Set(allKeys
    .filter(key=>key.startsWith(segmentPrefix))
    .map(key=>key.slice(segmentPrefix.length)));
  for (const id of index.segmentIds) usedIds.add(id);

  let maxNumericId = [...usedIds].reduce((max,id)=>{
    const match = /^(\d+)$/.exec(id);
    return match ? Math.max(max,Number(match[1])) : max;
  },0);
  const previousById = new Map(previous.map(segment=>[segment.id,segment]));
  const stagedSegments = [];
  const committedSegments = [];

  for (const segment of next) {
    const old = previousById.get(segment.id);
    if (old && JSON.stringify(old.items) === JSON.stringify(segment.items)) {
      committedSegments.push(old);
      continue;
    }

    let id = segment.id;
    if (usedIds.has(id)) {
      do {
        maxNumericId += 1;
        id = String(maxNumericId).padStart(8,'0');
      } while (usedIds.has(id));
    }
    usedIds.add(id);
    const staged = {id,items:segment.items};
    stagedSegments.push(staged);
    committedSegments.push(staged);
  }

  const nextIds = committedSegments.map(segment=>segment.id);
  const retiredIds = index.segmentIds.filter(id=>!nextIds.includes(id));
  const stagedIds = stagedSegments.map(segment=>segment.id);
  const needsCommit = stagedSegments.length > 0 ||
    !sameIds(index.segmentIds,nextIds) || index.version !== 3;

  if (!needsCommit) return committedSegments;

  const stagedById = new Map(stagedSegments.map(segment=>[segment.id,JSON.stringify(segment.items)]));
  const previousIntegrity=[];
  const rawPrevious=new Map();
  for (const segment of previous) {
    const raw=await storage.getItem(segmentKey(segmentPrefix,segment.id));
    if (raw===null || JSON.stringify(normalizeQueue(JSON.parse(raw)))!==JSON.stringify(segment.items)) {
      throw new Error('GPS_QUEUE_EXISTING_SEGMENT_CHANGED_'+segment.id);
    }
    previousIntegrity.push({id:segment.id,...segmentIntegrity(raw)});
    rawPrevious.set(segment.id,raw);
  }
  const integrity=[];
  for (const segment of committedSegments) {
    let raw=stagedById.get(segment.id);
    if (raw===undefined) {
      raw=rawPrevious.get(segment.id);
      if (raw===null || JSON.stringify(normalizeQueue(JSON.parse(raw)))!==JSON.stringify(segment.items)) {
        throw new Error('GPS_QUEUE_EXISTING_SEGMENT_CHANGED_'+segment.id);
      }
    }
    integrity.push({id:segment.id,...segmentIntegrity(raw)});
  }
  const transaction = {
    version:2,
    integrity,
    previousIntegrity,
    baseGeneration:index.generation,
    targetGeneration:index.generation+1,
    previousIds:index.segmentIds,
    nextIds,
    stagedIds,
    retiredIds
  };

  // Write-ahead intent first, immutable replacement segments second, and
  // the generation index last. Old segment keys remain intact until commit.
  const transactionRaw=JSON.stringify(transaction);
  await storage.setItem(transactionKey,transactionRaw);
  if (await storage.getItem(transactionKey)!==transactionRaw) {
    throw new Error('GPS_QUEUE_TRANSACTION_JOURNAL_UNVERIFIED');
  }
  for (const segment of stagedSegments) {
    await storage.setItem(segmentKey(segmentPrefix,segment.id),stagedById.get(segment.id));
  }
  await verifyNextSegments(storage,segmentPrefix,transaction,normalizeQueue);
  const expectedIndexRaw=JSON.stringify({
    version:3,
    generation:transaction.targetGeneration,
    segmentIds:nextIds
  });
  await storage.setItem(indexKey,expectedIndexRaw);
  await verifyNextSegments(storage,segmentPrefix,transaction,normalizeQueue);
  if (await storage.getItem(indexKey)!==expectedIndexRaw) {
    throw new Error('GPS_QUEUE_TRANSACTION_INDEX_UNVERIFIED');
  }
  if (await storage.getItem(transactionKey)!==transactionRaw) {
    throw new Error('GPS_QUEUE_TRANSACTION_JOURNAL_UNVERIFIED');
  }
  await cleanupRetiredSegments(storage,segmentPrefix,retiredIds,nextIds);
  await storage.removeItem(transactionKey);
  return committedSegments;
}


export function persistQueueSegmentsTransaction(args) {
  return withQueueStorageLock(args.storage, args.transactionKey, () =>
    persistQueueSegmentsTransactionUnlocked(args)
  );
}
