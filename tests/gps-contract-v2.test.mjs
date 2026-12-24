// Consistency checks on proposed outcomes. No deployed behavior is asserted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {server,client,queueCases,a,receipt,t} from './gps-contract-v2.vectors.mjs';

for(const {name,input,expected} of server) test('server expectation: '+name,()=>{
  const {sample,device,periods,prior,transaction,authorized,currentAt}=input;
  const matching=periods.filter(p=>p.device===device && p.from<=sample.observedAt && sample.observedAt<p.to);
  const period=matching[0];
  const proven=matching.length===1 && authorized && transaction==='committed';
  const identityMatches=proven && (input.clientVersion===1 ||
    (period.vehicle===sample.vehicleId && period.id===sample.assignmentId));
  const retry=prior && prior.device===device && prior.sample.pointId===sample.pointId;
  const changed=retry && Object.keys(sample).some(key=>sample[key]!==prior.sample[key]);
  if (!identityMatches || changed) {
    assert.equal(expected.status,'hold');
    assert.equal(expected.historyWrites+expected.currentWrites,0);
    assert.notEqual(expected.http,'2xx');
    if (changed || transaction==='assignment-conflict' || (proven && !identityMatches))
      assert.equal(expected.http,409);
    return;
  }
  assert.equal(expected.http,'2xx');
  assert.equal(expected.delivery,input.dropReply?'timeout':'reply');
  assert.equal(expected.status,retry?'duplicate':'accepted');
  assert.equal(expected.historyWrites,retry?0:1);
  assert.equal(expected.currentWrites,Number(!retry && (currentAt===null || currentAt<sample.observedAt)));
  assert.deepEqual([expected.vehicle,expected.assignment,expected.driver],
    [period.vehicle,period.id,period.driver]);
});

// Test oracle for a normalized receipt. This does not mutate a client queue.
function matches(point,ack) {
  if (!ack || !['accepted','duplicate'].includes(ack.status)) return false;
  return Object.entries(receipt(point,ack.status)).every(([key,value])=>ack[key]===value);
}
for(const {name,version,http,ack,remove} of client) test('client expectation: '+name,()=>{
  assert.equal(version===2 && http>=200 && http<300 && matches(a,ack),remove);
});
for(const {name,queue,events,remain} of queueCases) test('queue expectation: '+name,()=>{
  const pending=queue.filter(point=>!events.some(([sent,ack])=>matches(point,receipt(sent)) && matches(sent,ack)));
  assert.deepEqual(pending.map(p=>p.pointId),remain);
});

test('lost reply plus rotation retains original identity and only one write',()=>{
  const lost=server.find(v=>v.input.dropReply);
  const retry=server.find(v=>v.input.grant==='rotated');
  assert.deepEqual(retry.input.prior,{device:lost.input.device,sample:lost.input.sample});
  assert.deepEqual(retry.input.sample,lost.input.sample);
  assert.equal(lost.expected.historyWrites+retry.expected.historyWrites,1);
  assert.equal(lost.expected.currentWrites+retry.expected.currentWrites,1);
});

// Look up each required case independently of the generated tests above.
// A missing vector or a conflict caused by a different assignment must fail.
function required(name) {
  const rows=server.filter(row=>row.name===name);
  assert.equal(rows.length,1,name);
  const [{input,expected}]=rows;
  assert.equal(input.authorized,true);
  assert.equal(input.clientVersion,2);
  assert.equal(input.transaction,'committed');
  assert.ok(input.grant);
  for(const point of [input.sample,input.current,input.prior?.sample,...(input.history??[])].filter(Boolean)){
    const matches=input.periods.filter(p=>p.device===input.device &&
      p.from<=point.observedAt && point.observedAt<p.to);
    assert.equal(matches.length,1,name);
    assert.equal(matches[0].id,point.assignmentId);
    assert.equal(matches[0].vehicle,point.vehicleId);
  }
  return {input,expected};
}

test('QA-GPS-004 changes content only, preserving both stored records',()=>{
  const {input,expected}=required('changed position and time inside A1');
  const before=input.prior.sample;
  assert.equal(input.prior.device,input.device);
  assert.deepEqual([before.latitude,before.longitude,before.observedAt],[0,0,t]);
  assert.deepEqual(input.sample,{...before,latitude:1,longitude:1,observedAt:t+60000});
  assert.equal(input.currentAt,t);
  assert.deepEqual(input.current,before);
  assert.deepEqual([expected.http,expected.historyWrites,expected.currentWrites],[409,0,0]);
  assert.deepEqual(expected.historyAfter,[before]);
  assert.deepEqual(expected.currentAfter,input.current);
});

test('two authorized devices each own one original record and its retries',()=>{
  const rows=['D','F'].map(device=>({
    first:required('shared ID '+device+' first'),retry:required('shared ID '+device+' retry')
  }));
  const [left,right]=rows.map(r=>r.first.input);
  assert.notEqual(left.device,right.device);
  assert.notEqual(left.grant,right.grant);
  assert.notEqual(left.sample.assignmentId,right.sample.assignmentId);
  assert.notEqual(left.sample.vehicleId,right.sample.vehicleId);
  assert.ok(left.sample.pointId);
  assert.equal(left.sample.pointId,right.sample.pointId);
  const history=new Map();
  for(const {first,retry} of rows){
    const {device,sample}=first.input;
    assert.equal(first.input.prior,null);
    assert.equal(first.expected.status,'accepted');
    assert.equal(first.expected.historyWrites,1);
    history.set(JSON.stringify([device,sample.pointId]),{device,sample});
    assert.equal(retry.input.device,device);
    assert.deepEqual(retry.input.sample,sample);
    assert.deepEqual(retry.input.periods,first.input.periods);
    assert.deepEqual(retry.input.prior,history.get(JSON.stringify([device,sample.pointId])));
    assert.equal(retry.expected.status,'duplicate');
    assert.equal(retry.expected.historyWrites+retry.expected.currentWrites,0);
    for(const {expected} of [first,retry]){
      assert.equal(expected.vehicle,sample.vehicleId);
      assert.equal(expected.assignment,sample.assignmentId);
    }
  }
  assert.equal(history.size,2);
});

test('equal timestamp adds history without replacing current coordinates',()=>{
  const {input,expected}=required('equal time distinct point');
  const {sample,current}=input;
  assert.equal(input.prior,null);
  assert.deepEqual(input.history,[current]);
  assert.notEqual(sample.pointId,current.pointId);
  assert.equal(input.currentAt,current.observedAt);
  assert.equal(sample.observedAt,current.observedAt);
  assert.equal(sample.vehicleId,current.vehicleId);
  assert.equal(sample.assignmentId,current.assignmentId);
  assert.notEqual(sample.latitude,current.latitude);
  assert.notEqual(sample.longitude,current.longitude);
  assert.deepEqual([expected.status,expected.historyWrites,expected.currentWrites],['accepted',1,0]);
  assert.deepEqual(expected.historyAfter,[current,sample]);
  assert.deepEqual(expected.currentAfter,current);
});
