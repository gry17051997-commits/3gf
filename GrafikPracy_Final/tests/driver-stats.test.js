import test from 'node:test';
import assert from 'node:assert/strict';
import {buildDriverStats} from '../driverStats.js';

const today=new Date().toISOString();
const trips=[
  {driverKey:'P',startedAt:today,distanceKm:30,drivingSeconds:1800,startWarehouse:'SP3',endWarehouse:'PNT B'},
  {driverKey:'P',startedAt:today,distanceKm:20,drivingSeconds:1800,startWarehouse:'SP3',endWarehouse:'PNT B'},
  {driverKey:'M',startedAt:today,distanceKm:15,drivingSeconds:1800,startWarehouse:'SP3',endWarehouse:'DC1'},
  {driverKey:'L',startedAt:today,distanceKm:10,drivingSeconds:1800,startWarehouse:'DC1',endWarehouse:'SP3'}
];

test('aggregates trips, distance, weighted average speed and warehouse routes per driver',()=>{
  const stats=buildDriverStats(trips,'all');
  assert.equal(stats.totalTrips,4);
  const pawel=stats.drivers.find(driver=>driver.driverKey==='P');
  assert.equal(pawel.trips,2);
  assert.equal(pawel.distanceKm,50);
  assert.equal(pawel.drivingSeconds,3600);
  assert.equal(pawel.averageSpeedKmh,50);
  assert.equal(stats.routes.P[0].route,'SP3 → PNT B');
  assert.equal(stats.routes.P[0].trips,2);
  assert.equal(stats.routes.P[0].averageDurationSeconds,1800);
  assert.equal(stats.routes.P[0].averageSpeedKmh,50);
});

test('applies driver filter without losing other drivers data in source trips',()=>{
  const stats=buildDriverStats(trips,'all','M');
  assert.equal(stats.totalTrips,1);
  assert.equal(stats.drivers.find(driver=>driver.driverKey==='M').trips,1);
  assert.equal(stats.drivers.find(driver=>driver.driverKey==='P').trips,0);
});

test('returns zero-valued driver rows when no trips match the period',()=>{
  const stats=buildDriverStats([],'week');
  assert.equal(stats.totalTrips,0);
  assert.equal(stats.drivers.length,3);
  assert.equal(stats.drivers.every(driver=>driver.trips===0),true);
});
