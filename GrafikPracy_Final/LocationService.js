import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import {Platform, AppState} from 'react-native';
import {API_BASE_URL, apiPostGps} from './apiClient';

export const LOCATION_TASK_NAME='3gf-vehicle-location-v2';
export const LOCATION_CONFIG_KEY='3gf-location-config-v2';
export const LOCATION_CURRENT_KEY='3gf-location-current-v2';
export const LOCATION_DEVICE_TOKEN_KEY='3gf-location-device-token-v1';
export const LOCATION_DIAGNOSTICS_KEY='3gf-location-diagnostics-v1';
const LOCATION_OPTIONS_VERSION=5;
const STALE_THRESHOLD_MS = 4 * 60 * 1000; // brak lokalnego pomiaru przez 4 minuty
const LOCATION_PENDING_QUEUE_KEY = '3gf-location-pending-queue-v1';
const MAX_PENDING_GPS_POINTS = 250;
const MAX_GPS_QUEUE_FLUSH_PER_PASS = 20;
const RECOVERY_COOLDOWN_MS = 2 * 60 * 1000;
let ensureTrackingPromise = null;

export const normalizeVehicleId=value=>String(value||'').trim().toUpperCase().replace(/[^A-Z0-9ĄĆĘŁŃÓŚŹŻ]+/gi,'_').slice(0,40)||'SLUZBOWY';

const getConfig=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
export const getLocationDeviceToken=()=>AsyncStorage.getItem(LOCATION_DEVICE_TOKEN_KEY);
export const getLocationDiagnostics=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_DIAGNOSTICS_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
const patchDiagnostics=async patch=>{try{const old=await getLocationDiagnostics();await AsyncStorage.setItem(LOCATION_DIAGNOSTICS_KEY,JSON.stringify({...old,...patch}));}catch(error){console.log('LOCATION_DIAGNOSTICS_WRITE_ERROR',error?.message||error);}};

