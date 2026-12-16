export function buildGpsPointId(payload={}) {
  return String(payload.pointId||('gps-'+Number(payload.observedAt)+'-'+Number(payload.latitude).toFixed(6)+'-'+Number(payload.longitude).toFixed(6)));
}

export function normalizePendingGpsQueue(parsed) {
  return Array.isArray(parsed)?parsed.filter(item=>item&&item.payload&&Number.isFinite(Number(item.payload.observedAt))).map(item=>({...item,payload:{...item.payload,pointId:buildGpsPointId(item.payload)}})):[];
}

export function getGpsQueueRetryDelay(attempts,baseMs=15000,maxMs=30*60*1000) {
  return Math.min(baseMs*(2**Math.min(Number(attempts)-1,7)),maxMs);
}

export function isGpsQueueItemExpired(item,now,maxAgeMs) {
  return now-Number(item.queuedAt||item.payload.observedAt)>maxAgeMs;
}
