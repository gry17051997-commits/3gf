import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeGpsTelemetry} from './gpsCoordinateValidation.js';

test('GPS telemetry accepts valid numeric values and numeric timestamp strings',()=>{
  const result=normalizeGpsTelemetry({
    observedAt:'1797868800000',
    accuracy:'4.5',
    altitude:'123.4',
    speed:'12.8',
    heading:'359.9'
  },1000);
  assert.equal(result.observedAt.getTime(),1797868800000);
  assert.deepEqual({
    accuracy:result.accuracy,
    altitude:result.altitude,
    speed:result.speed,
    heading:result.heading
  },{accuracy:4.5,altitude:123.4,speed:12.8,heading:359.9});
});

test('GPS telemetry treats null, blank and boolean optional values as missing, not zero',()=>{
  const result=normalizeGpsTelemetry({
    observedAt:null,
    accuracy:null,
    altitude:'',
    speed:false,
    heading:' '
  },123456);
  assert.equal(result.observedAt.getTime(),123456);
  assert.equal(result.accuracy,null);
  assert.equal(result.altitude,null);
  assert.equal(result.speed,null);
  assert.equal(result.heading,null);
});

test('GPS telemetry rejects non-finite, negative accuracy/speed and out-of-range heading',()=>{
  const result=normalizeGpsTelemetry({
    observedAt:'Infinity',
    accuracy:-1,
    altitude:'NaN',
    speed:-0.1,
    heading:361
  },987654);
  assert.equal(result.observedAt.getTime(),987654);
  assert.equal(result.accuracy,null);
  assert.equal(result.altitude,null);
  assert.equal(result.speed,null);
  assert.equal(result.heading,null);
});

test('GPS telemetry accepts valid boundary values and preserves negative altitude',()=>{
  const result=normalizeGpsTelemetry({
    observedAt:0,
    accuracy:0,
    altitude:-430,
    speed:0,
    heading:360
  },1000);
  assert.equal(result.observedAt.getTime(),0);
  assert.equal(result.accuracy,0);
  assert.equal(result.altitude,-430);
  assert.equal(result.speed,0);
  assert.equal(result.heading,360);
});

test('GPS telemetry falls back when a timestamp is outside the JavaScript Date range',()=>{
  const result=normalizeGpsTelemetry({observedAt:8.64e15+1},42);
  assert.equal(result.observedAt.getTime(),42);
});