const MAX_PENDING_GPS_AGE_MS=48*60*60*1000;
const GPS_QUEUE_RETRY_BASE_MS=15000;
const GPS_QUEUE_RETRY_MAX_MS=30*60*1000;
const readPendingGpsQueue=async()=>{
  try{
    const raw=await AsyncStorage.getItem(LOCATION_PENDING_QUEUE_KEY);
    const parsed=raw?JSON.parse(raw):[];
    return Array.isArray(parsed)?parsed.filter(x=>x&&x.payload&&Number.isFinite(Number(x.payload.observedAt))).map(x=>({...x,payload:{...x.payload,pointId:String(x.payload.pointId||('gps-'+Number(x.payload.observedAt)+'-'+Number(x.payload.latitude).toFixed(6)+'-'+Number(x.payload.longitude).toFixed(6)))}})):[];
  }catch{return[];}
};
const writePendingGpsQueue=async queue=>{
  await AsyncStorage.setItem(LOCATION_PENDING_QUEUE_KEY,JSON.stringify(queue));
  await patchDiagnostics({pendingGpsQueueLength:queue.length});
};
const incrementDiagnostic=async (key,amount=1)=>{
  const d=await getLocationDiagnostics();
  await patchDiagnostics({[key]:(Number(d[key])||0)+amount});
};
const enqueuePendingGps=async(payload,vehicleId)=>{
  const normalizedVehicleId=normalizeVehicleId(vehicleId);
  let queue=await readPendingGpsQueue();
  const before=queue.length;
  queue=queue.filter(item=>normalizeVehicleId(item.vehicleId)===normalizedVehicleId);
  if(before!==queue.length)await incrementDiagnostic('pendingGpsQueueAssignmentDiscarded',before-queue.length);
  const pointId=String(payload.pointId||('gps-'+Number(payload.observedAt)+'-'+Number(payload.latitude).toFixed(6)+'-'+Number(payload.longitude).toFixed(6)));
  if(queue.some(item=>item.payload?.pointId===pointId))return;
  if(queue.length>=MAX_PENDING_GPS_POINTS){
    queue.shift();
    await incrementDiagnostic('pendingGpsQueueDropped');
  }
  queue.push({payload:{...payload,pointId},vehicleId:normalizedVehicleId,queuedAt:Date.now(),attempts:0,nextAttemptAt:0});
  queue.sort((a,b)=>Number(a.payload.observedAt)-Number(b.payload.observedAt));
  await writePendingGpsQueue(queue);
};
let gpsQueueFlushPromise=null;
const flushPendingGpsQueue=async(token,vehicleId)=>{
  if(gpsQueueFlushPromise)return gpsQueueFlushPromise;
  gpsQueueFlushPromise=(async()=>{
    let queue=await readPendingGpsQueue();
    if(!queue.length){await patchDiagnostics({pendingGpsQueueLength:0});return true;}
    const now=Date.now(),normalizedVehicleId=normalizeVehicleId(vehicleId);
    const fresh=[],discardedAssignment=[],discardedAge=[];
    for(const item of queue){
      if(normalizeVehicleId(item.vehicleId)!==normalizedVehicleId)discardedAssignment.push(item);
      else if(now-Number(item.queuedAt||item.payload.observedAt)>MAX_PENDING_GPS_AGE_MS)discardedAge.push(item);
      else fresh.push(item);
    }
    queue=fresh.sort((a,b)=>Number(a.payload.observedAt)-Number(b.payload.observedAt));
    if(discardedAssignment.length)await incrementDiagnostic('pendingGpsQueueAssignmentDiscarded',discardedAssignment.length);
    if(discardedAge.length)await incrementDiagnostic('pendingGpsQueueExpired',discardedAge.length);
    await writePendingGpsQueue(queue);
    await patchDiagnostics({lastQueueFlushAttemptAt:Date.now()});
    let sent=0;
    while(queue.length&&sent<MAX_GPS_QUEUE_FLUSH_PER_PASS){
      const item=queue[0],at=Date.now();
      if(Number(item.nextAttemptAt||0)>at)break;
      try{
        await apiPostGps(item.payload,token);
        queue.shift();sent++;
        await writePendingGpsQueue(queue);
        await patchDiagnostics({lastQueueUploadAt:Date.now(),lastSuccessfulQueueFlushAt:Date.now(),lastQueueUploadError:null});
      }catch(error){
        const attempts=Number(item.attempts||0)+1;
        const delay=Math.min(GPS_QUEUE_RETRY_BASE_MS*(2**Math.min(attempts-1,7)),GPS_QUEUE_RETRY_MAX_MS);
        queue[0]={...item,attempts,nextAttemptAt:at+delay,lastErrorAt:at};
        await writePendingGpsQueue(queue);
        await patchDiagnostics({lastQueueUploadError:String(error?.message||error||'unknown').slice(0,240),lastQueueUploadErrorAt:at,pendingGpsQueueRetries:(Number((await getLocationDiagnostics()).pendingGpsQueueRetries)||0)+1});
        return false;
      }
    }
    return queue.length===0;
  })();
  try{return await gpsQueueFlushPromise;}finally{gpsQueueFlushPromise=null;}
};
export const setLocationDeviceToken=async token=>{const value=String(token||'').trim();if(value)await AsyncStorage.setItem(LOCATION_DEVICE_TOKEN_KEY,value);else await AsyncStorage.removeItem(LOCATION_DEVICE_TOKEN_KEY);return value;};

const distanceMeters=(a,b)=>{if(!a||!b)return Infinity;const R=6371000,p1=a.latitude*Math.PI/180,p2=b.latitude*Math.PI/180,dp=(b.latitude-a.latitude)*Math.PI/180,dl=(b.longitude-a.longitude)*Math.PI/180,x=Math.sin(dp/2)**2+Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;return 2*R*Math.atan2(Math.sqrt(x),Math.sqrt(1-x));};

