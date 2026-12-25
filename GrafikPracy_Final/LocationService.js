import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import {Platform, AppState} from 'react-native';
import {API_BASE_URL, apiPostGps} from './apiClient';
import {normalizeVehicleId, distanceMeters} from './locationGeo';
import {buildGpsPointId,normalizePendingGpsQueue,normalizePendingGpsQueueSegments,appendPendingGpsQueueSegment,removePendingGpsQueueSegmentItem,updatePendingGpsQueueSegmentItem,getGpsQueueRetryDelay,MAX_PENDING_GPS_POINTS} from './locationQueuePolicy';
import {readQueueSegmentsFromIndex,persistQueueSegmentsTransaction} from './locationQueueStorage';
import {createLocationOptions} from './locationOptions';
import {evaluateTrackingHealth} from './locationRecoveryPolicy';
import {readTrackingConsent,writeTrackingConsent,revokeTrackingConsent,createTrackingGeneration} from './trackingConsentStore';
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
const LOCATION_PENDING_QUEUE_TRANSACTION_KEY = '3gf-location-pending-queue-transaction-v1';
const LOCATION_PENDING_QUEUE_SEGMENT_PREFIX = '3gf-location-pending-queue-segment-v2-';
const LOCATION_PENDING_QUEUE_RECOVERY_PREFIX = '3gf-location-pending-queue-recovery-v2-';
const MAX_GPS_QUEUE_FLUSH_PER_PASS = 20;
const RECOVERY_COOLDOWN_MS = 2 * 60 * 1000;
let ensureTrackingPromise = null;



const getConfig=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
// The native record and config are independently persisted. Neither alone can authorize sending.
const consentStatus=async cfg=>{
  if(cfg.enabled!==true)return 'disabled';
  if(typeof cfg.trackingGeneration!=='string'||!cfg.trackingGeneration)return 'legacy-unconfirmed';
  try{
    const record=await readTrackingConsent();
    if(record?.version!==1||typeof record.generation!=='string')return 'consent-unconfirmed';
    if(record.enabled===false)return 'stopped';
    if(record.enabled===true&&record.generation===cfg.trackingGeneration)return 'active';
    return 'consent-unconfirmed';
  }catch{return 'consent-unconfirmed';}
};
const hasTrackingConsent=async cfg=>(await consentStatus(cfg))==='active';
export const getLocationDeviceToken=()=>AsyncStorage.getItem(LOCATION_DEVICE_TOKEN_KEY);
export const getLocationDiagnostics=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_DIAGNOSTICS_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
const patchDiagnostics=async patch=>{try{const old=await getLocationDiagnostics();await AsyncStorage.setItem(LOCATION_DIAGNOSTICS_KEY,JSON.stringify({...old,...patch}));}catch(error){console.log('LOCATION_DIAGNOSTICS_WRITE_ERROR',error?.message||error);}};

const GPS_QUEUE_RETRY_BASE_MS=15000;
const GPS_QUEUE_RETRY_MAX_MS=30*60*1000;
const pendingGpsRecoveryKey=()=>LOCATION_PENDING_QUEUE_RECOVERY_PREFIX+Date.now()+'-'+Math.random().toString(36).slice(2,8);

const preservePendingGpsQueueRaw=async(raw,reason)=>{
  if(typeof raw!=='string')return;
  const key=pendingGpsRecoveryKey();
  await AsyncStorage.setItem(key,raw);
  await patchDiagnostics({pendingGpsQueueRecoveryBackupKey:key,pendingGpsQueueRecoveryReason:reason,pendingGpsQueueRecoveryAt:Date.now()});
};

