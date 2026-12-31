import {readVerifiedCommandStatus} from './routeCommandRecovery.mjs';
import {validReadContext,sameReadContext} from './projectedRouteHistory.mjs';
import {PROJECTED_ROUTE_READ_ENABLED,readVersionedRouteProjection} from './routeReadTransport.mjs';
// Actual GP #251 scoped contract (2068d7b6); unmounted, GET only. No global
// fetch/default enable and no mutation/clear/retirement dispatch.
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const stale=()=>result('stale'),fail=code=>result('error',{code});
const validScope=r=>validReadContext(r)&&Number.isSafeInteger(r.authEpoch)&&r.authEpoch>0&&['admin','employee','locator','guest'].includes(r.role);
const sameScope=(a,b)=>validScope(a)&&validScope(b)&&a.authEpoch===b.authEpoch&&a.role===b.role&&sameReadContext(a,b);
const capture=r=>Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched','authEpoch','role'].map(k=>[k,r[k]])));
const freeze=v=>Array.isArray(v)?Object.freeze(v.map(freeze)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,freeze(x)]))):v;
const clockValid=c=>Number.isSafeInteger(c?.wall)&&Number.isFinite(c?.mono);
const elapsed=(a,b)=>clockValid(a)&&clockValid(b)&&b.wall>=a.wall&&b.mono>=a.mono?Math.max(b.wall-a.wall,b.mono-a.mono):Infinity;
const noStore=v=>typeof v==='string'&&/(?:^|,)\s*no-store\s*(?:,|$)/i.test(v);
const freshNoStore=r=>noStore(r?.cacheControl)&&(r.age===null||r.age===undefined||r.age==='0')&&!r.cacheControl.split(',').some(d=>d.trim().toLowerCase()==='public'||/^(?:max-age|s-maxage)\s*=/.test(d.trim().toLowerCase())&&!/^(?:max-age|s-maxage)\s*=\s*(?:0+|"0+")$/.test(d.trim().toLowerCase()));
const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v);
function validBase(s){
 try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&u.pathname==='/api'&&!u.username&&!u.password&&!u.search&&!u.hash&&!!u.hostname&&u.href===s;}catch{return false;}
}
export function parseScopedRouteCapability(response,request,current){
 if(!sameScope(request,current)||request.tripId!==null||request.role!=='admin')return stale();
 const b=response?.body;
 if(response?.status!==200)return fail(response?.status===401||response?.status===403?'AUTH_REQUIRED':'CAPABILITY_UNAVAILABLE');
 if(!freshNoStore(response)||!exact(b,['vehicleId','range','contract','mode','canMutate','canRecover','pending','gateRevision'])||
  b.vehicleId!==request.vehicleId||b.range!==request.range||b.contract!=='opaque-v1'||!['active','drain'].includes(b.mode)||
  b.canMutate!==(b.mode==='active')||b.canRecover!==true||typeof b.pending!=='boolean'||!decimal(b.gateRevision)||
  BigInt(b.gateRevision)%2n!==(b.pending?1n:0n))return fail('CAPABILITY_UNVERIFIED');
 return result('capability-verified',{protocol:b.contract,mode:b.mode,canMutate:b.canMutate,canRecover:b.canRecover,pending:b.pending,gateRevision:b.gateRevision});
}
function meMatches(response,r){
 const b=response?.body,u=b?.user;
 // Actual publicUser exact shape. Never return email/personKey/displayName.
 // Require the reviewed authenticated response policy, not only request
 // cache directives; old backend without private,no-store cannot bind.
 const cached=response?.age!==null&&response?.age!==undefined&&response.age!=='0';
 const directives=typeof response?.cacheControl==='string'?response.cacheControl.split(',').map(d=>d.trim().toLowerCase()):[];
 const publicCache=directives.some(d=>d==='public'||/^(?:max-age|s-maxage)(?:\s*=|$)/.test(d)&&!/^(?:max-age|s-maxage)\s*=\s*(?:0+|"0+")$/.test(d));
 return response?.status===200&&directives.includes('no-store')&&directives.includes('private')&&!cached&&!publicCache&&exact(b,['user'])&&exact(u,['uid','email','displayName','personKey','role','disabled'])&&
  u.uid===r.actorId&&u.role===r.role&&u.disabled===false&&['email','displayName','personKey'].every(k=>typeof u[k]==='string');
}
export function createRouteSessionBridge({enabled=PROJECTED_ROUTE_READ_ENABLED,apiBase,getToken,getAuthSnapshot,getCurrent,fetchImpl,readOwnJournalPresence,clock,timeoutMs=15000,bindingTtlMs=30000,fixtureOnly=false,fixturePost=null}={}){
 if(fixturePost!==null&&(fixtureOnly!==true||typeof fixturePost!=='function')||typeof enabled!=='boolean'||!validBase(apiBase)||[getToken,getAuthSnapshot,getCurrent,fetchImpl,readOwnJournalPresence,clock].some(f=>typeof f!=='function')||
  !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000||!Number.isSafeInteger(bindingTtlMs)||bindingTtlMs<1||bindingTtlMs>30000)throw Error('ROUTE_BRIDGE_NOT_READY');
 const bindings=new WeakMap(),projections=new WeakMap(),readVersions=new WeakMap(),latestProjection=new WeakMap(),latestCapability=new WeakMap(),capVersions=new WeakMap();let suppressionObserved=false,bindingGeneration=0;
 const current=r=>{try{const a=getAuthSnapshot();return a?.verified===true&&a.epoch===r.authEpoch&&a.actorId===r.actorId&&a.role===r.role&&sameScope(r,getCurrent());}catch{return false;}};
 const retire=generation=>{if(generation===bindingGeneration)bindingGeneration++;};
 const tokenGuard=async(r,generation)=>{
  if(generation!==bindingGeneration)return false;
  try{if(!current(r)){retire(generation);return false;}const token=await getToken();
   if(generation!==bindingGeneration)return false;
   if(!current(r)||token!==r.token){retire(generation);return false;}return true;
  }catch{retire(generation);return false;}
 };
 const readClock=()=>{const c=clock();return clockValid(c)?Object.freeze({wall:c.wall,mono:c.mono}):null;};
 const bindingCurrent=(b,r)=>{
  if(!b||b.generation!==bindingGeneration)return false;
  try{const now=readClock();if(!sameScope(b.scope,r)||!current(r)||!clockValid(now)||now.wall<b.lastClock.wall||now.mono<b.lastClock.mono||elapsed(b.received,now)>=b.budget){retire(b.generation);return false;}
   b.lastClock=now;return true;
  }catch{retire(b.generation);return false;}
 };
 const getBinding=(ticket,r)=>{const b=ticket&&bindings.get(ticket);return bindingCurrent(b,r)?b:null;};
 // Every GET has its own hard bound, abort, and no dispatch after expired
 // token lookup. Current context and binding clock are checked at the last
 // synchronous point before fetch, and after JSON plus fresh token.
 const send=async(r,path,binding=null,generation=binding?.generation??bindingGeneration,fixture=null)=>{
  let expired=false,timer;
  const controller=new AbortController();
  const admitted=()=>{if(expired||generation!==bindingGeneration)return false;if(!current(r)){retire(generation);return false;}return !binding||bindingCurrent(binding,r);};
  const guard=async()=>!expired&&await tokenGuard(r,generation)&&admitted();
  const operation=async()=>{
   try{
    if(!await guard()||!admitted())return {stale:true};
    const headers={Authorization:'Bearer '+r.token,Accept:'application/json','Cache-Control':'no-cache, no-store',Pragma:'no-cache'};
    // Dedicated injected synthetic POST, never global/default fetch.
    if(fixture&&(!fixturePost||fixture.admit()!==true))return {failed:true};
    const res=fixture?await fixturePost({path,method:'POST',headers:{...headers,'Content-Type':'application/json'},body:fixture.body,signal:controller.signal}):
     await fetchImpl(apiBase+path,{method:'GET',headers,signal:controller.signal});
    if(!admitted())return {stale:true};
    // A current bound auth denial revokes the whole generation immediately,
    // even if its body is empty/malformed. An old response has already
    // failed admission above and cannot revoke a newer binding.
    if(binding&&(res.status===401||res.status===403)){retire(generation);return {denied:true};}
    const body=freeze(await res.json());
    const response=Object.freeze({status:res.status,body,cacheControl:res.headers?.get?.('cache-control')??null,age:res.headers?.get?.('age')??null});
    if(!await guard()||!admitted())return {stale:true};
    return {response};
   }catch{return await guard()&&admitted()?{failed:true}:{stale:true};}
  };
  try{
   const timeout=new Promise(resolve=>{timer=setTimeout(()=>{expired=true;retire(generation);controller.abort();resolve({stale:true});},timeoutMs);});
   return await Promise.race([operation(),timeout]);
  }finally{if(timer!==undefined)clearTimeout(timer);}
 };
 const validRequest=r=>enabled===true&&validScope(r);
 const invalidRequest=ticket=>{const b=ticket&&bindings.get(ticket);if(b)retire(b.generation);return fail(enabled?'ROUTE_CONTEXT_INVALID':'ROUTE_BRIDGE_DISABLED');};
 return Object.freeze({
  bind:async request=>{
   // One live binding only. Invalidate previous tickets at invocation, not
   // after the new /me resolves, including overlapping same-scope binds.
   const generation=++bindingGeneration;
   if(!enabled)return fail('ROUTE_BRIDGE_DISABLED');if(!validRequest(request))return fail('ROUTE_CONTEXT_INVALID');
   const r=capture(request);let start;try{start=readClock();if(!clockValid(start)){retire(generation);return stale();}}catch{retire(generation);return stale();}
   const got=await send(r,'/me',null,generation);if(got.stale||generation!==bindingGeneration||!current(r))return stale();if(got.failed)return fail('SESSION_UNVERIFIED');
   if(!meMatches(got.response,r)){retire(generation);return fail(got.response?.status===401||got.response?.status===403?'AUTH_REQUIRED':'SESSION_UNVERIFIED');}
   try{
    const received=readClock();if(elapsed(start,received)>=bindingTtlMs||generation!==bindingGeneration||!current(r)){retire(generation);return stale();}
    // Charge entire request duration to the binding budget; no slow/rolled
    // back wall clock extends it. Ticket contains no token/profile/raw IDs.
    const ticket=Object.freeze({}),budget=bindingTtlMs-elapsed(start,received);
    bindings.set(ticket,{scope:r,received,lastClock:received,budget,generation});
    return result('session-bound',{ticket});
   }catch{retire(generation);return stale();}
  },
  capability:async(request,ticket)=>{
   if(!validRequest(request))return invalidRequest(ticket);
   const r=capture(request),b=getBinding(ticket,r);
   if(!b||r.role!=='admin'||r.tripId!==null)return stale();
   latestCapability.delete(b);const ordinal=(capVersions.get(b)||0)+1;capVersions.set(b,ordinal);
   const got=await send(r,'/gps/'+r.vehicleId+'/route-commands/capability?range='+r.range,b);
   if(got.denied)return b.generation+1===bindingGeneration&&current(r)?fail('AUTH_REQUIRED'):stale();
   if(got.stale||!bindingCurrent(b,r)||capVersions.get(b)!==ordinal)return stale();if(got.failed)return fail('CAPABILITY_UNAVAILABLE');
   let latest;try{latest=getCurrent();}catch{return stale();}
   const parsed=parseScopedRouteCapability(got.response,r,latest);
   if(parsed.kind==='capability-verified'){suppressionObserved=true;latestCapability.set(b,parsed);}
   return parsed;
  },
  // Selection and synthetic POST are available only with distinct fixture
  // injection. No runtime binding or actual network mutation is supplied.
  fixtureSelection:async(request,ticket,{kind,commandId,tripId}={})=>{
   if(!fixturePost||!validRequest(request))return fail('FIXTURE_DISABLED');
   const r=capture(request),b=getBinding(ticket,r);
   if(!b||r.role!=='admin'||r.tripId!==null||!['hide','restore'].includes(kind))return stale();
   const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
   const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
   if(kind==='hide'&&(!uuid(commandId)||!trip(tripId))||kind==='restore'&&(commandId!==undefined||tripId!==undefined))return fail('SELECTION_INVALID');
   const cap=latestCapability.get(b);if(cap?.canMutate!==true||cap.pending!==false)return fail('SELECTION_UNAVAILABLE');
   const path='/gps/'+r.vehicleId+'/route-commands/'+(kind==='hide'?commandId+'/preview?tripId='+tripId+'&range='+r.range:'management?range='+r.range);
   const got=await send(r,path,b);
   if(got.denied)return b.generation+1===bindingGeneration&&current(r)?fail('AUTH_REQUIRED'):stale();
   if(got.stale||!bindingCurrent(b,r)||latestCapability.get(b)!==cap)return stale();
   if(got.failed||got.response.status!==200||!freshNoStore(got.response))return fail('SELECTION_UNVERIFIED');
   return result('selection-response',{body:got.response.body});
  },
  fixtureCommand:async(request,ticket,{commandId,action,body,capability,admit}={})=>{
   if(!fixturePost||!validRequest(request)||typeof admit!=='function')return fail('FIXTURE_DISABLED');
   const r=capture(request),b=getBinding(ticket,r);
   if(!b||r.role!=='admin'||r.tripId!==null||typeof commandId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(commandId)||!['reserve','execute','cancel'].includes(action))return stale();
   const confirmations={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'};
   const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
   if(body?.confirmation!==confirmations[action]||(action==='reserve'?
     !(body.range===r.range&&trip(body.tripId)&&(body.kind==='hide'&&exact(body,['confirmation','kind','tripId','range','proofRevision'])&&typeof body.proofRevision==='string'&&/^[0-9a-f]{64}$/.test(body.proofRevision)||body.kind==='restore'&&exact(body,['confirmation','kind','tripId','range','handle'])&&typeof body.handle==='string'&&/^v1\.[0-9]{13}\.[0-9a-f]{64}$/.test(body.handle))):
     !exact(body,['confirmation'])))return fail('COMMAND_INVALID');
   const eligible=()=>latestCapability.get(b)===capability&&(action==='cancel'?capability?.canRecover===true:capability?.canMutate===true)&&capability?.pending===(action!=='reserve');
   if(!eligible())return fail('COMMAND_UNAVAILABLE');
   const payload=freeze(body);
   const got=await send(r,'/gps/'+r.vehicleId+'/route-commands/'+commandId+'/'+action,b,b.generation,{
    body:payload,admit:()=>{if(!eligible()||admit()!==true)return false;latestCapability.delete(b);return true;}
   });
   if(got.denied)return b.generation+1===bindingGeneration&&current(r)?fail('AUTH_REQUIRED'):stale();
   if(got.stale||!bindingCurrent(b,r))return stale();
   if(got.failed||got.response.status!==200||!freshNoStore(got.response))return fail('COMMAND_UNVERIFIED');
   const receipt=readVerifiedCommandStatus(got.response,r,commandId);
   return receipt?result('command-response',{receipt}):fail('COMMAND_UNVERIFIED');
  },
  // Restricted own-status/pending read; not a generic path transport.
  commandStatus:async(request,ticket,commandId=null)=>{
   if(!validRequest(request))return invalidRequest(ticket);
   const r=capture(request),b=getBinding(ticket,r);
   if(!b||r.role!=='admin'||r.tripId!==null||commandId!==null&&(typeof commandId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(commandId)))return stale();
   const got=await send(r,'/gps/'+r.vehicleId+'/route-commands/'+(commandId??'pending'),b);
   if(got.denied)return b.generation+1===bindingGeneration&&current(r)?fail('AUTH_REQUIRED'):stale();
   if(got.stale||!bindingCurrent(b,r))return stale();
   if(got.failed||got.response.status!==200||!freshNoStore(got.response))return fail('COMMAND_STATUS_UNVERIFIED');
   const receipt=readVerifiedCommandStatus(got.response,r,commandId);
   return receipt?result('command-status-observed',{receipt}):fail('COMMAND_STATUS_UNVERIFIED');
  },
  isCurrent:(request,ticket)=>validRequest(request)&&!!getBinding(ticket,request),
  // Export only the remaining original binding clock budget, not token,
  // identity or a new lease. A child detail must not reset its list TTL.
  bindingBudget:(request,ticket)=>{
   if(!validRequest(request))return null;
   const b=getBinding(ticket,request);if(!b)return null;
   const remaining=b.budget-elapsed(b.received,b.lastClock);
   return remaining>0?Object.freeze({wall:b.lastClock.wall,mono:b.lastClock.mono,remaining}):null;
  },
  // Only for the exclusive local journal owner. Re-check expected token
  // after its final exact record reread; no await between final synchronous
  // current authority and calling the storage operation.
  admitLocal:async(request,ticket,write)=>{
   if(!validRequest(request)||typeof write!=='function')return stale();
   const r=capture(request),b=getBinding(ticket,r);if(!b)return stale();
   try{
    const token=await getToken();
    if(token!==r.token||!bindingCurrent(b,r)){retire(b.generation);return stale();}
    const operation=write();
    await operation;
    // A completed storage operation can be durable even if its session
    // became stale while awaiting it. Never replay or roll it back here.
    return await tokenGuard(r,b.generation)&&bindingCurrent(b,r)?result('local-write-observed'):stale();
   }catch{return fail('LOCAL_JOURNAL_UNVERIFIED');}
  },
  ordinary:async(request,ticket)=>{
   if(!validRequest(request))return invalidRequest(ticket);
   const r=capture(request),b=getBinding(ticket,r);if(!b)return stale();
   const ordinal=(readVersions.get(b)||0)+1;readVersions.set(b,ordinal);latestProjection.delete(b);
   const path='/gps/'+r.vehicleId+'/trips'+(r.tripId===null?'?range='+r.range:'/'+r.tripId+(r.matched?'?matched=1':''));
   const got=await send(r,path,b);
   if(got.denied)return b.generation+1===bindingGeneration&&current(r)?fail('AUTH_REQUIRED'):stale();
   if(got.stale||!bindingCurrent(b,r)||readVersions.get(b)!==ordinal)return stale();if(got.failed)return fail('ROUTE_READ_UNAVAILABLE');
   let latest;try{latest=getCurrent();}catch{return stale();}
   if((got.response.status===200||got.response.status===410)&&!freshNoStore(got.response))return fail('UNVERIFIED_PROJECTION_CONTRACT');
   const parsed=readVersionedRouteProjection(got.response,r,latest);
   if(parsed.kind!=='verified')return parsed;
   if(parsed.routeProjectionContract==='legacy-v1'&&suppressionObserved)return fail('PROJECTION_CONTRACT_REGRESSED');
   if(parsed.routeProjectionContract==='suppression-v1')suppressionObserved=true;
   projections.set(parsed,{scope:r,binding:b});latestProjection.set(b,parsed);return parsed;
  },
  // Nonadmin never calls admin pending/capability. Exact current ordinary
  // neutral projection + trusted own journal read absence permits only the
  // future visible export/read authorization; never admin actions. This
  // journal seam is read-only and does not fabricate an admin recovery DTO.
  authorizeNeutralRead:async(request,ticket,projection)=>{
   if(!validRequest(request))return invalidRequest(ticket);
   const r=capture(request),b=getBinding(ticket,r),p=projection&&projections.get(projection);
   if(!b||!p||p.binding!==b||latestProjection.get(b)!==projection||!sameScope(p.scope,r)||r.role==='admin'||r.tripId!==null||projection.projection.routeCommandPending||projection.projection.routeReviewRequired)return result('neutral-hold');
   let expired=false,timer;
   const operation=async()=>{
    try{
     if(!await tokenGuard(r,b.generation)||expired||!bindingCurrent(b,r)||latestProjection.get(b)!==projection)return stale();
     const presence=await readOwnJournalPresence({actorId:r.actorId,vehicleId:r.vehicleId});
     if(!await tokenGuard(r,b.generation)||expired||!bindingCurrent(b,r)||latestProjection.get(b)!==projection)return stale();
     return presence===null?result('neutral-read-authorized',{visibleExport:true}):result('neutral-hold');
    }catch{return await tokenGuard(r,b.generation)&&!expired&&bindingCurrent(b,r)&&latestProjection.get(b)===projection?result('neutral-hold'):stale();}
   };
   try{return await Promise.race([operation(),new Promise(resolve=>{timer=setTimeout(()=>{expired=true;retire(b.generation);resolve(stale());},timeoutMs);})]);}
   finally{if(timer!==undefined)clearTimeout(timer);}
  }
 });
}
