import {readTripTiming} from './historyEvidence.js';
// Internal draft only. No import from App/TripHistoryPanel/API client.
// Projection contract: GP #246/#248; capability advertisement not deployed.
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const tripId=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const range=v=>v==='recent'||v==='older';
const scalar=v=>v===null||typeof v==='string'||typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v);
const primitive=(v,k)=>exact(v,k)&&Object.values(v).every(scalar);
const pointKeys=['id','latitude','longitude','accuracy','altitude','speedKmh','heading','observedAt','receivedAt','driverKey','driverName','driverColor','shiftDate','shiftNumber','shiftStartedAt','shiftEndedAt'];
const stopKeys=['id','startedAt','endedAt','durationSeconds','latitude','longitude','accuracy','estimated'];
const warehouseKeys=['id','type','warehouseName','startedAt','endedAt','durationSeconds','latitude','longitude','vehicleId','driverKey','driverName'];
const timingKeys=['version','wallMs','recognizedDrivingMs','recognizedDrivingDistanceMeters','verifiedStationaryMs','longSampleGapMs','unclassifiedMs'];
const tripScalars=['id','vehicleId','driverKey','driverName','driverColor','shiftDate','shiftNumber','shiftStartedAt','shiftEndedAt','startedAt','endedAt','pointCount','distanceKm','distanceMetersExact','durationSeconds','drivingSeconds','stopSeconds','averageSpeedKmh','averageIncludingStopsKmh','maxSpeedKmh','startWarehouse','endWarehouse','completed','activityStatus'];
const baseKeys=['vehicleId','registration','name','routeCommandPending','routeReviewRequired'];
const dateTime=v=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))return false;
 const n=Date.parse(v);return Number.isFinite(n)&&new Date(n).toISOString().slice(0,19)===v.slice(0,19);};
const stringOrNull=v=>v===null||typeof v==='string';
const intOrNull=v=>v===null||Number.isSafeInteger(v);
const nonneg=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
const metric=v=>v===null||nonneg(v);
const seconds=v=>v===null||Number.isSafeInteger(v)&&v>=0;
const isoOrNull=v=>v===null||dateTime(v);
const id=v=>typeof v==='string'&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=9223372036854775807n;
const shiftFields=v=>['driverKey','driverName','driverColor','shiftDate'].every(k=>stringOrNull(v[k]))&&intOrNull(v.shiftNumber)&&isoOrNull(v.shiftStartedAt)&&isoOrNull(v.shiftEndedAt);
const ordered=v=>dateTime(v.startedAt)&&dateTime(v.endedAt)&&Date.parse(v.startedAt)<=Date.parse(v.endedAt);
const inside=(v,t)=>Date.parse(v.startedAt)>=Date.parse(t.startedAt)&&Date.parse(v.endedAt)<=Date.parse(t.endedAt);
const withinSeconds=v=>seconds(v.durationSeconds)&&(v.durationSeconds===null||v.durationSeconds<=Math.round((Date.parse(v.endedAt)-Date.parse(v.startedAt))/1000));
const safeStop=(v,t)=>primitive(v,stopKeys)&&typeof v.id==='string'&&/^stop-[1-9][0-9]{0,18}$/.test(v.id)&&ordered(v)&&inside(v,t)&&withinSeconds(v)&&
 coord({latitude:v.latitude,longitude:v.longitude})&&metric(v.accuracy)&&typeof v.estimated==='boolean';
const safeWarehouse=(v,vehicle)=>primitive(v,warehouseKeys)&&typeof v.id==='string'&&/^warehouse-stop-[1-9][0-9]{0,18}$/.test(v.id)&&v.vehicleId===vehicle&&v.type==='warehouse_stop'&&typeof v.warehouseName==='string'&&ordered(v)&&withinSeconds(v)&&coord({latitude:v.latitude,longitude:v.longitude})&&stringOrNull(v.driverKey)&&stringOrNull(v.driverName);
const safePoint=(p,t)=>primitive(p,pointKeys)&&id(p.id)&&coord({latitude:p.latitude,longitude:p.longitude})&&
 metric(p.accuracy)&&(p.altitude===null||typeof p.altitude==='number'&&Number.isFinite(p.altitude))&&
 (p.speedKmh===null||nonneg(p.speedKmh)&&p.speedKmh<=200)&&(p.heading===null||p.heading===-1||nonneg(p.heading)&&p.heading<=360)&&
 dateTime(p.observedAt)&&Date.parse(p.observedAt)>=Date.parse(t.startedAt)&&Date.parse(p.observedAt)<=Date.parse(t.endedAt)&&isoOrNull(p.receivedAt)&&shiftFields(p);
