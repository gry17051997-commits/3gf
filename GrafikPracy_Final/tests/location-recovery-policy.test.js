import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateTrackingHealth} from '../locationRecoveryPolicy.js';

const defaults={now:1_000_000,trackingSince:900_000,lastTaskAt:950_000,lastLiveUploadAt:950_000,lastQueueUploadAt:0,lastRecoveryAt:0,staleThresholdMs:240_000,recoveryCooldownMs:120_000};

test('tracking health uses local GPS task freshness, not backend upload freshness',()=>{
  const result=evaluateTrackingHealth({...defaults,lastLiveUploadAt:100_000,lastQueueUploadAt:200_000});
  assert.equal(result.taskStale,false);
  assert.equal(result.uploadStale,true);
  assert.equal(result.isStale,false);
  assert.equal(result.restartForStale,false);
});

test('tracking health marks a missing local GPS task stale and permits recovery',()=>{
  const result=evaluateTrackingHealth({...defaults,trackingSince:400_000,lastTaskAt:500_000});
  assert.equal(result.taskAgeMs,500_000);
  assert.equal(result.taskStale,true);
  assert.equal(result.isStale,true);
  assert.equal(result.restartForStale,true);
});

test('timestamps from a previous tracking session cannot hide a stale new session',()=>{
  const result=evaluateTrackingHealth({...defaults,trackingSince:950_000,lastTaskAt:900_000});
  assert.equal(result.taskAgeMs,50_000);
  assert.equal(result.taskStale,false);
});

test('recovery cooldown suppresses repeated GPS restarts without hiding stale state',()=>{
  const result=evaluateTrackingHealth({...defaults,trackingSince:400_000,lastTaskAt:500_000,lastRecoveryAt:950_000});
  assert.equal(result.taskStale,true);
  assert.equal(result.isStale,true);
  assert.equal(result.restartForStale,false);
});
