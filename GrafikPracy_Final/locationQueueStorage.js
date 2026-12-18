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
  if (!transaction || transaction.version !== 1) {
    throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  }

  const current = parseQueueIndex(await storage.getItem(indexKey));
  validateQueueTransaction(transaction,current);
  const committed = current.exists &&
    current.generation === transaction.targetGeneration &&
    sameIds(current.segmentIds,transaction.nextIds);

  if (committed) {
    await cleanupRetiredSegments(storage,segmentPrefix,transaction.retiredIds,transaction.nextIds);
    await storage.removeItem(transactionKey);
    return {recovered:true,rolledBack:false,committed:true};
  }

  const baseMatches = current.generation === transaction.baseGeneration &&
    sameIds(current.segmentIds,transaction.previousIds);
  if (!baseMatches) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');

  let stagedComplete = true;
  for (const id of transaction.stagedIds) {
    const raw = await storage.getItem(segmentKey(segmentPrefix,id));
    if (raw === null) { stagedComplete = false; break; }
    try {
      const parsed = JSON.parse(raw);
      normalizeQueue(parsed);
    } catch {
      stagedComplete = false;
      break;
    }
  }

  if (stagedComplete) {
    await storage.setItem(indexKey,JSON.stringify({
      version:3,
      generation:transaction.targetGeneration,
      segmentIds:transaction.nextIds
    }));
    await cleanupRetiredSegments(storage,segmentPrefix,transaction.retiredIds,transaction.nextIds);
    await storage.removeItem(transactionKey);
    return {recovered:true,rolledBack:false,committed:true};
  }

  // The old index remains authoritative. Keep any partially written staged
  // segment keys as forensic recovery data, but never activate them implicitly.
  await storage.removeItem(transactionKey);
  return {recovered:true,rolledBack:true,committed:false};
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

  const transaction = {
    version:1,
    baseGeneration:index.generation,
    targetGeneration:index.generation+1,
    previousIds:index.segmentIds,
    nextIds,
    stagedIds,
    retiredIds
  };

  // Write-ahead intent first, immutable replacement segments second, and
  // the generation index last. Old segment keys remain intact until commit.
  await storage.setItem(transactionKey,JSON.stringify(transaction));
  for (const segment of stagedSegments) {
    await storage.setItem(segmentKey(segmentPrefix,segment.id),JSON.stringify(segment.items));
  }
  await storage.setItem(indexKey,JSON.stringify({
    version:3,
    generation:transaction.targetGeneration,
    segmentIds:nextIds
  }));
  await cleanupRetiredSegments(storage,segmentPrefix,retiredIds,nextIds);
  await storage.removeItem(transactionKey);
  return committedSegments;
}


export function persistQueueSegmentsTransaction(args) {
  return withQueueStorageLock(args.storage, args.transactionKey, () =>
    persistQueueSegmentsTransactionUnlocked(args)
  );
}