const validActivity=t=>['completed','historical_unconfirmed','recent_open'].includes(t.activityStatus)&&
 (t.activityStatus!=='completed'||t.completed===true)&&(t.activityStatus!=='recent_open'||t.completed===false&&
 Number.isSafeInteger(t.activityAsOf)&&Number.isSafeInteger(t.activityExpiresAt)&&t.activityExpiresAt===Date.parse(t.endedAt)+180000&&t.activityAsOf>=Date.parse(t.endedAt)&&t.activityAsOf<=t.activityExpiresAt);
const safeMetrics=t=>['distanceKm','distanceMetersExact','averageSpeedKmh','averageIncludingStopsKmh','maxSpeedKmh'].every(k=>metric(t[k]))&&
 withinSeconds(t)&&seconds(t.drivingSeconds)&&seconds(t.stopSeconds)&&
 (t.durationSeconds===null||t.drivingSeconds===null||t.drivingSeconds<=t.durationSeconds)&&
 (t.durationSeconds===null||t.stopSeconds===null||t.stopSeconds<=t.durationSeconds)&&
 (t.durationSeconds===null||t.drivingSeconds===null||t.stopSeconds===null||t.drivingSeconds+t.stopSeconds===t.durationSeconds);
const frozenCopy=v=>Array.isArray(v)?Object.freeze(v.map(frozenCopy)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,frozenCopy(x)]))):v;
const coord=v=>primitive(v,['latitude','longitude'])&&Number.isFinite(v.latitude)&&Math.abs(v.latitude)<=90&&Number.isFinite(v.longitude)&&Math.abs(v.longitude)<=180;
function validTrip(t,vehicle,detail){
 const keys=[...tripScalars,'start','end','stops','timingEvidence',...(detail?['points']:[]),...(t?.activityStatus==='recent_open'?['activityAsOf','activityExpiresAt']:[])];
 return exact(t,keys)&&tripId(t.id)&&t.vehicleId===vehicle&&tripScalars.every(k=>scalar(t[k]))&&
  ordered(t)&&shiftFields(t)&&stringOrNull(t.startWarehouse)&&stringOrNull(t.endWarehouse)&&
  Number.isSafeInteger(t.pointCount)&&t.pointCount>0&&t.pointCount<=120000&&typeof t.completed==='boolean'&&validActivity(t)&&safeMetrics(t)&&
  coord(t.start)&&coord(t.end)&&Array.isArray(t.stops)&&t.stops.every(s=>safeStop(s,t))&&new Set(t.stops.map(x=>x.id)).size===t.stops.length&&
  (t.timingEvidence===null||primitive(t.timingEvidence,timingKeys)&&readTripTiming(t).evidence!==null)&&
  (!detail||Array.isArray(t.points)&&t.points.length===t.pointCount&&t.points.length<=40000&&t.points.every(p=>safePoint(p,t))&&
   new Set(t.points.map(p=>p.id)).size===t.points.length&&t.points.every((p,i)=>i===0||Date.parse(p.observedAt)>=Date.parse(t.points[i-1].observedAt)));
}
// Token is read anew by a future transport before dispatch and after response.
// It is used only to compare ephemeral request/current scope; never returned or persisted.
export function validReadContext(c){
 return !!c&&uuid(c.actorId)&&uuid(c.vehicleId)&&range(c.range)&&typeof c.token==='string'&&c.token.length>0&&
  Number.isSafeInteger(c.sequence)&&c.sequence>=0&&(c.tripId===null||tripId(c.tripId))&&
  typeof c.matched==='boolean'&&(c.tripId!==null||!c.matched);
}
export function sameReadContext(a,b){
 return validReadContext(a)&&validReadContext(b)&&['actorId','vehicleId','range','token','sequence','tripId','matched'].every(k=>a[k]===b[k]);
}
const error=code=>({kind:'error',code,actionsEnabled:false});
const stale=()=>({kind:'stale',actionsEnabled:false});
const matchOk=b=>typeof b.matched==='boolean'&&Array.isArray(b.matchedSegments)&&b.matched===(b.matchedSegments.length>0)&&
 b.matchedSegments.every(s=>Array.isArray(s)&&s.length>=2&&s.every(p=>Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Math.abs(p[0])<=90&&Number.isFinite(p[1])&&Math.abs(p[1])<=180));
