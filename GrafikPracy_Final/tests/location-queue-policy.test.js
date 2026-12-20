import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGpsPointId,normalizePendingGpsQueue,normalizePendingGpsQueueSegments,appendPendingGpsQueueSegment,removePendingGpsQueueSegmentItem,updatePendingGpsQueueSegmentItem,getGpsQueueRetryDelay,isGpsQueueItemExpired,MAX_PENDING_GPS_POINTS} from '../locationQueuePolicy.js';

test('buildGpsPointId preserves explicit IDs and creates stable coordinate fallback IDs',()=>{
  assert.equal(buildGpsPointId({pointId:'custom-id',observedAt:100,latitude:1,longitude:2}),'custom-id');
  assert.equal(buildGpsPointId({observedAt:100,latitude:51.12345678,longitude:16.98765432}),'gps-100-51.123457-16.987654');
});

test('normalizePendingGpsQueue preserves valid records and fills missing point IDs',()=>{
  const queue=normalizePendingGpsQueue([
    {vehicleId:'ABC',payload:{observedAt:100,latitude:51.1,longitude:16.9}}
  ]);
  assert.equal(queue.length,1);
  assert.equal(queue[0].payload.pointId,'gps-100-51.100000-16.900000');
  assert.equal(queue[0].vehicleId,'ABC');
});

test('normalizePendingGpsQueue fails closed instead of silently deleting malformed records',()=>{
  assert.throws(()=>normalizePendingGpsQueue([null]),/GPS_QUEUE_INVALID_ENTRY_0/);
  assert.throws(()=>normalizePendingGpsQueue([{payload:null}]),/GPS_QUEUE_INVALID_ENTRY_0/);
  assert.throws(()=>normalizePendingGpsQueue({not:'an array'}),/GPS_QUEUE_INVALID_STORAGE/);
});

test('segmented GPS queue automatically opens a new segment at the per-segment limit',()=>{
  const a={vehicleId:'ABC',payload:{pointId:'a',observedAt:100,latitude:51,longitude:17},queuedAt:100,attempts:0};
  const b={vehicleId:'ABC',payload:{pointId:'b',observedAt:200,latitude:51,longitude:17},queuedAt:200,attempts:0};
  const result=appendPendingGpsQueueSegment([{id:'00000001',items:[a]}],b,1);
  assert.equal(result.accepted,true);
  assert.equal(result.createdSegment,true);
  assert.deepEqual(result.segments.map(segment=>segment.id),['00000001','00000002']);
  assert.deepEqual(result.segments.map(segment=>segment.items.length),[1,1]);
});

test('segmented GPS queue preserves observedAt order when a delayed sample arrives',()=>{
  const later={vehicleId:'ABC',payload:{pointId:'later',observedAt:200,latitude:51,longitude:17},queuedAt:200};
  const earlier={vehicleId:'ABC',payload:{pointId:'earlier',observedAt:100,latitude:51,longitude:17},queuedAt:300};
  const result=appendPendingGpsQueueSegment([{id:'00000001',items:[later]}],earlier,2);
  assert.deepEqual(result.segments.flatMap(segment=>segment.items).map(item=>item.payload.pointId),['earlier','later']);
});

test('segmented GPS queue deduplicates by vehicle and stable point ID',()=>{
  const item={vehicleId:'ABC',payload:{pointId:'same',observedAt:100,latitude:51,longitude:17}};
  const duplicate=appendPendingGpsQueueSegment([{id:'00000001',items:[item]}],item);
  assert.equal(duplicate.duplicate,true);
  const otherVehicle=appendPendingGpsQueueSegment([{id:'00000001',items:[item]}],{...item,vehicleId:'XYZ'});
  assert.equal(otherVehicle.accepted,true);
});

test('segmented GPS queue removes acknowledged records and updates retry metadata without losing others',()=>{
  const a={vehicleId:'ABC',payload:{pointId:'a',observedAt:100,latitude:51,longitude:17},attempts:0};
  const b={vehicleId:'ABC',payload:{pointId:'b',observedAt:200,latitude:51,longitude:17},attempts:0};
  const other={vehicleId:'XYZ',payload:{pointId:'c',observedAt:300,latitude:51,longitude:17},attempts:0};
  const removed=removePendingGpsQueueSegmentItem([{id:'00000001',items:[a,b,other]}],'ABC','a');
  assert.equal(removed.removed,true);
  assert.deepEqual(removed.segments[0].items,normalizePendingGpsQueue([b,other]));
  const updated=updatePendingGpsQueueSegmentItem(removed.segments,'ABC','b',{attempts:2,nextAttemptAt:999});
  assert.equal(updated.updated,true);
  assert.equal(updated.segments[0].items[0].attempts,2);
  assert.equal(updated.segments[0].items[0].nextAttemptAt,999);
});

test('segmented GPS queue normalization rejects malformed records and oversized segments',()=>{
  assert.throws(()=>normalizePendingGpsQueueSegments([{id:'00000001',items:[null]}]),/GPS_QUEUE_INVALID_ENTRY_0/);
  const oversized=Array.from({length:MAX_PENDING_GPS_POINTS+1},(_,i)=>({
    vehicleId:'ABC',payload:{pointId:String(i),observedAt:i+1,latitude:51,longitude:17}
  }));
  assert.throws(()=>normalizePendingGpsQueueSegments([{id:'00000001',items:oversized}]),/GPS_QUEUE_SEGMENT_OVER_LIMIT_0/);
});

test('GPS retry delay preserves exponential backoff and maximum cap',()=>{
  assert.equal(getGpsQueueRetryDelay(1),15000);
  assert.equal(getGpsQueueRetryDelay(2),30000);
  assert.equal(getGpsQueueRetryDelay(3),60000);
  assert.equal(getGpsQueueRetryDelay(20),30*60*1000);
  assert.equal(getGpsQueueRetryDelay(2,1000,5000),2000);
});

