import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('3GF API client uses one normalized /api origin and the central GPS routes', async () => {
  const client = await read('../apiClient.js');
  assert.match(client, /API_ORIGIN=API_URL_CONFIG\.replace\(\/\\\/api\$\/i,''\)/);
  assert.match(client, /API_BASE_URL=API_URL_VALID \? API_ORIGIN\+'\/api' : ''/);
  for (const route of [
    "api('/gps/vehicles')",
    "api('/gps/mine')",
    "API_BASE_URL+'/gps'",
    "API_BASE_URL+'/gps/'+encodeURIComponent(vehicleId)+'/trips?",
    "API_BASE_URL+'/gps/'+encodeURIComponent(vehicleId)+'/trips/'+encodeURIComponent(tripId)+'?",
    "api('/security/pin')",
    "api('/security/pin/setup'",
    "api('/security/pin/verify'"
  ]) assert.ok(client.includes(route), 'Missing client route contract: '+route);
});

test('GPS device assignment and telemetry client payload match central API contract', async () => {
  const service = await read('../LocationService.js');
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  assert.match(service, /fetch\(API_BASE_URL\+'\/gps\/device'/);
  assert.match(service, /'X-Device-Token':token/);
  assert.match(service, /assignment\?\.vehicleId/);
  assert.match(service, /latitude:Number\(c\.latitude\)/);
  assert.match(service, /longitude:Number\(c\.longitude\)/);
  for (const field of ['accuracy','altitude','speed','heading','observedAt','pointId']) {
    assert.match(service, new RegExp(field+':'));
  }
  assert.match(client, /'X-Device-Token':deviceToken/);
  assert.match(client, /body:JSON\.stringify\(payload\)/);
  assert.match(backend, /app\.get\('\/api\/gps\/device'/);
  assert.match(backend, /res\.json\(\{vehicleId:v\.id,registration:v\.registration,name:v\.name\}\)/);
  assert.match(backend, /app\.post\('\/api\/gps'/);
  assert.match(backend, /res\.json\(\{ok:true,vehicleId:v\.id,registration:v\.registration,observedAt:observed\.toISOString\(\),currentUpdated:Number\(currentResult\.rowCount\)>0\}\)/);
});

test('fleet and personal GPS reads expose the response shapes consumed by 3GF', async () => {
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  assert.match(client, /apiGetGps\(\)\{return \(await api\('\/gps\/vehicles'\)\)\.vehicles\}/);
  assert.match(client, /apiGetMyGps\(\)\{return \(await api\('\/gps\/mine'\)\)\.vehicle\}/);
  assert.match(backend, /app\.get\('\/api\/gps\/mine'/);
  assert.match(backend, /res\.json\(\{vehicle:r\.rows\[0\]\|\|null\}\)/);
  assert.match(backend, /app\.get\('\/api\/gps\/vehicles'/);
  assert.match(backend, /res\.json\(\{vehicles:r\.rows\}\)/);
  assert.match(backend, /!\['admin','employee','locator'\]\.includes\(req\.user\.role\)/);
});

test('trip history client methods match central trip, detail, edit and clear routes', async () => {
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  assert.match(client, /apiGetGpsTrips\(vehicleId/);
  assert.match(client, /apiGetGpsTrip\(vehicleId,tripId/);
  assert.match(client, /apiClearGpsTripHistory\(vehicleId\)/);
  assert.match(backend, /app\.get\('\/api\/gps\/:vehicleId\/trips'/);
  assert.match(backend, /app\.get\('\/api\/gps\/:vehicleId\/trips\/:tripId'/);
  assert.match(backend, /app\.patch\('\/api\/gps\/:vehicleId\/points\/:pointId'/);
  assert.match(backend, /app\.delete\('\/api\/gps\/:vehicleId\/trips'/);
  assert.match(backend, /res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trips:buildTrips/);
  assert.match(backend, /res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trip\}\)/);
});

test('3GF administrator PIN client methods match authenticated central API endpoints', async () => {
  const client = await read('../apiClient.js');
  const backend = await read('../../backend/server.js');
  assert.match(client, /apiGetAdminPinStatus\(\)/);
  assert.match(client, /apiSetAdminPin\(pin\)/);
  assert.match(client, /apiVerifyAdminPin\(pin\)/);
  assert.match(backend, /app\.get\('\/api\/security\/pin',auth/);
  assert.match(backend, /app\.post\('\/api\/security\/pin\/setup',auth,admin/);
  assert.match(backend, /app\.post\('\/api\/security\/pin\/verify',auth/);
});
