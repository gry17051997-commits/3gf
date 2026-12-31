import AsyncStorage from '@react-native-async-storage/async-storage';
import * as TaskManager from 'expo-task-manager';
import * as Location from 'expo-location';
import {Platform, AppState} from 'react-native';
import {API_BASE_URL, apiPostGps} from './apiClient';
import {consent} from './trackingConsentStore';
import {normalizeVehicleId, distanceMeters} from './locationGeo';
import {buildGpsPointId,normalizePendingGpsQueue,normalizePendingGpsQueueSegments,appendPendingGpsQueueSegment,removePendingGpsQueueSegmentItem,updatePendingGpsQueueSegmentItem,getGpsQueueRetryDelay,MAX_PENDING_GPS_POINTS} from './locationQueuePolicy';
import {readQueueSegmentsFromIndex,persistQueueSegmentsTransaction} from './locationQueueStorage';
import {createLocationOptions} from './locationOptions';
import {evaluateTrackingHealth} from './locationRecoveryPolicy';
import {evaluateTrackingStart,evaluateTrackingPermissions,evaluateTrackingTaskTransition,shouldStopTrackingTask,androidLocationPermissionQuality} from './locationLifecyclePolicy';
import {createGpsHealthDiagnostics,confirmedGpsAckKind} from './gpsHealthDiagnostics.mjs';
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
const gpsHealth=createGpsHealthDiagnostics({storage:AsyncStorage});
export const getGpsHealthEvidence=manualStartedAtMs=>gpsHealth.read(manualStartedAtMs);
export async function getGpsTaskRegistration(){
  if(Platform.OS==='web')return null;
  try{const registered=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);return typeof registered==='boolean'?registered:null;}
  catch{return null;}
}

// Serialize task/config changes only. Never hold this queue over HTTP or a fix.
let stateTail=Promise.resolve();
let stopped=false,stopUnconfirmed=false;
function serialized(fn){
  const run=stateTail.then(fn);
  stateTail=run.catch(()=>{});
  return run;
}
const disabled={ok:false,reason:'disabled'};
const live=g=>!!g&&!stopped&&consent.active()===g;
const allowed=(cfg,g)=>{
  if(!live(g))return false;
  if(cfg.enabled===true&&cfg.trackingGeneration===g)return true;
  // The active generation lost matching durable config. Never revive that
  // authority on a later successful read; only explicit START can establish it.
  consent.disarmIfCurrent(g);
  return false;
};

const getConfig=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_CONFIG_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
export const getLocationDeviceToken=()=>AsyncStorage.getItem(LOCATION_DEVICE_TOKEN_KEY);
export const getLocationDiagnostics=async()=>{try{const raw=await AsyncStorage.getItem(LOCATION_DIAGNOSTICS_KEY);return raw?JSON.parse(raw):{};}catch{return{};}};
// Read the actual current foreground permission without prompting or changing the tracker.
export async function getLocationPermissionQuality(){
  if(Platform.OS!=='android')return 'not-applicable';
  try{return androidLocationPermissionQuality(Platform.OS,await Location.getForegroundPermissionsAsync());}
  catch{return 'unknown';}
}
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
const enqueuePendingGps=async(payloads,vehicleId)=>{
  const normalizedVehicleId=normalizeVehicleId(vehicleId);
  const state=await readPendingGpsQueueSegments();
  const previous=state.segments;
  const queued=[];
  for(const payload of payloads){
    const item={payload,vehicleId:normalizedVehicleId,queuedAt:Date.now(),attempts:0,nextAttemptAt:0};
    try{
      const appended=appendPendingGpsQueueSegment(state.segments,item);
      if(appended.segmentLimitReached){
        await incrementDiagnostic('pendingGpsQueueSegmentLimitReached');
        throw new Error('GPS_QUEUE_SEGMENT_LIMIT_REACHED');
      }
      if(appended.accepted)state.segments=appended.segments;
      queued.push(payload);
    }catch(error){
      if(payloads.length===1)throw error;
      await patchDiagnostics({lastSaveError:String(error?.message||error).slice(0,240),lastSaveErrorAt:Date.now()});
    }
  }
  // One journal commit per native batch, before the first network wait.
  if(state.segments!==previous){
    await writePendingGpsQueueSegments(state.segments,previous);
    gpsHealth.record({type:'queue',outcome:'committed',atMs:Date.now()});
  }
  return queued;
};
// Serialize complete local read/modify/write operations, never an HTTP wait.
let queueTail=Promise.resolve();
function withLocalQueue(operation){
  const run=queueTail.then(operation);
  queueTail=run.catch(()=>{});
  return run;
}