const readPendingGpsQueueSegments=async()=>{
  let state=await readQueueSegmentsFromIndex({
    storage:AsyncStorage,
    indexKey:LOCATION_PENDING_QUEUE_INDEX_KEY,
    segmentPrefix:LOCATION_PENDING_QUEUE_SEGMENT_PREFIX,
    transactionKey:LOCATION_PENDING_QUEUE_TRANSACTION_KEY,
    normalizeQueue:normalizePendingGpsQueue
  });

  if(state.orphanIds.length){
    await patchDiagnostics({pendingGpsQueueOrphanSegmentIds:state.orphanIds,pendingGpsQueueOrphanDetectedAt:Date.now()});
  }else{
    await patchDiagnostics({pendingGpsQueueOrphanSegmentIds:[]});
  }

  const legacyRaw=await AsyncStorage.getItem(LOCATION_PENDING_QUEUE_KEY);
  if(!state.initialized&&legacyRaw!==null){
    let legacyItems;
    try{legacyItems=normalizePendingGpsQueue(JSON.parse(legacyRaw));}
    catch(error){
      await preservePendingGpsQueueRaw(legacyRaw,'GPS_QUEUE_LEGACY_INVALID');
      await patchDiagnostics({pendingGpsQueueCorrupt:true,pendingGpsQueueReadError:String(error?.message||error).slice(0,240),pendingGpsQueueReadErrorAt:Date.now()});
      throw new Error('GPS_QUEUE_LEGACY_RECOVERY_REQUIRED');
    }
    const legacySegments=[];
    for(let offset=0,index=1;offset<legacyItems.length;offset+=MAX_PENDING_GPS_POINTS,index++){
      legacySegments.push({id:String(index).padStart(8,'0'),items:legacyItems.slice(offset,offset+MAX_PENDING_GPS_POINTS)});
    }
    const committed=await persistQueueSegmentsTransaction({
      storage:AsyncStorage,
      indexKey:LOCATION_PENDING_QUEUE_INDEX_KEY,
      segmentPrefix:LOCATION_PENDING_QUEUE_SEGMENT_PREFIX,
      transactionKey:LOCATION_PENDING_QUEUE_TRANSACTION_KEY,
      nextSegments:legacySegments,
      previousSegments:[],
      normalizeQueue:normalizePendingGpsQueue,
      normalizeSegments:normalizePendingGpsQueueSegments
    });
    await AsyncStorage.removeItem(LOCATION_PENDING_QUEUE_KEY);
    state={...state,segments:committed,total:committed.reduce((sum,segment)=>sum+segment.items.length,0),initialized:true};
  }else if(!state.initialized){
    if(state.orphanIds.length)throw new Error('GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS');
    await persistQueueSegmentsTransaction({
      storage:AsyncStorage,
      indexKey:LOCATION_PENDING_QUEUE_INDEX_KEY,
      segmentPrefix:LOCATION_PENDING_QUEUE_SEGMENT_PREFIX,
      transactionKey:LOCATION_PENDING_QUEUE_TRANSACTION_KEY,
      nextSegments:[],
      previousSegments:[],
      normalizeQueue:normalizePendingGpsQueue,
      normalizeSegments:normalizePendingGpsQueueSegments
    });
    state=await readQueueSegmentsFromIndex({
      storage:AsyncStorage,
      indexKey:LOCATION_PENDING_QUEUE_INDEX_KEY,
      segmentPrefix:LOCATION_PENDING_QUEUE_SEGMENT_PREFIX,
      transactionKey:LOCATION_PENDING_QUEUE_TRANSACTION_KEY,
      normalizeQueue:normalizePendingGpsQueue
    });
  }else if(legacyRaw!==null){
    // A committed segmented index is authoritative. Keep the legacy bytes in
    // a recovery copy, but never merge stale legacy points back into an ACKed queue.
    await preservePendingGpsQueueRaw(legacyRaw,'GPS_QUEUE_LEGACY_SHADOWED_BY_COMMITTED_INDEX');
    await AsyncStorage.removeItem(LOCATION_PENDING_QUEUE_KEY);
  }

  await patchDiagnostics({
    pendingGpsQueueCorrupt:false,
    pendingGpsQueueReadError:null,
    pendingGpsQueueLength:state.total,
    pendingGpsQueueSegmentCount:state.segments.length,
    pendingGpsQueueActiveSegmentLength:state.segments[state.segments.length-1]?.items.length||0
  });
  return {segments:state.segments,total:state.total};
};

