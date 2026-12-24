import test from 'node:test';
import assert from 'node:assert/strict';
import {createStartGate,evaluateAutoStart} from '../locationAutoStartDecision.js';

const ready = Object.freeze({
  platform:'android',stopped:false,enabled:true,consent:true,loggedIn:true,
  role:'locator',sessionId:'session-a',running:false,assignmentVerified:true,
  assignmentVehicleId:'A',appActive:true,apiConfigured:true,tokenPresent:true,
  androidStartAllowed:true,foreground:'granted',background:'granted',servicesEnabled:true
});

for (const [field,value] of Object.entries({
  platform:'web',stopped:true,enabled:false,consent:false,loggedIn:false,
  role:'employee',sessionId:'',running:true,assignmentVerified:false,
  assignmentVehicleId:' ',appActive:false,apiConfigured:false,tokenPresent:false,
  androidStartAllowed:false,foreground:'denied',background:'denied',servicesEnabled:false
})) {
  test('deny initial and pending start when invalid or missing: '+field,()=>{
    const gate = createStartGate();
    const ticket = gate.reserve(ready);
    assert.ok(ticket);
    for (const bad of [value,undefined]) {
      const state = {...ready,[field]:bad};
      assert.equal(evaluateAutoStart(state).ok,false);
      assert.equal(gate.valid(ticket,state),false);
      assert.equal(createStartGate().reserve(state),null);
    }
  });
}

test('restart needs explicit intent, fresh assignment and native state',()=>{
  const gate = createStartGate();
  assert.equal(gate.reserve({}),null);
  assert.equal(gate.reserve({...ready,stopped:true}),null);
  assert.equal(gate.reserve({...ready,appActive:false}),null);
  assert.equal(gate.reserve({...ready,running:true}),null);
  assert.ok(gate.reserve(ready));
});

test('one reservation across competing triggers and late completion after STOP',async()=>{
  const gate = createStartGate();
  const results = await Promise.all(Array.from({length:20},async()=>gate.reserve(ready)));
  assert.equal(results.filter(Boolean).length,1);
  const first = results.find(Boolean);
  assert.equal(gate.valid(first,ready),true);
  gate.cancel();
  assert.equal(gate.valid(first,ready),false);
  assert.equal(gate.reserve(ready),null);
  assert.equal(gate.settle(first),true);
  const second = gate.reserve(ready);
  assert.equal(gate.settle(first),false);
  assert.equal(gate.valid(second,ready),true);
});

test('logout, new session or vehicle invalidate pending decision',()=>{
  const gate = createStartGate();
  const ticket = gate.reserve(ready);
  for (const change of [{loggedIn:false},{sessionId:'session-b'},{assignmentVehicleId:'B'}]) {
    assert.equal(gate.valid(ticket,{...ready,...change}),false);
  }
});