let gpsQueueFlushPromise=null;
let requestedFlush=null;

async function flushPass(context){
  const apiPostGps=context.post;
  const {token,vehicleId}=context;
  const normalizedVehicleId=normalizeVehicleId(vehicleId);
  const matches=item=>normalizeVehicleId(item.vehicleId)===normalizedVehicleId;
  await patchDiagnostics({lastQueueFlushAttemptAt:Date.now()});
  for(let sent=0;sent<MAX_GPS_QUEUE_FLUSH_PER_PASS;sent++){
    const item=await withLocalQueue(async()=>{
      const state=await readPendingGpsQueueSegments();
      for(const segment of state.segments){
        const first=segment.items.find(matches);
        if(first)return first;
      }
    });
    if(!item)return 'empty';
    if(!await context.stillAssigned()){
      gpsHealth.record({type:'transport',outcome:'blocked',atMs:Date.now()});
      return 'blocked';
    }
    const at=Date.now();
    if(Number(item.nextAttemptAt||0)>at){
      gpsHealth.record({type:'transport',outcome:'backoff',atMs:at});
      return 'blocked';
    }
    const pointId=item.payload.pointId;
    try{
      const response=await apiPostGps(item.payload,token);
      // Observational only; a nonconforming response does not change sending
      // or dequeue behavior in this diagnostics stage.
      try{
        const kind=confirmedGpsAckKind(response,{pointId,observedAt:item.payload.observedAt,
          vehicleMatches:typeof response?.vehicleId==='string'&&!!response.vehicleId&&normalizeVehicleId(response.vehicleId)===normalizedVehicleId});
        gpsHealth.record({type:'transport',outcome:kind==='unverified'?'unverified':'ack',ackKind:kind,atMs:Date.now()});
      }catch{}
    }catch(error){
      gpsHealth.record({type:'transport',outcome:'error',atMs:Date.now()});
      try{await withLocalQueue(async()=>{
        const state=await readPendingGpsQueueSegments();
        const attempts=Number(item.attempts||0)+1;
        const delay=getGpsQueueRetryDelay(attempts,GPS_QUEUE_RETRY_BASE_MS,GPS_QUEUE_RETRY_MAX_MS);
        const updated=updatePendingGpsQueueSegmentItem(state.segments,normalizedVehicleId,pointId,{attempts,nextAttemptAt:at+delay,lastErrorAt:at});
        if(updated.updated)await writePendingGpsQueueSegments(updated.segments,state.segments);
      });}catch(retryError){
        gpsHealth.record({type:'queue',outcome:'retry-error',atMs:Date.now()});
        throw retryError;
      }
      await patchDiagnostics({lastQueueUploadError:String(error?.message||error||'unknown').slice(0,240),lastQueueUploadErrorAt:at,pendingGpsQueueRetries:(Number((await getLocationDiagnostics()).pendingGpsQueueRetries)||0)+1});
      return 'blocked';
    }
    // A callback may have appended more points since selection.
    try{await withLocalQueue(async()=>{
      const state=await readPendingGpsQueueSegments();
      const removed=removePendingGpsQueueSegmentItem(state.segments,normalizedVehicleId,item.payload.pointId);
      if(!removed.removed)throw new Error('GPS_QUEUE_ACK_ITEM_NOT_FOUND');
      await writePendingGpsQueueSegments(removed.segments,state.segments);
    });}catch(deleteError){
      gpsHealth.record({type:'queue',outcome:'delete-error',atMs:Date.now()});
      throw deleteError;
    }
    await patchDiagnostics({lastQueueUploadAt:Date.now(),lastSuccessfulQueueFlushAt:Date.now(),lastQueueUploadError:null});
  }
  return 'full';
}

