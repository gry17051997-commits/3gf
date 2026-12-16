import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {buildTrips,buildWarehouseStops} from '../../backend/tripHistory.js';
import {DEFAULT_WAREHOUSE_GEO,findNearestWarehouse} from '../warehouseLocations.js';

const fixture=JSON.parse(await readFile(new URL('./fixtures/gps-api-v1.json',import.meta.url),'utf8'));

test('versioned GPS ingest fixture preserves stable point ID and duplicate retry response',()=>{
  const request=fixture.gpsIngest.request;
  assert.equal(typeof request.pointId,'string');
  assert.ok(request.pointId.length>=12);
  for(const response of [fixture.gpsIngest.acceptedResponse,fixture.gpsIngest.duplicateRetryResponse]){
    assert.equal(response.ok,true);
    assert.equal(response.vehicleId,'vehicle-fixture');
    assert.equal(response.registration,'TEST-001');
    assert.equal(new Date(response.observedAt).toISOString(),'2026-10-17T08:00:00.000Z');
  }
  assert.equal(fixture.gpsIngest.duplicateRetryResponse.duplicate,true);
  assert.equal(fixture.gpsIngest.acceptedResponse.duplicate,false);
});

test('trip-list fixture is produced by the current trip builder and matches API metadata',()=>{
  const trips=buildTrips(fixture.tripPoints,{vehicleId:'vehicle-fixture',includePoints:true,warehouseGeo:DEFAULT_WAREHOUSE_GEO});
  assert.equal(trips.length,1);
  const [trip]=trips;
  const expected=fixture.tripListResponse.trips[0];
  assert.equal(trip.id,expected.id);
  assert.equal(trip.vehicleId,expected.vehicleId);
  assert.equal(trip.driverKey,expected.driverKey);
  assert.equal(trip.shiftDate,expected.shiftDate);
  assert.equal(trip.shiftNumber,expected.shiftNumber);
  assert.equal(trip.pointCount,expected.pointCount);
  assert.equal(trip.distanceKm,expected.distanceKm);
  assert.equal(trip.durationSeconds,expected.durationSeconds);
  assert.equal(trip.averageSpeedKmh,expected.averageSpeedKmh);
  assert.equal(findNearestWarehouse(trip.start,DEFAULT_WAREHOUSE_GEO)?.name,'GLP B');
  assert.equal(findNearestWarehouse(trip.end,DEFAULT_WAREHOUSE_GEO)?.name,'PNT A');
});

test('warehouse-stop fixture is detected as a separate event with driver and shift metadata',()=>{
  const stops=buildWarehouseStops(fixture.warehouseStopPoints,{warehouseGeo:DEFAULT_WAREHOUSE_GEO});
  assert.equal(stops.length,1);
  const [stop]=stops;
  const expected=fixture.tripListResponse.warehouseStops[0];
  assert.equal(stop.id,expected.id);
  assert.equal(stop.type,expected.type);
  assert.equal(stop.warehouseName,expected.warehouseName);
  assert.equal(stop.durationSeconds,expected.durationSeconds);
  assert.equal(stop.driverKey,expected.driverKey);
  assert.equal(stop.shiftDate,expected.shiftDate);
  assert.equal(stop.shiftNumber,expected.shiftNumber);
});

test('trip detail fixture exposes the selected trip and normalized point fields',()=>{
  const detail=fixture.tripDetailResponse;
  assert.equal(detail.vehicleId,fixture.tripListResponse.vehicleId);
  assert.equal(detail.trip.id,fixture.tripListResponse.trips[0].id);
  assert.equal(detail.trip.points.length,3);
  for(const point of detail.trip.points){
    assert.equal(typeof point.id,'string');
    assert.ok(Number.isFinite(point.latitude));
    assert.ok(Number.isFinite(point.longitude));
    assert.ok(Number.isFinite(point.speedKmh));
    assert.ok(Number.isFinite(Date.parse(point.observedAt)));
  }
});
