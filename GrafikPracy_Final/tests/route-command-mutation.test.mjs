import test from 'node:test';
import assert from 'node:assert/strict';
import {createFakeRouteCommandMutation} from '../routeCommandMutation.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',other='40000000-0000-0000-0000-000000000004',tripId='trip-20';
const req={actorId,vehicleId,token:'fixture-token',sequence:1,range:'recent',tripId:null,matched:false},now=1700000000000;
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const terminal={...pending,state:'committed',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId,tripId,range:'recent',startedAt:new Date(now-600000).toISOString(),endedAt:new Date(now-60000).toISOString(),pointCount:20,activityStatus:'completed',snapshotAt:new Date(now).toISOString(),proofRevision:'a'.repeat(64),expiresAt:new Date((Math.floor(now/150000)+2)*150000).toISOString()};
const ok=body=>({status:200,body});
const reserve='RESERVE_ONE_ROUTE_COMMAND',execute='EXECUTE_ONE_ROUTE_COMMAND',cancel='CANCEL_ONE_ROUTE_COMMAND';
function harness(){
 const map=new Map(),calls=[],writes=[];let current=req,token=req.token,role='admin',wall=now,mono=0,capability=ok({vehicleId,range:'recent',routeCommands:'opaque-v1'}),previewResp=ok(preview),status=ok({command:pending}),post=ok({command:pending}),management=ok({items:[]});
 const storage={getItem:async k=>map.get(k)??null,setItem:async(k,v)=>{writes.push([k,v]);map.set(k,v)}};
 const deps={fixtureOnly:true,storage,getCurrent:()=>current,getToken:async()=>token,getRole:()=>role,clock:()=>({wall,mono}),requestJson:async x=>{
   calls.push(x);
   if(x.path.includes('/capability?'))return capability;
   if(x.path.includes('/preview?'))return previewResp;
   if(x.path.includes('/management?'))return management;
   if(x.method==='POST')return typeof post==='function'?post(x):post;
   return status;
 }};
 return {map,calls,writes,storage,deps,create:()=>createFakeRouteCommandMutation(deps),setCurrent:c=>{current=c;token=c.token},setToken:t=>{token=t},setRole:r=>{role=r},
  advance:ms=>{wall+=ms;mono+=ms},setClock:(w,m)=>{wall=w;mono=m},setCap:c=>{capability=c},setPreview:p=>{previewResp=p},setPost:p=>{post=p},setStatus:p=>{status=p},setManagement:p=>{management=p}};
}
const posts=h=>h.calls.filter(x=>x.method==='POST');
async function selection(h,a=h.create()){const r=await a.previewHide(req,commandId,tripId);assert.equal(r.kind,'selection-observed');return r.ticket;}
function confirm(a,action,selection,request=req){return a.confirm(request,{action,confirmation:action==='reserve'?reserve:action==='execute'?execute:cancel,commandId,tripId,...(selection?{selection}:{})});}
test('fake-only seam, exact explicit confirmation, durable journal precedes one reserve POST',async()=>{
 const h=harness(),a=h.create();let s=await selection(h,a);assert.equal(a.confirm(req,{action:'reserve',confirmation:'yes',commandId,tripId,selection:s}),null);
 let confirmTicket=confirm(a,'reserve',s);assert.ok(confirmTicket);
 h.setPost(x=>{assert.equal(h.writes.length,1);const j=JSON.parse(h.writes[0][1]);assert.deepEqual(j,{actorId,vehicleId,commandId,tripId,stage:'uncertain'});assert.equal(JSON.stringify(j).includes(req.token),false);
  assert.deepEqual(x.body,{kind:'hide',tripId,range:'recent',proofRevision:preview.proofRevision,confirmation:reserve});return ok({command:pending})});
 const r=await a.mutate(req,confirmTicket);assert.equal(r.kind,'pending-observed');assert.equal(r.actionsEnabled,false);
 assert.equal(posts(h).length,1);assert.equal((await a.mutate(req,confirmTicket)).kind,'reconcile-required');assert.equal(posts(h).length,1);
 assert.throws(()=>createFakeRouteCommandMutation({...h.deps,fixtureOnly:false}));
});
test('timeout/lost reserve ACK remains held; new explicit ticket cannot resend, restart does not execute',async()=>{
 const h=harness(),a=h.create(),s=await selection(h,a);h.setPost(()=>{throw Error('response lost')});
 assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'reconcile-required');assert.equal(h.writes.length,1);assert.equal(posts(h).length,1);
 assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'reconcile-required');assert.equal(posts(h).length,1);
 const b=h.create();assert.equal((await b.mutate(req,{})).kind,'reconcile-required');assert.equal(posts(h).length,1);
});
test('explicit execution only after own exact pending status and journal; terminal requires further reconciliation',async()=>{
 const h=harness(),a=h.create(),s=await selection(h,a);await a.mutate(req,confirm(a,'reserve',s));
 h.setPost(ok({command:terminal}));const b=h.create();
 const r=await b.mutate(req,confirm(b,'execute'));assert.equal(r.kind,'terminal-observed-refresh-required');assert.equal(r.actionsEnabled,false);
 assert.deepEqual(posts(h).at(-1).body,{confirmation:execute});assert.equal(posts(h).length,2);
 assert.equal(h.map.size,1);
 h.setStatus(ok({command:terminal}));assert.equal((await b.mutate(req,confirm(b,'execute'))).kind,'reconcile-required');assert.equal(posts(h).length,2);
});
test('cancel explicit only, foreign-neutral or wrong/terminal status never POST',async()=>{
 const h=harness(),a=h.create();
 h.setStatus(ok({pending:true,command:null}));assert.equal((await a.mutate(req,confirm(a,'cancel'))).kind,'reconcile-required');assert.equal(posts(h).length,0);
 h.setStatus(ok({pending:true,command:{...pending,id:other}}));assert.equal((await a.mutate(req,confirm(a,'cancel'))).kind,'reconcile-required');assert.equal(posts(h).length,0);
 const h2=harness(),b=h2.create(),s=await selection(h2,b);await b.mutate(req,confirm(b,'reserve',s));
 h2.setPost(ok({command:{...pending,state:'cancelled',outcome:{error:'ROUTE_COMMAND_CANCELLED'}}}));
 assert.equal((await b.mutate(req,confirm(b,'cancel'))).kind,'terminal-observed-refresh-required');assert.deepEqual(posts(h2).at(-1).body,{confirmation:cancel});
});
test('opaque restore management ticket exact expiry and no handle journal persistence',async()=>{
 const h=harness(),a=h.create(),expiry=now+120000,handle='v1.'+expiry+'.'+'b'.repeat(64);
 h.setManagement(ok({items:[{tripId,handle,expiresAt:new Date(expiry).toISOString()}]}));
 const m=await a.restoreManagement(req);assert.equal(m.kind,'management-observed');assert.equal(Object.hasOwn(m.tickets[0],'handle'),false);
 h.setPost(x=>{assert.equal(x.body.handle,handle);assert.equal(h.writes[0][1].includes(handle),false);return ok({command:{...pending,kind:'restore',expectedRevision:'1'}})});
 assert.equal((await a.mutate(req,confirm(a,'reserve',m.tickets[0]))).kind,'pending-observed');assert.equal(h.writes.length,1);
});
test('stale preview, fabricated ticket, capability mismatch, role change, expiry/clock rollback fail before POST',async()=>{
 for(const bad of [{...preview,vehicleId:other},{...preview,tripId:'trip-21'},{...preview,expiresAt:new Date(now+1234).toISOString()},{...preview,proofRevision:'invalid'},{...preview,activityStatus:'recent_open'}]){
  const h=harness(),a=h.create();h.setPreview(ok(bad));assert.equal((await a.previewHide(req,commandId,tripId)).kind,'reconcile-required');assert.equal(posts(h).length,0);
 }
 const h=harness(),a=h.create(),s=await selection(h,a);assert.equal(confirm(a,'reserve',{kind:'hide',tripId}),null);
 const c=confirm(a,'reserve',s);h.setRole('employee');assert.equal((await a.mutate(req,c)).kind,'reconcile-required');assert.equal(posts(h).length,0);
 h.setRole('admin');const c2=confirm(a,'reserve',s);h.setCap(ok({vehicleId,range:'recent',routeCommands:'wrong'}));assert.equal((await a.mutate(req,c2)).kind,'reconcile-required');assert.equal(posts(h).length,0);
 h.setCap(ok({vehicleId,range:'recent',routeCommands:'opaque-v1'}));const c3=confirm(a,'reserve',s);h.advance(30000);assert.equal((await a.mutate(req,c3)).kind,'reconcile-required');assert.equal(posts(h).length,0);
 h.setClock(now-1,30001);assert.equal(confirm(a,'reserve',s),null);
});
test('token/scope loss before or after POST, malformed receipt retains journal and no automatic replay',async()=>{
 const h=harness(),a=h.create(),s=await selection(h,a),c=confirm(a,'reserve',s);h.setToken('rotated');assert.equal((await a.mutate(req,c)).kind,'reconcile-required');assert.equal(posts(h).length,0);
 h.setToken(req.token);const c2=confirm(a,'reserve',s);h.setPost(()=>{h.setCurrent({...req,sequence:2});throw Error('late')});
 assert.equal((await a.mutate(req,c2)).kind,'stale');assert.equal(posts(h).length,1);assert.equal(h.writes.length,1);
 const h2=harness(),b=h2.create(),s2=await selection(h2,b);h2.setPost(ok({command:{...pending,rawSuppressionId:other}}));assert.equal((await b.mutate(req,confirm(b,'reserve',s2))).kind,'reconcile-required');assert.equal(h2.writes.length,1);
});
test('storage failure blocks reserve dispatch, role/clock rechecked after storage await',async()=>{
 const h=harness(),storage={...h.storage,setItem:async()=>{throw Error('disk failed')}},a=createFakeRouteCommandMutation({...h.deps,storage});
 const s=await selection(h,a);assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'reconcile-required');assert.equal(posts(h).length,0);
 const h2=harness(),storage2={...h2.storage,setItem:async(k,v)=>{await h2.storage.setItem(k,v);h2.advance(30000)}},b=createFakeRouteCommandMutation({...h2.deps,storage:storage2});
 const s2=await selection(h2,b);assert.equal((await b.mutate(req,confirm(b,'reserve',s2))).kind,'reconcile-required');assert.equal(posts(h2).length,0);assert.equal(h2.writes.length,1);
});