const getDeviceAssignment=async token=>{
  if(!API_BASE_URL||!token)throw new Error('GPS_DEVICE_CONFIGURATION_MISSING');
  let response;
  try{
    const controller=new AbortController();
    let timeoutId;
    try{
      response=await Promise.race([
        fetch(API_BASE_URL+'/gps/device',{headers:{'X-Device-Token':token},signal:controller.signal}),
        new Promise((_,reject)=>{timeoutId=setTimeout(()=>{controller.abort();reject(new Error('GPS_ASSIGNMENT_TIMEOUT'));},30000);})
      ]);
    }finally{
      if(timeoutId!==undefined)clearTimeout(timeoutId);
    }
  }catch(error){
    // Błąd sieci/API lub timeout nie jest dowodem, że urządzenie utraciło przypisanie.
    // Nie wolno z jego powodu zatrzymywać działającego foreground service.
    throw new Error('GPS_ASSIGNMENT_NETWORK_ERROR: '+String(error?.message||error));
  }
  if(response.status===401||response.status===404)return null;
  if(!response.ok)throw new Error('GPS_ASSIGNMENT_HTTP_'+response.status);
  let assignment;
  try{assignment=await response.json();}catch{throw new Error('GPS_ASSIGNMENT_INVALID_RESPONSE');}
  if(!assignment?.vehicleId)return null;
  return assignment;
};

const LOCATION_OPTIONS={
  accuracy:Location.Accuracy.High,
  timeInterval:10000,
  distanceInterval:0, // wymuszaj okresowy pomiar również podczas postoju
  deferredUpdatesInterval:0,
  deferredUpdatesDistance:0,
  pausesUpdatesAutomatically:false,
  showsBackgroundLocationIndicator:true,
  foregroundService:{
    notificationTitle:'Grafik Pracy • GPS aktywny',
    notificationBody:'Lokalizacja auta jest udostępniana również przy zablokowanym ekranie.',
    notificationColor:'#467ff1',
    killServiceOnDestroy:false
  }
};

let saveQueue=Promise.resolve();
async function saveLocationInternal(location){
  if(!location?.coords||!API_BASE_URL)return;
  const cfg=await getConfig();
  if(cfg.enabled!==true)return;
  const deviceToken=await getLocationDeviceToken();
  if(!deviceToken)return;
  const c=location.coords,now=Date.now();
  const payload={
    latitude:Number(c.latitude),
    longitude:Number(c.longitude),
    accuracy:Number(c.accuracy||0),
    altitude:Number(c.altitude||0),
    speed:Number.isFinite(c.speed)?Number(c.speed):null,
    heading:Number.isFinite(c.heading)?Number(c.heading):null,
    observedAt:Number(location.timestamp||now),
    pointId:'gps-'+Number(location.timestamp||now)+'-'+Number(c.latitude).toFixed(6)+'-'+Number(c.longitude).toFixed(6)
  };

  // Preserve FIFO order while offline; don't let new points leapfrog old ones.
  const queueFlushed=await flushPendingGpsQueue(deviceToken,cfg.vehicleId);
  if(!queueFlushed){
    await enqueuePendingGps(payload,cfg.vehicleId);
    return;
  }

  let result=null,lastError=null;
  for(let attempt=0;attempt<3;attempt++){
    try{result=await apiPostGps(payload,deviceToken);lastError=null;break;}
    catch(error){lastError=error;if(attempt<2)await new Promise(resolve=>setTimeout(resolve,750*(attempt+1)));}
  }
  if(!result){
    const message=String(lastError?.message||lastError||'unknown');
    await enqueuePendingGps(payload,cfg.vehicleId);
    await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now(),pendingGpsQueueLength:(await readPendingGpsQueue()).length});
    console.log('LOCATION_API_WRITE_ERROR_AFTER_RETRIES',message);
    return;
  }
  try{
    await patchDiagnostics({lastUploadAt:Date.now(),lastLiveUploadAt:Date.now(),lastSuccessfulUploadAt:Date.now(),lastUploadError:null,lastUploadErrorAt:null});
    const assignedVehicleId=normalizeVehicleId(result.vehicleId||result.registration||cfg.vehicleId);
    const local={...payload,vehicleId:assignedVehicleId,registration:result.registration||cfg.registration||'',receivedAt:Date.now()};
    let previous=null;try{const raw=await AsyncStorage.getItem(LOCATION_CURRENT_KEY);previous=raw?JSON.parse(raw):null;}catch{}
    const moved=previous?distanceMeters(previous,payload):Infinity;
    const historyAt=Number(previous?.historyAt||0);
    local.historyAt=!previous||moved>=80||now-historyAt>=120000?now:historyAt;
    await AsyncStorage.setItem(LOCATION_CURRENT_KEY,JSON.stringify(local));
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...cfg,enabled:true,vehicleId:assignedVehicleId,registration:local.registration}));
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now()});
    console.log('LOCATION_LOCAL_SAVE_ERROR',message);
  }
}
function saveLocation(location){const run=saveQueue.then(()=>saveLocationInternal(location));saveQueue=run.catch(()=>{});return run;}