test('GPS queue expiration uses queuedAt with observedAt fallback and strict age boundary',()=>{
  const maxAge=48*60*60*1000;
  assert.equal(isGpsQueueItemExpired({queuedAt:100,payload:{observedAt:1}},100+maxAge,maxAge),false);
  assert.equal(isGpsQueueItemExpired({queuedAt:100,payload:{observedAt:1}},101+maxAge,maxAge),true);
  assert.equal(isGpsQueueItemExpired({payload:{observedAt:100}},101+maxAge,maxAge),true);
});

test('queue metadata repair preserves GPS identity and payload while normalizing invalid retry fields',()=>{
  const payload={pointId:'stable-point',observedAt:1234,latitude:51.1,longitude:16.9,accuracy:4};
  const queue=normalizePendingGpsQueue([
    {vehicleId:'ABC',queuedAt:'broken',attempts:'NaN',nextAttemptAt:'later',payload},
    {vehicleId:'ABC',queuedAt:2000,attempts:2.9,nextAttemptAt:3000,payload:{...payload,observedAt:1500,pointId:'stable-point-2'}}
  ]);
  assert.equal(queue.length,2);
  assert.equal(queue[0].queuedAt,1234);
  assert.equal(queue[0].attempts,0);
  assert.equal(queue[0].nextAttemptAt,0);
  assert.equal(queue[0].payload.pointId,'stable-point');
  assert.equal(queue[0].payload.accuracy,4);
  assert.equal(queue[1].queuedAt,2000);
  assert.equal(queue[1].attempts,2);
  assert.equal(queue[1].nextAttemptAt,3000);
  assert.equal(queue[1].payload.pointId,'stable-point-2');
});

test('queue metadata repair keeps fail-closed validation for malformed GPS records',()=>{
  assert.throws(()=>normalizePendingGpsQueue([{queuedAt:'broken',attempts:-1,payload:{observedAt:'bad'}}]),/GPS_QUEUE_INVALID_ENTRY_0/);
});

test('GPS queue rejects missing, empty, boolean, zero and negative observation timestamps',()=>{
  for(const observedAt of [null,undefined,'',false,true,0,-1]){
    assert.throws(
      ()=>normalizePendingGpsQueue([{vehicleId:'ABC',payload:{observedAt,latitude:51,longitude:17}}]),
      /GPS_QUEUE_INVALID_ENTRY_0/
    );
  }
});

test('GPS queue rejects missing, non-finite and out-of-range coordinates',()=>{
  const invalid=[
    {latitude:undefined,longitude:17},
    {latitude:51,longitude:null},
    {latitude:'NaN',longitude:17},
    {latitude:'   ',longitude:17},
    {latitude:51,longitude:'\\t'},
    {latitude:91,longitude:17},
    {latitude:51,longitude:181},
    {latitude:false,longitude:17}
  ];
  for(const coordinates of invalid){
    assert.throws(
      ()=>normalizePendingGpsQueue([{vehicleId:'ABC',payload:{observedAt:1234,...coordinates}}]),
      /GPS_QUEUE_INVALID_COORDINATES_0/
    );
  }
});


test('GPS queue accepts legacy numeric-string coordinates and preserves valid zero and boundary values',()=>{
  const legacy=normalizePendingGpsQueue([{
    vehicleId:'ABC',
    queuedAt:'broken',
    attempts:'NaN',
    nextAttemptAt:'later',
    payload:{observedAt:'1234',latitude:'51.5',longitude:'17.25',accuracy:4}
  }]);
  assert.equal(legacy.length,1);
  assert.equal(legacy[0].queuedAt,1234);
  assert.equal(legacy[0].attempts,0);
  assert.equal(legacy[0].nextAttemptAt,0);
  assert.equal(legacy[0].payload.latitude,51.5);
  assert.equal(legacy[0].payload.longitude,17.25);
  assert.equal(legacy[0].payload.pointId,'gps-1234-51.500000-17.250000');
  const boundaries=normalizePendingGpsQueue([
    {vehicleId:'ZERO',payload:{observedAt:1235,latitude:0,longitude:0}},
    {vehicleId:'EDGE',payload:{observedAt:1236,latitude:90,longitude:180}}
  ]);
  assert.deepEqual(boundaries.map(item=>[item.payload.latitude,item.payload.longitude]),[[0,0],[90,180]]);
});

test('GPS queue accepts positive numeric timestamps represented as strings',()=>{
  const queue=normalizePendingGpsQueue([{vehicleId:'ABC',payload:{observedAt:'1234',latitude:51,longitude:17}}]);
  assert.equal(queue[0].payload.observedAt,1234);
});


test('segmented GPS queue rejects duplicate vehicle and point identities across segments',()=>{
  const item={vehicleId:'ABC',payload:{pointId:'same-point',observedAt:100,latitude:51,longitude:17}};
  assert.throws(
    ()=>normalizePendingGpsQueueSegments([
      {id:'00000001',items:[item]},
      {id:'00000002',items:[{...item,payload:{...item.payload,observedAt:200}}]}
    ]),
    /GPS_QUEUE_DUPLICATE_POINT_1/
  );
});

test('segmented GPS queue allows the same point ID for different vehicles',()=>{
  const item={vehicleId:'ABC',payload:{pointId:'same-point',observedAt:100,latitude:51,longitude:17}};
  const result=normalizePendingGpsQueueSegments([
    {id:'00000001',items:[item]},
    {id:'00000002',items:[{...item,vehicleId:'XYZ'}]}
  ]);
  assert.equal(result.flatMap(segment=>segment.items).length,2);
});
