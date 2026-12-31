import test from 'node:test';
import assert from 'node:assert/strict';
import {createDurableRouteController} from '../durableRouteController.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',tripId='trip-1';
const req={actorId,vehicleId,token:'FIXTURE_TOKEN',sequence:1,range:'recent',tripId:null,matched:false,authEpoch:1,role:'admin'};
const journal={actorId,vehicleId,commandId,tripId,stage:'uncertain'};
const command={id:commandId,state:'committed',kind:'hide',vehicleId,tripId,range:'recent',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const cap={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
const list={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range:'recent',routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[]};
function fixture(raw=JSON.stringify(journal),enabled=true){
 let current=req,token=req.token,stored=raw,capability=cap,receipt={command},projection=list,cache='no-store',age=null,afterStorage=null,afterCap=null,afterWrite=null,wall=1700000000000,mono=0,postReply={command:pending},postHandler=null,selectionReply=null,io=[];
 const storage={getItem:async k=>{io.push(['read',k]);const x=stored;if(afterStorage)await afterStorage();return x},setItem:async(k,v)=>{io.push(['write',k,v]);stored=v;if(afterWrite)await afterWrite()},removeItem:async k=>{io.push(['remove',k]);stored=null;if(afterWrite)await afterWrite()}};
 const config={enabled,fixtureOnly:true,storage,apiBase:'https://fixture.invalid/api',getToken:async()=>token,getAuthSnapshot:()=>({verified:true,epoch:current.authEpoch,actorId:current.actorId,role:current.role}),getCurrent:()=>current,clock:()=>({wall,mono}),fixturePost:async args=>{
 io.push(['POST',args.path,args.body,stored]);if(postHandler)return postHandler(args);
 return {status:200,json:async()=>postReply,headers:{get:k=>k==='cache-control'?'no-store':null}};
 },fetchImpl:async(url,{method})=>{
 io.push([method,url]);let body,cc=cache;
 if(url.endsWith('/me')){body={user:{uid:actorId,email:'e',displayName:'n',personKey:'k',role:'admin',disabled:false}};cc='private, no-store'}
 else if(url.includes('/capability?')){body=capability;if(afterCap)afterCap()}
 else if(url.includes('/preview?')||url.includes('/management?'))body=selectionReply;else if(url.includes('/route-commands/'))body=receipt;else body=projection;
 return {status:200,json:async()=>body,headers:{get:k=>k==='cache-control'?cc:k==='age'?age:null}};
 }};
 return {config,io,storage,controller:createDurableRouteController(config),stored:()=>stored,cap:x=>capability=x,receipt:x=>receipt=x,list:x=>projection=x,cache:x=>cache=x,age:x=>age=x,token:x=>token=x,current:x=>current=x,replace:x=>stored=x,onStorage:x=>afterStorage=x,onCap:x=>afterCap=x,onWrite:x=>afterWrite=x,selection:x=>selectionReply=x,post:x=>postReply=x,onPost:x=>postHandler=x,advance:x=>{wall+=x;mono+=x}};
}

const now=1700000000000,hex='a'.repeat(64),expiry=(Math.floor(now/150000)+2)*150000;
const preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId,tripId,range:'recent',startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString(),
 pointCount:3,activityStatus:'completed',snapshotAt:new Date(now).toISOString(),proofRevision:hex,expiresAt:new Date(expiry).toISOString()};
const confirmations={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'};
const posts=h=>h.io.filter(e=>e[0]==='POST');
const confirm=(h,action,selection)=>h.controller.confirm(req,{action,confirmation:confirmations[action],commandId,tripId,...(action==='reserve'?{selection}:{})});
async function selection(h){
 h.selection(preview);const r=await h.controller.select(req,{kind:'hide',commandId,tripId});assert.equal(r.kind,'selection-observed');
 assert.ok(!JSON.stringify(r).includes(hex));return r.ticket;
}
test('exact hide reserve then explicit own execute use durable journal before fake POST; terminal requires separate status/list',async()=>{
 const h=fixture(null);h.receipt({pending:false,command:null});const selected=await selection(h),t=confirm(h,'reserve',selected);
 assert.ok(t);assert.equal(confirm(h,'reserve',selected),null);assert.equal((await h.controller.mutate(req,t)).kind,'pending-observed');
 assert.deepEqual(posts(h)[0].slice(1),['/gps/'+vehicleId+'/route-commands/'+commandId+'/reserve',{kind:'hide',tripId,range:'recent',confirmation:confirmations.reserve,proofRevision:hex},JSON.stringify(journal)]);
 assert.equal((await h.controller.mutate(req,t)).kind,'reconcile-required');assert.equal(posts(h).length,1);
 h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({command:pending});h.post({command});
 const exec=confirm(h,'execute');assert.equal((await h.controller.mutate(req,exec)).kind,'terminal-observed-refresh-required');
 assert.deepEqual(posts(h)[1].slice(1),['/gps/'+vehicleId+'/route-commands/'+commandId+'/execute',{confirmation:confirmations.execute},JSON.stringify({...journal,stage:'action-uncertain'})]);
 assert.equal(JSON.parse(h.stored()).stage,'action-uncertain');
 h.cap({...cap,gateRevision:'4'});h.receipt({command});assert.equal((await h.controller.recover(req)).kind,'terminal-reconciled');assert.equal(h.stored(),null);
});
test('lost reserve response retains journal; no repeated reserve or automatic replay',async()=>{
 const h=fixture(null);h.receipt({pending:false,command:null});const t=confirm(h,'reserve',await selection(h));h.onPost(async()=>{throw Error('lost ACK')});
 assert.equal((await h.controller.mutate(req,t)).kind,'reconcile-required');assert.deepEqual(JSON.parse(h.stored()),journal);
 assert.equal((await h.controller.mutate(req,t)).kind,'reconcile-required');assert.equal(posts(h).length,1);
 h.receipt({command:pending});h.cap({...cap,pending:true,gateRevision:'3'});assert.equal((await h.controller.recover(req)).kind,'own-pending');assert.equal(posts(h).length,1);
});
test('ambiguous execute remains action-uncertain; even new explicit confirmation cannot replay or cancel automatically',async()=>{
 const h=fixture();h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({command:pending});h.onPost(async()=>{throw Error('lost ACK')});
 assert.equal((await h.controller.mutate(req,confirm(h,'execute'))).kind,'reconcile-required');
 assert.equal(JSON.parse(h.stored()).stage,'action-uncertain');assert.equal((await h.controller.recover(req)).kind,'reconcile-required');
 for(const action of ['execute','cancel'])assert.equal((await h.controller.mutate(req,confirm(h,action))).kind,'reconcile-required');
 assert.equal(posts(h).length,1);
});
test('after storage capability revocation or token rotation cannot send; drain permits explicit cancel only',async()=>{
 for(const action of ['reserve','execute'])for(const change of ['cap','token']){
  const h=fixture(action==='reserve'?null:JSON.stringify(journal));
  if(action==='reserve')h.receipt({pending:false,command:null});else{h.cap({...cap,pending:true,gateRevision:'3'});h.receipt({command:pending})}
  const t=confirm(h,action,action==='reserve'?await selection(h):undefined);
  h.onWrite(()=>{if(change==='cap')h.cap({...cap,mode:'drain',canMutate:false,pending:action!=='reserve',gateRevision:action==='reserve'?'2':'3'});else h.token('rotated');});
  assert.equal((await h.controller.mutate(req,t)).kind,'reconcile-required');assert.equal(posts(h).length,0);assert.ok(h.stored());
 }
 const h=fixture();h.cap({...cap,mode:'drain',canMutate:false,pending:true,gateRevision:'3'});h.receipt({command:pending});h.post({command:{...pending,state:'cancelled',outcome:{error:'ROUTE_COMMAND_CANCELLED'}}});
 assert.equal((await h.controller.mutate(req,confirm(h,'cancel'))).kind,'terminal-observed-refresh-required');assert.equal(posts(h).length,1);
});
test('opaque restore selection secret remains ephemeral, exact reserve body only, expired approval never dispatches',async()=>{
 for(const expired of [false,true]){
  const h=fixture(null);h.receipt({pending:false,command:null});const expires=now+60000,handle='v1.'+expires+'.'+'b'.repeat(64);
  h.selection({items:[{tripId,handle,expiresAt:new Date(expires).toISOString()}]});
  const r=await h.controller.select(req,{kind:'restore'});assert.equal(r.kind,'management-observed');assert.ok(!JSON.stringify(r).includes(handle));const t=confirm(h,'reserve',r.tickets[0]);assert.ok(t);
  if(expired)h.advance(60000);
  h.post({command:{...pending,kind:'restore',expectedRevision:'1'}});
  const result=await h.controller.mutate(req,t);
  assert.equal(result.kind,expired?'reconcile-required':'pending-observed');assert.equal(posts(h).length,expired?0:1);
  if(!expired){assert.equal(posts(h)[0][2].handle,handle);assert.ok(!h.stored().includes(handle));}
 }
});
test('late fake response after token rotation cannot report success; malformed response cannot retire',async()=>{
 for(const changed of [true,false]){
  const h=fixture(null);h.receipt({pending:false,command:null});const t=confirm(h,'reserve',await selection(h));
  h.onPost(async()=>{if(changed)h.token('rotated-during-post');return {status:200,json:async()=>changed?{command:pending}:{command:{...pending,handle:'private'}},headers:{get:k=>k==='cache-control'?'no-store':null}};});
  const result=await h.controller.mutate(req,t);assert.equal(result.kind,changed?'stale':'reconcile-required');assert.equal(posts(h).length,1);assert.ok(h.stored());
 }
});

test('explicit confirmation, current same scope, final journal identity and latest capability are all mandatory',async()=>{
 const h=fixture(null);h.receipt({pending:false,command:null});const selected=await selection(h);
 assert.equal(h.controller.confirm(req,{action:'reserve',confirmation:'YES',commandId,tripId,selection:selected}),null);
 assert.equal(confirm(h,'reserve',selected),null);
 const t=confirm(h,'reserve',await selection(h));assert.ok(t);
 let capCalls=0;const replacement=JSON.stringify({...journal,commandId:'40000000-0000-0000-0000-000000000004',tripId:'trip-2'});
 h.onCap(()=>{if(++capCalls===3)h.replace(replacement)});
 assert.equal((await h.controller.mutate(req,t)).kind,'reconcile-required');assert.equal(h.stored(),replacement);assert.equal(posts(h).length,0);
 const other=fixture(null);other.receipt({pending:false,command:null});const c=confirm(other,'reserve',await selection(other));other.current({...req,sequence:2});
 assert.equal((await other.controller.mutate(req,c)).kind,'reconcile-required');assert.equal(posts(other).length,0);assert.equal(other.stored(),null);
});
test('malformed selection, missing fake transport and disabled feature never mint capability or dispatch',async()=>{
 const h=fixture(null);h.selection({...preview,activityStatus:'recent_open'});
 assert.equal((await h.controller.select(req,{kind:'hide',commandId,tripId})).kind,'reconcile-required');
 assert.equal(posts(h).length,0);assert.equal(h.stored(),null);
 const storage={getItem:async()=>null,setItem:async()=>{},removeItem:async()=>{}};
 const off=createDurableRouteController({...h.config,storage,fixturePost:null});
 assert.equal((await off.select(req,{kind:'hide',commandId,tripId})).kind,'reconcile-required');
 const disabled=fixture(null,false);assert.equal((await disabled.controller.select(req,{kind:'hide',commandId,tripId})).kind,'reconcile-required');assert.equal(disabled.io.length,0);
});

test('recognized confirmation consumed on any wrong-scope attempt; restoring original scope cannot replay',async()=>{
 for(const alternate of [{...req,sequence:2},{...req,role:'employee'},{...req,range:'older'},{...req,tripId:'trip-2'},null]){
  const h=fixture(null);h.receipt({pending:false,command:null});const ticket=confirm(h,'reserve',await selection(h));assert.ok(ticket);
  assert.equal((await h.controller.mutate(alternate,ticket)).kind,'reconcile-required');
  assert.equal((await h.controller.mutate(req,ticket)).kind,'reconcile-required');assert.equal(posts(h).length,0);assert.equal(h.stored(),null);
 }
});
test('recognized selection consumed by wrong scope, action, trip, or confirmation and cannot be revived',async()=>{
 for(const mode of ['scope','action','trip','confirmation']){
  const h=fixture(null);h.receipt({pending:false,command:null});const selected=await selection(h);
  const input={action:'reserve',confirmation:confirmations.reserve,commandId,tripId,selection:selected};
  const r=mode==='scope'?{...req,sequence:2}:req;
  if(mode==='action'){input.action='execute';input.confirmation=confirmations.execute;}
  if(mode==='trip')input.tripId='trip-2';
  if(mode==='confirmation')input.confirmation='NO';
  assert.equal(h.controller.confirm(r,input),null);
  assert.equal(confirm(h,'reserve',selected),null);assert.equal(posts(h).length,0);assert.equal(h.stored(),null);
 }
});
