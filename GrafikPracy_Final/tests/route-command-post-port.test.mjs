import test from 'node:test';
import assert from 'node:assert/strict';
import {createExpectedTokenRouteCommandPort,PROJECTED_ROUTE_MUTATION_ENABLED} from '../routeCommandPostPort.mjs';
import {createDurableRouteController} from '../durableRouteController.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',other='40000000-0000-0000-0000-000000000004',tripId='trip-1';
const req={actorId,vehicleId,token:'FIXTURE_TOKEN',sequence:1,range:'recent',tripId:null,matched:false,authEpoch:1,role:'admin'};
const journal={actorId,vehicleId,commandId,tripId,stage:'uncertain'};
const path='/gps/'+vehicleId+'/route-commands/'+commandId;
const headers={Authorization:'Bearer '+req.token,Accept:'application/json','Cache-Control':'no-cache, no-store',Pragma:'no-cache','Content-Type':'application/json'};
const reserve={confirmation:'RESERVE_ONE_ROUTE_COMMAND',kind:'hide',tripId,range:'recent',proofRevision:'a'.repeat(64)};
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const reply=(body={command:pending},status=200)=>({status,json:async()=>body,headers:{get:k=>k==='cache-control'?'no-store':null}});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
const input=(body=reserve,action='reserve',extra={})=>({path:path+'/'+action,method:'POST',headers:{...headers},body,signal:new AbortController().signal,...extra});
function fixture({enabled=true,timeoutMs=1000}={}){
 let current=req,profile={verified:true,epoch:1,actorId,role:'admin'},token=req.token,generation=1,wall=1700000000000,mono=0,fetcher=async()=>reply();
 const calls=[];
 const options={enabled,fixtureOnly:true,apiBase:'https://fixture.invalid/api',getCurrent:()=>current,getAuthSnapshot:()=>profile,peekToken:()=>token,getTokenGeneration:()=>generation,clock:()=>({wall,mono}),timeoutMs,
  fetchImpl:async(url,request)=>{calls.push({url,request});return fetcher(url,request)}};
 return {options,port:createExpectedTokenRouteCommandPort(options),calls,current:x=>current=x,profile:x=>profile=x,token:x=>token=x,generation:x=>generation=x,
  fetch:x=>fetcher=x,advance:x=>{wall+=x;mono+=x}};
}
test('port default false and exact whitelist rejects arbitrary endpoints, bodies, query, foreign vehicle and headers',async()=>{
 assert.equal(PROJECTED_ROUTE_MUTATION_ENABLED,false);
 const off=fixture({enabled:false});await assert.rejects(off.port(input()),/ROUTE_COMMAND_PORT_DISABLED/);assert.equal(off.calls.length,0);
 const h=fixture();
 for(const bad of [
  input(reserve,'reserve',{path:'/gps/'+vehicleId+'/trips'}),
  input(reserve,'reserve',{path:path+'/reserve?range=recent'}),
  input(reserve,'reserve',{path:path+'/reserve\n'}),
  input(reserve,'reserve',{path:'/gps/'+other+'/route-commands/'+commandId+'/reserve'}),
  input(reserve,'reserve',{method:'DELETE'}),
  input({...reserve,range:'older'}),
  input({...reserve,tripId:'trip-1\n'}),
  input({...reserve,proofRevision:reserve.proofRevision+'\n'}),
  input({...reserve,extra:'private'}),
  input({...reserve,kind:'restore',proofRevision:undefined,handle:'v1.1700000060000.'+'b'.repeat(64)}),
  input({confirmation:'CANCEL_ORPHAN_ROUTE_COMMAND'},'orphan'),
  input(reserve,'reserve',{headers:{...headers,Authorization:'Bearer FOREIGN'}}),
  input(reserve,'reserve',{headers:{...headers,extra:'x'}}),
  input({confirmation:'EXECUTE_ONE_ROUTE_COMMAND',tripId},'execute'),
  input({confirmation:'CANCEL_ONE_ROUTE_COMMAND'},'execute')
 ])await assert.rejects(h.port(bad),/ROUTE_COMMAND_PORT_INVALID/);
 assert.equal(h.calls.length,0);
});
test('exact four command forms serialize whitelisted JSON and expected headers once; same signal cannot replay',async()=>{
 const h=fixture();
 const cases=[[reserve,'reserve'],[{confirmation:'RESERVE_ONE_ROUTE_COMMAND',kind:'restore',tripId,range:'recent',handle:'v1.1700000060000.'+'b'.repeat(64)},'reserve'],
 [{confirmation:'EXECUTE_ONE_ROUTE_COMMAND'},'execute'],[{confirmation:'CANCEL_ONE_ROUTE_COMMAND'},'cancel']];
 for(const [body,action] of cases){
  const one=input(body,action),result=await h.port(one);assert.equal(result.status,200);assert.deepEqual(await result.json(),{command:pending});
  const sent=h.calls.at(-1);assert.equal(sent.url,'https://fixture.invalid/api'+path+'/'+action);assert.equal(sent.request.method,'POST');assert.deepEqual(sent.request.headers,headers);assert.deepEqual(JSON.parse(sent.request.body),body);
  assert.equal(sent.request.redirect,'error');assert.equal(sent.request.credentials,'omit');assert.equal(sent.request.referrer,'');assert.equal(sent.request.referrerPolicy,'no-referrer');
  await assert.rejects(h.port(one),/ROUTE_COMMAND_PORT_STALE/);
 }
 assert.equal(h.calls.length,4);
});
test('before dispatch sync expected token, verified role/epoch, sequence and generation must still match',async()=>{
 for(const mode of ['token','auth','scope','generation']){
  const h=fixture();
  if(mode==='token')h.token('rotated');if(mode==='auth')h.profile({verified:false,epoch:1,actorId,role:'admin'});
  if(mode==='scope')h.current({...req,vehicleId:other});
  if(mode==='generation'){let n=0;h.options.getTokenGeneration=()=>++n;const port=createExpectedTokenRouteCommandPort(h.options);await assert.rejects(port(input()),/ROUTE_COMMAND_PORT_STALE/);}
  else await assert.rejects(h.port(input()),/ROUTE_COMMAND_PORT_(STALE|INVALID)/);
  assert.equal(h.calls.length,0,mode);
 }
});
test('token generation, role/scope or clock changes during response cannot yield successful command receipt',async()=>{
 for(const mode of ['generation','role','scope','rollback']){
  const h=fixture(),wait=deferred();h.fetch(()=>wait.promise);
  const observed=h.port(input()).then(value=>({value}),error=>({error}));await tick();
  if(mode==='generation')h.generation(2);if(mode==='role')h.profile({verified:true,epoch:1,actorId,role:'employee'});
  if(mode==='scope')h.current({...req,sequence:2});if(mode==='rollback')h.advance(-1000);
  wait.resolve(reply());const result=await observed;assert.match(result.error?.message??'',/ROUTE_COMMAND_PORT_STALE/,mode);assert.equal(h.calls.length,1);
 }
});
test('hard deadline and upstream abort include response body and do not replay, even when injected fetch ignores abort',async()=>{
 for(const mode of ['fetch-timeout','body-timeout','upstream-abort']){
  const h=fixture({timeoutMs:mode==='upstream-abort'?1000:10}),wait=deferred(),started=deferred();
  h.fetch(()=>mode==='fetch-timeout'?(started.resolve(),wait.promise):{...reply(),json:()=>{started.resolve();return wait.promise}});
  const upstream=new AbortController(),one=input(reserve,'reserve',{signal:upstream.signal});
  const task=h.port(one).then(value=>({value}),error=>({error}));await started.promise;
  if(mode==='upstream-abort')upstream.abort();
  const result=await task;assert.match(result.error?.message??'',mode==='upstream-abort'?/PORT_STALE/:/PORT_TIMEOUT/);assert.equal(h.calls[0].request.signal.aborted,true);
  wait.resolve(mode==='fetch-timeout'?reply():{command:pending});
  await assert.rejects(h.port(one),/ROUTE_COMMAND_PORT_STALE/);assert.equal(h.calls.length,1);
 }
});
test('current 401/403 is forwarded without awaiting malformed body; unexpected failures do not expose token',async()=>{
 for(const status of [401,403]){
  const h=fixture();let body=0;h.fetch(()=>({...reply(null,status),json:async()=>{body++;throw Error('PRIVATE_TOKEN')}}));
  const result=await h.port(input());assert.equal(result.status,status);assert.equal(body,0);assert.equal(await result.json(),null);
 }
 const h=fixture();h.fetch(async()=>{throw Error('PRIVATE_TOKEN')});await assert.rejects(h.port(input()),e=>e.message==='ROUTE_COMMAND_PORT_RESPONSE'&&!e.message.includes('PRIVATE_TOKEN'));
});
test('actual one-owner fixture controller through exact port requires durable journal and explicit current confirmation',async()=>{
 const h=fixture(),records=new Map(),storage={getItem:async k=>records.get(k)??null,setItem:async(k,v)=>records.set(k,v),removeItem:async k=>records.delete(k)};
 const now=1700000000000,expires=(Math.floor(now/150000)+2)*150000;
 const preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId,tripId,range:'recent',startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString(),
  pointCount:3,activityStatus:'completed',snapshotAt:new Date(now).toISOString(),proofRevision:reserve.proofRevision,expiresAt:new Date(expires).toISOString()};
 const capability={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
 const get=async(url,o)=>{assert.equal(o.method,'GET');const me=url.endsWith('/me');return {...reply(me?{user:{uid:actorId,role:'admin',disabled:false,email:'fixture',displayName:'fixture',personKey:'fixture'}}:url.includes('/capability?')?capability:url.includes('/preview?')?preview:{pending:false,command:null}),headers:{get:k=>k==='cache-control'?(me?'private, no-store':'no-store'):null}}};
 h.fetch(()=>{assert.deepEqual(JSON.parse([...records.values()][0]),journal);return reply();});
 const controller=createDurableRouteController({fixtureOnly:true,enabled:true,storage,apiBase:h.options.apiBase,fixturePost:h.port,
  getToken:async()=>req.token,getCurrent:h.options.getCurrent,getAuthSnapshot:h.options.getAuthSnapshot,clock:h.options.clock,fetchImpl:get});
 const selection=await controller.select(req,{kind:'hide',commandId,tripId});assert.equal(selection.kind,'selection-observed');
 const ticket=controller.confirm(req,{action:'reserve',confirmation:'RESERVE_ONE_ROUTE_COMMAND',commandId,tripId,selection:selection.ticket});
 assert.ok(ticket);assert.equal((await controller.mutate(req,ticket)).kind,'pending-observed');
 assert.equal(h.calls.length,1);assert.equal(h.calls[0].url,'https://fixture.invalid/api'+path+'/reserve');assert.deepEqual(JSON.parse(h.calls[0].request.body),reserve);
 assert.equal((await controller.mutate(req,ticket)).kind,'reconcile-required');assert.equal(h.calls.length,1);
 assert.deepEqual(JSON.parse([...records.values()][0]),journal);assert.ok(![...records.values()][0].includes(req.token));
});

