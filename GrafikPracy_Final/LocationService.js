import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import {Platform, AppState} from 'react-native';
import {API_BASE_URL, apiPostGps} from './apiClient';
import {normalizeVehicleId, distanceMeters} from './locationGeo';
import {buildGpsPointId,normalizePendingGpsQueue,normalizePendingGpsQueueSegments,appendPendingGpsQueueSegment,removePendingGpsQueueSegmentItem,updatePendingGpsQueueSegmentItem,getGpsQueueRetryDelay,MAX_PENDING_GPS_POINTS} from './locationQueuePolicy';
import {createLocationOptions} from './locationOptions';
import {evaluateTrackingHealth} from './locationRecoveryPolicy';
import {evaluateTrackingStart,evaluateTrackingPermissions,evaluateTrackingTaskTransition,shouldStopTrackingTask} from './locationLifecyclePolicy';
export {normalizeVehicleId} from './locationGeo';

export const LOCATION_TASK_NAME='3gf-vehicle-location-v2';
export const LOCATION_CONFIG_KEY='3gf-location-config-v2';
export const LOCATION_CURRENT_KEY='3gf-location-current-v2';
export const LOCATION_DEVICE_TOKEN_KEY='3gf-location-device-token-v1';
export const LOCATION_DIAGNOSTICS_KEY='3gf-location-diagnostics-v1';
const LOCATION_OPTIONS_VERSION=5;
const STALE_THRESHOLD_MS = 4 * 60 * 1000; // brak lokalnego pomiaru przez 4 minuty
const LOCATION_PENDING_QUEUE_KEY = '3gf-location-pending-queue-v1';
const LOCATION_PENDING_QUEUE_INDEX_KEY = '3gf-location-pending-queue-index-v2';
const LOCATION_PENDING_QUEUE_SEGMENT_PREFIX = '3gf-location-pending-queue-segment-v2-';
const LOCATION_PENDING_QUEUE_RECOVERY_PREFIX = '3gf-location-pending-queue-recovery-v2-';
const MAX_GPS_QUEUE_FLUSH_PER_PASS = 20;
const RECOVERY_COOLDOWN_MS = 2 * 60 * 1000;
let ensureTrackingPromise = null;



const getConfig=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
export const getLocationDeviceToken=()=>AsyncStorage.getItem(LOCATION_DEVICE_TOKEN_KEY);
export const getLocationDiagnostics=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_DIAGNOSTICS_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
const patchDiagnostics=async patch=>{try{const old=await getLocationDiagnostics();await AsyncStorage.setItem(LOCATION_DIAGNOSTICS_KEY,JSON.stringify({...old,...patch}));}catch(error){console.log('LOCATION_DIAGNOSTICS_WRITE_ERROR',error?.message||error);}};

const GPS_QUEUE_RETRY_BASE_MS=15000;
const GPS_QUEUE_RETRY_MAX_MS=30*60*1000;
const pendingGpsSegmentKey=id=>LOCATION_PENDING_QUEUE_SEGMENT_PREFIX+id;
const pendingGpsRecoveryKey=()=>LOCATION_PENDING_QUEUE_RECOVERY_PREFIX+Date.now()+'-'+Math.random().toString(36).slice(2,8);

const preservePendingGpsQueueRaw=async(raw,reason)=>{
  if(typeof raw!=='string')return;
  const key=pendingGpsRecoveryKey();
  await AsyncStorage.setItem(key,raw);
  await patchDiagnostics({pendingGpsQueueRecoveryBackupKey:key,pendingGpsQueueRecoveryReason:reason,pendingGpsQueueRecoveryAt:Date.now()});
};

