import test from 'node:test';
import assert from 'node:assert/strict';
import {historySummary,captureActivityEvidence,readTripTiming,aggregateTripTiming} from '../historyEvidence.js';

const hour=3600000;
const evidence={version:1,wallMs:49*hour,recognizedDrivingMs:2*hour,verifiedStationaryMs:hour,
  longSampleGapMs:23*hour,unclassifiedMs:23*hour,recognizedDrivingDistanceMeters:120000};
const trip={id:'a',vehicleId:'v',startedAt:new Date(0).toISOString(),endedAt:new Date(49*hour).toISOString(),
  durationSeconds:26*3600,timingEvidence:evidence,completed:true,activityStatus:'completed'};

test('49h wall, 26h included, only two hours driving on both surfaces',()=>{
  const label=historySummary(trip);
  assert.equal(label,historySummary(trip,undefined,trip));
  for(const part of ['49 godz.','26 godz.','2 godz.','60.0 km/h'])assert.ok(label.includes(part));
  assert.equal(aggregateTripTiming([trip]).recognizedDrivingMs,2*hour);
});

test('legacy and inconsistent evidence cannot imply movement',()=>{
  for(const change of [{version:'1'},{wallMs:0},{unclassifiedMs:-1},{verifiedStationaryMs:'3600000'},
    {recognizedDrivingDistanceMeters:Infinity},{recognizedDrivingDistanceMeters:1},{recognizedDrivingDistanceMeters:500000},
    {recognizedDrivingMs:0,unclassifiedMs:25*hour}]){
    assert.equal(readTripTiming({...trip,timingEvidence:{...evidence,...change}}).evidence,null);
  }
  assert.doesNotMatch(historySummary({...trip,timingEvidence:null,drivingSeconds:900,averageSpeedKmh:90}),/km\/h|Rozpoznana jazda/);
});

test('cached recent status expires even with stalled wall clock and requires matching list vehicle',()=>{
  const wall=49*hour+170000;
  const start={wall,mono:0};
  const t=captureActivityEvidence({...trip,completed:false,activityStatus:'recent_open',activityAsOf:wall,activityExpiresAt:wall+10000},start);
  assert.match(historySummary(t,start,t),/Aktualne/);
  for(const list of [undefined,t])assert.doesNotMatch(historySummary(t,start,list,false),/Aktualne/);
  for(const list of [null,{...t,vehicleId:'b'}])assert.doesNotMatch(historySummary(t,start,list),/Aktualne/);
  assert.doesNotMatch(historySummary(t,{wall,mono:10000},t),/Aktualne/);
});
