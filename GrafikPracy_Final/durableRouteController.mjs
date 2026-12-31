import {claimExclusiveRouteJournalOwner} from './routeCommandRecovery.mjs';
import {createRouteSessionBridge} from './routeSessionBridge.mjs';
import {validReadContext} from './projectedRouteHistory.mjs';
import {PROJECTED_ROUTE_READ_ENABLED} from './routeReadTransport.mjs';
// Unmounted, injected GET-only controller. One storage identity/owner within
// this JS process. No cross-process CAS, runtime adapter, mutation or replay.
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
 try{const j=JSON.parse(raw);return exact(j,['actorId','vehicleId','commandId','tripId','stage'])&&j.actorId===r.actorId&&j.vehicleId===r.vehicleId&&uuid(j.commandId)&&trip(j.tripId)&&['uncertain','terminal-refresh'].includes(j.stage)?Object.freeze(j):undefined;}catch{return undefined;}
}
export function createDurableRouteController({fixtureOnly=false,enabled=PROJECTED_ROUTE_READ_ENABLED,storage,...dependencies}={}){
 if(fixtureOnly!==true||!storage||['getItem','setItem','removeItem'].some(k=>typeof storage[k]!=='function'))throw Error('ROUTE_CONTROLLER_FIXTURE_ONLY_ONE_OWNER');
 const bridge=createRouteSessionBridge({...dependencies,enabled,readOwnJournalPresence:async r=>{
  const raw=await storage.getItem(key(r));return raw===null?null:parse(raw,r)||'unknown';
 }});
 claimExclusiveRouteJournalOwner(storage);
 // Serialize all controller operations, including across actor/vehicle scopes
 // and before new binding. No concurrent stale journal write/removal.
 let tail=Promise.resolve();
 const run=fn=>{const job=tail.then(fn,fn);tail=job.catch(()=>{});return job;};
 const checkedCap=async(r,t)=>{const c=await bridge.capability(r,t);return c.kind==='capability-verified'&&bridge.isCurrent(r,t)?c:null;};
 return Object.freeze({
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
     const final=await checkedCap(r,t);return final?.gateRevision===again.gateRevision?result('own-pending',{command:receipt.command}):hold();
    }
    const c=receipt;
    if(c.tripId!==j.tripId||c.range!==r.range)return hold();
    if(c.state==='pending'){
     if(j.stage!=='uncertain'||!before.pending)return hold();
     const again=await checkedCap(r,t);
     return again?.gateRevision===before.gateRevision?result('own-pending',{command:c}):hold();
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