const readPendingGpsQueueSegments=async()=>{
  const keys=await AsyncStorage.getAllKeys();
  const segmentKeys=keys.filter(key=>key.startsWith(LOCATION_PENDING_QUEUE_SEGMENT_PREFIX)).sort();
  const indexRaw=await AsyncStorage.getItem(LOCATION_PENDING_QUEUE_INDEX_KEY);
  let indexedIds=[],indexValid=false;
  if(indexRaw){
    try{
      const index=JSON.parse(indexRaw);
      if(index?.version!==2||!Array.isArray(index.segmentIds)||index.segmentIds.some(id=>typeof id!=='string'))throw new Error('GPS_QUEUE_INDEX_INVALID');
      indexedIds=index.segmentIds;
      indexValid=true;
    }catch(error){
      await preservePendingGpsQueueRaw(indexRaw,String(error?.message||error));
    }
  }
  const allIds=[...new Set([...indexedIds,...segmentKeys.map(key=>key.slice(LOCATION_PENDING_QUEUE_SEGMENT_PREFIX.length))])].sort();
  let segments=[];
  for(const id of allIds){
    const raw=await AsyncStorage.getItem(pendingGpsSegmentKey(id));
    if(raw===null)continue;
    try{
      const items=normalizePendingGpsQueue(JSON.parse(raw));
      if(items.length)segments.push({id,items});
    }catch(error){
      await preservePendingGpsQueueRaw(raw,'GPS_QUEUE_SEGMENT_INVALID_'+id);
      await patchDiagnostics({pendingGpsQueueCorrupt:true,pendingGpsQueueReadError:String(error?.message||error).slice(0,240),pendingGpsQueueReadErrorAt:Date.now()});
      throw new Error('GPS_QUEUE_SEGMENT_RECOVERY_REQUIRED_'+id);
    }
  }
  const legacyRaw=await AsyncStorage.getItem(LOCATION_PENDING_QUEUE_KEY);
  const indexedSegmentsMissing=indexValid&&indexedIds.some(id=>!segments.some(segment=>segment.id===id));
  if(indexedSegmentsMissing&&legacyRaw===null){
    const missingIds=indexedIds.filter(id=>!segments.some(segment=>segment.id===id));
    await patchDiagnostics({pendingGpsQueueMissingSegments:missingIds,pendingGpsQueueMissingSegmentsAt:Date.now()});
    throw new Error('GPS_QUEUE_INDEX_REFERENCES_MISSING_SEGMENTS');
  }
  if(legacyRaw!==null&&(!indexValid||indexedSegmentsMissing)){
    let legacyItems;
    try{legacyItems=normalizePendingGpsQueue(JSON.parse(legacyRaw));}
    catch(error){
      await preservePendingGpsQueueRaw(legacyRaw,'GPS_QUEUE_LEGACY_INVALID');
      await patchDiagnostics({pendingGpsQueueCorrupt:true,pendingGpsQueueReadError:String(error?.message||error).slice(0,240),pendingGpsQueueReadErrorAt:Date.now()});
      throw new Error('GPS_QUEUE_LEGACY_RECOVERY_REQUIRED');
    }
    const existingIds=new Set(segments.flatMap(segment=>segment.items.map(item=>String(item.vehicleId)+'|'+item.payload.pointId)));
    const existingSegmentIds=new Set(segments.map(segment=>segment.id));
    const missingItems=legacyItems.filter(item=>!existingIds.has(String(item.vehicleId)+'|'+item.payload.pointId));
    let next=segments;
    if(missingItems.length&&indexValid&&indexedSegmentsMissing){
      let offset=0;
      for(const missingId of indexedIds.filter(id=>!existingSegmentIds.has(id))){
        if(offset>=missingItems.length)break;
        const chunk=missingItems.slice(offset,offset+MAX_PENDING_GPS_POINTS);
        next.push({id:missingId,items:chunk});
        offset+=chunk.length;
      }
      const remaining=missingItems.slice(offset);
      if(remaining.length){
        const nextNumber=next.reduce((max,segment)=>{
          const match=/^(\\d+)$/.exec(segment.id);
          return match?Math.max(max,Number(match[1])):max;
        },0)+1;
        next.push({id:String(nextNumber).padStart(8,'0'),items:remaining});
      }
    }else if(missingItems.length){
      next.push({id:'00000000',items:missingItems});
    }
    next.sort((a,b)=>a.id.localeCompare(b.id));
    for(const segment of next)await AsyncStorage.setItem(pendingGpsSegmentKey(segment.id),JSON.stringify(segment.items));
    await AsyncStorage.setItem(LOCATION_PENDING_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:next.map(segment=>segment.id)}));
    await AsyncStorage.removeItem(LOCATION_PENDING_QUEUE_KEY);
    segments=next;
  }else if(legacyRaw!==null&&indexValid){
    await AsyncStorage.removeItem(LOCATION_PENDING_QUEUE_KEY);
  }
  const actualIds=segments.map(segment=>segment.id);
  if(!indexValid||JSON.stringify(indexedIds)!==JSON.stringify(actualIds)){
    await AsyncStorage.setItem(LOCATION_PENDING_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:actualIds}));
  }
  const total=segments.reduce((sum,segment)=>sum+segment.items.length,0);
  await patchDiagnostics({
    pendingGpsQueueCorrupt:false,
    pendingGpsQueueReadError:null,
    pendingGpsQueueLength:total,
    pendingGpsQueueSegmentCount:segments.length,
    pendingGpsQueueActiveSegmentLength:segments[segments.length-1]?.items.length||0
  });
  return {segments,total};
};