const writePendingGpsQueueSegments=async(segments,previousSegments=[])=>{
  const normalized=await persistQueueSegmentsTransaction({
    storage:AsyncStorage,
    indexKey:LOCATION_PENDING_QUEUE_INDEX_KEY,
    segmentPrefix:LOCATION_PENDING_QUEUE_SEGMENT_PREFIX,
    transactionKey:LOCATION_PENDING_QUEUE_TRANSACTION_KEY,
    nextSegments:segments,
    previousSegments,
    normalizeQueue:normalizePendingGpsQueue,
    normalizeSegments:normalizePendingGpsQueueSegments
  });
  await patchDiagnostics({
    pendingGpsQueueLength:normalized.reduce((sum,segment)=>sum+segment.items.length,0),
    pendingGpsQueueSegmentCount:normalized.length,
    pendingGpsQueueActiveSegmentLength:normalized[normalized.length-1]?.items.length||0
  });
  return normalized;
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
// STOP invalidates work synchronously, including callbacks waiting in saveQueue.
// Serialize only local state changes. STOP must never wait for an HTTP reply.
let trackingEpoch=0;
let trackingStopped=false;
let stopUnconfirmed=false;
let pendingStops=0;
let stateWrites=Promise.resolve();
// The current-position cache cannot block durable consent revocation.
let currentWrite=Promise.resolve();
const activeEpoch=epoch=>epoch===trackingEpoch && !trackingStopped;
function writeTrackingState(operation){
  const run=stateWrites.then(operation);
  stateWrites=run.catch(()=>{});
  return run;
}

let gpsQueueFlushPromise=null;
const flushPendingGpsQueue=async(token,vehicleId,epoch=trackingEpoch)=>{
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
      // A completed request still settles its own item. Recheck before each new dispatch.
      if(!activeEpoch(epoch) || !(await hasTrackingConsent(await getConfig())) || !activeEpoch(epoch))return false;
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
async function saveLocationInternal(location,epoch){
  if(!activeEpoch(epoch))return;
  if(!location?.coords||!API_BASE_URL)return;
  const cfg=await getConfig();
  if(!(await hasTrackingConsent(cfg))||!activeEpoch(epoch))return;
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
  if(!activeEpoch(epoch)||!(await hasTrackingConsent(await getConfig()))||!activeEpoch(epoch))return;
  await enqueuePendingGps(payload,cfg.vehicleId);
  try{await flushPendingGpsQueue(deviceToken,cfg.vehicleId,epoch);}catch(error){
    await patchDiagnostics({lastQueueFlushError:String(error?.message||error).slice(0,240),lastQueueFlushErrorAt:Date.now()});
  }
  if(!activeEpoch(epoch))return;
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
      if(activeEpoch(epoch) && (await hasTrackingConsent(await getConfig())) && activeEpoch(epoch)){
        const write=AsyncStorage.setItem(LOCATION_CURRENT_KEY,JSON.stringify(local));
        currentWrite=write.catch(()=>{});
        await write;
      }
    }
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now()});
  }
}
function saveLocation(location,epoch=trackingEpoch){
  if(!activeEpoch(epoch))return Promise.resolve();
  const run=saveQueue.then(()=>saveLocationInternal(location,epoch));
  saveQueue=run.catch(()=>{});
  return run;
}

// Background tasks are native-only. Avoid calling TaskManager APIs in web builds.
if(Platform.OS!=='web'&&!TaskManager.isTaskDefined(LOCATION_TASK_NAME)){
  TaskManager.defineTask(LOCATION_TASK_NAME,async({data,error})=>{
    const epoch=trackingEpoch;
    if(!activeEpoch(epoch))return;
    if(error){
      await patchDiagnostics({lastTaskError:String(error.message||error).slice(0,240),lastTaskErrorAt:Date.now()});
      return;
    }
    await patchDiagnostics({lastTaskInvocationAt:Date.now(),lastTaskBatchSize:Array.isArray(data?.locations)?data.locations.length:0});
    if(!data?.locations?.length)return;
    for(const location of data.locations){
      const coords=location?.coords||{};
      await patchDiagnostics({lastTaskAt:Date.now(),lastTaskError:null,lastTaskErrorAt:null,lastLocalObservedAt:Number(location.timestamp)||Date.now()});
      try{await saveLocation(location,epoch);}catch(saveError){await patchDiagnostics({lastSaveError:String(saveError?.message||saveError).slice(0,240),lastSaveErrorAt:Date.now()});}
    }
  });
}

export async function saveVehicleLocationAssignment(registration){
  const reg=String(registration||'').trim().toUpperCase();
  if(!reg)throw new Error('Brak numeru rejestracyjnego.');
  await writeTrackingState(async()=>{
    const old=await getConfig();
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,vehicleId:normalizeVehicleId(reg),registration:reg}));
  });
  return {ok:true,vehicleId:normalizeVehicleId(reg),registration:reg};
}

