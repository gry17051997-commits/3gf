import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGpsPointId,normalizePendingGpsQueue,getGpsQueueRetryDelay,isGpsQueueItemExpired} from '../locationQueuePolicy.js';

test('buildGpsPointId preserves explicit IDs and creates stable coordinate fallback IDs',()=>{
  assert.equal(buildGpsPointId({pointId:'custom-id',observedAt:100,latitude:1,longitude:2}),'custom-id');
  assert.equal(buildGpsPointId({observedAt:100,latitude:51.12345678,longitude:16.98765432}),'gps-100-51.123457-16.987654');
});

test('normalizePendingGpsQueue drops malformed entries and fills missing point IDs',()=>{
  const queue=normalizePendingGpsQueue([
    null,
    {payload:null},
    {payload:{latitude:1,longitude:2}},
    {vehicleId:'ABC',payload:{observedAt:100,latitude:51.1,longitude:16.9}}
  ]);
  assert.equal(queue.length,1);
  assert.equal(queue[0].payload.pointId,'gps-100-51.100000-16.900000');
  assert.equal(queue[0].vehicleId,'ABC');
  assert.deepEqual(normalizePendingGpsQueue({not:'an array'}),[]);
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

test('normalizePendingGpsQueue repairs invalid retry metadata without dropping GPS payloads', () => {
  const queue = normalizePendingGpsQueue([
    {queuedAt:'corrupt',attempts:'NaN',nextAttemptAt:'later',payload:{observedAt:1234,latitude:51.1,longitude:16.9}},
    {queuedAt:2000,attempts:2.9,nextAttemptAt:3000,payload:{observedAt:1500,latitude:51.2,longitude:16.8}}
  ]);
  assert.equal(queue.length,2);
  assert.equal(queue[0].queuedAt,1234);
  assert.equal(queue[0].attempts,0);
  assert.equal(queue[0].nextAttemptAt,0);
  assert.equal(queue[0].payload.observedAt,1234);
  assert.equal(queue[1].queuedAt,2000);
  assert.equal(queue[1].attempts,2);
  assert.equal(queue[1].nextAttemptAt,3000);
  assert.equal(queue[1].payload.observedAt,1500);
});

test('normalizePendingGpsQueue preserves valid zero retry state and falls back only for invalid metadata', () => {
  const queue = normalizePendingGpsQueue([
    {queuedAt:0,attempts:0,nextAttemptAt:0,payload:{observedAt:4321,latitude:51,longitude:16}}
  ]);
  assert.equal(queue[0].queuedAt,4321);
  assert.equal(queue[0].attempts,0);
  assert.equal(queue[0].nextAttemptAt,0);
});