const writePendingGpsQueueSegments=async(segments,previousSegments=[])=>{
  const normalized=normalizePendingGpsQueueSegments(segments);
  const previous=normalizePendingGpsQueueSegments(previousSegments);
  const previousById=new Map(previous.map(segment=>[segment.id,segment]));
  const activeIds=new Set(normalized.map(segment=>segment.id));
  for(const segment of normalized){
    const old=previousById.get(segment.id);
    if(!old||JSON.stringify(old.items)!==JSON.stringify(segment.items)){
      await AsyncStorage.setItem(pendingGpsSegmentKey(segment.id),JSON.stringify(segment.items));
    }
  }
  const previousIds=previous.map(segment=>segment.id);
  const nextIds=normalized.map(segment=>segment.id);
  if(JSON.stringify(previousIds)!==JSON.stringify(nextIds)){
    await AsyncStorage.setItem(LOCATION_PENDING_QUEUE_INDEX_KEY,JSON.stringify({version:2,segmentIds:nextIds}));
  }
  for(const segment of previous){
    if(!activeIds.has(segment.id))await AsyncStorage.removeItem(pendingGpsSegmentKey(segment.id));
  }
  await patchDiagnostics({
    pendingGpsQueueLength:normalized.reduce((sum,segment)=>sum+segment.items.length,0),
    pendingGpsQueueSegmentCount:normalized.length,
    pendingGpsQueueActiveSegmentLength:normalized[normalized.length-1]?.items.length||0
  });
};
const incrementDiagnostic=async (key,amount=1)=>{
  const d=await getLocationDiagnostics();
  await patchDiagnostics({[key]:(Number(d[key])||0)+amount});
};
const enqueuePendingGps=async(payload,vehicleId)=>{
  const normalizedVehicleId=normalizeVehicleId(vehicleId);
  const state=await readPendingGpsQueueSegments();
  const pointId=buildGpsPointId(payload);
  const item={payload:{...payload,pointId},vehicleId:normalizedVehicleId,queuedAt:Date.now(),attempts:0,nextAttemptAt:0};
  const appended=appendPendingGpsQueueSegment(state.segments,item);
  if(appended.segmentLimitReached){
    await incrementDiagnostic('pendingGpsQueueSegmentLimitReached');
    throw new Error('GPS_QUEUE_SEGMENT_LIMIT_REACHED');
  }
  if(appended.accepted)await writePendingGpsQueueSegments(appended.segments,state.segments);
};
let gpsQueueFlushPromise=null;
const flushPendingGpsQueue=async(token,vehicleId)=>{
  if(gpsQueueFlushPromise)return gpsQueueFlushPromise;
  gpsQueueFlushPromise=(async()=>{
    let state=await readPendingGpsQueueSegments();
    if(!state.total){await patchDiagnostics({pendingGpsQueueLength:0});return true;}
    const normalizedVehicleId=normalizeVehicleId(vehicleId);
    await patchDiagnostics({lastQueueFlushAttemptAt:Date.now()});
    let sent=0;
    while(sent<MAX_GPS_QUEUE_FLUSH_PER_PASS){
      let selected=null;
      for(const segment of state.segments){
        const index=segment.items.findIndex(item=>normalizeVehicleId(item.vehicleId)===normalizedVehicleId);
        if(index>=0){selected={segmentId:segment.id,index,item:segment.items[index]};break;}
      }
      if(!selected)break;
      const item=selected.item,at=Date.now();
      if(Number(item.nextAttemptAt||0)>at)break;
      try{
        await apiPostGps(item.payload,token);
        const removed=removePendingGpsQueueSegmentItem(state.segments,normalizedVehicleId,item.payload.pointId);
        if(!removed.removed)throw new Error('GPS_QUEUE_ACK_ITEM_NOT_FOUND');
        await writePendingGpsQueueSegments(removed.segments,state.segments);
        state=await readPendingGpsQueueSegments();
        sent++;
        await patchDiagnostics({lastQueueUploadAt:Date.now(),lastSuccessfulQueueFlushAt:Date.now(),lastQueueUploadError:null});
      }catch(error){
        const attempts=Number(item.attempts||0)+1;
        const delay=getGpsQueueRetryDelay(attempts,GPS_QUEUE_RETRY_BASE_MS,GPS_QUEUE_RETRY_MAX_MS);
        const updated=updatePendingGpsQueueSegmentItem(state.segments,normalizedVehicleId,item.payload.pointId,{attempts,nextAttemptAt:at+delay,lastErrorAt:at});
        if(updated.updated)await writePendingGpsQueueSegments(updated.segments,state.segments);
        state=await readPendingGpsQueueSegments();
        await patchDiagnostics({lastQueueUploadError:String(error?.message||error||'unknown').slice(0,240),lastQueueUploadErrorAt:at,pendingGpsQueueRetries:(Number((await getLocationDiagnostics()).pendingGpsQueueRetries)||0)+1});
        return false;
      }
    }
    return !state.segments.some(segment=>segment.items.some(item=>normalizeVehicleId(item.vehicleId)===normalizedVehicleId));
  })();
  try{return await gpsQueueFlushPromise;}finally{gpsQueueFlushPromise=null;}
};
export const setLocationDeviceToken=async token=>{const value=String(token||'').trim();if(value)await AsyncStorage.setItem(LOCATION_DEVICE_TOKEN_KEY,value);else await AsyncStorage.removeItem(LOCATION_DEVICE_TOKEN_KEY);return value;};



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