// Background tasks are native-only. Avoid calling TaskManager APIs in web builds.
if(Platform.OS!=='web'&&!TaskManager.isTaskDefined(LOCATION_TASK_NAME)){
  TaskManager.defineTask(LOCATION_TASK_NAME,async({data,error})=>{
    if(error){
      await patchDiagnostics({lastTaskError:String(error.message||error).slice(0,240),lastTaskErrorAt:Date.now()});
      return;
    }
    await patchDiagnostics({lastTaskInvocationAt:Date.now(),lastTaskBatchSize:Array.isArray(data?.locations)?data.locations.length:0});
    if(!data?.locations?.length)return;
    for(const location of data.locations){
      const coords=location?.coords||{};
      await patchDiagnostics({lastTaskAt:Date.now(),lastTaskError:null,lastTaskErrorAt:null,lastLocalObservedAt:Number(location.timestamp)||Date.now()});
      try{await saveLocation(location);}catch(saveError){await patchDiagnostics({lastSaveError:String(saveError?.message||saveError).slice(0,240),lastSaveErrorAt:Date.now()});}
    }
  });
}

export async function saveVehicleLocationAssignment(registration){
  const reg=String(registration||'').trim().toUpperCase();
  if(!reg)throw new Error('Brak numeru rejestracyjnego.');
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,vehicleId:normalizeVehicleId(reg),registration:reg}));
  return {ok:true,vehicleId:normalizeVehicleId(reg),registration:reg};
}

export async function startVehicleLocationTracking({vehicleId,registration}={}){
  if(Platform.OS==='web')return {ok:false,reason:'web'};
  if(AppState.currentState!=='active')return {ok:false,reason:'app-not-active'};
  if(!API_BASE_URL)return {ok:false,reason:'api-not-configured'};
  const token=await getLocationDeviceToken();
  if(!token)return {ok:false,reason:'device-token-missing'};
  const assignment=await getDeviceAssignment(token);
  if(!assignment?.vehicleId)return {ok:false,reason:'device-not-assigned'};
  // Centralne przypisanie z API jest jedynym źródłem prawdy.
  // Lokalnie zapisany numer auta może być nieaktualny po zmianie przypisania
  // przez administratora, dlatego nie blokujemy startu GPS porównaniem z cache.
  const fg=await Location.requestForegroundPermissionsAsync();
  if(fg.status!=='granted')return {ok:false,reason:'foreground-permission'};
  if(!(await Location.hasServicesEnabledAsync()))return {ok:false,reason:'location-services-disabled'};
  const bg=await Location.requestBackgroundPermissionsAsync();
  if(bg.status!=='granted')return {ok:false,reason:'background-permission'};
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:true,optionsVersion:LOCATION_OPTIONS_VERSION,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||registration||''}));
  const alreadyRunning=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if(alreadyRunning && old.optionsVersion!==LOCATION_OPTIONS_VERSION){
    await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  }
  if(!alreadyRunning || old.optionsVersion!==LOCATION_OPTIONS_VERSION){
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME,LOCATION_OPTIONS);
  }
  try{await saveLocation(await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Highest,mayShowUserSettingsDialog:true}));}catch(e){console.log('LOCATION_INITIAL_FIX_ERROR',e);}
  const startedAt=Date.now();
  await patchDiagnostics({lastTrackingStartedAt:startedAt,lastManualStartAt:startedAt,lastStartError:null});
  return {ok:true,vehicleId:assignment.vehicleId,registration:assignment.registration||''};
}

export async function stopVehicleLocationTracking(){
  if(Platform.OS!=='web'&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  const old=await getConfig();
  await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:false}));
  await AsyncStorage.removeItem(LOCATION_CURRENT_KEY);
}

