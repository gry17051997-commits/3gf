import {validReadContext,sameReadContext} from './projectedRouteHistory.mjs';
// Internal, unmounted GET recovery and minimal journal. No POST, replay,
// deletion, or UI integration. Server capability must be reviewed separately.
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const range=v=>v==='recent'||v==='older';
const stages=['uncertain','terminal-refresh'];
const keys=['actorId','vehicleId','commandId','tripId','stage'];
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const stale=()=>result('stale');
const hold=()=>result('reconcile-required');
const snapshot=v=>Array.isArray(v)?Object.freeze(v.map(snapshot)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,snapshot(x)]))):v;
const validScope=r=>validReadContext(r)&&r.tripId===null&&!r.matched;
const capture=r=>Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched'].map(k=>[k,r[k]])));
const record=(r,id,t,stage)=>Object.freeze({actorId:r.actorId,vehicleId:r.vehicleId,commandId:id,tripId:t,stage});
function validRecord(v,r){
 return exact(v,keys)&&v.actorId===r.actorId&&v.vehicleId===r.vehicleId&&uuid(v.commandId)&&trip(v.tripId)&&stages.includes(v.stage);
}
const keyFor=r=>'3gf-route-command-v1:'+r.actorId+':'+r.vehicleId;
const parseRecord=(raw,r)=>{
 if(raw===null)return null;
 try{const p=JSON.parse(raw);return validRecord(p,r)?snapshot(p):undefined;}catch{return undefined;}
};
const terminalErrors=new Set(['ROUTE_COMMAND_CANCELLED','ROUTE_SELECTION_STALE','ROUTE_SUPPRESSION_NOT_FOUND','ROUTE_REVISION_CONFLICT','ROUTE_ALREADY_SUPPRESSED','ROUTE_SUPPRESSION_LIMIT']);
function validCommand(c,r,id){
 const terminal=c?.state!=='pending';
 const fields=['id','state','kind','vehicleId','tripId','range',...(c?.kind==='restore'?['expectedRevision']:[]),...(terminal?['outcome']:[])];
 if(!exact(c,fields)||!uuid(c.id)||c.vehicleId!==r.vehicleId||id!==undefined&&c.id!==id||!trip(c.tripId)||
  !['pending','committed','rejected','cancelled'].includes(c.state)||!range(c.range)||
  !(c.kind==='hide'||c.kind==='restore'&&c.expectedRevision==='1'))return false;
 if(!terminal)return true;
 const o=c.outcome;
 if(c.state==='committed')return exact(o,c.kind==='hide'?['ok','id','vehicleId','tripId','revision','restored']:['ok','vehicleId','tripId','revision','restored'])&&
  o.ok===true&&o.vehicleId===r.vehicleId&&o.tripId===c.tripId&&(c.kind==='hide'?o.id===c.id&&o.revision==='1'&&o.restored===false:o.revision==='2'&&o.restored===true);
 return exact(o,['error'])&&terminalErrors.has(o.error)&&(c.state==='cancelled')===(o.error==='ROUTE_COMMAND_CANCELLED');
}
// Strict response helper for the isolated fake mutation adapter.
export function readVerifiedCommandStatus(response,scope,commandId=null){
 const b=response?.body;
 if(!validScope(scope)||response?.status!==200)return null;
 if(commandId!==null)return uuid(commandId)&&exact(b,['command'])&&validCommand(b.command,scope,commandId)?snapshot(b.command):null;
 if(!exact(b,['pending','command'])||typeof b.pending!=='boolean'||b.command!==null&&(!b.pending||!validCommand(b.command,scope)||b.command.state!=='pending'))return null;
 return snapshot(b);
}
export function readOwnCommandReceipt(response,scope,{commandId,tripId,kind,range:expectedRange}){
 const body=response?.body;
 if(!validScope(scope)||!uuid(commandId)||!trip(tripId)||!range(expectedRange)||!['hide','restore'].includes(kind)||response?.status!==200||!exact(body,['command'])||!validCommand(body.command,scope,commandId)||
  body.command.tripId!==tripId||body.command.kind!==kind||body.command.range!==expectedRange)return null;
 return snapshot(body.command);
}
// Management handles are accepted only in the ephemeral response, never in the
// journal or recovery status. A new session/key rotation can recover by status.
const handle=/^v1\.([0-9]{13})\.[0-9a-f]{64}$/;
function validManagement(b,now){
 return exact(b,['items'])&&Array.isArray(b.items)&&b.items.length<=16&&Number.isSafeInteger(now)&&
  b.items.every(i=>{if(!exact(i,['tripId','handle','expiresAt'])||!trip(i.tripId)||typeof i.handle!=='string')return false;
    const m=i.handle.match(handle);if(!m)return false;const expiry=Number(m[1]);
    return expiry>now&&i.expiresAt===new Date(expiry).toISOString();})&&
  new Set(b.items.map(i=>i.tripId)).size===b.items.length&&new Set(b.items.map(i=>i.handle)).size===b.items.length;
}
// All instances using the same storage object serialize per actor/vehicle.
// Future runtime must ensure a single storage owner; this is not cross-process CAS.
const queues=new WeakMap(),journalOwners=new WeakMap();
// Every journal seam using one storage identity must agree on ownership.
// Legacy recovery instances share their serialized queue; the controller
// instead exclusively owns this identity until process restart. No direct
// storage writes/aliases/cross-process CAS are supported.
export function claimExclusiveRouteJournalOwner(storage){
 if(!storage||journalOwners.has(storage))throw Error('ROUTE_JOURNAL_OWNER_CONFLICT');
 const lease=Object.freeze({});journalOwners.set(storage,{kind:'exclusive-controller',lease});return lease;
}
export function isExclusiveRouteJournalOwner(storage,lease){const owner=journalOwners.get(storage);return owner?.kind==='exclusive-controller'&&owner.lease===lease;}
function claimLegacyRouteJournalOwner(storage){
 if(journalOwners.get(storage)?.kind==='exclusive-controller')throw Error('ROUTE_JOURNAL_OWNER_CONFLICT');
 journalOwners.set(storage,{kind:'legacy-recovery'});
}
function serial(storage,key,work){
 let map=queues.get(storage);if(!map){map=new Map();queues.set(storage,map);}
 const previous=map.get(key)||Promise.resolve();
 const next=previous.catch(()=>{}).then(work);
 const tail=next.catch(()=>{});map.set(key,tail);
 return next.finally(()=>{if(map.get(key)===tail)map.delete(key);});
}
export function createRouteCommandRecovery({storage,getCurrent,getToken,requestJson,clock=Date.now}={}){
 if(!storage||typeof storage.getItem!=='function'||typeof storage.setItem!=='function'||
  [getCurrent,getToken,requestJson,clock].some(f=>typeof f!=='function'))throw Error('ROUTE_RECOVERY_NOT_READY');
 claimLegacyRouteJournalOwner(storage);
 const current=r=>{try{return sameReadContext(r,getCurrent());}catch{return false;}};
 const guard=async r=>{try{if(!current(r))return false;const token=await getToken();return current(r)&&token===r.token;}catch{return false;}};
 const validate=r=>validScope(r)?capture(r):null;
 const dispatch=async(r,path)=>{
  try{
   if(!await guard(r)||!current(r))return {stale:true};
   const response=snapshot(await requestJson({path,method:'GET',headers:{Authorization:'Bearer '+r.token,Accept:'application/json','Cache-Control':'no-cache'}}));
   if(!await guard(r)||!current(r))return {stale:true};
   return {response};
  }catch{return await guard(r)?{failed:true}:{stale:true};}
 };
 const read=async r=>{
  if(!await guard(r)||!current(r))return {stale:true};
  try{const raw=await storage.getItem(keyFor(r));if(!await guard(r)||!current(r))return {stale:true};
   const journal=parseRecord(raw,r);return journal===undefined?{failed:true}:{journal};
  }catch{return await guard(r)?{failed:true}:{stale:true};}
 };
 const write=async(r,j)=>{
  if(!validRecord(j,r))return hold();
  if(!await guard(r)||!current(r))return stale();
  try{await storage.setItem(keyFor(r),JSON.stringify(j));if(!await guard(r)||!current(r))return stale();
   return result('journal-held',{journal:j});
  }catch{return await guard(r)?hold():stale();}
 };
 const run=(r,work)=>{
  const c=validate(r);if(!c)return Promise.resolve(hold());
  return serial(storage,keyFor(c),()=>work(c));
 };
 return Object.freeze({
  // Only for a future confirmed action: store the exact intended command ID
  // before dispatch. This module NEVER dispatches a mutation.
  recordIntent:(request,commandId,tripId)=>run(request,async r=>{
   if(!uuid(commandId)||!trip(tripId))return hold();
   const v=await read(r);if(v.stale||!current(r))return stale();if(v.failed)return hold();
   if(v.journal)return v.journal.commandId===commandId&&v.journal.tripId===tripId?result('journal-held',{journal:v.journal,created:false}):hold();
   const w=await write(r,record(r,commandId,tripId,'uncertain'));
   if(!current(r))return stale();return w.kind==='journal-held'?result('journal-held',{journal:w.journal,created:true}):w;
  }),
  recover:request=>run(request,async r=>{
   const v=await read(r);if(v.stale||!current(r))return stale();if(v.failed)return hold();
   const j=v.journal,base='/gps/'+r.vehicleId+'/route-commands';
   const got=await dispatch(r,base+(j?'/'+j.commandId:'/pending'));
   if(got.stale||!current(r))return stale();if(got.failed||got.response?.status!==200)return hold();
   const b=got.response.body;
   if(j){
    if(!exact(b,['command'])||!validCommand(b.command,r,j.commandId)||b.command.tripId!==j.tripId)return hold();
    if(b.command.state==='pending')return j.stage==='uncertain'?result('own-pending',{journal:j,command:b.command}):hold();
    const next=record(r,j.commandId,j.tripId,'terminal-refresh');
    if(j.stage!=='terminal-refresh'){const w=await write(r,next);if(!current(r))return stale();if(w.kind!=='journal-held')return w;}
    // No local removal or empty inference; authoritative list reconciliation
    // and explicit journal retirement are intentionally not implemented.
    return result('terminal-refresh-required',{journal:next,command:b.command});
   }
   if(!exact(b,['pending','command'])||typeof b.pending!=='boolean')return hold();
   if(b.command===null)return b.pending?result('foreign-neutral-pending'):result('no-pending-observed');
   if(!b.pending||!validCommand(b.command,r)||b.command.state!=='pending')return hold();
   const next=record(r,b.command.id,b.command.tripId,'uncertain'),w=await write(r,next);
   if(!current(r))return stale();return w.kind==='journal-held'?result('own-pending',{journal:next,command:b.command}):w;
  }),
  management:request=>run(request,async r=>{
   const v=await read(r);if(v.stale||!current(r))return stale();if(v.failed||v.journal)return hold();
   const got=await dispatch(r,'/gps/'+r.vehicleId+'/route-commands/management?range='+r.range);
   if(got.stale||!current(r))return stale();if(got.failed||got.response?.status!==200)return hold();
   try{if(!validManagement(got.response.body,clock()))return hold();}catch{return hold();}
   if(!current(r))return stale();
   return result('management-observed',{items:got.response.body.items});
  })
 });
}