const LOCATION_OPTIONS=createLocationOptions(Location.Accuracy.High);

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
    pointId:buildGpsPointId({observedAt:Number(location.timestamp||now),latitude:Number(c.latitude),longitude:Number(c.longitude)})
  };

  // Trwały zapis lokalny musi zakończyć się przed jakąkolwiek próbą sieciową.
  await enqueuePendingGps(payload,cfg.vehicleId);
  try{await flushPendingGpsQueue(deviceToken,cfg.vehicleId);}catch(error){
    await patchDiagnostics({lastQueueFlushError:String(error?.message||error).slice(0,240),lastQueueFlushErrorAt:Date.now()});
  }
  const remainingState=await readPendingGpsQueueSegments();
  const currentVehicleId=normalizeVehicleId(cfg.vehicleId);
  const currentPointWasSent=!remainingState.segments.some(segment=>segment.items.some(item=>normalizeVehicleId(item.vehicleId)===currentVehicleId&&item.payload?.pointId===payload.pointId));
  if(!currentPointWasSent)return;

  try{
    await patchDiagnostics({lastUploadAt:Date.now(),lastLiveUploadAt:Date.now(),lastSuccessfulUploadAt:Date.now(),lastUploadError:null,lastUploadErrorAt:null});
    const assignedVehicleId=normalizeVehicleId(cfg.vehicleId);
    const local={...payload,vehicleId:assignedVehicleId,registration:cfg.registration||'',receivedAt:Date.now()};
    let previous=null;
    try{const raw=await AsyncStorage.getItem(LOCATION_CURRENT_KEY);previous=raw?JSON.parse(raw):null;}catch{}
    if(!previous||Number(payload.observedAt)>=Number(previous.observedAt||0)){
      const moved=previous?distanceMeters(previous,payload):Infinity;
      const historyAt=Number(previous?.historyAt||0);
      local.historyAt=!previous||moved>=80||now-historyAt>=120000?now:historyAt;
      await AsyncStorage.setItem(LOCATION_CURRENT_KEY,JSON.stringify(local));
    }
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now()});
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
  const preflight=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL)});
  if(!preflight.ok && preflight.reason!=='device-not-assigned')return preflight;
  const token=await getLocationDeviceToken();
  const tokenCheck=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL),tokenPresent:Boolean(token)});
  if(!tokenCheck.ok && tokenCheck.reason!=='device-not-assigned')return tokenCheck;
  if(!token)return {ok:false,reason:'device-token-missing'};
  const assignment=await getDeviceAssignment(token);
  const assignmentCheck=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL),tokenPresent:true,assignmentVehicleId:assignment?.vehicleId});
  if(!assignmentCheck.ok)return assignmentCheck;
  // Centralne przypisanie z API jest jedynym źródłem prawdy.
  // Lokalnie zapisany numer auta może być nieaktualny po zmianie przypisania
  // przez administratora, dlatego nie blokujemy startu GPS porównaniem z cache.
  const fg=await Location.requestForegroundPermissionsAsync();
  let permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled:true,background:'granted'});
  if(!permissionCheck.ok)return permissionCheck;
  const servicesEnabled=await Location.hasServicesEnabledAsync();
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:'granted'});
  if(!permissionCheck.ok)return permissionCheck;
  const bg=await Location.requestBackgroundPermissionsAsync();
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:bg.status});
  if(!permissionCheck.ok)return permissionCheck;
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
  const running=Platform.OS!=='web'&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if(shouldStopTrackingTask({platform:Platform.OS,running}))await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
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
  const {taskAgeMs,uploadAgeMs,taskStale,uploadStale,isStale,restartForStale} = evaluateTrackingHealth({
    now,trackingSince,lastTaskAt,lastLiveUploadAt,lastQueueUploadAt:diagnostics.lastQueueUploadAt,
    lastRecoveryAt:diagnostics.lastRecoveryAt,staleThresholdMs:STALE_THRESHOLD_MS,recoveryCooldownMs:RECOVERY_COOLDOWN_MS
  });

  let running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  let restarted = false;
  const optionsChanged = Number(cfg.optionsVersion || 0) !== LOCATION_OPTIONS_VERSION;

  const taskTransition=evaluateTrackingTaskTransition({running,optionsChanged,restartForStale});
  if (taskTransition.stop) {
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

  if (!running && taskTransition.start) {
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
    const running=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if (shouldStopTrackingTask({platform:Platform.OS,running})) {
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
