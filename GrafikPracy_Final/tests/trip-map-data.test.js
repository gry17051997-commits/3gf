import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanTripMapPoints,
  buildRawTripMapSegments,
  cleanMatchedTripMapSegments,
  prepareTripMapData
} from '../tripMapData.js';

const point=(latitude,longitude,observedAt,accuracy=5)=>({latitude,longitude,observedAt,accuracy});

test('trip map points reject invalid coordinates, invalid timestamps and poor accuracy',()=>{
  const input=[
    point(51,16,'2026-12-15T10:00:00Z'),
    point(91,16,'2026-12-15T10:00:10Z'),
    point(51,181,'2026-12-15T10:00:20Z'),
    point(51,16,'not-a-date'),
    point(51,16,'2026-12-15T10:00:30Z',101),
    {latitude:51,longitude:16,receivedAt:'2026-12-15T10:00:40Z',accuracy:5}
  ];
  assert.equal(cleanTripMapPoints(input).length,1);
});

test('trip map points are ordered chronologically without mutating input',()=>{
  const later=point(51.001,16,'2026-12-15T10:00:10Z');
  const earlier=point(51,16,'2026-12-15T10:00:00Z');
  const input=[later,earlier];
  const clean=cleanTripMapPoints(input);
  assert.deepEqual(clean,[earlier,later]);
  assert.equal(input[0],later);
});

test('raw route splits on non-positive or long time gaps and implausible movement',()=>{
  const input=[
    point(51,16,'2026-12-15T10:00:00Z'),
    point(51.0001,16,'2026-12-15T10:00:10Z'),
    point(51.0002,16,'2026-12-15T10:04:00Z'),
    point(51.0003,16,'2026-12-15T10:04:10Z')
  ];
  assert.equal(buildRawTripMapSegments(input).length,2);
});

test('matched route segments are validated and take precedence over raw GPS',()=>{
  const raw=[point(51,16,'2026-12-15T10:00:00Z'),point(51.0001,16,'2026-12-15T10:00:10Z')];
  const matched=[[[51,16],[51.0002,16]],[[91,16],[51,16]],[[51,16]]];
  const result=prepareTripMapData({points:raw,matchedSegments:matched,assignedColor:'#123456'});
  assert.equal(result.segments.length,1);
  assert.deepEqual(result.segments[0],[[51,16],[51.0002,16]]);
  assert.equal(result.color,'#123456');
  assert.equal(result.rawSegments.length,1);
});

test('map data includes configured warehouse markers and keeps raw trace as fallback',()=>{
  const input=[point(51,16,'2026-12-15T10:00:00Z'),point(51.0001,16,'2026-12-15T10:00:10Z')];
  const result=prepareTripMapData({points:input});
  assert.equal(result.segments.length,1);
  assert.ok(result.warehouses.some(warehouse=>warehouse.name==='SP3'));
});