// Coalesce arrivals while HTTP is pending. Clear ownership in the same turn
// as the final request check so a late enqueue cannot join a finished pass.
function flushPendingGpsQueue(context){
  requestedFlush=context;
  if(gpsQueueFlushPromise)return gpsQueueFlushPromise;
  gpsQueueFlushPromise=(async()=>{
    try{
      while(requestedFlush){
        const current=requestedFlush;
        requestedFlush=null;
        const result=await flushPass(current);
        if(result==='blocked'){
          // An error or backoff ends this sender even if more fixes arrived.
          if(!requestedFlush || (requestedFlush.token===current.token && requestedFlush.vehicleId===current.vehicleId))return;
        }
        if(result==='full'){
          requestedFlush=requestedFlush || current;
          await new Promise(resolve=>setTimeout(resolve,0));
        }
      }
    }finally{
      requestedFlush=null;
      gpsQueueFlushPromise=null;
    }
  })();
  return gpsQueueFlushPromise;
}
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

function locationPayload(location,observedAt){
  const c=location.coords;
  return {
    latitude:Number(c.latitude),
    longitude:Number(c.longitude),
    accuracy:Number(c.accuracy||0),
    altitude:Number(c.altitude||0),
    speed:Number.isFinite(c.speed)?Number(c.speed):null,
    heading:Number.isFinite(c.heading)?Number(c.heading):null,
    observedAt,
    pointId:buildGpsPointId({observedAt,latitude:Number(c.latitude),longitude:Number(c.longitude)})
  };

}
// Expo can deliver an old native task event after unregister + deliberate START.
// Admit only actual (never fabricated) observation times in the current process consent window.
function admittedObservations(locations,generation,receivedAt){
  if(!live(generation))return [];
  const floor=consent.observationFloor(generation);
  if(!Number.isSafeInteger(floor)||floor<=0||!Number.isSafeInteger(receivedAt)||receivedAt<floor){
    if(live(generation))consent.disarmIfCurrent(generation);
    return [];
  }
  const observations=[];
  for(const location of locations){
    const observedAt=location?.timestamp;
    if(location?.coords&&Number.isSafeInteger(observedAt)&&observedAt>=floor&&observedAt<=receivedAt){
      observations.push({location,observedAt});
    }
  }
  return observations;
}
async function persistLocations(observations,generation){
  if(!API_BASE_URL)return;
  const cfg=await getConfig();
  if(!allowed(cfg,generation))return;
  const deviceToken=await getLocationDeviceToken();
  if(!deviceToken)return;
  const now=Date.now();
  // Admission occurred on receipt; existing durable queue segments remain independently replayable.
  const payloads=observations.map(({location,observedAt})=>locationPayload(location,observedAt));
  if(!payloads.length)return;
  if(!live(generation))return;
  const queued=await enqueuePendingGps(payloads,cfg.vehicleId);
  if(!queued.length)return;
  const currentVehicleId=normalizeVehicleId(cfg.vehicleId);
  const stillAssigned=async()=>{
    const active=await getConfig();
    return allowed(active,generation)&&normalizeVehicleId(active.vehicleId)===currentVehicleId&&
      await getLocationDeviceToken()===deviceToken&&live(generation);
  };
  return {post:(payload,token)=>apiPostGps(payload,token,consent.transport(generation)),cfg,now,queued,currentVehicleId,stillAssigned,token:deviceToken,vehicleId:cfg.vehicleId};
}

