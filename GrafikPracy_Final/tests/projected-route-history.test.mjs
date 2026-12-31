import test from 'node:test';
import assert from 'node:assert/strict';
import {readProjectedResponse,hasOpaqueCapability,readClearReceipt,sameReadContext,readProjectedTransport} from '../projectedRouteHistory.mjs';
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
 const point={id:'20',latitude:51,longitude:17,accuracy:5,altitude:null,speedKmh:0,heading:null,observedAt:trip.startedAt,receivedAt:trip.startedAt,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null};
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

test('semantic unknown legacy metrics preserved, invalid numeric/timing/activity/stops rejected',()=>{
 const unknown={...trip,distanceKm:null,distanceMetersExact:null,durationSeconds:null,drivingSeconds:null,stopSeconds:null,averageSpeedKmh:null,averageIncludingStopsKmh:null,maxSpeedKmh:null};
 assert.deepEqual(read({...list,trips:[unknown]}).projection.trips[0],unknown);
 const historical={...trip,completed:true,activityStatus:'historical_unconfirmed'};
 assert.equal(read({...list,trips:[historical]}).kind,'verified');
 const timing={version:1,wallMs:600000,recognizedDrivingMs:600000,recognizedDrivingDistanceMeters:1000,verifiedStationaryMs:0,longSampleGapMs:0,unclassifiedMs:0};
 assert.equal(read({...list,trips:[{...trip,timingEvidence:timing}]}).kind,'verified');
 for(const bad of [{distanceKm:'1'},{distanceMetersExact:-1},{durationSeconds:9999},{drivingSeconds:601},{stopSeconds:1},{averageSpeedKmh:true},{maxSpeedKmh:NaN},
  {startedAt:'2026-02-30T10:00:00Z'},{completed:false},{activityStatus:'invented'},
  {timingEvidence:{...timing,recognizedDrivingDistanceMeters:1}},{timingEvidence:{...timing,wallMs:1}},
  {stops:[{id:'stop-1',startedAt:trip.startedAt,endedAt:trip.endedAt,durationSeconds:601,latitude:51,longitude:17,accuracy:null,estimated:false}]}]){
  assert.equal(read({...list,trips:[{...trip,...bad}]}).kind,'error');
 }
 const recent={...trip,completed:false,activityStatus:'recent_open',activityAsOf:Date.parse(trip.endedAt)+1000,activityExpiresAt:Date.parse(trip.endedAt)+180000};
 assert.equal(read({...list,trips:[recent]}).kind,'verified');
 assert.equal(read({...list,trips:[{...recent,activityExpiresAt:recent.activityExpiresAt+1}]}).kind,'error');
});
test('verified projection is detached and recursively immutable',()=>{
 const original={...list,trips:[{...trip,start:{...trip.start}}]};const p=read(original).projection;
 original.trips[0].start.latitude=52;original.trips.push(trip);
 assert.equal(p.trips.length,1);assert.equal(p.trips[0].start.latitude,51);
 assert.equal(Object.isFrozen(p),true);assert.equal(Object.isFrozen(p.trips),true);assert.equal(Object.isFrozen(p.trips[0].start),true);
});
test('read-only fake transport exact scope and provisional capability handshake; never enables mutation',async()=>{
 const calls=[];const args={request:req,getCurrent:()=>req,getToken:async()=>req.token,requestJson:async x=>{calls.push(x);return x.path.includes('capability')?ok({vehicleId,range:'recent',routeCommands:'opaque-v1'}):ok(list)}};
 assert.equal((await readProjectedTransport(args)).kind,'verified');
 assert.deepEqual(calls[0],{path:'/gps/'+vehicleId+'/trips?range=recent',method:'GET',headers:{Authorization:'Bearer '+req.token,Accept:'application/json','Cache-Control':'no-cache'}});
 assert.deepEqual(await readProjectedTransport({...args,kind:'capability'}),{kind:'capability-verified',protocol:'opaque-v1',actionsEnabled:false});
 for(const body of [{routeCommands:'opaque-v1'},{vehicleId:other,range:'recent',routeCommands:'opaque-v1'},{vehicleId,range:'older',routeCommands:'opaque-v1'},{vehicleId,range:'recent',routeCommands:'v1'}])
  assert.equal((await readProjectedTransport({...args,kind:'capability',requestJson:async()=>ok(body)})).kind,'error');
 assert.equal((await readProjectedTransport({...args,kind:'capability',requestJson:async()=>({status:404,body:{}})})).kind,'error');
});
test('token await, late response, stale 403, token rollback and thrown transport do not dispatch/retry stale results',async()=>{
 let current=req,calls=0,tokenCalls=0;
 const args={request:req,getCurrent:()=>current,getToken:async()=>req.token,requestJson:async()=>{calls++;return ok(list)}};
 assert.equal((await readProjectedTransport({...args,getToken:async()=>{current={...req,sequence:2};return req.token}})).kind,'stale');assert.equal(calls,0);
 current=req;assert.equal((await readProjectedTransport({...args,getToken:async()=>'new-token'})).kind,'stale');assert.equal(calls,0);
 current=req;assert.equal((await readProjectedTransport({...args,requestJson:async()=>{calls++;current={...req,sequence:2};return {status:403,body:{}}}})).kind,'stale');assert.equal(calls,1);
 current=req;assert.equal((await readProjectedTransport({...args,getToken:async()=>++tokenCalls===1?req.token:'new-token'})).kind,'stale');assert.equal(calls,2);
 current=req;assert.equal((await readProjectedTransport({...args,requestJson:async()=>{calls++;throw Error('private token')}})).kind,'error');assert.equal(calls,3);
});

