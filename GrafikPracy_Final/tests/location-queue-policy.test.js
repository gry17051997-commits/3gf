import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGpsPointId,normalizePendingGpsQueue,getGpsQueueRetryDelay,isGpsQueueItemExpired} from '../locationQueuePolicy.js';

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
