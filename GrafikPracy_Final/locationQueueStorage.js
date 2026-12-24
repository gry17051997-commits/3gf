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
  const checks = transaction.stagedChecksums;
  if (checks !== undefined && (!Array.isArray(checks) || checks.length !== stagedIds.length ||
      checks.some(n=>!Number.isInteger(n) || n<0 || n>0xffffffff))) {
    throw new Error('GPS_QUEUE_TRANSACTION_INVALID');
  }
  const previous = new Set(previousIds);
  const next = new Set(nextIds);
  const staged = new Set(stagedIds);
  const retired = new Set(retiredIds);
  if (stagedIds.some(id => previous.has(id) || !next.has(id)) ||
      retiredIds.some(id => !previous.has(id) || next.has(id))) {
    throw new Error('GPS_QUEUE_TRANSACTION_SET_MISMATCH');
  }
  // An ACK can replace the first segment while later segments stay put.
  const retained = previousIds.filter(id => !retired.has(id));
  if (!sameIds(retained,nextIds.filter(id=>!staged.has(id))) ||
      !sameIds(stagedIds,nextIds.filter(id=>staged.has(id)))) {
    throw new Error('GPS_QUEUE_TRANSACTION_ORDER_MISMATCH');
  }
}

const segmentKey = (prefix,id) => prefix + id;

// A valid JSON array may still be a truncated replacement. New journals
// record a non-cryptographic checksum of each staged value (UTF-16 units).
// Older journals still receive structural validation.
function checksum(raw) {
  let hash = 2166136261;
  for (let i=0; i<raw.length; i++) hash = Math.imul(hash ^ raw.charCodeAt(i),16777619);
  return hash >>> 0;
}

class InvalidSegment extends Error {}

function decodeSegment(raw,id,normalizeQueue,expected) {
  if (raw === null) throw new InvalidSegment('GPS_QUEUE_INDEX_REFERENCES_MISSING_SEGMENT_' + id);
  try {
    const items = normalizeQueue(JSON.parse(raw));
    if (items.length && (expected === undefined || checksum(raw) === expected)) return items;
  } catch {
    // Report only the segment id, never the serialized locations.
  }
  throw new InvalidSegment('GPS_QUEUE_SEGMENT_INVALID_' + id);
}

async function verifyTarget(storage,prefix,transaction,normalizeQueue) {
  const {nextIds,stagedIds,stagedChecksums} = transaction;
  const expected = new Map(stagedIds.map((id,i)=>[id,stagedChecksums?.[i]]));
  // A v1 writer without checksums cannot distinguish a partial ACK from
  // a truncated replacement. Only retire bytes when all old samples survive.
  // Removing whole segments without replacements (including last ACK) is valid.
  const legacy = stagedChecksums === undefined && stagedIds.length > 0;
  const samples = new Set();
  const identity = ({vehicleId,payload:p}) =>
    JSON.stringify([vehicleId,p.pointId,p.observedAt,p.latitude,p.longitude]);
  for (const id of nextIds) {
    const raw = await storage.getItem(segmentKey(prefix,id));
    const items = decodeSegment(raw,id,normalizeQueue,expected.get(id));
    if (legacy && expected.has(id)) for (const item of items) samples.add(identity(item));
  }
  if (!legacy) return;
  for (const id of transaction.retiredIds) {
    const raw = await storage.getItem(segmentKey(prefix,id));
    if (raw === null) throw new InvalidSegment('GPS_QUEUE_LEGACY_REPLACEMENT_AMBIGUOUS');
    const items = decodeSegment(raw,id,normalizeQueue);
    if (items.some(item=>!samples.has(identity(item)))) {
      throw new InvalidSegment('GPS_QUEUE_LEGACY_REPLACEMENT_AMBIGUOUS');
    }
  }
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

async function finishCommit(storage,indexKey,prefix,transactionKey,transaction,normalizeQueue) {
  const {retiredIds,nextIds,targetGeneration} = transaction;
  const published = parseQueueIndex(await storage.getItem(indexKey));
  if (!published.exists || published.generation !== targetGeneration ||
      !sameIds(published.segmentIds,nextIds)) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');
  await verifyTarget(storage,prefix,transaction,normalizeQueue);
  const active = new Set(nextIds);
  for (const id of retiredIds) {
    if (!active.has(id)) await storage.removeItem(segmentKey(prefix,id));
  }
  await storage.removeItem(transactionKey);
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
    // Never roll back a published ACK. Keep journal and remaining bytes
    // intact if the new generation cannot be read safely.
    await finishCommit(storage,indexKey,segmentPrefix,transactionKey,transaction,normalizeQueue);
    return {recovered:true,rolledBack:false,committed:true};
  }

  const baseMatches = current.generation === transaction.baseGeneration &&
    sameIds(current.segmentIds,transaction.previousIds);
  if (!baseMatches) throw new Error('GPS_QUEUE_TRANSACTION_CONFLICT');

  let stagedComplete = true;
  try {
    await verifyTarget(storage,segmentPrefix,transaction,normalizeQueue);
  } catch (error) {
    if (!(error instanceof InvalidSegment)) throw error;
    stagedComplete = false;
  }

  if (stagedComplete) {
    await storage.setItem(indexKey,JSON.stringify({
      version:3,
      generation:transaction.targetGeneration,
      segmentIds:transaction.nextIds
    }));
    await finishCommit(storage,indexKey,segmentPrefix,transactionKey,transaction,normalizeQueue);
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
    segments.push({id,items:decodeSegment(raw,id,normalizeQueue)});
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
  if (await storage.getItem(transactionKey) !== null) throw new Error('GPS_QUEUE_RECOVERY_REQUIRED');
  // Empty queue = no ids. A segment with no records is never an ACK.
  if (nextSegments.some(segment=>segment?.items?.length===0)) throw new Error('GPS_QUEUE_SEGMENT_EMPTY');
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

  const encoded = stagedSegments.map(segment=>JSON.stringify(segment.items));
  const transaction = {
    stagedChecksums:encoded.map(checksum),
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
  for (const [i,segment] of stagedSegments.entries()) {
    await storage.setItem(segmentKey(segmentPrefix,segment.id),encoded[i]);
  }
  await verifyTarget(storage,segmentPrefix,transaction,normalizeQueue);
  await storage.setItem(indexKey,JSON.stringify({
    version:3,
    generation:transaction.targetGeneration,
    segmentIds:nextIds
  }));
  await finishCommit(storage,indexKey,segmentPrefix,transactionKey,transaction,normalizeQueue);
  return committedSegments;
}


export function persistQueueSegmentsTransaction(args) {
  return withQueueStorageLock(args.storage, args.transactionKey, () =>
    persistQueueSegmentsTransactionUnlocked(args)
  );
}
