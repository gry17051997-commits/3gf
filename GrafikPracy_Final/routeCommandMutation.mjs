import {validReadContext,sameReadContext,readProjectedTransport} from './projectedRouteHistory.mjs';
import {createRouteCommandRecovery,readOwnCommandReceipt} from './routeCommandRecovery.mjs';
// Fake-only admission seam. Not imported by runtime. No default/global fetch.
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const validScope=r=>validReadContext(r)&&r.tripId===null&&!r.matched;
const capture=r=>Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched'].map(k=>[k,r[k]])));
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const stale=()=>result('stale'),hold=()=>result('reconcile-required');
const snapshot=v=>Array.isArray(v)?Object.freeze(v.map(snapshot)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,snapshot(x)]))):v;
const timestamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v?Date.parse(v):NaN;
const clockValid=c=>Number.isSafeInteger(c?.wall)&&Number.isFinite(c?.mono);
const elapsed=(start,end)=>clockValid(start)&&clockValid(end)&&end.wall>=start.wall&&end.mono>=start.mono?Math.max(end.wall-start.wall,end.mono-start.mono):Infinity;
const confirmations={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'};
const locked=new WeakMap();
export function createFakeRouteCommandMutation({fixtureOnly=false,storage,getCurrent,getToken,getRole,requestJson,clock}={}){
 if(fixtureOnly!==true||!storage||[getCurrent,getToken,getRole,requestJson,clock].some(f=>typeof f!=='function'))throw Error('ROUTE_MUTATION_FIXTURE_ONLY');
 const recovery=createRouteCommandRecovery({storage,getCurrent,getToken,requestJson,clock:()=>clock().wall});
 const selectionTickets=new WeakMap(),confirmationTickets=new WeakMap();
 const current=r=>{try{return sameReadContext(r,getCurrent())&&getRole()==='admin';}catch{return false;}};
 const guard=async r=>{try{if(!current(r))return false;const token=await getToken();return current(r)&&token===r.token;}catch{return false;}};
 const capability=async r=>{
  if(!await guard(r)||!current(r))return false;
  const c=await readProjectedTransport({request:r,getCurrent,getToken,requestJson,kind:'capability'});
  return c.kind==='capability-verified'&&await guard(r)&&current(r);
 };
 const send=async(r,path,method,body,admit=()=>true)=>{
  try{
   if(!await guard(r)||!current(r))return {stale:true};
   if(!admit())return {failed:true};
   const response=snapshot(await requestJson({path,method,headers:{Authorization:'Bearer '+r.token,Accept:'application/json','Cache-Control':'no-cache',...(method==='POST'?{'Content-Type':'application/json'}:{})},...(method==='POST'?{body}: {})}));
   if(!await guard(r)||!current(r))return {stale:true};
   return {response};
  }catch{return await guard(r)&&current(r)?{failed:true}:{stale:true};}
 };
 const root=r=>'/gps/'+r.vehicleId+'/route-commands';
 const fresh=(t,r,now)=>sameReadContext(t.scope,r)&&current(r)&&clockValid(now)&&elapsed(t.received,now)<t.budget&&now.wall<t.expires;
 const mint=(r,kind,tripId,secret,received,expires,budget)=>{
  const ticket=Object.freeze({kind,tripId,expiresAt:new Date(expires).toISOString()});
  selectionTickets.set(ticket,{scope:r,kind,tripId,secret,received,expires,budget});return ticket;
 };
 return Object.freeze({
  previewHide:async(request,commandId,tripId)=>{
   if(!validScope(request)||!uuid(commandId)||!trip(tripId))return hold();
   const r=capture(request);if(!await capability(r))return hold();
   try{
    const start=clock(),got=await send(r,root(r)+'/'+commandId+'/preview?tripId='+tripId+'&range='+r.range,'GET');
    if(got.stale||!current(r))return stale();if(got.failed||got.response?.status!==200)return hold();
    const b=got.response.body,received=clock();
    if(!exact(b,['ok','eligibility','mutationEnabled','vehicleId','tripId','range','startedAt','endedAt','pointCount','activityStatus','snapshotAt','proofRevision','expiresAt'])||
      b.ok!==true||b.eligibility!=='CONFIRMABLE'||b.mutationEnabled!==true||b.vehicleId!==r.vehicleId||b.tripId!==tripId||b.range!==r.range||
      b.activityStatus!=='completed'||!Number.isSafeInteger(b.pointCount)||b.pointCount<1||!hex(b.proofRevision))return hold();
    const began=timestamp(b.startedAt),ended=timestamp(b.endedAt),asOf=timestamp(b.snapshotAt),expires=timestamp(b.expiresAt);
    const budget=Math.min(expires-asOf,expires-received.wall)-elapsed(start,received);
    if(!Number.isFinite(began)||!Number.isFinite(ended)||ended<began||!Number.isFinite(asOf)||ended>asOf||
      expires!==(Math.floor(asOf/150000)+2)*150000||!clockValid(received)||received.wall<asOf||!(budget>0))return hold();
    const ticket=mint(r,'hide',tripId,b.proofRevision,received,expires,budget);
    selectionTickets.get(ticket).commandId=commandId;return result('selection-observed',{ticket});
   }catch{return hold();}
  },
  restoreManagement:async request=>{
   if(!validScope(request))return hold();const r=capture(request);if(!await capability(r))return hold();
   try{
    const start=clock(),observed=await recovery.management(r),received=clock();
    if(!current(r)||observed.kind==='stale')return stale();if(observed.kind!=='management-observed'||!await guard(r)||!current(r))return hold();
    const tickets=[];
    for(const i of observed.items){
     const expires=timestamp(i.expiresAt),budget=Math.min(120000,expires-received.wall)-elapsed(start,received);
     if(!clockValid(received)||!(budget>0)||expires>received.wall+120000)return hold();
     tickets.push(mint(r,'restore',i.tripId,i.handle,received,expires,budget));
    }
    return result('management-observed',{tickets:Object.freeze(tickets)});
   }catch{return hold();}
  },
  // Future mounted UI must invoke this only for explicit fresh user action.
  // Ticket is one-use and scoped, not equivalent to a deployed capability.
  confirm:(request,input={})=>{
   if(!exact(input,['action','confirmation','commandId','tripId',...(input?.action==='reserve'?['selection']:[])]))return null;
   const {action,confirmation,commandId,tripId,selection}=input;
   if(!validScope(request)||!uuid(commandId)||!trip(tripId)||!Object.hasOwn(confirmations,action)||confirmations[action]!==confirmation)return null;
   const r=capture(request);if(!current(r))return null;
   try{
    const now=clock();if(!clockValid(now))return null;
    const t=selection&&selectionTickets.get(selection);
    if(action==='reserve'&&(!t||!fresh(t,r,now)||t.tripId!==tripId||t.kind==='hide'&&t.commandId!==commandId)||
      action!=='reserve'&&selection!==undefined)return null;
    const ticket=Object.freeze({action});confirmationTickets.set(ticket,{scope:r,action,commandId,tripId,selection:t,confirmed:now});return ticket;
   }catch{return null;}
  },
  mutate:async(request,ticket)=>{
   if(!validScope(request))return hold();const r=capture(request),c=ticket&&confirmationTickets.get(ticket);
   if(!c||!sameReadContext(c.scope,r))return hold();
   confirmationTickets.delete(ticket); // never automatic reuse
   let active=locked.get(storage);if(!active){active=new Set();locked.set(storage,active);}
   const key=r.actorId+':'+r.vehicleId;if(active.has(key))return hold();active.add(key);
   const stillFresh=()=>{try{const now=clock();return current(r)&&elapsed(c.confirmed,now)<30000&&(!c.selection||fresh(c.selection,r,now));}catch{return false;}};
   try{
    if(!stillFresh()||!await capability(r)||!stillFresh())return hold();
    let kind,commandRange=r.range,body;
    if(c.action==='reserve'){
     const t=c.selection;if(!t||!stillFresh())return hold();
     kind=t.kind;body=kind==='hide'?{kind,tripId:c.tripId,range:r.range,proofRevision:t.secret,confirmation:confirmations.reserve}:{kind,tripId:c.tripId,range:r.range,handle:t.secret,confirmation:confirmations.reserve};
     const j=await recovery.recordIntent(r,c.commandId,c.tripId);
     // Existing intent (including timeout/restart) must reconcile by GET;
     // never re-send a reserve even with a newly minted confirmation.
     if(j.kind==='stale'||!current(r))return stale();if(j.kind!=='journal-held'||j.created!==true)return hold();
    }else{
     const p=await recovery.recover(r);
     if(p.kind==='stale'||!current(r))return stale();
     if(p.kind!=='own-pending'||p.command.id!==c.commandId||p.command.tripId!==c.tripId||p.command.range!==r.range)return hold();
     kind=p.command.kind;commandRange=p.command.range;body={confirmation:confirmations[c.action]};
    }
    // Admission may have awaited durable storage or an own-pending status.
    // Re-fetch the exact scoped capability before any POST; a revoked or
    // unavailable capability retains the journal and never retries.
    if(!stillFresh()||!await capability(r)||!stillFresh()||!await guard(r)||!stillFresh())return hold();
    const got=await send(r,root(r)+'/'+c.commandId+'/'+c.action,'POST',body,stillFresh);
    if(got.stale||!current(r))return stale();if(got.failed)return hold();
    const receipt=readOwnCommandReceipt(got.response,r,{commandId:c.commandId,tripId:c.tripId,kind,range:commandRange});
    if(!receipt)return hold();
    // Exact pending reserve only observed; exact terminal receipt requires
    // independent status reconciliation and fresh authoritative list. No
    // retirement, optimistic deletion, or automatic execute/cancel.
    if(receipt.state==='pending')return c.action==='reserve'?result('pending-observed',{command:receipt}):hold();
    return result('terminal-observed-refresh-required',{command:receipt});
   }catch{return await guard(r)?hold():stale();}finally{active.delete(key);}
  }
 });
}
