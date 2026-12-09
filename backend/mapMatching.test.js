import test from 'node:test';
import assert from 'node:assert/strict';
import {matchGpsPoints,clearMapMatchingCache} from './mapMatching.js';

const makePoints=(count=4)=>Array.from({length:count},(_,i)=>({
  latitude:51+i*0.0001,longitude:16+i*0.0001,accuracy:8,
  observed_at:new Date(Date.UTC(2026,0,1)+i*10000).toISOString()
}));
const matchedResponse=url=>{
  const coords=decodeURIComponent(new URL(url).pathname.split('/').pop()).split(';').map(pair=>pair.split(',').map(Number));
  return {ok:true,json:async()=>({code:'Ok',matchings:[{confidence:0.95,geometry:{coordinates:coords}}]})};
};

test('OSRM geometry is returned only as road-matched geometry',async()=>{
  clearMapMatchingCache();
  const result=await matchGpsPoints(makePoints(),{vehicleId:'v1',tripId:'t1',fetchImpl:async url=>matchedResponse(url)});
  assert.equal(result.matched,true);
  assert.equal(result.matchedSegments.length,1);
  assert.ok(result.matchedSegments[0].length>=2);
});

test('OSRM failure does not masquerade as successful road matching',async()=>{
  clearMapMatchingCache();
  const result=await matchGpsPoints(makePoints(),{vehicleId:'v2',tripId:'t2',fetchImpl:async()=>{throw new Error('offline');}});
  assert.equal(result.matched,false);
  assert.deepEqual(result.matchedSegments,[]);
});

test('low confidence matchings are rejected',async()=>{
  clearMapMatchingCache();
  const result=await matchGpsPoints(makePoints(),{vehicleId:'v3',tripId:'t3',fetchImpl:async()=>({ok:true,json:async()=>({code:'Ok',matchings:[{confidence:0.1,geometry:{coordinates:[[16,51],[16.1,51.1]]}}]})})});
  assert.equal(result.matched,false);
  assert.deepEqual(result.matchedSegments,[]);
});

test('poor accuracy points are excluded before map matching',async()=>{
  clearMapMatchingCache();
  const points=makePoints();points[1].accuracy=80;
  let requestCount=0;
  const result=await matchGpsPoints(points,{vehicleId:'v4',tripId:'t4',fetchImpl:async url=>{requestCount++;return matchedResponse(url);}});
  assert.equal(requestCount,1);
  assert.equal(result.matched,true);
});

test('impossible GPS jumps are split away from valid matched segments',async()=>{
  clearMapMatchingCache();
  const points=makePoints();
  points[2].latitude=51.2;
  const result=await matchGpsPoints(points,{vehicleId:'v5',tripId:'t5',fetchImpl:async url=>matchedResponse(url)});
  assert.equal(result.matched,true);
  assert.equal(result.matchedSegments.length,1);
  assert.equal(result.matchedSegments[0].length,2);
});
test('partial OSRM failures do not produce a falsely complete road-matched route',async()=>{
  clearMapMatchingCache();
  let calls=0;
  const result=await matchGpsPoints(makePoints(205),{vehicleId:'v6',tripId:'partial',fetchImpl:async url=>{calls++;return calls===2?{ok:false}:matchedResponse(url);}});
  assert.equal(calls,3);
  assert.equal(result.matched,false);
  assert.deepEqual(result.matchedSegments,[]);
});
