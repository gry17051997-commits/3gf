export function buildGpsPointId(payload={}) {
  return String(payload.pointId||('gps-'+Number(payload.observedAt)+'-'+Number(payload.latitude).toFixed(6)+'-'+Number(payload.longitude).toFixed(6)));
}

export function normalizePendingGpsQueue(parsed) {
  if (!Array.isArray(parsed)) throw new Error('GPS_QUEUE_INVALID_STORAGE');
  return parsed.map((item,index) => {
    if (!item || typeof item !== 'object' || !item.payload || typeof item.payload !== 'object' ||
        !Number.isFinite(Number(item.payload.observedAt))) {
      throw new Error('GPS_QUEUE_INVALID_ENTRY_' + index);
    }
    return {...item,payload:{...item.payload,pointId:buildGpsPointId(item.payload)}};
  });
}

export function getGpsQueueRetryDelay(attempts,baseMs=15000,maxMs=30*60*1000) {
  return Math.min(baseMs*(2**Math.min(Number(attempts)-1,7)),maxMs);
}

export function isGpsQueueItemExpired(item,now,maxAgeMs) {
  return now-Number(item.queuedAt||item.payload.observedAt)>maxAgeMs;
}
