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
const dateTime=v=>typeof v==='string'&&Number.isFinite(Date.parse(v));
const coord=v=>primitive(v,['latitude','longitude'])&&Number.isFinite(v.latitude)&&Math.abs(v.latitude)<=90&&Number.isFinite(v.longitude)&&Math.abs(v.longitude)<=180;
function validTrip(t,vehicle,detail){
 const keys=[...tripScalars,'start','end','stops','timingEvidence',...(detail?['points']:[]),...(t?.activityStatus==='recent_open'?['activityAsOf','activityExpiresAt']:[])];
 return exact(t,keys)&&tripId(t.id)&&t.vehicleId===vehicle&&tripScalars.every(k=>scalar(t[k]))&&
  dateTime(t.startedAt)&&dateTime(t.endedAt)&&Date.parse(t.endedAt)>=Date.parse(t.startedAt)&&
  Number.isSafeInteger(t.pointCount)&&t.pointCount>0&&typeof t.completed==='boolean'&&typeof t.activityStatus==='string'&&
  coord(t.start)&&coord(t.end)&&Array.isArray(t.stops)&&t.stops.every(s=>primitive(s,stopKeys))&&
  (t.timingEvidence===null||primitive(t.timingEvidence,timingKeys))&&
  (t.activityStatus!=='recent_open'||Number.isSafeInteger(t.activityAsOf)&&Number.isSafeInteger(t.activityExpiresAt))&&
  (!detail||Array.isArray(t.points)&&t.points.length===t.pointCount&&t.points.length<=40000&&t.points.every(p=>primitive(p,pointKeys)&&coord({latitude:p.latitude,longitude:p.longitude})));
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
  !Array.isArray(b.warehouseStops)||!b.warehouseStops.every(s=>primitive(s,warehouseKeys)&&s.vehicleId===request.vehicleId))return error('UNVERIFIED_PROJECTION');
 // Deliberately never enables command/clear actions, even with exact valid projection.
 return {kind:'verified',projection:b,actionsEnabled:false};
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
