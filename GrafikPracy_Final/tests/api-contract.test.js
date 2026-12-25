import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('3GF and central API use one normalized /api origin', async () => {
  const client = await read('../apiClient.js');
  assert.match(client, /API_ORIGIN=API_URL_CONFIG\.replace\(\/\\\/api\$\/i,''\)/);
  assert.match(client, /API_BASE_URL=API_URL_VALID \? API_ORIGIN\+'\/api' : ''/);
  assert.match(client, /apiGetGps\(\)\{return \(await api\('\/gps\/vehicles'\)\)\.vehicles;?\}/);
  assert.match(client, /apiGetMyGps\(\)\{return \(await api\('\/gps\/mine'\)\)\.vehicle;?\}/);
});

test('GPS ingest requires a stable pointId and acknowledges duplicate retries', async () => {
  const client = await read('../apiClient.js');
  const service = await read('../LocationService.js');
  const queue = await read('../locationQueuePolicy.js');
  const backend = await read('../../backend/server.js');

  assert.match(client, /body:JSON\.stringify\(payload\)/);
  assert.match(client, /'X-Device-Token':deviceToken/);
  assert.match(service, /pointId:buildGpsPointId\(/);
  assert.match(service, /apiPostGps\(item\.payload,token\)/);
  assert.match(queue, /export function buildGpsPointId\(/);
  assert.match(queue, /payload\.pointId\|\|\('gps-'/);
  assert.match(backend, /if\(!pointId\)return res\.status\(400\)\.json\(\{error:'GPS_POINT_ID_REQUIRED'\}\)/);
  assert.match(backend, /res\.json\(\{ok:true,duplicate:true,vehicleId:v\.id,registration:v\.registration,observedAt:observed\.toISOString\(\)\}\)/);
});

test('trip list and trip detail response shapes match the active 3GF client', async () => {
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  const tripHistory = await read('../../backend/tripHistory.js');
  const panel = await read('../TripHistoryPanel.js');

  assert.match(client, /apiGetGpsTrips\(vehicleId/);
  assert.match(client, /trips:data\.trips,warehouseStops:data\.warehouseStops\|\|\[\]/);
  assert.match(client, /apiGetGpsTrip\(vehicleId,tripId/);
  assert.match(client, /return matched\?data/);
  assert.match(backend, /app\.get\('\/api\/gps\/:vehicleId\/trips'/);
  assert.match(backend, /trips:buildTrips\(/);
  assert.match(backend, /warehouseStops:buildWarehouseStops\(/);
  assert.match(tripHistory, /shiftDate: String\(rows\[0\]/);
  assert.match(tripHistory, /shiftNumber: rows\[0\]\?\.shift_number/);
  assert.match(backend, /app\.get\('\/api\/gps\/:vehicleId\/trips\/:tripId'/);
  assert.match(backend, /matchedSegments:matching\.matchedSegments/);
  assert.match(panel, /const stops=data\.warehouseStops \?\? \[\]/);
  assert.match(panel, /!data\.trips\.every\(belongsToVehicle\) \|\| !stops\.every\(belongsToVehicle\)/);
  assert.match(panel, /setWarehouseStops\(stops\)/);
});

test('older trip-list responses without optional fields remain compatible', async () => {
  const client = await read('../apiClient.js');
  assert.match(client, /String\(data\.vehicleId\|\|''\)/);
  assert.match(client, /String\(data\.registration\|\|''\)/);
  assert.match(client, /if\(!Array\.isArray\(data\?\.trips\)\)throw new Error\('HISTORY_INVALID_RESPONSE'\)/);
  assert.match(client, /trips:data\.trips,/);
  assert.match(client, /warehouseStops:data\.warehouseStops\|\|\[\]/);
});

test('trip-history clearing remains an authenticated administrator-only operation', async () => {
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  assert.match(client, /apiClearGpsTripHistory\(vehicleId\)\{return api\('\/gps\/'.+method:'DELETE'/);
  assert.match(backend, /app\.delete\('\/api\/gps\/:vehicleId\/trips',auth,admin,clearGpsTripHistory\)/);
});