export function readProjectedResponse(response,request,current){
 if(!sameReadContext(request,current))return stale();
 const detail=request.tripId!==null,b=response?.body,status=response?.status;
 if(status!==200){
  if(status===410&&detail&&exact(b,['error'])&&b.error==='TRIP_HIDDEN')return {kind:'hidden',actionsEnabled:false};
  if(status===413&&detail&&exact(b,['error','pointCount','maxPoints'])&&b.error==='GPS_TRIP_DETAIL_TOO_LARGE'&&Number.isSafeInteger(b.pointCount)&&b.pointCount>40000&&b.maxPoints===40000)return {kind:'too-large',pointCount:b.pointCount,maxPoints:b.maxPoints,actionsEnabled:false};
  return error(status===401||status===403?'AUTH_REQUIRED':status===503?'READ_UNAVAILABLE':'READ_FAILED');
 }
 if(!exact(b,[...baseKeys,...(detail?['trip',...(request.matched?['matched','matchedSegments']:[])]:['trips','warehouseStops'])])||
  b.vehicleId!==request.vehicleId||typeof b.registration!=='string'||!(b.name===null||typeof b.name==='string')||
  typeof b.routeCommandPending!=='boolean'||typeof b.routeReviewRequired!=='boolean')return error('UNVERIFIED_PROJECTION');
 if(detail){
  if(!validTrip(b.trip,request.vehicleId,true)||b.trip.id!==request.tripId||request.matched&&!matchOk(b))return error('UNVERIFIED_PROJECTION');
 }else if(!Array.isArray(b.trips)||!b.trips.every(t=>validTrip(t,request.vehicleId,false))||new Set(b.trips.map(t=>t.id)).size!==b.trips.length||
  !Array.isArray(b.warehouseStops)||!b.warehouseStops.every(s=>safeWarehouse(s,request.vehicleId))||new Set(b.warehouseStops.map(s=>s.id)).size!==b.warehouseStops.length)return error('UNVERIFIED_PROJECTION');
 // Deliberately never enables command/clear actions, even with exact valid projection.
 return {kind:'verified',projection:frozenCopy(b),actionsEnabled:false};
}
// A future reviewed server capability handshake must be explicit and scoped; no
// inferencing from projected booleans alone. This stage never enables mutation.
export function hasOpaqueCapability(capability,request,current){
 return sameReadContext(request,current)&&exact(capability,['routeCommands'])&&capability.routeCommands==='opaque-v1';
}
// Pure receipt check only; no clear transport/dispatch. A successful receipt is
// not an empty history; keep blocked until a fresh authoritative projection.
export function readClearReceipt(response,request,current){
 if(!sameReadContext(request,current))return stale();
 const b=response?.body;
 if(response?.status!==200||response?.clearHeader!=='v1'||request.tripId!==null||
  !exact(b,['ok','deletedCount','vehicleId','method'])||b.ok!==true||b.vehicleId!==request.vehicleId||
  b.method!=='DELETE'||!Number.isSafeInteger(b.deletedCount)||b.deletedCount<0)return error('CLEAR_UNVERIFIED');
 return {kind:'refresh-required',deletedCount:b.deletedCount,actionsEnabled:false};
}

// GET-only adapter, not mounted. Relative paths match GP #246 projected reads.
// Capability path/DTO are provisional and intentionally not called by runtime;
// the exact server advertisement requires agreement before enabling features.
export async function readProjectedTransport({request,getCurrent,getToken,requestJson,kind='projection'}={}){
 if(!validReadContext(request)||typeof getCurrent!=='function'||typeof getToken!=='function'||typeof requestJson!=='function'||
   !['projection','capability'].includes(kind)||kind==='capability'&&request.tripId!==null)return error('CONTEXT_INVALID');
 // Copy only ephemeral context fields: mutation of caller's request object
 // while awaiting token/response must not rewrite the dispatch identity.
 const captured=Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched'].map(k=>[k,request[k]])));
 const stillCurrent=()=>sameReadContext(captured,getCurrent());
 try{
  if(!stillCurrent())return stale();
  const token=await getToken();
  if(!stillCurrent()||token!==captured.token)return stale();
  const root='/gps/'+captured.vehicleId;
  const path=kind==='capability'?root+'/route-commands/capability?range='+captured.range:
    captured.tripId===null?root+'/trips?range='+captured.range:root+'/trips/'+captured.tripId+(captured.matched?'?matched=1':'');
  // No yield between final scope/token guard and transport invocation.
  const response=frozenCopy(await requestJson({path,method:'GET',headers:{Authorization:'Bearer '+token,'Accept':'application/json','Cache-Control':'no-cache'}}));
  if(!stillCurrent())return stale();
  const afterToken=await getToken();
  if(!stillCurrent()||afterToken!==captured.token)return stale();
  if(kind==='projection')return readProjectedResponse(response,captured,getCurrent());
  const body=response?.body;
  if(response?.status!==200||!exact(body,['vehicleId','range','routeCommands'])||
    body.vehicleId!==captured.vehicleId||body.range!==captured.range||
    !hasOpaqueCapability({routeCommands:body.routeCommands},captured,getCurrent()))return error('CAPABILITY_UNVERIFIED');
  // This is verified only for a provisional test response; never authorizes actions.
  return {kind:'capability-verified',protocol:'opaque-v1',actionsEnabled:false};
 }catch{
  // A rejected promise is also a completion: it belongs only to the same
  // still-current scope and freshly verified token. This is a local token
  // recheck, never another HTTP dispatch or automatic retry.
  try{
   if(!stillCurrent())return stale();
   const tokenAfterFailure=await getToken();
   return stillCurrent()&&tokenAfterFailure===captured.token?error('READ_FAILED'):stale();
  }catch{return stale();}
 }
}
