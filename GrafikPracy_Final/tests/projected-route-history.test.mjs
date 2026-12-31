import test from 'node:test';
import assert from 'node:assert/strict';
import {readProjectedResponse,hasOpaqueCapability,readClearReceipt,sameReadContext} from '../projectedRouteHistory.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const req={actorId,vehicleId,token:'synthetic-local-session',sequence:1,range:'recent',tripId:null,matched:false};
const base={vehicleId,registration:'FIXTURE',name:null,routeCommandPending:false,routeReviewRequired:false};
const trip={id:'trip-20',vehicleId,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null,
 startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z',pointCount:1,distanceKm:1,distanceMetersExact:1000,durationSeconds:600,
 drivingSeconds:600,stopSeconds:0,averageSpeedKmh:6,averageIncludingStopsKmh:6,maxSpeedKmh:10,startWarehouse:null,endWarehouse:null,
 completed:true,activityStatus:'completed',start:{latitude:51,longitude:17},end:{latitude:51,longitude:17},stops:[],timingEvidence:null};
const list={...base,trips:[trip],warehouseStops:[]};
const ok=body=>({status:200,body});
const read=(body,current=req)=>readProjectedResponse(ok(body),req,current);
test('verified projection preserves neutral hold flags; no command or export enablement claimed',()=>{
 const b={...list,routeCommandPending:true,routeReviewRequired:true};const r=read(b);
 assert.equal(r.kind,'verified');assert.deepEqual(r.projection,b);assert.equal(r.actionsEnabled,false);
 assert.equal(read({...base,trips:[],warehouseStops:[]}).kind,'verified');
});
test('actor/token/vehicle/range/sequence/detail/matching changes reject late completions',()=>{
 for(const patch of [{actorId:other},{vehicleId:other},{token:'new-session'},{sequence:2},{range:'older'},{tripId:'trip-20'}, {matched:true}]){
  const current={...req,...patch};assert.equal(sameReadContext(req,current),false);assert.equal(read(list,current).kind,'stale');
 }
});
test('projection malformed, foreign, duplicate, hidden fields are errors, never empty successful history',()=>{
 for(const b of [{...list,token:'private'},{...list,vehicleId:other},{...list,routeCommandPending:null},
  {...list,trips:[trip,trip]},{...list,trips:[{...trip,vehicleId:other}]},{...list,trips:[{...trip,proofRevision:'secret'}]},
  {...list,trips:[{...trip,pointCount:NaN}]},{...list,trips:[{...trip,end:{latitude:100,longitude:17}}]},
  {vehicleId,trips:[]},null]){
  const r=read(b);assert.equal(r.kind,'error');assert.equal(Object.hasOwn(r,'projection'),false);
 }
});
test('network/HTTP failures remain error; explicit hidden and cap are not a zero trip result',()=>{
 for(const response of [null,{status:401,body:{}},{status:403,body:{}},{status:503,body:{error:'GPS_TRIP_READ_UNAVAILABLE'}},{status:404,body:{}},{status:410,body:{error:'TRIP_HIDDEN'}}])
 assert.equal(readProjectedResponse(response,req,req).kind,'error');
 const d={...req,tripId:'trip-20'};
 assert.equal(readProjectedResponse({status:410,body:{error:'TRIP_HIDDEN'}},d,d).kind,'hidden');
 assert.equal(readProjectedResponse({status:413,body:{error:'GPS_TRIP_DETAIL_TOO_LARGE',pointCount:40001,maxPoints:40000}},d,d).kind,'too-large');
});
test('detail anchored to exact requested route with full point count and matched shape',()=>{
 const d={...req,tripId:'trip-20',matched:true};
 const point={id:20,latitude:51,longitude:17,accuracy:5,altitude:null,speedKmh:0,heading:null,observedAt:trip.startedAt,receivedAt:trip.startedAt,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null};
 const body={...base,trip:{...trip,points:[point]},matched:true,matchedSegments:[[[51,17],[51.01,17]]]};
 assert.equal(readProjectedResponse(ok(body),d,d).kind,'verified');
 for(const b of [{...body,trip:{...body.trip,id:'trip-21'}},{...body,trip:{...body.trip,points:[]}},{...body,matched:false},{...body,matchedSegments:[[[51,17],[Infinity,17]]]}])
 assert.equal(readProjectedResponse(ok(b),d,d).kind,'error');
});
test('capability exact, current and explicit; not inferred from old/neutral response',()=>{
 for(const b of [null,list,{routeCommands:'v1'},{routeCommands:'opaque-v1',extra:true}])assert.equal(hasOpaqueCapability(b,req,req),false);
 assert.equal(hasOpaqueCapability({routeCommands:'opaque-v1'},req,req),true);
 assert.equal(hasOpaqueCapability({routeCommands:'opaque-v1'},req,{...req,token:'new'}),false);
 assert.equal(read(list).actionsEnabled,false);
});
test('clear receipt must be scoped, exact and versioned; only refresh-required never empty',()=>{
 const body={ok:true,vehicleId,method:'DELETE',deletedCount:0};
 assert.deepEqual(readClearReceipt({status:200,clearHeader:'v1',body},req,req),{kind:'refresh-required',deletedCount:0,actionsEnabled:false});
 for(const r of [{status:200,body},{status:200,clearHeader:'v2',body},{status:409,clearHeader:'v1',body},{status:200,clearHeader:'v1',body:{...body,vehicleId:other}},{status:200,clearHeader:'v1',body:{...body,deletedCount:-1}},{status:200,clearHeader:'v1',body:{...body,method:'POST'}}])
 assert.equal(readClearReceipt(r,req,req).kind,'error');
 assert.equal(readClearReceipt({status:200,clearHeader:'v1',body},req,{...req,sequence:2}).kind,'stale');
});
