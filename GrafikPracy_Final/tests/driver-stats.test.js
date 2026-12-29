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

test('legacy trips preserve distance and routes without inferring driving metrics',()=>{
  const stats=buildDriverStats(trips,'all');
  assert.equal(stats.totalTrips,4);
  const pawel=stats.drivers.find(driver=>driver.driverKey==='P');
  assert.equal(pawel.trips,2);
  assert.equal(pawel.distanceKm,50);
  assert.equal(pawel.drivingSeconds,null);
  assert.equal(pawel.averageSpeedKmh,null);
  assert.equal(stats.routes.P[0].route,'SP3 → PNT B');
  assert.equal(stats.routes.P[0].trips,2);
  assert.equal(stats.routes.P[0].averageDurationSeconds,null);
  assert.equal(stats.routes.P[0].averageSpeedKmh,null);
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

import {historySummary} from '../historyEvidence.js';
const measured=(wallMs=421000,ms=180000,meters=1314.0675)=>({
  ...trips[0],distanceKm:2.63,drivingSeconds:300,
  endedAt:new Date(Date.parse(today)+wallMs).toISOString(),
  timingEvidence:{version:1,wallMs,recognizedDrivingMs:ms,recognizedDrivingDistanceMeters:meters,
    verifiedStationaryMs:0,longSampleGapMs:121000,unclassifiedMs:wallMs-ms-121000}
});

test('GP evidence gives identical list, detail, driver and route metrics across long windows',()=>{
  for(const wall of [421000,26*3600000,49*3600000+39*60000]){
    const t=measured(wall);
    const stats=buildDriverStats([t],'all');
    assert.equal(stats.drivers[0].drivingSeconds,180);
    assert.equal(stats.routes.P[0].averageDurationSeconds,180);
    for(const g of [stats.drivers[0],stats.routes.P[0]])assert.equal(g.averageSpeedKmh,26.3);
    for(const list of [undefined,t])assert.match(historySummary(t,undefined,list),/Rozpoznana jazda: 3 min.*26\.3 km\/h/s);
  }
});

test('mixed groups pair distance and time and exclude malformed and legacy rows',()=>{
  const stats=buildDriverStats([measured(),measured(600000,360000,6000),measured(421000,0,1),trips[0]],'all');
  for(const g of [stats.drivers[0],stats.routes.P[0]]){
    assert.equal(g.trips,4);
    assert.equal(g.distanceKm,37.89);
    assert.equal(g.timingCount,2);
    assert.equal(g.averageSpeedKmh,48.8);
  }
  assert.equal(stats.routes.P[0].averageDurationSeconds,270);
  const zero=buildDriverStats([measured(421000,0,0)],'all');
  assert.equal(zero.drivers[0].drivingSeconds,0);
  assert.equal(zero.drivers[0].averageSpeedKmh,null);
  assert.equal(zero.routes.P[0].averageSpeedKmh,null);
});