async function saveLocation(location,generation,receivedAt=Date.now(),fromTask=false){
  const locations=Array.isArray(location)?location:[location];
  const observations=admittedObservations(locations,generation,receivedAt);
  if(!observations.length)return;
  if(fromTask&&live(generation)){
    const observedAt=observations.reduce((max,row)=>Math.max(max,row.observedAt),0);
    await patchDiagnostics({lastTaskAt:receivedAt,lastTaskError:null,lastTaskErrorAt:null,lastLocalObservedAt:observedAt});
  }
  let saved;
  try{saved=await withLocalQueue(()=>persistLocations(observations,generation));}
  catch(error){
    gpsHealth.record({type:'queue',outcome:'error',atMs:Date.now()});
    throw error;
  }
  if(!saved)return;
  try{
    await flushPendingGpsQueue(saved);
  }catch(error){
    await patchDiagnostics({lastQueueFlushError:String(error?.message||error).slice(0,240),lastQueueFlushErrorAt:Date.now()});
    return;
  }
  return withLocalQueue(()=>recordSentLocation(saved));
}

async function recordSentLocation({cfg,now,queued,currentVehicleId,stillAssigned}){
  const remainingState=await readPendingGpsQueueSegments();
  const pending=new Set(remainingState.segments.flatMap(segment=>segment.items
    .filter(item=>normalizeVehicleId(item.vehicleId)===currentVehicleId).map(item=>item.payload.pointId)));
  const payload=queued.reduce((latest,item)=>!pending.has(item.pointId)&&
    (!latest||item.observedAt>=latest.observedAt)?item:latest,null);
  if(!payload||!await stillAssigned())return;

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
      if(!await stillAssigned())return;
      await AsyncStorage.setItem(LOCATION_CURRENT_KEY,JSON.stringify(local));
    }
  }catch(error){
    const message=String(error?.message||error||'unknown');
    await patchDiagnostics({lastUploadError:message.slice(0,240),lastUploadErrorAt:Date.now()});
  }
}
// Background tasks are native-only. Avoid calling TaskManager APIs in web builds.
if(Platform.OS!=='web'&&!TaskManager.isTaskDefined(LOCATION_TASK_NAME)){
  TaskManager.defineTask(LOCATION_TASK_NAME,async({data,error})=>{
    const receivedAt=Date.now();
    const generation=consent.active();
    if(!generation){
      // A stale native registration may deliver a callback in a new process.
      // Do not observe/persist/upload it. Native cleanup ticket fences START.
      await cleanupOrphanLocationTask();
      return;
    }
    // Raw native timestamp only, including missing/invalid entries. No
    // coordinate, payload fallback, token or error text crosses this boundary.
    try{gpsHealth.recordCallback(Date.now(),data?.locations,!!error);}catch{}
    if(error){
      await patchDiagnostics({lastTaskError:String(error.message||error).slice(0,240),lastTaskErrorAt:Date.now()});
      return;
    }
    await patchDiagnostics({lastTaskInvocationAt:Date.now(),lastTaskBatchSize:Array.isArray(data?.locations)?data.locations.length:0});
    if(!data?.locations?.length)return;
    try{await saveLocation(data.locations,generation,receivedAt,true);}catch(saveError){
      await patchDiagnostics({lastSaveError:String(saveError?.message||saveError).slice(0,240),lastSaveErrorAt:Date.now()});
    }
  });
}

async function cleanupOrphanLocationTask(){
  // Avoid fencing a user's pending START when there is no stale task.
  try{if(!await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))return;}
  catch{return;}
  const ticket=consent.beginOrphanCleanup();
  if(!ticket)return;
  try{
    await serialized(async()=>{
      if(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)){
        await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      }
    });
  }catch{ /* no authority restored on cleanup failure */ }
  finally{consent.finishOrphanCleanup(ticket);}
}

