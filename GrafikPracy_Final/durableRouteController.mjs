import {claimExclusiveRouteJournalOwner,isExclusiveRouteJournalOwner} from './routeCommandRecovery.mjs';
import {createRouteSessionBridge} from './routeSessionBridge.mjs';
import {validReadContext,sameReadContext} from './projectedRouteHistory.mjs';
import {PROJECTED_ROUTE_READ_ENABLED} from './routeReadTransport.mjs';
// Synthetic command controller, one storage owner within this JS process.
// A mounted fixture can attach only to its existing exclusive owner/bridge;
// no cross-process CAS, real transport or automatic replay.
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const key=r=>'3gf-route-command-v1:'+r.actorId+':'+r.vehicleId;
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const hold=()=>result('reconcile-required');
const stale=()=>result('stale');
const record=(r,c,stage)=>Object.freeze({actorId:r.actorId,vehicleId:r.vehicleId,commandId:c.id,tripId:c.tripId,stage});
function parse(raw,r){
 if(raw===null)return null;
 try{const j=JSON.parse(raw);return exact(j,['actorId','vehicleId','commandId','tripId','stage'])&&j.actorId===r.actorId&&j.vehicleId===r.vehicleId&&uuid(j.commandId)&&trip(j.tripId)&&['uncertain','action-uncertain','terminal-refresh'].includes(j.stage)?Object.freeze(j):undefined;}catch{return undefined;}
}
const attachedOwners=new WeakSet();
function makeDurableRouteController({fixtureOnly=false,enabled=PROJECTED_ROUTE_READ_ENABLED,storage,fixturePost=null,...dependencies}={},shared=null){
 if(fixtureOnly!==true||!storage||['getItem','setItem','removeItem'].some(k=>typeof storage[k]!=='function'))throw Error('ROUTE_CONTROLLER_FIXTURE_ONLY_ONE_OWNER');
 let bridge;
 if(shared){
  if(!isExclusiveRouteJournalOwner(storage,shared.ownerLease)||attachedOwners.has(shared.ownerLease)||typeof shared.run!=='function'||
   [shared.bridge?.bind,shared.bridge?.capability,shared.bridge?.fixtureSelection,shared.bridge?.fixtureCommand,shared.bridge?.commandStatus,shared.bridge?.ordinary,shared.bridge?.admitLocal,shared.bridge?.isCurrent].some(f=>typeof f!=='function'))throw Error('ROUTE_CONTROLLER_OWNER_CONFLICT');
  bridge=shared.bridge;attachedOwners.add(shared.ownerLease);
 }else{
  bridge=createRouteSessionBridge({...dependencies,enabled,fixtureOnly:true,fixturePost,readOwnJournalPresence:async r=>{
   const raw=await storage.getItem(key(r));return raw===null?null:parse(raw,r)||'unknown';
  }});
  claimExclusiveRouteJournalOwner(storage);
 }
 // Serialize all controller operations, including across actor/vehicle scopes
 // and before new binding. No concurrent stale journal write/removal.
 let tail=Promise.resolve();
 const run=shared?.run??(fn=>{const job=tail.then(fn,fn);tail=job.catch(()=>{});return job;});
 const selectionTickets=new WeakMap(),confirmationTickets=new WeakMap();
 const scopeKeys=['actorId','vehicleId','range','token','sequence','tripId','matched','authEpoch','role'];
 const scope=r=>validReadContext(r)&&r.role==='admin'&&Number.isSafeInteger(r.authEpoch)&&r.authEpoch>0&&r.tripId===null?Object.freeze(Object.fromEntries(scopeKeys.map(k=>[k,r[k]]))):null;
 const same=(a,b)=>a&&b&&a.authEpoch===b.authEpoch&&a.role===b.role&&sameReadContext(a,b);
 const current=r=>{try{const a=dependencies.getAuthSnapshot();return same(r,scope(dependencies.getCurrent()))&&a?.verified===true&&a.epoch===r.authEpoch&&a.actorId===r.actorId&&a.role===r.role;}catch{return false;}};
 const now=()=>{try{const c=dependencies.clock();return Number.isSafeInteger(c?.wall)&&Number.isFinite(c?.mono)?Object.freeze({wall:c.wall,mono:c.mono}):null;}catch{return null;}};
 const age=(a,b)=>a&&b&&b.wall>=a.wall&&b.mono>=a.mono?Math.max(b.wall-a.wall,b.mono-a.mono):Infinity;
 const time=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(Date.parse(v)).toISOString()===v?Date.parse(v):NaN;
 const label=v=>v===null||typeof v==='string'&&v===v.trim()&&v.length>=1&&v.length<=80&&!/[\u0000-\u001f\u007f-\u009f]/u.test(v);
 const summaryValid=v=>exact(v,['startedAt','endedAt','startWarehouse','endWarehouse','distanceMeters'])&&Number.isFinite(time(v.startedAt))&&Number.isFinite(time(v.endedAt))&&time(v.endedAt)>=time(v.startedAt)&&label(v.startWarehouse)&&label(v.endWarehouse)&&
  (v.distanceMeters===null||Number.isSafeInteger(v.distanceMeters)&&v.distanceMeters>=0&&v.distanceMeters<=1000000000);
 const confirmations={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'};
 const fresh=(t,r,c)=>{if(!t||t.dead)return false;
  if(!same(t.scope,r)||!current(r)||!c||age(t.last,c)===Infinity||age(t.received,c)>=t.budget||t.expires!==undefined&&c.wall>=t.expires){t.dead=true;return false;}
  t.last=c;return true;
 };
 const selection=(r,kind,tripId,commandId,secret,received,expires,budget)=>{
  const ticket=Object.freeze({kind,tripId,expiresAt:new Date(expires).toISOString()});
  selectionTickets.set(ticket,{scope:r,kind,tripId,commandId,secret,received,last:received,expires,budget,dead:false});return ticket;
 };
 const checkedCap=async(r,t)=>{const c=await bridge.capability(r,t);return c.kind==='capability-verified'&&bridge.isCurrent(r,t)?c:null;};
 return Object.freeze({
  // Synthetic only: an explicit user-selection request returns opaque local
  // tickets; never exposes server proof/handle. No mutation here.
  select:(request,input={})=>{
   const r=scope(request);
   if(!enabled||!fixturePost||!r||!exact(input,input?.kind==='hide'?['kind','commandId','tripId']:['kind'])||
    !['hide','restore'].includes(input.kind)||input.kind==='hide'&&(!uuid(input.commandId)||!trip(input.tripId)))return Promise.resolve(hold());
   const choice=Object.freeze({...input});
   return run(async()=>{
    try{
     if(!current(r))return stale();const start=now();if(!start)return hold();
     const binding=await bridge.bind(r);if(binding.kind!=='session-bound')return hold();const t=binding.ticket;
     if(await storage.getItem(key(r))!==null)return hold();
     const cap=await checkedCap(r,t);if(!cap?.canMutate||cap.pending)return hold();
     const reply=await bridge.fixtureSelection(r,t,choice),received=now();
     if(reply.kind!=='selection-response'||!received||!bridge.isCurrent(r,t))return hold();
     const b=reply.body,elapsed=age(start,received);
     if(choice.kind==='hide'){
      if(!exact(b,['ok','eligibility','mutationEnabled','vehicleId','tripId','range','startedAt','endedAt','pointCount','activityStatus','snapshotAt','proofRevision','expiresAt'])||
        b.ok!==true||b.eligibility!=='CONFIRMABLE'||b.mutationEnabled!==true||b.vehicleId!==r.vehicleId||b.tripId!==choice.tripId||b.range!==r.range||
        b.activityStatus!=='completed'||!Number.isSafeInteger(b.pointCount)||b.pointCount<1||typeof b.proofRevision!=='string'||!/^[0-9a-f]{64}$/.test(b.proofRevision))return hold();
      const began=time(b.startedAt),ended=time(b.endedAt),asOf=time(b.snapshotAt),expires=time(b.expiresAt),budget=Math.min(expires-asOf,expires-received.wall)-elapsed;
      if(!Number.isFinite(began)||!Number.isFinite(ended)||ended<began||!Number.isFinite(asOf)||ended>asOf||received.wall<asOf||expires!==(Math.floor(asOf/150000)+2)*150000||!(budget>0))return hold();
      return result('selection-observed',{ticket:selection(r,'hide',choice.tripId,choice.commandId,b.proofRevision,received,expires,budget)});
     }
     // Mounted synthetic management targets the reviewed additive GP summary
     // contract; standalone historical fixture remains isolated. Never infer
     // human identity from opaque handle or raw trip ID.
     if(!Array.isArray(b?.items)||b.items.length>16)return hold();
     if(shared){
      if(!exact(b,['vehicleId','range','items','reviewRequired','unselectableCount'])||b.vehicleId!==r.vehicleId||b.range!==r.range||
       typeof b.reviewRequired!=='boolean'||!Number.isSafeInteger(b.unselectableCount)||b.unselectableCount<0||b.unselectableCount>16||
       b.items.length+b.unselectableCount>16||b.unselectableCount>0&&!b.reviewRequired)return hold();
     }else if(!exact(b,['items']))return hold();
     const validated=[],seenTrips=new Set(),seenHandles=new Set(),seenSummaries=new Set();
     for(const i of b.items){
      if(!exact(i,['tripId','handle','expiresAt',...(shared?['summary']:[])])||!trip(i.tripId)||typeof i.handle!=='string'||seenTrips.has(i.tripId)||seenHandles.has(i.handle))return hold();
      const match=i.handle.match(/^v1\.([0-9]{13})\.[0-9a-f]{64}$/),expires=time(i.expiresAt),budget=Math.min(120000,expires-received.wall)-elapsed;
      if(!match||Number(match[1])!==expires||expires>received.wall+120000||!(budget>0))return hold();
      if(shared){
       if(!summaryValid(i.summary))return hold();
       const key=JSON.stringify(['startedAt','endedAt','startWarehouse','endWarehouse','distanceMeters'].map(k=>i.summary[k]));
       if(seenSummaries.has(key))return hold();seenSummaries.add(key);
      }
      seenTrips.add(i.tripId);seenHandles.add(i.handle);validated.push({i,expires,budget});
     }
     if(shared&&(b.reviewRequired||b.unselectableCount>0))return result('management-review',{unselectableCount:b.unselectableCount});
     const choices=validated.map(({i,expires,budget})=>Object.freeze({ticket:selection(r,'restore',i.tripId,null,i.handle,received,expires,budget),...(shared?{summary:i.summary}:{})}));
     return shared?result('management-observed',{choices:Object.freeze(choices)}):result('management-observed',{tickets:Object.freeze(choices.map(i=>i.ticket))});
    }catch{return hold();}
   });
  },
  confirm:(request,input={})=>{
   // Any attempted use consumes a recognized selection, even malformed
   // confirmation or mismatched scope. Restoring old context cannot revive it.
   const selected=selectionTickets.get(input?.selection);
   if(selected)selectionTickets.delete(input.selection);
   const r=scope(request),c=now();
   if(!enabled||!fixturePost||!r||!c||!current(r)||!exact(input,['action','confirmation','commandId','tripId',...(input?.action==='reserve'?['selection']:[])])||
     !Object.hasOwn(confirmations,input.action)||input.confirmation!==confirmations[input.action]||!uuid(input.commandId)||!trip(input.tripId))return null;
   const t=input.action==='reserve'?selected:null;
   if(input.action==='reserve'&&(!fresh(t,r,c)||t.tripId!==input.tripId||t.kind==='hide'&&t.commandId!==input.commandId))return null;
   const ticket=Object.freeze({action:input.action});
   confirmationTickets.set(ticket,{scope:r,action:input.action,commandId:input.commandId,tripId:input.tripId,selection:t,received:c,last:c,budget:30000,dead:false});
   return ticket;
  },
  mutate:(request,ticket)=>{
   const intent=confirmationTickets.get(ticket);
   // Consume synchronously before validating any supplied request scope.
   if(intent)confirmationTickets.delete(ticket);
   const r=scope(request);
   if(!enabled||!fixturePost||!r||!intent||!same(intent.scope,r))return Promise.resolve(hold());
   const stillFresh=()=>{const c=now();return fresh(intent,r,c)&&(!intent.selection||fresh(intent.selection,r,c));};
   return run(async()=>{
    try{
     if(!stillFresh())return hold();
     const binding=await bridge.bind(r);if(binding.kind!=='session-bound')return hold();const t=binding.ticket;
     const raw=await storage.getItem(key(r)),j=parse(raw,r);if(j===undefined)return hold();
     const cap=await checkedCap(r,t);
     if(!cap||!stillFresh()||(intent.action==='cancel'?!cap.canRecover:!cap.canMutate)||cap.pending!==(intent.action!=='reserve'))return hold();
     let body,kind,next;
     if(intent.action==='reserve'){
      if(j!==null)return hold();
      const receipt=await bridge.commandStatus(r,t);if(receipt.kind!=='command-status-observed'||receipt.receipt.pending||receipt.receipt.command!==null)return hold();
      const selected=intent.selection;if(!selected||!stillFresh())return hold();
      kind=selected.kind;
      body={kind,tripId:intent.tripId,range:r.range,confirmation:confirmations.reserve,...(kind==='hide'?{proofRevision:selected.secret}:{handle:selected.secret})};
      next=record(r,{id:intent.commandId,tripId:intent.tripId},'uncertain');
     }else{
      if(!j||j.stage!=='uncertain'||j.commandId!==intent.commandId||j.tripId!==intent.tripId)return hold();
      const receipt=await bridge.commandStatus(r,t,j.commandId),c=receipt.receipt;
      if(receipt.kind!=='command-status-observed'||c.state!=='pending'||c.tripId!==j.tripId||c.range!==r.range)return hold();
      kind=c.kind;body={confirmation:confirmations[intent.action]};next=record(r,c,'action-uncertain');
     }
     const prewrite=await checkedCap(r,t);
     if(!prewrite||prewrite.gateRevision!==cap.gateRevision||!stillFresh()||(intent.action==='cancel'?!prewrite.canRecover:!prewrite.canMutate))return hold();
     if(await storage.getItem(key(r))!==raw||!stillFresh())return hold();
     const encoded=JSON.stringify(next);
     const write=await bridge.admitLocal(r,t,()=>{if(!stillFresh())throw Error('STALE_INTENT');return storage.setItem(key(r),encoded);});
     if(write.kind!=='local-write-observed'||!stillFresh())return hold();
     // Durable intent first. Then new scoped capability after storage and
     // exact local reread; final token/clock/current scope proof at dispatch.
     const admitted=await checkedCap(r,t);
     if(!admitted||admitted.gateRevision!==cap.gateRevision||!stillFresh())return hold();
     if(await storage.getItem(key(r))!==encoded||!stillFresh())return hold();
     const response=await bridge.fixtureCommand(r,t,{commandId:intent.commandId,action:intent.action,body,capability:admitted,admit:stillFresh});
     if(response.kind==='stale')return stale();
     const receipt=response.receipt;
     if(response.kind!=='command-response'||!stillFresh()||receipt.kind!==kind||receipt.tripId!==intent.tripId||receipt.range!==r.range)return hold();
     if(receipt.state==='pending')return intent.action==='reserve'?result('pending-observed'):hold();
     return result('terminal-observed-refresh-required');
    }catch{return hold();}
   });
  },
  recover:request=>{
   if(!enabled)return Promise.resolve(result('disabled'));
   if(!validReadContext(request)||request.tripId!==null||request.role!=='admin')return Promise.resolve(hold());
   const r=Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched','authEpoch','role'].map(k=>[k,request[k]])));
   return run(async()=>{
   try{
    const b=await bridge.bind(r);if(b.kind!=='session-bound')return hold();const t=b.ticket;
    const raw=await storage.getItem(key(r)),j=parse(raw,r);
    if(j===undefined)return hold();
    const before=await checkedCap(r,t);if(!before)return hold();
    const reply=await bridge.commandStatus(r,t,j?.commandId??null);
    if(reply.kind!=='command-status-observed')return hold();
    const receipt=reply.receipt;
    if(!j){
     if(receipt.command===null){
      const again=await checkedCap(r,t);
      return again&&again.gateRevision===before.gateRevision&&receipt.pending===before.pending?result(receipt.pending?'foreign-neutral-pending':'no-pending-observed'):hold();
     }
     if(!before.pending||receipt.command.range!==r.range)return hold();
     const again=await checkedCap(r,t);if(!again||!again.pending||again.gateRevision!==before.gateRevision)return hold();
     if(await storage.getItem(key(r))!==null)return hold();
     const write=await bridge.admitLocal(r,t,()=>storage.setItem(key(r),JSON.stringify(record(r,receipt.command,'uncertain'))));
     if(write.kind!=='local-write-observed')return hold();
     const final=await checkedCap(r,t);return final?.gateRevision===again.gateRevision?result('own-pending',{command:receipt.command,canExecute:final.canMutate===true,canCancel:final.canRecover===true}):hold();
    }
    const c=receipt;
    if(c.tripId!==j.tripId||c.range!==r.range)return hold();
    if(c.state==='pending'){
     if(j.stage!=='uncertain'||!before.pending)return hold();
     const again=await checkedCap(r,t);
     return again?.gateRevision===before.gateRevision?result('own-pending',{command:c,canExecute:again.canMutate===true,canCancel:again.canRecover===true}):hold();
    }
    if(before.pending)return hold();
    // Persist terminal observation before any list/retirement. A later
    // pending receipt can never revive this local intent.
    let expectedRaw=raw;
    if(j.stage!=='terminal-refresh'){
     const gate=await checkedCap(r,t);if(!gate||gate.pending||gate.gateRevision!==before.gateRevision)return hold();
     if(await storage.getItem(key(r))!==raw)return hold();
     expectedRaw=JSON.stringify(record(r,c,'terminal-refresh'));
     const write=await bridge.admitLocal(r,t,()=>storage.setItem(key(r),expectedRaw));
     if(write.kind!=='local-write-observed')return hold();
     const storedGate=await checkedCap(r,t);if(!storedGate||storedGate.pending||storedGate.gateRevision!==before.gateRevision)return hold();
    }
    // Fresh terminal status precedes fresh separately-issued primary list.
    // Unknown, pending/review, legacy and mismatched effects never retire.
    const list=await bridge.ordinary(r,t);
    if(list.kind!=='verified'||list.routeProjectionContract!=='suppression-v1'||list.requestedRange!==r.range||list.projection.routeCommandPending||list.projection.routeReviewRequired)return hold();
    const present=list.projection.trips.some(x=>x.id===j.tripId);
    if(c.state==='committed'&&present!==(c.kind==='restore'))return hold();
    const after=await checkedCap(r,t);
    if(!after||after.pending||after.gateRevision!==before.gateRevision)return hold();
    const againRaw=await storage.getItem(key(r));if(againRaw!==expectedRaw)return hold();
    // Serialized same-owner/same-record retirement; no durable authority
    // inferred from a failed remove or from a session changed during await.
    const removed=await bridge.admitLocal(r,t,()=>storage.removeItem(key(r)));
    if(removed.kind!=='local-write-observed')return removed.kind==='stale'?stale():hold();
    return result('terminal-reconciled');
   }catch{return hold();}
  });}
 });
}

export function createDurableRouteController(options){return makeDurableRouteController(options);}
// Deliberately fixture-only; the existing owner creates the synthetic
// bridge and queue and never exposes the owner lease to the UI.
export function attachFixtureRouteCommandController(options,{ownerLease,bridge,run}={}){
 if(options?.fixtureOnly!==true||typeof options?.fixturePost!=='function')throw Error('ROUTE_CONTROLLER_FIXTURE_ONLY_ONE_OWNER');
 return makeDurableRouteController(options,{ownerLease,bridge,run});
}
