import test from 'node:test';
import assert from 'node:assert/strict';
import {getMountedRouteReadRuntime,PROJECTION_SEEN_KEY} from '../routeMountedReadRuntime.mjs';
import {createRouteAuthEpoch} from '../routeAuthEpoch.mjs';
import {createRouteExpectedTokenAuthority} from '../routeExpectedTokenAuthority.mjs';
import {createDurableRouteController,attachFixtureRouteCommandController} from '../durableRouteController.mjs';
import {createRouteCommandRecovery,claimExclusiveRouteJournalOwner} from '../routeCommandRecovery.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',tripId='trip-1';
const journalKey='3gf-route-command-v1:'+actorId+':'+vehicleId;
const user={uid:actorId,role:'admin',disabled:false,email:'fixture',displayName:'Fixture',personKey:'fixture'};
const start='2026-01-01T00:00:00.000Z',end='2026-01-01T00:15:00.000Z';
const route={id:tripId,vehicleId,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null,
 startedAt:start,endedAt:end,pointCount:2,distanceKm:1,distanceMetersExact:1000,durationSeconds:900,drivingSeconds:900,stopSeconds:0,
 averageSpeedKmh:4,averageIncludingStopsKmh:4,maxSpeedKmh:20,startWarehouse:null,endWarehouse:null,completed:true,activityStatus:'completed',
 start:{latitude:51,longitude:16.9},end:{latitude:51.01,longitude:16.91},stops:[],timingEvidence:null};
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const committed={...pending,state:'committed',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const journal={actorId,vehicleId,commandId,tripId,stage:'uncertain'};
const now=1700000000000,expires=(Math.floor(now/150000)+2)*150000,proofRevision='a'.repeat(64);
const preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId,tripId,range:'recent',startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString(),pointCount:3,activityStatus:'completed',snapshotAt:new Date(now).toISOString(),proofRevision,expiresAt:new Date(expires).toISOString()};
const confirm=(lease,action,selection)=>lease.confirmCommand({action,confirmation:{reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'}[action],commandId,tripId,...(action==='reserve'?{selection}:{})});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture({role='admin',commands=true}={}){
 const profile={...user,role},auth=createRouteAuthEpoch();auth.confirm(auth.begin(),profile);
 let token='fixture-token',command=null,gate=2,hidden=false,wall=now,mono=0,listWait=null,postWait=null;
 const backing=new Map(),storage={getItem:async k=>backing.get(k)??null,setItem:async(k,v)=>backing.set(k,v),removeItem:async k=>backing.delete(k)};
 const authority=createRouteExpectedTokenAuthority(async()=>token),calls=[];
 const response=(body,cache='no-store',status=200)=>({status,json:async()=>body,headers:{get:k=>k==='cache-control'?cache:null}});
 const list=range=>({vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range,routeCommandPending:command?.state==='pending',routeReviewRequired:false,trips:hidden?[]:[route],warehouseStops:[]});
 const fetchRead=async(url,o)=>{
  assert.equal(o.method,'GET');calls.push({kind:'GET',url});
  if(url.endsWith('/me'))return response({user:profile},'private, no-store');
  if(url.includes('/capability?'))return response({vehicleId,range:url.endsWith('older')?'older':'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:command?.state==='pending',gateRevision:String(gate)});
  if(url.includes('/preview?'))return response(preview);
  if(url.endsWith('/pending'))return response({pending:command?.state==='pending',command:command?.state==='pending'?command:null});
  if(url.endsWith('/route-commands/'+commandId))return command?response({command}):response({error:'ROUTE_COMMAND_NOT_FOUND'},'no-store',404);
  if(url.includes('/trips?range=')){if(listWait)await listWait.promise;return response(list(url.endsWith('older')?'older':'recent'));}
  if(url.includes('/trips/'))return response({error:'TRIP_HIDDEN'},'no-store',410);
  throw Error('unexpected GET');
 };
 const commandFixtureFetch=async(url,o)=>{
  assert.equal(o.method,'POST');assert.equal(o.redirect,'error');const stored=JSON.parse(backing.get(journalKey));calls.push({kind:'POST',url,body:JSON.parse(o.body),stored});
  if(url.endsWith('/reserve')){assert.deepEqual(stored,journal);command=pending;gate=3;}
  else if(url.endsWith('/execute')){assert.deepEqual(stored,{...journal,stage:'action-uncertain'});command=committed;gate=4;hidden=true;}
  else throw Error('unexpected POST');
  if(postWait)await postWait.promise;
  return response({command});
 };
 const config={enabled:true,storage,apiBase:'https://fixture.invalid/api',getToken:authority.read,peekToken:authority.current,getTokenGeneration:authority.version,fetchRead,clock:()=>({wall,mono}),...(commands?{commandFixtureOnly:true,commandFixtureFetch}:{})};
 return {config,runtime:getMountedRouteReadRuntime(config),auth,authority,storage,backing,calls,listWait:x=>listWait=x,postWait:x=>postWait=x,
  rotate:x=>{const end=authority.beginChange();token=x;end()},advance:x=>{wall+=x;mono+=x}};
}
const posts=f=>f.calls.filter(x=>x.kind==='POST');
async function prepare(lease,history){
 const selecting=lease.prepareSelection(history,{kind:'hide',commandId,tripId});assert.equal(lease.current(history),false);
 const selected=await selecting;assert.equal(selected.kind,'selection-observed');return selected.ticket;
}
test('same mounted owner handles verified read, durable explicit reserve/execute, terminal reconciliation and fresh list without second owner',async()=>{
 const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');assert.ok(history.exportCandidate);assert.ok(history.localJournalClear);
 assert.equal(getMountedRouteReadRuntime(f.config),f.runtime);
 assert.throws(()=>createDurableRouteController({fixtureOnly:true,enabled:true,storage:f.storage,apiBase:f.config.apiBase,getToken:f.authority.read,getCurrent:()=>null,getAuthSnapshot:f.auth.snapshot,clock:f.config.clock,fetchImpl:f.config.fetchRead}));
 assert.throws(()=>createRouteCommandRecovery({storage:f.storage,getCurrent:()=>null,getToken:f.authority.read,requestJson:async()=>({})}));
 const selected=await prepare(lease,history);assert.equal(await lease.verifyExport(history),false);assert.equal((await lease.detail(history,tripId)).kind,'stale');assert.equal(posts(f).length,0);
 const ticket=confirm(lease,'reserve',selected);assert.ok(ticket);
 assert.equal((await lease.mutateCommand(ticket)).kind,'pending-observed');assert.equal((await lease.mutateCommand(ticket)).kind,'reconcile-required');assert.equal(posts(f).length,1);assert.deepEqual(JSON.parse(f.backing.get(journalKey)),journal);
 const listPending=await lease.read(vehicleId,'recent');assert.equal(listPending.kind,'verified');assert.equal(listPending.localJournalClear,false);assert.equal(listPending.exportCandidate,false);assert.equal((await lease.detail(listPending,tripId)).kind,'stale');assert.equal(await lease.verifyExport(listPending),false);
 const recovery=await lease.recoverCommand(listPending);assert.equal(recovery.kind,'own-pending');const execute=confirm(lease,'execute');assert.ok(execute);
 assert.equal((await lease.mutateCommand(execute)).kind,'terminal-observed-refresh-required');assert.equal(posts(f).length,2);assert.equal(JSON.parse(f.backing.get(journalKey)).stage,'action-uncertain');
 const hidden=await lease.read(vehicleId,'recent');assert.equal(hidden.projection.trips.length,0);assert.equal(hidden.exportCandidate,false);
 assert.equal((await lease.recoverCommand(hidden)).kind,'terminal-reconciled');assert.equal(f.backing.has(journalKey),false);
 const fresh=await lease.read(vehicleId,'recent');assert.ok(fresh.localJournalClear);assert.equal(fresh.projection.trips.length,0);assert.equal(posts(f).length,2);
});
test('shared serialization prevents command preparation dispatch while earlier export read is gated; old export immediately loses authority',async()=>{
 const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');
 const blocked=deferred();f.listWait(blocked);const exporting=lease.verifyExport(history);
 for(let i=0;i<5;i++)await tick();
 const selection=lease.prepareSelection(history,{kind:'hide',commandId,tripId});assert.equal(lease.current(history),false);
 assert.equal(f.calls.filter(x=>x.url.includes('/preview?')).length,0);assert.equal(posts(f).length,0);
 blocked.resolve();assert.equal(await exporting,false);assert.equal((await selection).kind,'selection-observed');assert.equal(f.calls.filter(x=>x.url.includes('/preview?')).length,1);
});
test('same-scope duplicate and scope/token generation change during fake command retains journal, new list neutral, no replay',async()=>{
 for(const mode of ['scope','token']){
  const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent'),selected=await prepare(lease,history),ticket=confirm(lease,'reserve',selected);
  const wait=deferred();f.postWait(wait);const execution=lease.mutateCommand(ticket);for(let i=0;i<8;i++)await tick();assert.equal(posts(f).length,1);
  assert.equal((await lease.mutateCommand(ticket)).kind,'reconcile-required');
  let fresh;
  if(mode==='scope')fresh=lease.read(vehicleId,'recent');
  else{f.rotate('fixture-token');await f.authority.read();}
  wait.resolve();const result=await execution;assert.ok(['stale','reconcile-required'].includes(result.kind));
  const next=await (fresh??lease.read(vehicleId,'recent'));assert.equal(next.kind,'verified');assert.equal(next.exportCandidate,false);assert.equal(next.localJournalClear,false);assert.equal((await lease.detail(next,tripId)).kind,'stale');
  assert.equal(posts(f).length,1);assert.deepEqual(JSON.parse(f.backing.get(journalKey)),journal);
 }
});
test('old owner ticket is consumed on attempted stale use and cannot revive for new owner; nonadmin never probes command APIs',async()=>{
 const f=fixture(),old=f.runtime.attach(f.auth.snapshot),history=await old.read(vehicleId,'recent'),selected=await prepare(old,history),ticket=confirm(old,'reserve',selected);
 const next=f.runtime.attach(f.auth.snapshot);assert.equal((await old.mutateCommand(ticket)).kind,'reconcile-required');assert.equal((await next.mutateCommand(ticket)).kind,'reconcile-required');assert.equal(posts(f).length,0);
 const employee=fixture({role:'employee'}),lease=employee.runtime.attach(employee.auth.snapshot),list=await lease.read(vehicleId,'recent');
 assert.equal((await lease.prepareSelection(list,{kind:'hide',commandId,tripId})).kind,'reconcile-required');assert.equal((await lease.recoverCommand(list)).kind,'reconcile-required');assert.equal(lease.confirmCommand({}),null);
 assert.ok(employee.calls.every(x=>!x.url.includes('/route-commands/')));assert.equal(posts(employee).length,0);
});
test('default mounted read-only runtime never mounts command port; explicit synthetic injection only',async()=>{
 const f=fixture({commands:false}),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');
 assert.equal((await lease.prepareSelection(history,{kind:'hide',commandId,tripId})).kind,'reconcile-required');assert.equal((await lease.recoverCommand(history)).kind,'reconcile-required');assert.equal(lease.confirmCommand({}),null);assert.equal((await lease.mutateCommand({})).kind,'reconcile-required');
 assert.equal(posts(f).length,0);assert.ok(lease.current(history));
 assert.throws(()=>getMountedRouteReadRuntime({...f.config,commandFixtureFetch:async()=>{}}));assert.throws(()=>getMountedRouteReadRuntime({...f.config,commandFixtureOnly:true,commandFixtureFetch:async()=>{}}));
});
test('journal appearing after verified list before detail admission is held without detail request',async()=>{
 const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');f.backing.set(journalKey,JSON.stringify(journal));
 const detail=await lease.detail(history,tripId);assert.equal(detail.kind,'unavailable');assert.equal(detail.code,'ROUTE_RECONCILE_REQUIRED');assert.equal(f.calls.filter(x=>x.url.includes('/trips/')).length,0);
});

test('exclusive owner lease is exact storage identity and permits only one command attachment',()=>{
 const storage={getItem:async()=>null,setItem:async()=>{},removeItem:async()=>{}},other={...storage};
 const lease=claimExclusiveRouteJournalOwner(storage),otherLease=claimExclusiveRouteJournalOwner(other);
 const bridge=Object.fromEntries(['bind','capability','fixtureSelection','fixtureCommand','commandStatus','ordinary','admitLocal','isCurrent'].map(k=>[k,()=>{}]));
 const options={fixtureOnly:true,enabled:true,storage,fixturePost:()=>{},getCurrent:()=>null,getToken:async()=>null,getAuthSnapshot:()=>null,clock:()=>({wall:now,mono:0})};
 const run=fn=>Promise.resolve().then(fn);
 assert.throws(()=>attachFixtureRouteCommandController(options,{ownerLease:otherLease,bridge,run}),/OWNER_CONFLICT/);
 assert.throws(()=>attachFixtureRouteCommandController(options,{ownerLease:{},bridge,run}),/OWNER_CONFLICT/);
 const attached=attachFixtureRouteCommandController(options,{ownerLease:lease,bridge,run});assert.equal(typeof attached.recover,'function');
 assert.throws(()=>attachFixtureRouteCommandController(options,{ownerLease:lease,bridge,run}),/OWNER_CONFLICT/);
});