test('actual one-owner action port persists action-uncertain before dispatch and late token generation cannot succeed or replay',async()=>{
 const h=fixture(),records=new Map([['3gf-route-command-v1:'+actorId+':'+vehicleId,JSON.stringify(journal)]]);
 const storage={getItem:async k=>records.get(k)??null,setItem:async(k,v)=>records.set(k,v),removeItem:async k=>records.delete(k)};
 const capability={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:true,gateRevision:'3'};
 const get=async(url,o)=>{assert.equal(o.method,'GET');const me=url.endsWith('/me');return {...reply(me?{user:{uid:actorId,role:'admin',disabled:false,email:'fixture',displayName:'fixture',personKey:'fixture'}}:url.includes('/capability?')?capability:{command:pending}),headers:{get:k=>k==='cache-control'?(me?'private, no-store':'no-store'):null}}};
 const wait=deferred(),started=deferred();
 h.fetch(()=>{assert.deepEqual(JSON.parse([...records.values()][0]),{...journal,stage:'action-uncertain'});started.resolve();return wait.promise;});
 const controller=createDurableRouteController({fixtureOnly:true,enabled:true,storage,apiBase:h.options.apiBase,fixturePost:h.port,
  getToken:async()=>req.token,getCurrent:h.options.getCurrent,getAuthSnapshot:h.options.getAuthSnapshot,clock:h.options.clock,fetchImpl:get});
 const confirm=()=>controller.confirm(req,{action:'execute',confirmation:'EXECUTE_ONE_ROUTE_COMMAND',commandId,tripId});
 const execution=controller.mutate(req,confirm());await started.promise;h.generation(2);wait.resolve(reply({command:{...pending,state:'committed',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}}}));
 const result=await execution;assert.ok(['stale','reconcile-required'].includes(result.kind));
 assert.equal((await controller.mutate(req,confirm())).kind,'reconcile-required');assert.equal((await controller.recover(req)).kind,'reconcile-required');assert.equal(h.calls.length,1);
 assert.deepEqual(JSON.parse([...records.values()][0]),{...journal,stage:'action-uncertain'});
});

