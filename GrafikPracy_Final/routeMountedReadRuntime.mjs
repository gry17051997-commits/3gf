import {claimExclusiveRouteJournalOwner} from './routeCommandRecovery.mjs';
import {createRouteSessionBridge} from './routeSessionBridge.mjs';
import {PROJECTED_ROUTE_READ_ENABLED} from './routeReadTransport.mjs';
// Actual GET-only mounted owner. No fake mutation/controller import, POST,
// export or detail path in this slice. Storage markers are nonsensitive.
export const PROJECTION_SEEN_KEY='3gf-suppression-projection-seen-v1';
const instances=new WeakMap();
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const stale=()=>result('stale'),hold=code=>result('unavailable',{code});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const validAuth=a=>a?.verified===true&&Number.isSafeInteger(a.epoch)&&a.epoch>0&&uuid(a.actorId)&&['admin','employee','locator','guest'].includes(a.role);
const sameAuth=(a,b)=>validAuth(a)&&validAuth(b)&&a.epoch===b.epoch&&a.actorId===b.actorId&&a.role===b.role;
const key=r=>'3gf-route-command-v1:'+r.actorId+':'+r.vehicleId;
export function getMountedRouteReadRuntime({enabled=PROJECTED_ROUTE_READ_ENABLED,storage,apiBase,getToken,peekToken,fetchRead,clock}={}){
 if(!enabled)return Object.freeze({enabled:false});
 if(!storage||['getItem','setItem'].some(k=>typeof storage[k]!=='function')||[getToken,peekToken,fetchRead,clock].some(f=>typeof f!=='function'))throw Error('ROUTE_READ_RUNTIME_NOT_READY');
 const existing=instances.get(storage);
 if(existing){
  if(existing.apiBase!==apiBase||existing.getToken!==getToken||existing.peekToken!==peekToken||existing.fetchRead!==fetchRead||existing.clock!==clock)throw Error('ROUTE_READ_RUNTIME_OWNER_CONFLICT');
  return existing.runtime;
 }
 let liveOwner=null,active=null,last=null,sequence=0,tail=Promise.resolve(),seenInProcess=false;
 const readAuth=()=>{try{return liveOwner?.getAuthSnapshot()??null;}catch{return null;}};
 const getCurrent=()=>{try{return active&&active.owner===liveOwner&&sameAuth(active.auth,readAuth())&&peekToken()===active.request.token?active.request:null;}catch{return null;}};
 const bridge=createRouteSessionBridge({enabled:true,apiBase,getToken,getAuthSnapshot:readAuth,getCurrent,fetchImpl:(url,options)=>{
  if(options?.method!=='GET'||options.body!==undefined)throw Error('GET_ONLY');
  return fetchRead(url,options);
 },clock,readOwnJournalPresence:async r=>storage.getItem(key(r))});
 claimExclusiveRouteJournalOwner(storage);
 const reset=()=>{sequence++;active=null;last=null;};
 const run=fn=>{const job=tail.then(fn,fn);tail=job.catch(()=>{});return job;};
 const runtime=Object.freeze({
  enabled:true,
  attach(getAuthSnapshot){
   if(typeof getAuthSnapshot!=='function')throw Error('ROUTE_AUTH_REQUIRED');
   reset();const owner={getAuthSnapshot};liveOwner=owner;
   const belongs=(n,a)=>liveOwner===owner&&sequence===n&&sameAuth(a,readAuth());
   return Object.freeze({
    invalidate(){if(liveOwner===owner)reset();},
    close(){if(liveOwner===owner){reset();liveOwner=null;}},
    current(evidence){return liveOwner===owner&&evidence===last?.result&&!!getCurrent()&&bridge.isCurrent(active.request,last.ticket);},
    read(vehicleId,range){
     if(liveOwner!==owner)return Promise.resolve(stale());
     reset();const n=sequence,observed=readAuth(),auth=validAuth(observed)?Object.freeze({verified:true,epoch:observed.epoch,actorId:observed.actorId,role:observed.role}):null;
     if(!validAuth(auth)||!uuid(vehicleId)||!['recent','older'].includes(range))return Promise.resolve(hold('SESSION_UNVERIFIED'));
     return run(async()=>{
      try{
       if(!belongs(n,auth))return stale();const token=await getToken();
       if(!belongs(n,auth)||typeof token!=='string'||!token||peekToken()!==token)return stale();
       const request=Object.freeze({actorId:auth.actorId,role:auth.role,authEpoch:auth.epoch,vehicleId,range,token,sequence:n,tripId:null,matched:false});
       active={owner,auth,request};
       const marker=await storage.getItem(PROJECTION_SEEN_KEY);
       if(marker!==null&&marker!=='1')return hold('PROJECTION_MARKER_UNKNOWN');
       if(marker==='1')seenInProcess=true;
       if(!getCurrent())return stale();
       const bound=await bridge.bind(request);
       if(bound.kind!=='session-bound')return hold('SESSION_UNVERIFIED');
       const t=bound.ticket,verified=await bridge.ordinary(request,t);
       if(verified.kind!=='verified')return verified.kind==='stale'?stale():hold(verified.code==='PROJECTION_CONTRACT_REGRESSED'?'PROJECTION_CONTRACT_REGRESSED':'PROJECTION_UNVERIFIED');
       if(verified.routeProjectionContract==='legacy-v1'&&seenInProcess)return hold('PROJECTION_CONTRACT_REGRESSED');
       if(verified.routeProjectionContract==='suppression-v1'){
        seenInProcess=true;
        if(marker!=='1'){
         const saved=await bridge.admitLocal(request,t,()=>storage.setItem(PROJECTION_SEEN_KEY,'1'));
         if(saved.kind!=='local-write-observed')return hold('PROJECTION_MARKER_UNVERIFIED');
        }
       }
       // Never infer admin/no-pending eligibility from ordinary flags alone.
       // This read-only slice displays verified rows even if mutation state
       // is pending/review/unknown, and exposes no mutation/export authority.
       let commandState=verified.projection.routeReviewRequired?'review':verified.projection.routeCommandPending?'pending':'unknown';
       const journal=await storage.getItem(key(request));
       if(journal!==null&&commandState==='unknown')commandState='recovery-required';
       if(verified.routeProjectionContract==='suppression-v1'&&auth.role==='admin'){
        const cap=await bridge.capability(request,t);
        if(cap.kind==='capability-verified'&&cap.pending)commandState=commandState==='review'?'review':'pending';
       }
       const afterToken=await getToken();
       if(afterToken!==token||!belongs(n,auth)||!getCurrent()||!bridge.isCurrent(request,t))return stale();
       const out=result('verified',{projection:verified.projection,routeProjectionContract:verified.routeProjectionContract,commandState});
       last={result:out,ticket:t};return out;
      }catch{return belongs(n,auth)?hold('ROUTE_READ_UNAVAILABLE'):stale();}
     });
    }
   });
  }
 });
 instances.set(storage,{apiBase,getToken,peekToken,fetchRead,clock,runtime});return runtime;
}
