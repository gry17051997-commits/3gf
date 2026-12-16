import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeVehicleId, distanceMeters} from '../locationGeo.js';

test('normalizeVehicleId preserves existing normalization rules', () => {
  assert.equal(normalizeVehicleId('  dsw 1234a  '), 'DSW_1234A');
  assert.equal(normalizeVehicleId('ŁÓDŹ / AUTO'), 'ŁÓDŹ_AUTO');
  assert.equal(normalizeVehicleId(''), 'SLUZBOWY');
  assert.equal(normalizeVehicleId(null), 'SLUZBOWY');
  assert.equal(normalizeVehicleId('A'.repeat(60)).length, 40);
});

test('distanceMeters returns Infinity for missing coordinates', () => {
  assert.equal(distanceMeters(null, {latitude: 0, longitude: 0}), Infinity);
  assert.equal(distanceMeters({latitude: 0, longitude: 0}, null), Infinity);
});

test('distanceMeters returns zero for identical points', () => {
  assert.equal(distanceMeters({latitude: 51.1, longitude: 16.9}, {latitude: 51.1, longitude: 16.9}), 0);
});

test('distanceMeters uses the Haversine distance in meters', () => {
  const distance = distanceMeters({latitude: 0, longitude: 0}, {latitude: 1, longitude: 0});
  assert.ok(Math.abs(distance - 111194.9) < 1);
});
