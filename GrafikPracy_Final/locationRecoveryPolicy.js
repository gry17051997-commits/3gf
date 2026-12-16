export function evaluateTrackingHealth({
  now,
  trackingSince,
  lastTaskAt,
  lastLiveUploadAt,
  lastQueueUploadAt,
  lastRecoveryAt,
  staleThresholdMs,
  recoveryCooldownMs
}) {
  // A previous session's timestamp must not make a newly started service look stale.
  const freshTaskReference = Number(lastTaskAt || 0) > Number(trackingSince || 0) ? Number(lastTaskAt) : 0;
  const taskAgeMs = freshTaskReference ? now - freshTaskReference : now - trackingSince;
  const uploadReference = Math.max(Number(lastLiveUploadAt || 0), Number(lastQueueUploadAt || 0));
  const uploadAgeMs = uploadReference ? now - uploadReference : now - trackingSince;
  // Upload failures are a network/queue problem, not proof that GPS has stopped.
  const taskStale = taskAgeMs > staleThresholdMs;
  const uploadStale = uploadAgeMs > 5 * 60 * 1000;
  const isStale = taskStale;
  const recoveryCooldown = now - Number(lastRecoveryAt || 0) < recoveryCooldownMs;
  const restartForStale = taskStale && !recoveryCooldown;
  return {taskAgeMs,uploadAgeMs,taskStale,uploadStale,isStale,restartForStale};
}
