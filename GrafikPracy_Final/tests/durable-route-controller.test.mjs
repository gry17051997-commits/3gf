import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteCommandRecovery} from '../routeCommandRecovery.mjs';
import {createDurableRouteController} from '../durableRouteController.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',tripId='trip-1';
const req={actorId,vehicleId,token:'FIXTURE_TOKEN',sequence:1,range:'recent',tripId:null,matched:false,authEpoch:1,role:'admin'};
const journal={actorId,vehicleId,commandId,tripId,stage:'uncertain'};
const command={id:commandId,state:'committed',kind:'hide',vehicleId,tripId,range:'recent',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const cap={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
const list={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range:'recent',routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[]};
function fixture(raw=JSON.stringify(journal),enabled=true){
 let current=req,token=req.token,stored=raw,capability=cap,receipt={command},projection=list,cache='no-store',age=null,afterStorage=null,afterCap=null,afterWrite=null,io=[];
 const storage={getItem:async k=>{io.push(['read',k]);const x=stored;if(afterStorage)await afterStorage();return x},setItem:async(k,v)=>{io.push(['write',k,v]);stored=v;if(afterWrite)await afterWrite()},removeItem:async k=>{io.push(['remove',k]);stored=null;if(afterWrite)await afterWrite()}};
 const config={enabled,fixtureOnly:true,storage,apiBase:'https://fixture.invalid/api',getToken:async()=>token,getAuthSnapshot:()=>({verified:true,epoch:current.authEpoch,actorId:current.actorId,role:current.role}),getCurrent:()=>current,clock:()=>({wall:1700000000000,mono:0}),fetchImpl:async(url,{method})=>{
 io.push([method,url]);let body,cc=cache;
 if(url.endsWith('/me')){body={user:{uid:actorId,email:'e',displayName:'n',personKey:'k',role:'admin',disabled:false}};cc='private, no-store'}
 else if(url.includes('/capability?')){body=capability;if(afterCap)afterCap()}
 else if(url.includes('/route-commands/'))body=receipt;else body=projection;
 return {status:200,json:async()=>body,headers:{get:k=>k==='cache-control'?cc:k==='age'?age:null}};
 }};
 return {config,io,storage,controller:createDurableRouteController(config),stored:()=>stored,cap:x=>capability=x,receipt:x=>receipt=x,list:x=>projection=x,cache:x=>cache=x,age:x=>age=x,token:x=>token=x,current:x=>current=x,replace:x=>stored=x,onStorage:x=>afterStorage=x,onCap:x=>afterCap=x,onWrite:x=>afterWrite=x};
}
test('default disabled; one storage owner; never dispatches anything',async()=>{
 const h=fixture(null,false);assert.equal((await h.controller.recover(req)).kind,'disabled');assert.equal(h.io.length,0);
 assert.throws(()=>createDurableRouteController(h.config));assert.throws(()=>createDurableRouteController({...h.config,fixtureOnly:false}));
});
test('own committed hide retires only after status then new suppression list then same-record and capability check',async()=>{
 const h=fixture(JSON.stringify({...journal,stage:'terminal-refresh'}));assert.equal((await h.controller.recover(req)).kind,'terminal-reconciled');assert.equal(h.stored(),null);
 const events=h.io.map(([m,p])=>m==='GET'?p.split('/api')[1]:m);
 assert.deepEqual(events,['/me','read','/gps/'+vehicleId+'/route-commands/capability?range=recent','/gps/'+vehicleId+'/route-commands/'+commandId,'/gps/'+vehicleId+'/trips?range=recent','/gps/'+vehicleId+'/route-commands/capability?range=recent','read','remove']);
});
test('own pending adoption writes exactly minimal fields; no automatic replay and foreign pending is neutral',async()=>{
 const h=fixture(null);h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({pending:true,command:pending});
 assert.equal((await h.controller.recover(req)).kind,'own-pending');assert.deepEqual(JSON.parse(h.stored()),journal);
 h.receipt({command:pending});assert.equal((await h.controller.recover(req)).kind,'own-pending');assert.equal(h.io.filter(e=>e[0]==='write').length,1);assert.ok(h.io.every(e=>['GET','read','write'].includes(e[0])));
 const f=fixture(null);f.cap({...cap,pending:true,gateRevision:'3'});f.receipt({pending:true,command:null});assert.equal((await f.controller.recover(req)).kind,'foreign-neutral-pending');assert.equal(f.stored(),null);
});
test('malformed own records, response, pending/review, legacy/cached list and absent restore effect retain journal',async()=>{
 for(const mode of ['record','receipt','pending','review','legacy','cached','aged','restore','range']){
 const h=fixture();
 if(mode==='record')h.replace(JSON.stringify({...journal,token:'secret'}));
 if(mode==='receipt')h.receipt({command:{...command,handle:'secret'}});
 if(mode==='pending')h.list({...list,routeCommandPending:true});
 if(mode==='review')h.list({...list,routeReviewRequired:true});
 if(mode==='legacy')h.list({...list,routeProjectionContract:'legacy-v1'});
 if(mode==='cached')h.cache('public, no-store');
 if(mode==='aged')h.age('1');
 if(mode==='restore')h.receipt({command:{...command,kind:'restore',expectedRevision:'1',outcome:{ok:true,vehicleId,tripId,revision:'2',restored:true}}});
 if(mode==='range')h.receipt({command:{...command,range:'older'}});
 assert.equal((await h.controller.recover(req)).kind,'reconcile-required',mode);assert.ok(h.stored());assert.ok(!h.io.some(e=>e[0]==='remove'));
 }
});
test('changed gate, replaced journal, rotated token and demoted actor cannot retire',async()=>{
 for(const mode of ['gate','record','token','role']){
 const h=fixture();let reads=0,caps=0;
 h.onStorage(()=>{if(++reads===(mode==='record'?1:2)){if(mode==='record')h.replace(JSON.stringify({...journal,stage:'terminal-refresh'}));if(mode==='token')h.token('rotated');if(mode==='role')h.current({...req,role:'employee'});}});
 h.onCap(()=>{if(++caps===1&&mode==='gate')h.cap({...cap,gateRevision:'4'})});
 assert.equal((await h.controller.recover(req)).kind,'reconcile-required',mode);assert.ok(h.stored());assert.ok(!h.io.some(e=>e[0]==='remove'));
 }
});

test('terminal stage persists on failed list, forbids later pending replay and only retires after fresh terminal proof',async()=>{
 const h=fixture();h.list({...list,routeReviewRequired:true});assert.equal((await h.controller.recover(req)).kind,'reconcile-required');
 assert.equal(JSON.parse(h.stored()).stage,'terminal-refresh');
 h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({command:pending});assert.equal((await h.controller.recover(req)).kind,'reconcile-required');
 assert.equal(JSON.parse(h.stored()).stage,'terminal-refresh');
 h.cap(cap);h.receipt({command});h.list(list);assert.equal((await h.controller.recover(req)).kind,'terminal-reconciled');
});

test('valid restore visible effect reconciles while same visible trip blocks committed hide',async()=>{
 const route={id:tripId,vehicleId,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null,
 startedAt:'2026-01-01T00:00:00Z',endedAt:'2026-01-01T00:10:00Z',pointCount:2,distanceKm:1,distanceMetersExact:1000,durationSeconds:600,drivingSeconds:600,stopSeconds:0,
 averageSpeedKmh:6,averageIncludingStopsKmh:6,maxSpeedKmh:10,startWarehouse:null,endWarehouse:null,completed:true,activityStatus:'completed',
 start:{latitude:0,longitude:0},end:{latitude:0,longitude:0.01},stops:[],timingEvidence:null};
 const h=fixture();h.list({...list,trips:[route]});assert.equal((await h.controller.recover(req)).kind,'reconcile-required');
 h.receipt({command:{...command,kind:'restore',expectedRevision:'1',outcome:{ok:true,vehicleId,tripId,revision:'2',restored:true}}});
 assert.equal((await h.controller.recover(req)).kind,'terminal-reconciled');assert.equal(h.stored(),null);
});

test('exclusive owner rejects legacy recovery seam in either construction order',()=>{
 const h=fixture();
 const legacy=storage=>createRouteCommandRecovery({storage,getCurrent:()=>req,getToken:async()=>req.token,requestJson:async()=>({})});
 assert.throws(()=>legacy(h.storage));
 const storage={getItem:async()=>null,setItem:async()=>{},removeItem:async()=>{}};
 legacy(storage);assert.throws(()=>createDurableRouteController({...h.config,storage}));
});
for(const mode of ['adopt','stage','retire'])test(mode+' preserves replacement during final capability await',async()=>{
  const h=fixture(mode==='adopt'?null:JSON.stringify({...journal,stage:mode==='retire'?'terminal-refresh':'uncertain'}));
  if(mode==='adopt'){h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({pending:true,command:pending});}
  const replacement=JSON.stringify({...journal,commandId:'40000000-0000-0000-0000-000000000004',tripId:'trip-2'});
  let n=0;h.onCap(()=>{if(++n===2)h.replace(replacement)});
  assert.equal((await h.controller.recover(req)).kind,'reconcile-required',mode);
  assert.equal(h.stored(),replacement,mode);assert.ok(!h.io.some(e=>['write','remove'].includes(e[0])),mode);
});
test('fresh token proof after final record read denies all three writes on independent token change',async()=>{
 for(const mode of ['adopt','stage','retire']){
  const h=fixture(mode==='adopt'?null:JSON.stringify({...journal,stage:mode==='retire'?'terminal-refresh':'uncertain'}));
  if(mode==='adopt'){h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({pending:true,command:pending});}
  const original=h.stored();let n=0;h.onStorage(()=>{if(++n===2)h.token('rotated-after-read')});
  const result=await h.controller.recover(req);assert.ok(['reconcile-required','stale'].includes(result.kind),mode);
  assert.equal(h.stored(),original,mode);assert.ok(!h.io.some(e=>['write','remove'].includes(e[0])),mode);
 }
});

test('token rotation during legitimate durable remove returns stale, without rollback/replay or false removal failure',async()=>{
 const h=fixture(JSON.stringify({...journal,stage:'terminal-refresh'}));
 let release,entered;const waiting=new Promise(r=>release=r),started=new Promise(r=>entered=r);
 h.onWrite(async()=>{entered();await waiting});
 const recovery=h.controller.recover(req);await started;
 assert.equal(h.stored(),null);h.token('rotated-during-durable-remove');release();
 assert.equal((await recovery).kind,'stale');assert.equal(h.stored(),null);
 assert.equal(h.io.filter(e=>e[0]==='remove').length,1);assert.equal(h.io.filter(e=>e[0]==='write').length,0);
});