test('command base restricted to exact authorized HTTPS origin, explicit reserved fixture only',()=>{
 const h=fixture();
 for(const base of ['http://fixture.invalid/api','https://fixture.invalid:444/api','https://other.invalid/api','https://fixture.invalid/api/','https://fixture.invalid/api?x=1','https://user@fixture.invalid/api','http://127.0.0.1/api'])
  assert.throws(()=>createExpectedTokenRouteCommandPort({...h.options,apiBase:base}),/ROUTE_COMMAND_PORT_NOT_READY/);
 assert.throws(()=>createExpectedTokenRouteCommandPort({...h.options,fixtureOnly:false}),/ROUTE_COMMAND_PORT_NOT_READY/);
 assert.throws(()=>createExpectedTokenRouteCommandPort({...h.options,fixtureOnly:true,apiBase:'https://grafik-pracy-api-fra.onrender.com/api'}),/ROUTE_COMMAND_PORT_NOT_READY/);
 assert.throws(()=>createExpectedTokenRouteCommandPort({...h.options,enabled:true,fixtureOnly:false,apiBase:'https://grafik-pracy-api-fra.onrender.com/api'}),/ROUTE_COMMAND_PORT_NOT_READY/);
 const central=createExpectedTokenRouteCommandPort({...h.options,enabled:false,fixtureOnly:false,apiBase:'https://grafik-pracy-api-fra.onrender.com/api'});
 assert.equal(typeof central,'function');assert.equal(h.calls.length,0);
});
test('synthetic redirect transport refuses forwarding before bearer/proof can leave exact authorized origin',async()=>{
 const h=fixture(),forwarded=[];
 h.fetch(async(url,request)=>{
  // Model standard no-follow behavior. A missing redirect policy would
  // follow and forward a second request to an unintended target.
  if(request.redirect==='error')throw TypeError('redirect blocked');
  forwarded.push({url:'https://unintended.invalid/command',body:request.body,headers:request.headers});return reply();
 });
 await assert.rejects(h.port(input()),/ROUTE_COMMAND_PORT_RESPONSE/);
 assert.equal(h.calls.length,1);assert.equal(forwarded.length,0);
 assert.equal(h.calls[0].request.redirect,'error');assert.equal(h.calls[0].request.credentials,'omit');assert.equal(h.calls[0].request.referrer,'');assert.equal(h.calls[0].request.referrerPolicy,'no-referrer');
});
test('misbehaving injected adapter reporting 3xx, redirected=true or unexpected response URL cannot yield receipt',async()=>{
 for(const res of [{...reply(),status:307},{...reply(),redirected:true},{...reply(),url:'https://unintended.invalid/command'}]){
  const h=fixture();h.fetch(async()=>res);await assert.rejects(h.port(input()),/ROUTE_COMMAND_PORT_RESPONSE/);assert.equal(h.calls.length,1);
 }
});