test('rejected HTTP promise is stale after scope/token change, current failure only when identity is reverified',async()=>{
 let current=req,token=req.token,calls=0;
 const args={request:req,getCurrent:()=>current,getToken:async()=>token,requestJson:async()=>{calls++;throw Error('private transport failure')}};
 assert.deepEqual(await readProjectedTransport(args),{kind:'error',code:'READ_FAILED',actionsEnabled:false});assert.equal(calls,1);
 for(const patch of [{sequence:2},{actorId:other},{vehicleId:other},{range:'older'}]){
  current=req;const before=calls;
  assert.equal((await readProjectedTransport({...args,requestJson:async()=>{calls++;current={...req,...patch};throw Error('late')}})).kind,'stale');
  assert.equal(calls,before+1);
 }
 current=req;token=req.token;
 assert.equal((await readProjectedTransport({...args,requestJson:async()=>{calls++;token='changed';throw Error('late')}})).kind,'stale');
 current=req;token=req.token;let reads=0;
 assert.equal((await readProjectedTransport({...args,getToken:async()=>{if(++reads===2)current={...req,sequence:2};return token}})).kind,'stale');
 assert.equal(reads,2);
});
test('token lookup rejection before or after dispatch cannot create current failure without reverified identity',async()=>{
 let current=req,calls=0,reads=0;
 const args={request:req,getCurrent:()=>current,getToken:async()=>{throw Error('storage offline')},requestJson:async()=>{calls++;return ok(list)}};
 assert.equal((await readProjectedTransport(args)).kind,'stale');assert.equal(calls,0);
 current=req;assert.equal((await readProjectedTransport({...args,getToken:async()=>{current={...req,sequence:2};throw Error('late storage')}})).kind,'stale');assert.equal(calls,0);
 current=req;reads=0;assert.equal((await readProjectedTransport({...args,getToken:async()=>{if(++reads===1)return req.token;throw Error('storage offline')}})).kind,'stale');assert.equal(calls,1);
 current=req;reads=0;assert.equal((await readProjectedTransport({...args,getToken:async()=>{if(++reads===1)throw Error('transient storage');return req.token}})).code,'READ_FAILED');assert.equal(calls,1);
 current=req;reads=0;assert.equal((await readProjectedTransport({...args,getToken:async()=>{if(++reads===1)return req.token;throw Error('storage offline')},requestJson:async()=>{calls++;throw Error('network offline')}})).kind,'stale');assert.equal(calls,2);
});