async function ensureVehicleLocationTrackingInternal() {
  if (Platform.OS === 'web' || !API_BASE_URL) return { ok: false, reason: 'unsupported' };

  const cfg = await getConfig();
  if (cfg.enabled !== true) return { ok: false, reason: 'disabled' };

  const token = await getLocationDeviceToken();
  if (!token) return { ok: false, reason: 'device-token-missing' };

  let assignment;
  try {
    assignment = await getDeviceAssignment(token);
  } catch (e) {
    // Chwilowy błąd sieci nie powinien wyłączać GPS ani kasować przypisania.
    assignment = { vehicleId: cfg.vehicleId, registration: cfg.registration };
    await patchDiagnostics({
      lastAssignmentFallbackAt: Date.now(),
      lastAssignmentFallbackError: String(e?.message || e).slice(0, 240),
    });
  }

  if (!assignment?.vehicleId) {
    await patchDiagnostics({ lastEnsureError: 'device-not-assigned', lastEnsureErrorAt: Date.now() });
    await stopVehicleLocationTracking();
    return { ok: false, reason: 'device-not-assigned' };
  }

  const fg = await Location.getForegroundPermissionsAsync();
  const bg = await Location.getBackgroundPermissionsAsync();
  if (fg.status !== 'granted' || bg.status !== 'granted') {
    return { ok: false, reason: 'permission' };
  }
  if (!(await Location.hasServicesEnabledAsync())) {
    return { ok: false, reason: 'location-services-disabled' };
  }

  const diagnostics = await getLocationDiagnostics();
  const now = Date.now();
  if (!Number(diagnostics.lastTrackingStartedAt || 0)) {
    diagnostics.lastTrackingStartedAt = now;
    await patchDiagnostics({ lastTrackingStartedAt: now });
  }
  const trackingSince = Number(diagnostics.lastTrackingStartedAt || now);
  const lastTaskAt = Number(diagnostics.lastTaskAt || diagnostics.lastLocalObservedAt || 0);
  const lastLiveUploadAt = Number(diagnostics.lastLiveUploadAt || 0);
  // A previous session's timestamp must not make a newly started service look stale.
  const freshTaskReference = lastTaskAt > trackingSince ? lastTaskAt : 0;
  const taskAgeMs = freshTaskReference ? now - freshTaskReference : now - trackingSince;
  const uploadReference = Math.max(lastLiveUploadAt, Number(diagnostics.lastQueueUploadAt || 0));
  const uploadAgeMs = uploadReference ? now - uploadReference : now - trackingSince;
  // Upload failures are a network/queue problem, not proof that GPS has stopped.
  // Restarting the location service cannot repair an offline backend.
  const taskStale = taskAgeMs > STALE_THRESHOLD_MS;
  const uploadStale = uploadAgeMs > 5 * 60 * 1000;
  const isStale = taskStale;
  const recoveryCooldown = now - Number(diagnostics.lastRecoveryAt || 0) < RECOVERY_COOLDOWN_MS;
  const restartForStale = taskStale && !recoveryCooldown;

  let running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  let restarted = false;
  const optionsChanged = Number(cfg.optionsVersion || 0) !== LOCATION_OPTIONS_VERSION;

  if (running && (optionsChanged || restartForStale)) {
    try {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      running = false;
    } catch (e) {
      await patchDiagnostics({
        lastRestartStopError: String(e?.message || e).slice(0, 200),
        lastRestartStopErrorAt: Date.now(),
      });
      // Never attempt a second start if Android did not confirm the stop.
      running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
      if (running) {
        await patchDiagnostics({
          lastEnsureAt: Date.now(),
          lastEnsureError: 'GPS_RESTART_STOP_FAILED',
          lastEnsureErrorAt: Date.now(),
          lastEnsureRestarted: false,
        });
        return {ok:false,reason:'restart-stop-failed'};
      }
    }
  }

  if (!running) {
    await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, LOCATION_OPTIONS);
    restarted = true;
    const recoveredAt = Date.now();
    const currentDiagnostics = await getLocationDiagnostics();
    await patchDiagnostics({
      lastRecoveryAt: recoveredAt,
      lastTrackingStartedAt: recoveredAt,
      recoveryCount: (Number(currentDiagnostics.recoveryCount) || 0) + 1,
      lastRecoveryReason: optionsChanged ? 'options-outdated' : taskStale ? 'gps-measurements-stale' : 'task-missing',
    });
  }

  // Zapisz bieżące przypisanie i wersję opcji niezależnie od tego, czy task już działał.
  await AsyncStorage.setItem(
    LOCATION_CONFIG_KEY,
    JSON.stringify({
      ...cfg,
      enabled: true,
      optionsVersion: LOCATION_OPTIONS_VERSION,
      vehicleId: normalizeVehicleId(assignment.vehicleId),
      registration: assignment.registration || cfg.registration || '',
    })
  );

  // Ogranicz ręczne pobieranie pozycji: polling przypisania działa co 5 s,
  // ale ponawianie getCurrentPositionAsync w każdym cyklu może przeciążać GPS.
  // Po restarcie wykonaj jeden pomiar od razu, kolejne najwcześniej po 30 s.
  const lastFreshFixRequestAt = Number(diagnostics.lastFreshFixRequestAt || 0);
  const freshFixCooldownElapsed = now - lastFreshFixRequestAt >= 30 * 1000;
  const needsFreshFix = restarted || isStale || !lastTaskAt || now - lastTaskAt > 30 * 1000;
  if (needsFreshFix && (restarted || freshFixCooldownElapsed)) {
    const requestedAt = Date.now();
    await patchDiagnostics({ lastFreshFixRequestAt: requestedAt, lastFreshFixError: null });
    try {
      const freshLocation = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      await saveLocation(freshLocation);
      await patchDiagnostics({ lastFreshFixSuccessAt: Date.now(), lastFreshFixError: null });
    } catch (e) {
      await patchDiagnostics({
        lastFreshFixError: String(e?.message || e).slice(0, 240),
        lastFreshFixErrorAt: Date.now(),
      });
      console.log('LOCATION_REFRESH_ERROR', e);
    }
  }

  await patchDiagnostics({
    lastEnsureAt: Date.now(),
    lastEnsureError: null,
    lastEnsureErrorAt: null,
    lastEnsureRestarted: restarted,
    lastEnsureRestartReason: isStale ? 'gps-measurements-stale' : optionsChanged ? 'options-outdated' : restarted ? 'task-missing' : 'healthy',
    lastEnsureTaskAgeMs: Math.max(0, taskAgeMs),
    lastEnsureUploadAgeMs: Math.max(0, uploadAgeMs),
    lastEnsureTaskStale: taskStale,
    lastEnsureUploadStale: uploadStale,
  });

  return {
    ok: true,
    restarted,
    wasStale: isStale,
    uploadStale,
    vehicleId: assignment.vehicleId,
    registration: assignment.registration || '',
  };
}

