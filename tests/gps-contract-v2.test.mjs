// Consistency checks on proposed outcomes. No deployed behavior is asserted.
import test from 'node:test';
import assert from 'node:assert/strict';
import {server,client,queueCases,a,receipt} from './gps-contract-v2.vectors.mjs';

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