export async function saveVehicleLocationAssignment(registration){
  const reg=String(registration||'').trim().toUpperCase();
  if(!reg)throw new Error('Brak numeru rejestracyjnego.');
  return serialized(async()=>{
    const old=await getConfig();
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,vehicleId:normalizeVehicleId(reg),registration:reg}));
    return {ok:true,vehicleId:normalizeVehicleId(reg),registration:reg};
  });
}

export async function startVehicleLocationTracking({vehicleId,registration}={}){
  const ticket=consent.fence();
  if(!ticket)return {ok:false,reason:'consent-unavailable'};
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
  let permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled:true,background:'granted',platform:Platform.OS,foregroundPermission:fg});
  if(!permissionCheck.ok)return permissionCheck;
  const servicesEnabled=await Location.hasServicesEnabledAsync();
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:'granted'});
  if(!permissionCheck.ok)return permissionCheck;
  const bg=await Location.requestBackgroundPermissionsAsync();
  permissionCheck=evaluateTrackingPermissions({foreground:fg.status,servicesEnabled,background:bg.status});
  if(!permissionCheck.ok)return permissionCheck;
  const generation=consent.generation();
  const started=await serialized(async()=>{
    if(ticket!==consent.fence()||AppState.currentState!=='active')return false;
    const old=await getConfig();
    // An older native registration is not proof of process consent. Retire it
    // before explicit activation; if cancellation is not confirmed, stay off.
    if(!consent.active()&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME)){
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      if(await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME))return false;
    }
    if(ticket!==consent.fence()||AppState.currentState!=='active')return false;
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,trackingGeneration:generation,enabled:true,optionsVersion:LOCATION_OPTIONS_VERSION,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||registration||''}));
    const confirmed=await getConfig();
    if(confirmed.enabled!==true||confirmed.trackingGeneration!==generation||AppState.currentState!=='active'||!await consent.activate(ticket,generation))return false;
    if(consent.active()!==generation)return false;
    stopped=false;
    stopUnconfirmed=false;
    gpsHealth.record({type:'session',outcome:'begin',atMs:Date.now()});
    const alreadyRunning=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
    if(!live(generation))return false;
    if(alreadyRunning && old.optionsVersion!==LOCATION_OPTIONS_VERSION){
      await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
    }
    if(!alreadyRunning || old.optionsVersion!==LOCATION_OPTIONS_VERSION){
      if(!live(generation))return false;
      await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME,LOCATION_OPTIONS);
    }
    return live(generation);
  });
  if(!started||!live(generation))return disabled;
  try{
    const fix=await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.Highest,mayShowUserSettingsDialog:true});
    gpsHealth.record({type:'one-shot',atMs:Date.now()});
    await saveLocation(fix,generation);
  }catch(e){console.log('LOCATION_INITIAL_FIX_ERROR',e);}
  if(!live(generation))return disabled;
  const startedAt=Date.now();
  gpsHealth.record({type:'session',outcome:'confirmed',atMs:startedAt});
  await patchDiagnostics({lastTrackingStartedAt:startedAt,lastManualStartAt:startedAt,lastStartError:null});
  if(!live(generation))return disabled;
  return {ok:true,vehicleId:assignment.vehicleId,registration:assignment.registration||''};
}

async function persistNativeStop(ticket){
  try{return await consent.stop(ticket)===true;}catch{return false;}
}

async function disableConfig(){
  try{
    const old=await getConfig();
    await AsyncStorage.setItem(LOCATION_CONFIG_KEY,JSON.stringify({...old,enabled:false}));
    return (await getConfig()).enabled===false;
  }catch{return false;}
}

export async function stopVehicleLocationTracking(){
  stopped=true;
  stopUnconfirmed=true;
  const ticket=consent.invalidate();
  const proof=persistNativeStop(ticket);
  return serialized(async()=>{
    try{
      const configOff=await disableConfig();
      stopUnconfirmed=!await proof&&!configOff;
      try{
        const running=Platform.OS!=='web'&&await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
        if(shouldStopTrackingTask({platform:Platform.OS,running}))await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      }finally{
        await withLocalQueue(()=>AsyncStorage.removeItem(LOCATION_CURRENT_KEY));
      }
    }finally{
      consent.finishStop(ticket);
      if(stopUnconfirmed)throw new Error('STOP_NOT_PERSISTED');
    }
  });
}