export async function startVehicleLocationTracking({vehicleId,registration}={}){
  const epoch=trackingEpoch;
  if(pendingStops)return {ok:false,reason:'stopping'};
  const preflight=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL)});
  if(!preflight.ok && preflight.reason!=='device-not-assigned')return preflight;
  const token=await getLocationDeviceToken();
  if(epoch!==trackingEpoch)return {ok:false,reason:'disabled'};
  const tokenCheck=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL),tokenPresent:Boolean(token)});
  if(!tokenCheck.ok && tokenCheck.reason!=='device-not-assigned')return tokenCheck;
  if(!token)return {ok:false,reason:'device-token-missing'};
  const assignment=await getDeviceAssignment(token);
  if(epoch!==trackingEpoch)return {ok:false,reason:'disabled'};
  const assignmentCheck=evaluateTrackingStart({platform:Platform.OS,appActive:AppState.currentState==='active',apiConfigured:Boolean(API_BASE_URL),tokenPresent:true,assignmentVehicleId:assignment?.vehicleId});
  if(!assignmentCheck.ok)return assignmentCheck;
  // Centralne przypisanie z API jest jedynym źródłem prawdy.
  // Lokalnie zapisany numer auta może być nieaktualny po zmianie przypisania
  // przez administratora, dlatego nie blokujemy startu GPS porównaniem z cache.
  const fg=await Location.requestForegroundPermissionsAsync();
  if(epoch!==trackingEpoch)return {ok:false,reason:'disabled'};
  let permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled:true,background:'granted'});
  if(!permissionCheck.ok)return permissionCheck;
  const servicesEnabled=await Location.hasServicesEnabledAsync();
  if(epoch!==trackingEpoch)return {ok:false,reason:'disabled'};
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:'granted'});
  if(!permissionCheck.ok)return permissionCheck;
  const bg=await Location.requestBackgroundPermissionsAsync();
  if(epoch!==trackingEpoch)return {ok:false,reason:'disabled'};
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:bg.status});
  if(!permissionCheck.ok)return permissionCheck;
  await writeTrackingState(async()=>{
    const old=await getConfig();
    if(epoch!==trackingEpoch)return;
    const generation=createTrackingGeneration();
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:true,trackingGeneration:generation,optionsVersion:LOCATION_OPTIONS_VERSION,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||registration||''}));
    if(epoch!==trackingEpoch)return;
    const stored=await getConfig();
    if(stored.enabled!==true||stored.trackingGeneration!==generation)throw new Error('START_CONFIG_NOT_CONFIRMED');
    if(epoch!==trackingEpoch)return;
    await writeTrackingConsent({version:1,generation,enabled:true});
    if(!(await hasTrackingConsent(stored)))throw new Error('START_CONSENT_NOT_CONFIRMED');
    if(epoch!==trackingEpoch)return;
    const alreadyRunning=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if(epoch!==trackingEpoch)return;
    if(alreadyRunning && old.optionsVersion!==LOCATION_OPTIONS_VERSION){
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
    if(epoch!==trackingEpoch)return;
    if(!alreadyRunning || old.optionsVersion!==LOCATION_OPTIONS_VERSION){
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME,LOCATION_OPTIONS);
    }
    if(epoch===trackingEpoch){trackingStopped=false;stopUnconfirmed=false;}
  });
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  try{await saveLocation(await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Highest,mayShowUserSettingsDialog:true}),epoch);}catch(e){console.log('LOCATION_INITIAL_FIX_ERROR',e);}
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  const startedAt=Date.now();
  await patchDiagnostics({lastTrackingStartedAt:startedAt,lastManualStartAt:startedAt,lastStartError:null});
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  return {ok:true,vehicleId:assignment.vehicleId,registration:assignment.registration||''};
}

async function persistStop(){
  // Start the two independent persistence attempts without waiting for either store.
  const nativeStop=(async()=>{
    if(Platform.OS==='web')return {confirmed:false};
    try{
      const generation=createTrackingGeneration();
      await writeTrackingConsent({version:1,generation,enabled:false});
      const verified=await readTrackingConsent();
      if(verified?.version!==1||verified.generation!==generation||verified.enabled!==false)throw Error('STOP_NATIVE_NOT_CONFIRMED');
      return {confirmed:true};
    }catch(error){
      // A full store may still allow the old authorization record to be removed.
      try{
        await revokeTrackingConsent();
        if(await readTrackingConsent()!==null)throw Error('STOP_NATIVE_REVOKE_NOT_CONFIRMED');
        return {confirmed:true,error};
      }catch{return {confirmed:false,error};}
    }
  })();
  const configStop=(async()=>{
    const old=await getConfig();
    try{
      await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:false}));
      const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);
      if(raw===null||JSON.parse(raw).enabled!==false)throw Error('STOP_CONFIG_NOT_CONFIRMED');
      return {confirmed:true};
    }catch(error){
      // Full JS store may still permit deletion. Never delete token or GPS queue.
      try{
        await AsyncStorage.removeItem(LOCATION_CONFIG_KEY);
        if(await AsyncStorage.getItem(LOCATION_CONFIG_KEY)!==null)throw Error('unconfirmed');
        return {confirmed:true,error};
      }catch{return {confirmed:false,error};}
    }
  })();
  const [native,config]=await Promise.all([nativeStop,configStop]);
  if(!native.confirmed&&!config.confirmed)throw new Error('STOP_NOT_PERSISTED: '+(config.error?.message||native.error?.message||'unconfirmed'));
  if(!config.confirmed)throw new Error('STOP_CONFIG_WRITE_FAILED: '+config.error?.message,{cause:config.error});
  if(config.error)throw config.error;
  if(native.error)throw new Error('STOP_NATIVE_WRITE_FAILED: '+native.error.message,{cause:native.error});
}