test('final transport-admission freshness after token await blocks expired confirmation; malformed input fails closed',async()=>{
 const h=harness();let afterWrite=false,afterFinalCapability=false,reads=0;
 const storage={...h.storage,setItem:async(k,v)=>{await h.storage.setItem(k,v);afterWrite=true}};
 const a=createFakeRouteCommandMutation({...h.deps,storage,requestJson:async x=>{const response=await h.deps.requestJson(x);if(afterWrite&&x.path.includes('/capability?'))afterFinalCapability=true;return response},getToken:async()=>{if(afterFinalCapability&&++reads===4)h.advance(30000);return req.token}});
 const s=await selection(h,a);
 for(const input of [null,{}, {action:'reserve',confirmation:reserve,commandId,tripId,selection:s,extra:true},{action:'__proto__',confirmation:{},commandId,tripId}])assert.equal(a.confirm(req,input),null);
 assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'reconcile-required');assert.equal(h.writes.length,1);assert.equal(posts(h).length,0);assert.equal(reads,4);
});

test('late capability revocation during durable reserve journal write retains intent with zero POST',async()=>{
 const h=harness(),storage={...h.storage,setItem:async(k,v)=>{await h.storage.setItem(k,v);h.setCap(ok({vehicleId,range:'recent',routeCommands:'revoked'}))}};
 const a=createFakeRouteCommandMutation({...h.deps,storage}),s=await selection(h,a);
 assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'reconcile-required');
 assert.equal(h.writes.length,1);assert.equal(JSON.parse(h.writes[0][1]).stage,'uncertain');assert.equal(posts(h).length,0);
});
for(const action of ['execute','cancel'])test('late capability revocation after own pending GET blocks explicit '+action+', no POST',async()=>{
  const h=harness(),a=h.create(),s=await selection(h,a);assert.equal((await a.mutate(req,confirm(a,'reserve',s))).kind,'pending-observed');
  const before=posts(h).length;
  const b=createFakeRouteCommandMutation({...h.deps,requestJson:async x=>{
   const response=await h.deps.requestJson(x);
   if(x.method==='GET'&&x.path.endsWith('/'+commandId))h.setCap(ok({vehicleId,range:'recent',routeCommands:'revoked'}));
   return response;
  }});
  assert.equal((await b.mutate(req,confirm(b,action))).kind,'reconcile-required');assert.equal(posts(h).length,before);assert.equal(h.writes.length,1);
});
