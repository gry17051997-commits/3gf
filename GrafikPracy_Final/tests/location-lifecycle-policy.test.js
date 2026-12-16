import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateTrackingStart,
  evaluateTrackingPermissions,
  evaluateTrackingTaskTransition,
  shouldStopTrackingTask
} from '../locationLifecyclePolicy.js';

test('tracking start preserves the existing ordered precondition failures', () => {
  assert.equal(evaluateTrackingStart({platform:'web'}).reason, 'web');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:false}).reason, 'app-not-active');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:false}).reason, 'api-not-configured');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:false}).reason, 'device-token-missing');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:''}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:'V1'}).ok, true);
});

test('tracking permissions preserve foreground, services, then background validation order', () => {
  assert.equal(evaluateTrackingPermissions({foreground:'denied',background:'granted',servicesEnabled:true}).reason, 'foreground-permission');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'denied',servicesEnabled:true}).reason, 'background-permission');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'granted',servicesEnabled:false}).reason, 'location-services-disabled');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'granted',servicesEnabled:true}).ok, true);
});

test('tracking task transition restarts only for changed options or an allowed stale recovery', () => {
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:false,restartForStale:false}), {stop:false,start:false,reason:'healthy'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:true,restartForStale:false}), {stop:true,start:true,reason:'options-outdated'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:false,restartForStale:true}), {stop:true,start:true,reason:'stale-recovery'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:false,optionsChanged:false,restartForStale:false}), {stop:false,start:true,reason:'task-missing'});
});

test('stop task is requested only on native platforms when a task is running', () => {
  assert.equal(shouldStopTrackingTask({platform:'web',running:true}), false);
  assert.equal(shouldStopTrackingTask({platform:'android',running:false}), false);
  assert.equal(shouldStopTrackingTask({platform:'android',running:true}), true);
});

test('tracking start rejects a missing or empty central vehicle assignment', () => {
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:null}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:''}).reason, 'device-not-assigned');
});
