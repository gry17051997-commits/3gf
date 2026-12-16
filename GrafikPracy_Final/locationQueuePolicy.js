export function buildGpsPointId(payload={}) {
  return String(payload.pointId||('gps-'+Number(payload.observedAt)+'-'+Number(payload.latitude).toFixed(6)+'-'+Number(payload.longitude).toFixed(6)));
}

export function normalizePendingGpsQueue(parsed) {
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(item => item && item.payload && Number.isFinite(Number(item.payload.observedAt)))
    .map(item => {
      const observedAt = Number(item.payload.observedAt);
      const queuedAtValue = Number(item.queuedAt);
      const attemptsValue = Number(item.attempts);
      const nextAttemptValue = Number(item.nextAttemptAt);
      return {
        ...item,
        queuedAt: Number.isFinite(queuedAtValue) && queuedAtValue > 0 ? queuedAtValue : observedAt,
        attempts: Number.isFinite(attemptsValue) && attemptsValue >= 0 ? Math.floor(attemptsValue) : 0,
        nextAttemptAt: Number.isFinite(nextAttemptValue) && nextAttemptValue >= 0 ? nextAttemptValue : 0,
        payload: {...item.payload, observedAt, pointId: buildGpsPointId(item.payload)}
      };
    });
}

export function getGpsQueueRetryDelay(attempts,baseMs=15000,maxMs=30*60*1000) {
  return Math.min(baseMs*(2**Math.min(Number(attempts)-1,7)),maxMs);
}

export function isGpsQueueItemExpired(item,now,maxAgeMs) {
  return now-Number(item.queuedAt||item.payload.observedAt)>maxAgeMs;
}