async function ensureVehicleLocationTrackingInternal() {
  if (Platform.OS === 'web' || !API_BASE_URL) return { ok: false, reason: 'unsupported' };

  const generation=consent.active();
  const cfg = await getConfig();
  if(!allowed(cfg,generation)){
    if(!consent.active())await cleanupOrphanLocationTask();
    return disabled;
  }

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
    if(!live(generation))return disabled;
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

  const optionsChanged = Number(cfg.optionsVersion || 0) !== LOCATION_OPTIONS_VERSION;
  let restarted=false;
    const failure=await serialized(async()=>{
    const latest=await getConfig();
    if(!allowed(latest,generation))return disabled;
    let running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);

    const taskTransition=evaluateTrackingTaskTransition({running,optionsChanged,restartForStale});
    if (taskTransition.stop) {
      if(!live(generation))return disabled;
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
      if(!live(generation))return disabled;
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
    if(!live(generation))return disabled;
    await AsyncStorage.setItem(
      LOCATION_CONFIG_KEY,
      JSON.stringify({
        ...latest,
        enabled: true,
        optionsVersion: LOCATION_OPTIONS_VERSION,
        vehicleId: normalizeVehicleId(assignment.vehicleId),
        registration: assignment.registration || cfg.registration || '',
      })
    );
  });
  if(failure)return failure;
  if(!live(generation))return disabled;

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
      if(!live(generation))return disabled;
      const freshLocation = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      gpsHealth.record({type:'one-shot',atMs:Date.now()});
      await saveLocation(freshLocation,generation);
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
    // Permission quality is informational during ordinary recovery.
    lastAndroidPermissionQuality:androidLocationPermissionQuality(Platform.OS,fg),
    lastPermissionQualityCheckedAt:Date.now(),
    lastEnsureError: null,
    lastEnsureErrorAt: null,
    lastEnsureRestarted: restarted,
    lastEnsureRestartReason: isStale ? 'gps-measurements-stale' : optionsChanged ? 'options-outdated' : restarted ? 'task-missing' : 'healthy',
    lastEnsureTaskAgeMs: Math.max(0, taskAgeMs),
    lastEnsureUploadAgeMs: Math.max(0, uploadAgeMs),
    lastEnsureTaskStale: taskStale,
    lastEnsureUploadStale: uploadStale,
  });

  if(!live(generation))return disabled;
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

  const generation=consent.active();
  const cfg = await getConfig();
  if(!allowed(cfg,generation))return disabled;

  await serialized(async()=>{
    try {
      const running=await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
      if(!live(generation))return disabled;
      if (shouldStopTrackingTask({platform:Platform.OS,running})) {
        await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
      }
    } catch (e) {
      await patchDiagnostics({
        lastForceRestartStopError: String(e?.message || e).slice(0, 200),
        lastForceRestartStopErrorAt: Date.now(),
      });
    }
  });

  // Krótka przerwa pomaga urządzeniom, które opóźniają restart usług lokalizacji.
  await new Promise((resolve) => setTimeout(resolve, 400));

  if(!live(generation))return disabled;
  return ensureVehicleLocationTracking();
}

export async function getVehicleLocationConfig(){
  const cfg=await getConfig();
  const token=await getLocationDeviceToken();
  const status=()=>({enabled:allowed(cfg,cfg.trackingGeneration),stopUnconfirmed,consentUnconfirmed:cfg.enabled===true&&!allowed(cfg,cfg.trackingGeneration)});
  if(token&&API_BASE_URL){try{const assignment=await getDeviceAssignment(token);if(assignment)return {...cfg,vehicleId:normalizeVehicleId(assignment.vehicleId),registration:assignment.registration||'',...status()};}catch{}}
  return {...cfg,...status()};
}