export async function stopVehicleLocationTracking(){
  trackingStopped=true;
  stopUnconfirmed=true;
  trackingEpoch++;
  pendingStops++;
  let completed=false;
  try{
    try{
      await writeTrackingState(async()=>{
        try{
          await persistStop();
        }finally{
          const running=Platform.OS!=='web'&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
          if(shouldStopTrackingTask({platform:Platform.OS,running}))await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
        }
      });
    }finally{
      // Epoch invalidation prevents new current writes. Wait only for an already
      // dispatched write before removing the cache, after consent is revoked.
      await currentWrite;
      await AsyncStorage.removeItem(LOCATION_CURRENT_KEY);
    }
    stopUnconfirmed=false;
    completed=true;
  }finally{
    if(!completed)stopUnconfirmed=true;
    pendingStops--;
  }
}

async function ensureVehicleLocationTrackingInternal() {
  return recoverTracking(false);
}

async function recoverTracking(force) {
  const epoch=trackingEpoch;
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if (Platform.OS === 'web' || !API_BASE_URL) return { ok: false, reason: 'unsupported' };

  const cfg = await getConfig();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  const status=await consentStatus(cfg);
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if(status!=='active')return {ok:false,reason:status==='stopped'?'disabled':status};

  const token = await getLocationDeviceToken();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if (!token) return { ok: false, reason: 'device-token-missing' };

  let assignment;
  try {
    assignment = await getDeviceAssignment(token);
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  } catch (e) {
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    // Chwilowy błąd sieci nie powinien wyłączać GPS ani kasować przypisania.
    assignment = { vehicleId: cfg.vehicleId, registration: cfg.registration };
    await patchDiagnostics({
      lastAssignmentFallbackAt: Date.now(),
      lastAssignmentFallbackError: String(e?.message || e).slice(0, 240),
    });
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  }
  if (!assignment?.vehicleId) {
    await patchDiagnostics({ lastEnsureError: 'device-not-assigned', lastEnsureErrorAt: Date.now() });
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    await stopVehicleLocationTracking();
    return { ok: false, reason: 'device-not-assigned' };
  }

  const fg = await Location.getForegroundPermissionsAsync();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  const bg = await Location.getBackgroundPermissionsAsync();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if (fg.status !== 'granted' || bg.status !== 'granted') {
    return { ok: false, reason: 'permission' };
  }
  const servicesEnabled=await Location.hasServicesEnabledAsync();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if (!servicesEnabled) {
    return { ok: false, reason: 'location-services-disabled' };
  }

  const diagnostics = await getLocationDiagnostics();
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  const now = Date.now();
  if (!Number(diagnostics.lastTrackingStartedAt || 0)) {
    diagnostics.lastTrackingStartedAt = now;
    await patchDiagnostics({ lastTrackingStartedAt: now });
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  }
  const trackingSince = Number(diagnostics.lastTrackingStartedAt || now);
  const lastTaskAt = Number(diagnostics.lastTaskAt || diagnostics.lastLocalObservedAt || 0);
  const lastLiveUploadAt = Number(diagnostics.lastLiveUploadAt || 0);
  const {taskAgeMs,uploadAgeMs,taskStale,uploadStale,isStale,restartForStale} = evaluateTrackingHealth({
    now,trackingSince,lastTaskAt,lastLiveUploadAt,lastQueueUploadAt:diagnostics.lastQueueUploadAt,
    lastRecoveryAt:diagnostics.lastRecoveryAt,staleThresholdMs:STALE_THRESHOLD_MS,recoveryCooldownMs:RECOVERY_COOLDOWN_MS
  });

  let restarted = false;
  const optionsChanged = Number(cfg.optionsVersion || 0) !== LOCATION_OPTIONS_VERSION;
  // Keep native transitions together. Network and fix requests stay outside the lock.
  const failure=await writeTrackingState(async()=>{
    if(!activeEpoch(epoch)||!(await hasTrackingConsent(await getConfig()))||!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    let running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    const taskTransition=evaluateTrackingTaskTransition({running,optionsChanged,restartForStale:force || restartForStale});
    if (taskTransition.stop) {
      try {
        await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
        if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
        running = false;
      } catch (e) {
        if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
        await patchDiagnostics({
          lastRestartStopError: String(e?.message || e).slice(0, 200),
          lastRestartStopErrorAt: Date.now(),
        });
        if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
        // Never attempt a second start if Android did not confirm the stop.
        running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
        if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
        if (running) {
          await patchDiagnostics({
            lastEnsureAt: Date.now(),
            lastEnsureError: 'GPS_RESTART_STOP_FAILED',
            lastEnsureErrorAt: Date.now(),
            lastEnsureRestarted: false,
          });
          if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
          return {ok:false,reason:'restart-stop-failed'};
        }
      }
    }

    if (!running && taskTransition.start) {
      if(force){
        await new Promise(resolve=>setTimeout(resolve,400));
      }
      if(!activeEpoch(epoch)||!(await hasTrackingConsent(await getConfig()))||!activeEpoch(epoch))return {ok:false,reason:'disabled'};
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, LOCATION_OPTIONS);
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
      restarted = true;
    }
  });
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  if(failure)return failure;
  if(restarted){
    const recoveredAt = Date.now();
    const currentDiagnostics = await getLocationDiagnostics();
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    await patchDiagnostics({
      lastRecoveryAt: recoveredAt,
      lastTrackingStartedAt: recoveredAt,
      recoveryCount: (Number(currentDiagnostics.recoveryCount) || 0) + 1,
      lastRecoveryReason: force ? 'forced' : optionsChanged ? 'options-outdated' : taskStale ? 'gps-measurements-stale' : 'task-missing',
    });
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
  }

  // Zapisz bieżące przypisanie i wersję opcji niezależnie od tego, czy task już działał.
  await writeTrackingState(async()=>activeEpoch(epoch) && (await hasTrackingConsent(await getConfig())) && activeEpoch(epoch) && AsyncStorage.setItem(
    LOCATION_CONFIG_KEY,
    JSON.stringify({
      ...cfg,
      enabled: true,
      optionsVersion: LOCATION_OPTIONS_VERSION,
      vehicleId: normalizeVehicleId(assignment.vehicleId),
      registration: assignment.registration || cfg.registration || '',
    })
  ));
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};

  // Ogranicz ręczne pobieranie pozycji: polling przypisania działa co 5 s,
  // ale ponawianie getCurrentPositionAsync w każdym cyklu może przeciążać GPS.
  // Po restarcie wykonaj jeden pomiar od razu, kolejne najwcześniej po 30 s.
  const lastFreshFixRequestAt = Number(diagnostics.lastFreshFixRequestAt || 0);
  const freshFixCooldownElapsed = now - lastFreshFixRequestAt >= 30 * 1000;
  const needsFreshFix = restarted || isStale || !lastTaskAt || now - lastTaskAt > 30 * 1000;
  if (needsFreshFix && (restarted || freshFixCooldownElapsed)) {
    const requestedAt = Date.now();
    await patchDiagnostics({ lastFreshFixRequestAt: requestedAt, lastFreshFixError: null });
    if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    try {
      const freshLocation = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
      await saveLocation(freshLocation,epoch);
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
      await patchDiagnostics({ lastFreshFixSuccessAt: Date.now(), lastFreshFixError: null });
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
    } catch (e) {
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
      await patchDiagnostics({
        lastFreshFixError: String(e?.message || e).slice(0, 240),
        lastFreshFixErrorAt: Date.now(),
      });
      if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};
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
  if(!activeEpoch(epoch))return {ok:false,reason:'disabled'};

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

  return recoverTracking(true);
}

export async function getVehicleLocationConfig(){
  const cfg=await getConfig();
  const trackingStatus=(stopUnconfirmed||pendingStops)?'stop-unconfirmed':trackingStopped?'stopped':await consentStatus(cfg);
  const effective={...cfg,enabled:trackingStatus==='active',trackingStatus};
  const token=await getLocationDeviceToken();
  if(token&&API_BASE_URL){try{const assignment=await getDeviceAssignment(token);if(assignment)return {...effective,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||''};}catch{}}
  return effective;
}
