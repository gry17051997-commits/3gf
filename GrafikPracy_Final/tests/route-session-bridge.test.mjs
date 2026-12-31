import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteSessionBridge,parseScopedRouteCapability} from '../routeSessionBridge.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const req={actorId,vehicleId,token:'FIXTURE_TOKEN',sequence:1,range:'recent',tripId:null,matched:false,authEpoch:1,role:'admin'};
const me=r=>({user:{uid:r.actorId,email:'PRIVATE_EMAIL',displayName:'PRIVATE_NAME',personKey:'PRIVATE_KEY',role:r.role,disabled:false}});
const cap={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
const list={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range:'recent',routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[]};
const response=(body,status=200,cache='no-store',age=null)=>({status,json:async()=>body,headers:{get:k=>k==='cache-control'?cache:k==='age'?age:null}});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function harness(initial=req){
 let current=initial,token=initial.token,auth={verified:true,epoch:initial.authEpoch,actorId:initial.actorId,role:initial.role},wall=1700000000000,mono=0,journal=null;
 let meReply=response(me(initial),200,'private, no-store'),capReply=response(cap),listReply=response(list);
 const calls=[],journals=[];
 const deps={enabled:true,apiBase:'https://fixture.invalid/api',getToken:async()=>token,getAuthSnapshot:()=>auth,getCurrent:()=>current,clock:()=>({wall,mono}),timeoutMs:1000,
  readOwnJournalPresence:async scope=>{journals.push(scope);return typeof journal==='function'?journal(scope):journal},
  fetchImpl:async(url,options)=>{calls.push([url,options]);const reply=url.endsWith('/me')?meReply:url.includes('/capability?')?capReply:listReply;return typeof reply==='function'?reply(url,options):reply}};
 return {deps,calls,journals,create:()=>createRouteSessionBridge(deps),me:r=>meReply=r,cap:r=>capReply=r,list:r=>listReply=r,journal:x=>journal=x,
  current:r=>{current=r},token:t=>token=t,auth:a=>auth=a,advance:ms=>{wall+=ms;mono+=ms},setClock:(w,m)=>{wall=w;mono=m}};
}
async function bound(h,b=h.create(),r=req){const res=await b.bind(r);assert.equal(res.kind,'session-bound');return res.ticket;}
const actualResponse=(body,status=200,cacheControl='no-store')=>({body,status,cacheControl});
test('default disabled, exact expected-token me binds opaque ephemeral ticket only',async()=>{
 const h=harness();const off=createRouteSessionBridge({...h.deps,enabled:undefined});assert.equal((await off.bind(req)).code,'ROUTE_BRIDGE_DISABLED');assert.equal(h.calls.length,0);
 const b=h.create(),t=await bound(h,b);assert.deepEqual(t,{});assert.equal(JSON.stringify(t).includes(req.token),false);
 assert.equal(h.calls[0][0],'https://fixture.invalid/api/me');assert.equal(h.calls[0][1].method,'GET');assert.equal(h.calls[0][1].headers.Authorization,'Bearer '+req.token);
 assert.equal((await b.ordinary(req,{})).kind,'stale');assert.equal(h.calls.length,1);
});
test('me strict exact current uid/role/disabled and no cached profile proof',async()=>{
 for(const bad of [{user:{...me(req).user,uid:other}},{user:{...me(req).user,role:'employee'}},{user:{...me(req).user,disabled:true}},{user:{...me(req).user,token:'private'}},{user:{uid:actorId,role:'admin',disabled:false}}]){
  const h=harness();h.me(response(bad,200,'private, no-store'));assert.equal((await h.create().bind(req)).code,'SESSION_UNVERIFIED');
 }
 for(const r of [response(me(req),200,'public, max-age=60'),response(me(req),200,null),response(me(req),200,'private'),response(me(req),200,'no-store'),response(me(req),200,'private, no-store','1'),response(me(req),200,'private, no-store, max-age="60"'),response(me(req),200,'private, no-store, s-maxage=01'),response(me(req),304,'private, no-store')]){
  const h=harness();h.me(r);assert.equal((await h.create().bind(req)).code,'SESSION_UNVERIFIED');
 }
 const order=harness();order.me(response(me(req),200,'NO-STORE, PRIVATE, no-cache, max-age=0'));assert.equal((await order.create().bind(req)).kind,'session-bound');
 const h=harness();h.me(response({error:'AUTH_INVALID'},401,null));assert.equal((await h.create().bind(req)).code,'AUTH_REQUIRED');
});
test('actual eight-field capability active/drain and pending gate parity; strict malformed/mismatch refusal',async()=>{
 assert.deepEqual(parseScopedRouteCapability(actualResponse(cap),req,req),{kind:'capability-verified',protocol:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2',actionsEnabled:false});
 const drain={...cap,mode:'drain',canMutate:false,pending:true,gateRevision:'3'};
 const h=harness(),b=h.create(),t=await bound(h,b);h.cap(response(drain));
 assert.deepEqual(await b.capability(req,t),{kind:'capability-verified',protocol:'opaque-v1',mode:'drain',canMutate:false,canRecover:true,pending:true,gateRevision:'3',actionsEnabled:false});
 assert.equal(h.calls.at(-1)[0],'https://fixture.invalid/api/gps/'+vehicleId+'/route-commands/capability?range=recent');
 for(const bad of [{...cap,vehicleId:other},{...cap,range:'older'},{...cap,contract:'wrong'},{...cap,mode:'drain'},{...cap,canRecover:false},{...cap,pending:true},{...cap,gateRevision:'02'},{...cap,extra:'private'},{routeCommands:'opaque-v1'}]){
  h.cap(response(bad));assert.equal((await b.capability(req,t)).code,'CAPABILITY_UNVERIFIED');
 }
 h.cap(response(cap,200,'public'));assert.equal((await b.capability(req,t)).code,'CAPABILITY_UNVERIFIED');
 h.cap(response({error:'ROUTE_COMMAND_UNAVAILABLE'},503));assert.equal((await b.capability(req,t)).code,'CAPABILITY_UNAVAILABLE');
});
test('ordinary marker/range strict, suppression observed blocks later legacy/raw regression and no fallback request',async()=>{
 const h=harness(),b=h.create(),t=await bound(h,b),legacy={...list,routeProjectionContract:'legacy-v1'};
 h.list(response(legacy));assert.equal((await b.ordinary(req,t)).routeProjectionContract,'legacy-v1');
 h.list(response(list));assert.equal((await b.ordinary(req,t)).routeProjectionContract,'suppression-v1');
 h.list(response(legacy));assert.equal((await b.ordinary(req,t)).code,'PROJECTION_CONTRACT_REGRESSED');
 const old={...list};delete old.routeProjectionContract;delete old.range;h.list(response(old));
 assert.equal((await b.ordinary(req,t)).code,'UNVERIFIED_PROJECTION_CONTRACT');
 h.list(response({...list,range:'older'}));assert.equal((await b.ordinary(req,t)).code,'UNVERIFIED_PROJECTION_CONTRACT');
 assert.equal(h.calls.filter(x=>x[0].includes('/trips')).length,5);assert.equal(h.calls.every(x=>x[1].method==='GET'),true);
});
test('nonadmin uses ordinary neutral read and own journal absence only; never admin capability, no private state',async()=>{
 const employee={...req,role:'employee'},h=harness(employee),b=h.create(),t=await bound(h,b,employee);
 assert.equal((await b.capability(employee,t)).kind,'stale');assert.equal(h.calls.length,1);
 const p=await b.ordinary(employee,t);assert.equal(p.kind,'verified');
 const a=await b.authorizeNeutralRead(employee,t,p);assert.deepEqual(a,{kind:'neutral-read-authorized',visibleExport:true,actionsEnabled:false});
 assert.deepEqual(h.journals,[{actorId,vehicleId}]);
 h.journal({actorId,vehicleId,commandId:other,tripId:'trip-20',stage:'uncertain'});assert.deepEqual(await b.authorizeNeutralRead(employee,t,p),{kind:'neutral-hold',actionsEnabled:false});
 h.journal(undefined);assert.equal((await b.authorizeNeutralRead(employee,t,p)).kind,'neutral-hold');
 h.journal(null);assert.equal((await b.authorizeNeutralRead(employee,t,{...p})).kind,'neutral-hold');
 h.list(response({...list,routeCommandPending:true}));const pending=await b.ordinary(employee,t);assert.equal((await b.authorizeNeutralRead(employee,t,pending)).kind,'neutral-hold');
 h.list(response({...list,routeReviewRequired:true}));const review=await b.ordinary(employee,t);assert.equal((await b.authorizeNeutralRead(employee,t,review)).kind,'neutral-hold');
 assert.equal(h.calls.some(x=>x[0].includes('/route-commands')),false);
});
test('binding expires conservatively, clock rollback and scope/token/role changes deny dispatch',async()=>{
 const h=harness(),b=h.create(),t=await bound(h,b);h.advance(30000);assert.equal((await b.capability(req,t)).kind,'stale');assert.equal(h.calls.length,1);
 const h2=harness(),b2=h2.create(),t2=await bound(h2,b2);h2.setClock(1699999999999,1);assert.equal((await b2.ordinary(req,t2)).kind,'stale');assert.equal(h2.calls.length,1);
 const h3=harness(),b3=h3.create(),t3=await bound(h3,b3);h3.token('rotated');assert.equal((await b3.capability(req,t3)).kind,'stale');assert.equal(h3.calls.length,1);
 const h4=harness(),b4=h4.create(),t4=await bound(h4,b4);h4.current({...req,sequence:2});assert.equal((await b4.ordinary(req,t4)).kind,'stale');assert.equal(h4.calls.length,1);
 const h5=harness(),b5=h5.create(),t5=await bound(h5,b5);h5.auth({verified:true,epoch:2,actorId,role:'employee'});assert.equal((await b5.capability(req,t5)).kind,'stale');assert.equal(h5.calls.length,1);
});
test('late me rejection and token lookup timeout cannot bind or dispatch stale session',async()=>{
 const h=harness();h.me(()=>{h.current({...req,sequence:2});throw Error('private')});assert.equal((await h.create().bind(req)).kind,'stale');
 const h2=harness(),wait=deferred(),b=createRouteSessionBridge({...h2.deps,getToken:()=>wait.promise,timeoutMs:5});assert.equal((await b.bind(req)).kind,'stale');wait.resolve(req.token);await tick();assert.equal(h2.calls.length,0);
 const h3=harness(),r=deferred(),b3=createRouteSessionBridge({...h3.deps,timeoutMs:5});h3.me(()=>r.promise);assert.equal((await b3.bind(req)).kind,'stale');assert.equal(h3.calls[0][1].signal.aborted,true);r.resolve(response(me(req)));await tick();assert.equal(h3.calls.length,1);
});
test('late capability/body or neutral journal await with new token/context never authorizes stale result',async()=>{
 const h=harness(),b=h.create(),t=await bound(h,b);h.cap(()=>{h.token('rotated');return response(cap)});assert.equal((await b.capability(req,t)).kind,'stale');
 const employee={...req,role:'employee'},h2=harness(employee),b2=h2.create(),t2=await bound(h2,b2,employee),p=await b2.ordinary(employee,t2);
 h2.journal(()=>{h2.current({...employee,sequence:2});return null});assert.equal((await b2.authorizeNeutralRead(employee,t2,p)).kind,'stale');
});
test('initial me elapsed time reduces binding budget, no extension from slow wall clock',async()=>{
 const h=harness();h.me(()=>{h.advance(20000);return response(me(req),200,'private, no-store')});const b=h.create(),t=await bound(h,b);h.advance(10000);assert.equal((await b.ordinary(req,t)).kind,'stale');assert.equal(h.calls.length,1);
});

test('neutral authorization only latest same-binding ordinary projection; overlapping late read cannot restore old permission',async()=>{
 const employee={...req,role:'employee'},h=harness(employee),b=h.create(),ticket=await bound(h,b,employee);
 const old=await b.ordinary(employee,ticket);assert.equal((await b.authorizeNeutralRead(employee,ticket,old)).kind,'neutral-read-authorized');
 const wait=deferred();h.list(()=>wait.promise);const late=b.ordinary(employee,ticket);await tick();
 assert.equal((await b.authorizeNeutralRead(employee,ticket,old)).kind,'neutral-hold');
 h.list(response({...list,routeCommandPending:true}));const newer=await b.ordinary(employee,ticket);assert.equal(newer.kind,'verified');
 wait.resolve(response(list));assert.equal((await late).kind,'stale');assert.equal((await b.authorizeNeutralRead(employee,ticket,newer)).kind,'neutral-hold');
});
test('suppression contract observed by one verified actor cannot regress to legacy on another current actor in same bridge',async()=>{
 const h=harness(),b=h.create(),t=await bound(h,b);assert.equal((await b.capability(req,t)).kind,'capability-verified');
 const employee={...req,actorId:other,role:'employee',token:'NEW',authEpoch:2,sequence:2};
 h.current(employee);h.token(employee.token);h.auth({verified:true,epoch:2,actorId:other,role:'employee'});h.me(response(me(employee),200,'private, no-store'));
 const t2=await bound(h,b,employee);h.list(response({...list,routeProjectionContract:'legacy-v1'}));assert.equal((await b.ordinary(employee,t2)).code,'PROJECTION_CONTRACT_REGRESSED');
});

test('same-scope rebind synchronously invalidates earlier ticket and neutral export even before new me completes',async()=>{
 const employee={...req,role:'employee'},h=harness(employee),b=h.create(),old=await bound(h,b,employee),p=await b.ordinary(employee,old);
 assert.equal((await b.authorizeNeutralRead(employee,old,p)).kind,'neutral-read-authorized');
 const wait=deferred();h.me(()=>wait.promise);const rebinding=b.bind(employee);
 assert.equal((await b.authorizeNeutralRead(employee,old,p)).kind,'neutral-hold');
 assert.equal((await b.ordinary(employee,old)).kind,'stale');
 wait.resolve(response(me(employee),200,'private, no-store'));const fresh=await rebinding;assert.equal(fresh.kind,'session-bound');
 h.list(response({...list,routeCommandPending:true}));const newer=await b.ordinary(employee,fresh.ticket);assert.equal(newer.kind,'verified');
 assert.equal((await b.authorizeNeutralRead(employee,fresh.ticket,newer)).kind,'neutral-hold');assert.equal((await b.authorizeNeutralRead(employee,old,p)).kind,'neutral-hold');
});
test('overlapping same-scope bind late me cannot yield ticket; overlapping ordinary old read cannot survive rebind',async()=>{
 const employee={...req,role:'employee'},h=harness(employee),b=h.create(),first=deferred();
 h.me(()=>first.promise);const late=b.bind(employee);await tick();h.me(response(me(employee),200,'private, no-store'));
 const current=await b.bind(employee);assert.equal(current.kind,'session-bound');
 first.resolve(response(me(employee),200,'private, no-store'));assert.equal((await late).kind,'stale');
 const readWait=deferred();h.list(()=>readWait.promise);const oldRead=b.ordinary(employee,current.ticket);await tick();
 const next=await b.bind(employee);assert.equal(next.kind,'session-bound');
 h.list(response({...list,routeReviewRequired:true}));const p=await b.ordinary(employee,next.ticket);assert.equal(p.kind,'verified');
 readWait.resolve(response(list));assert.equal((await oldRead).kind,'stale');assert.equal((await b.authorizeNeutralRead(employee,next.ticket,p)).kind,'neutral-hold');
});

test('expired or rollback/invalid clock binding is permanently retired; returning inside TTL cannot revive',async()=>{
 const initial=1700000000000;
 for(const kind of ['expired','rollback','invalid']){
  const h=harness(),b=h.create(),ticket=await bound(h,b);
  if(kind==='expired')h.advance(30000);
  if(kind==='rollback'){h.advance(10000);assert.equal((await b.ordinary(req,ticket)).kind,'verified');h.setClock(initial+5000,11000);}
  if(kind==='invalid')h.setClock(NaN,1);
  assert.equal((await b.ordinary(req,ticket)).kind,'stale');const n=h.calls.length;
  h.setClock(initial+12000,12000);assert.equal((await b.ordinary(req,ticket)).kind,'stale');assert.equal(h.calls.length,n);
 }
});
test('token/scope mismatch permanently retires active ticket even if token/context is restored',async()=>{
 for(const mode of ['token','scope']){
  const h=harness(),b=h.create(),ticket=await bound(h,b);
  if(mode==='token')h.token('rotated');else h.current({...req,sequence:2});
  assert.equal((await b.ordinary(req,ticket)).kind,'stale');const n=h.calls.length;
  h.token(req.token);h.current(req);assert.equal((await b.ordinary(req,ticket)).kind,'stale');assert.equal(h.calls.length,n);
 }
});
test('late response after observed expiry and clock restoration cannot restore retired binding',async()=>{
 const h=harness(),b=h.create(),ticket=await bound(h,b),wait=deferred();
 h.list(()=>wait.promise);const late=b.ordinary(req,ticket);await tick();h.advance(30000);
 assert.equal((await b.capability(req,ticket)).kind,'stale');
 h.setClock(1700000010000,10000);wait.resolve(response(list));assert.equal((await late).kind,'stale');
 const n=h.calls.length;assert.equal((await b.ordinary(req,ticket)).kind,'stale');assert.equal(h.calls.length,n);
});

test('current scoped denial permanently retires ticket on either GET, without relying on JSON body',async()=>{
 for(const method of ['ordinary','capability'])for(const status of [401,403])for(const validJson of [true,false]){
  const h=harness(),b=h.create(),ticket=await bound(h,b),set=method==='ordinary'?h.list:h.cap;
  set(validJson?response({error:'AUTH_INVALID'},status):{status,json:async()=>{throw Error('not JSON')}});assert.equal((await b[method](req,ticket)).code,'AUTH_REQUIRED');
  set(method==='ordinary'?response(list):response(cap));const n=h.calls.length;
  assert.equal((await b.ordinary(req,ticket)).kind,'stale');assert.equal((await b.capability(req,ticket)).kind,'stale');assert.equal(h.calls.length,n);
  const fresh=await bound(h,b);assert.equal((await b.ordinary(req,fresh)).kind,'verified');
 }
});
test('late scoped denial from retired generation cannot invalidate newer verified binding',async()=>{
 for(const method of ['ordinary','capability'])for(const status of [401,403]){
  const h=harness(),b=h.create(),old=await bound(h,b),wait=deferred(),set=method==='ordinary'?h.list:h.cap;
  set(()=>wait.promise);const late=b[method](req,old);await tick();
  const fresh=await bound(h,b);set(method==='ordinary'?response(list):response(cap));
  wait.resolve(response({error:'AUTH_INVALID'},status));assert.equal((await late).kind,'stale');
  assert.equal((await b.ordinary(req,fresh)).kind,'verified');assert.equal((await b.capability(req,fresh)).kind,'capability-verified');
 }
});
test('current denial retires all pending same-generation reads and neutral export',async()=>{
 const employee={...req,role:'employee'},h=harness(employee),b=h.create(),ticket=await bound(h,b,employee),p=await b.ordinary(employee,ticket);
 const wait=deferred();h.list(()=>wait.promise);const late=b.ordinary(employee,ticket);await tick();
 h.list(response({error:'AUTH_INVALID'},403));assert.equal((await b.ordinary(employee,ticket)).code,'AUTH_REQUIRED');
 wait.resolve(response(list));assert.equal((await late).kind,'stale');assert.equal((await b.authorizeNeutralRead(employee,ticket,p)).kind,'neutral-hold');
 h.list(response(list));const n=h.calls.length;assert.equal((await b.ordinary(employee,ticket)).kind,'stale');assert.equal(h.calls.length,n);
});