export async function ensureVehicleLocationTracking() {
  if (ensureTrackingPromise) return ensureTrackingPromise;
  ensureTrackingPromise = ensureVehicleLocationTrackingInternal();
  try {
    return await ensureTrackingPromise;
  } finally {
    ensureTrackingPromise = null;
  }
}

/**
 * Twarde wymuszenie restartu trackingu (używane przy powrocie do aplikacji).
 */
export async function forceRestartVehicleLocationTracking() {
  if (Platform.OS === 'web') return { ok: false, reason: 'web' };

  const cfg = await getConfig();
  if (cfg.enabled !== true) return { ok: false, reason: 'disabled' };

  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
  } catch (e) {
    await patchDiagnostics({
      lastForceRestartStopError: String(e?.message || e).slice(0, 200),
      lastForceRestartStopErrorAt: Date.now(),
    });
  }

  // Krótka przerwa pomaga urządzeniom, które opóźniają restart usług lokalizacji.
  await new Promise((resolve) => setTimeout(resolve, 400));

  return ensureVehicleLocationTracking();
}

export async function getVehicleLocationConfig(){
  const cfg=await getConfig();
  const token=await getLocationDeviceToken();
  if(token&&API_BASE_URL){try{const assignment=await getDeviceAssignment(token);if(assignment)return {...cfg,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||'',enabled:cfg.enabled===true};}catch{}}
  return cfg;
}
