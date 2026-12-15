export function evaluateTrackingStart({
  platform,
  appActive = true,
  apiConfigured = true,
  tokenPresent = true,
  assignmentVehicleId = 'assigned'
}) {
  if (platform === 'web') return {ok:false,reason:'web'};
  if (!appActive) return {ok:false,reason:'app-not-active'};
  if (!apiConfigured) return {ok:false,reason:'api-not-configured'};
  if (!tokenPresent) return {ok:false,reason:'device-token-missing'};
  if (assignmentVehicleId !== undefined && !assignmentVehicleId) return {ok:false,reason:'device-not-assigned'};
  return {ok:true,reason:null};
}

export function evaluateTrackingPermissions({foreground,background,servicesEnabled}) {
  if (foreground !== 'granted') return {ok:false,reason:'foreground-permission'};
  if (!servicesEnabled) return {ok:false,reason:'location-services-disabled'};
  if (background !== 'granted') return {ok:false,reason:'background-permission'};
  return {ok:true,reason:null};
}

export function evaluateTrackingTaskTransition({running,optionsChanged,restartForStale}) {
  if (running && (optionsChanged || restartForStale)) {
    return {stop:true,start:true,reason:optionsChanged?'options-outdated':'stale-recovery'};
  }
  if (!running) return {stop:false,start:true,reason:'task-missing'};
  return {stop:false,start:false,reason:'healthy'};
}

export function shouldStopTrackingTask({platform,running}) {
  return platform !== 'web' && running === true;
}
