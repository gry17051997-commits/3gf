export function evaluateTrackingStart({
  platform,
  appActive = true,
  apiConfigured = true,
  tokenPresent = true,
  assignmentVehicleId = null
}) {
  if (platform === 'web') return {ok:false,reason:'web'};
  if (!appActive) return {ok:false,reason:'app-not-active'};
  if (!apiConfigured) return {ok:false,reason:'api-not-configured'};
  if (!tokenPresent) return {ok:false,reason:'device-token-missing'};
  if (!assignmentVehicleId) return {ok:false,reason:'device-not-assigned'};
  return {ok:true,reason:null};
}

// Expo SDK 54 exposes foreground precision independently of granted status.
export function androidLocationPermissionQuality(platform,permission) {
  if(platform!=='android')return 'not-applicable';
  if(permission?.status!=='granted')return permission?.status==='denied'?'denied':'unknown';
  if(permission.android?.accuracy==='coarse')return 'coarse';
  if(permission.android?.accuracy==='fine')return 'fine';
  return 'unknown';
}

export function evaluateTrackingPermissions({foreground,background,servicesEnabled,platform,foregroundPermission}) {
  if (foreground !== 'granted') return {ok:false,reason:'foreground-permission'};
  if (androidLocationPermissionQuality(platform,foregroundPermission)==='coarse') return {ok:false,reason:'precise-location-required'};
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
