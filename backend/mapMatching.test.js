import test from 'node:test';
import assert from 'node:assert/strict';
import {matchTripPoints, clearMapMatchingCache} from './mapMatching.js';

const points = count => Array.from({length:count}, (_, index) => ({
  id: String(index + 1),
  latitude: 51 + index * 0.0001,
  longitude: 17,
  accuracy: 8,
  observedAt: new Date(Date.UTC(2026, 11, 8, 10, 0, index * 10)).toISOString()
}));

test('converts OSRM GeoJSON coordinates from longitude/latitude to Leaflet latitude/longitude', async () => {
  clearMapMatchingCache();
  let requested = '';
  const result = await matchTripPoints(points(2), {
    baseUrl: 'https://osrm.test',
    fetchImpl: async url => {
      requested = String(url);
      return {ok:true,json:async()=>({code:'Ok',matchings:[{geometry:{type:'LineString',coordinates:[[17,51],[17.001,51.001]]}}]})};
    }
  });
  assert.match(requested, /match\/v1\/driving/);
  assert.deepEqual(result, [[[51,17],[51.001,17.001]]]);
});

test('splits long traces into OSRM-safe chunks with one shared boundary point', async () => {
  clearMapMatchingCache();
  const sizes = [];
  const result = await matchTripPoints(points(101), {
    baseUrl: 'https://osrm.test',
    fetchImpl: async url => {
      const path = new URL(String(url)).pathname.split('/').pop();
      sizes.push(path.split(';').length);
      return {ok:true,json:async()=>({code:'Ok',matchings:[{geometry:{type:'LineString',coordinates:[[17,51],[17.001,51.001]]}}]})};
    }
  });
  assert.deepEqual(sizes, [100,2]);
  assert.equal(result.length, 2);
});

test('returns no matched geometry when there are not enough valid points', async () => {
  let called = false;
  const result = await matchTripPoints(points(1), {fetchImpl:async()=>{called=true;throw new Error('unexpected');}});
  assert.deepEqual(result, []);
  assert.equal(called, false);
});

test('falls back cleanly when the free matching service is unavailable', async () => {
  clearMapMatchingCache();
  const result = await matchTripPoints(points(2), {fetchImpl:async()=>({ok:false,status:503})});
  assert.deepEqual(result, []);
});
