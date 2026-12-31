import {claimExclusiveRouteJournalOwner} from './routeCommandRecovery.mjs';
import {createRouteSessionBridge} from './routeSessionBridge.mjs';
import {attachFixtureRouteCommandController} from './durableRouteController.mjs';
import {createExpectedTokenRouteCommandPort} from './routeCommandPostPort.mjs';
import {PROJECTED_ROUTE_READ_ENABLED} from './routeReadTransport.mjs';
// Actual default GET-only mounted owner. The optional command attachment
// is explicitly synthetic, reserved fixture origin only, same bridge/queue/
// owner lease. No real command transport or physical clear. Storage markers
// are nonsensitive.
export const PROJECTION_SEEN_KEY='3gf-suppression-projection-seen-v1';
const STICKY='1',UNRESOLVED='pending-v1';
const instances=new WeakMap();
const result=(kind,extra={})=>Object.freeze({kind,...extra,actionsEnabled:false});
const stale=()=>result('stale'),hold=code=>result('unavailable',{code});
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n;
const clockAge=(a,b)=>a&&b&&Number.isFinite(a.wall)&&Number.isFinite(a.mono)&&Number.isFinite(b.wall)&&Number.isFinite(b.mono)&&b.wall>=a.wall&&b.mono>=a.mono?Math.max(b.wall-a.wall,b.mono-a.mono):Infinity;
const sameProjection=(a,b)=>{
 if(a===b)return true;
 if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
 if(Array.isArray(a))return a.length===b.length&&a.every((x,i)=>sameProjection(x,b[i]));
 const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&sameProjection(a[k],b[k]));
};
const neutral=p=>p?.routeCommandPending===false&&p?.routeReviewRequired===false;
const validAuth=a=>a?.verified===true&&Number.isSafeInteger(a.epoch)&&a.epoch>0&&uuid(a.actorId)&&['admin','employee','locator','guest'].includes(a.role);
const sameAuth=(a,b)=>validAuth(a)&&validAuth(b)&&a.epoch===b.epoch&&a.actorId===b.actorId&&a.role===b.role;
const key=r=>'3gf-route-command-v1:'+r.actorId+':'+r.vehicleId;
export function getMountedRouteReadRuntime({enabled=PROJECTED_ROUTE_READ_ENABLED,storage,apiBase,getToken,peekToken,getTokenGeneration,fetchRead,clock,commandFixtureOnly=false,commandFixtureFetch=null}={}){
 if(!enabled)return Object.freeze({enabled:false});
 if(typeof commandFixtureOnly!=='boolean'||commandFixtureFetch!==null&&(commandFixtureOnly!==true||typeof commandFixtureFetch!=='function'||typeof storage?.removeItem!=='function')||!storage||['getItem','setItem'].some(k=>typeof storage[k]!=='function')||[getToken,peekToken,getTokenGeneration,fetchRead,clock].some(f=>typeof f!=='function'))throw Error('ROUTE_READ_RUNTIME_NOT_READY');
 const existing=instances.get(storage);
 if(existing){
  if(existing.apiBase!==apiBase||existing.getToken!==getToken||existing.peekToken!==peekToken||existing.getTokenGeneration!==getTokenGeneration||existing.fetchRead!==fetchRead||existing.clock!==clock||existing.commandFixtureOnly!==commandFixtureOnly||existing.commandFixtureFetch!==commandFixtureFetch)throw Error('ROUTE_READ_RUNTIME_OWNER_CONFLICT');
  return existing.runtime;
 }
 let liveOwner=null,active=null,last=null,sequence=0,tail=Promise.resolve(),seenInProcess=false;
 const readAuth=()=>{try{return liveOwner?.getAuthSnapshot()??null;}catch{return null;}};
 const getCurrent=()=>{try{return active&&active.owner===liveOwner&&sameAuth(active.auth,readAuth())&&peekToken()===active.request.token&&getTokenGeneration()===active.tokenEpoch&&(!active.detail||active.detail.witnessCurrent())&&(!active.command||active.command.witnessCurrent())?active.request:null;}catch{return null;}};
 const fixturePost=commandFixtureFetch===null?null:createExpectedTokenRouteCommandPort({enabled:true,fixtureOnly:true,apiBase,fetchImpl:commandFixtureFetch,getCurrent,getAuthSnapshot:readAuth,peekToken,getTokenGeneration,clock});
 const bridge=createRouteSessionBridge({enabled:true,apiBase,getToken,getAuthSnapshot:readAuth,getCurrent,fixtureOnly:commandFixtureOnly,fixturePost,fetchImpl:(url,options)=>{
  if(options?.method!=='GET'||options.body!==undefined)throw Error('GET_ONLY');
  return fetchRead(url,options);
 },clock,readOwnJournalPresence:async r=>storage.getItem(key(r))});
 const ownerLease=claimExclusiveRouteJournalOwner(storage);
 const reset=()=>{sequence++;active=null;last=null;};
 const run=fn=>{const job=tail.then(fn,fn);tail=job.catch(()=>{});return job;};
 const commands=fixturePost?attachFixtureRouteCommandController({fixtureOnly:true,enabled:true,storage,fixturePost,getCurrent,getToken,getAuthSnapshot:readAuth,clock},{ownerLease,bridge,run}):null;
 const witnessFrom=budget=>{
  if(!budget)return null;
  let dead=false,observed=budget;
  return ()=>{
   if(dead)return false;
   try{const c=clock();if(clockAge(observed,c)===Infinity||clockAge(budget,c)>=budget.remaining){dead=true;return false;}
    observed=Object.freeze({wall:c.wall,mono:c.mono});return true;
   }catch{dead=true;return false;}
  };
 };
 const runtime=Object.freeze({
  enabled:true,
  attach(getAuthSnapshot){
   if(typeof getAuthSnapshot!=='function')throw Error('ROUTE_AUTH_REQUIRED');
   reset();const owner={getAuthSnapshot};liveOwner=owner;
   const belongs=(n,a)=>liveOwner===owner&&sequence===n&&sameAuth(a,readAuth());
   const currentEvidence=evidence=>liveOwner===owner&&evidence===last?.result&&!!getCurrent()&&bridge.isCurrent(active.request,last.ticket);
   const requestRead=(vehicleId,range,detail=null)=>{
     if(liveOwner!==owner)return Promise.resolve(stale());
     reset();const n=sequence,observed=readAuth(),auth=validAuth(observed)?Object.freeze({verified:true,epoch:observed.epoch,actorId:observed.actorId,role:observed.role}):null;
     if(!validAuth(auth)||!uuid(vehicleId)||!['recent','older'].includes(range))return Promise.resolve(hold('SESSION_UNVERIFIED'));
     return run(async()=>{
      try{
       if(!belongs(n,auth)||detail&&!detail.witnessCurrent())return stale();const token=await getToken();
       if(!belongs(n,auth)||typeof token!=='string'||!token||peekToken()!==token)return stale();
       const tokenEpoch=getTokenGeneration();if(!Number.isSafeInteger(tokenEpoch)||tokenEpoch<0||detail&&(detail.tokenEpoch!==tokenEpoch||detail.token!==token||!sameAuth(detail.auth,auth)||!detail.witnessCurrent()))return stale();
       const request=Object.freeze({actorId:auth.actorId,role:auth.role,authEpoch:auth.epoch,vehicleId,range,token,sequence:n,tripId:detail?.tripId??null,matched:!!detail});
       active={owner,auth,request,tokenEpoch,detail,command:null};
       const marker=await storage.getItem(PROJECTION_SEEN_KEY);
       if(marker!==null&&![STICKY,UNRESOLVED].includes(marker))return hold('PROJECTION_MARKER_UNKNOWN');
       if(detail&&marker!==STICKY)return hold('PROJECTION_MARKER_UNVERIFIED');
       if(marker===STICKY)seenInProcess=true;
       if(!getCurrent())return stale();
       // Persist uncertainty BEFORE any eligible network read, including /me.
       // If process dies or sticky write fails after seeing suppression, next
       // process must not accept legacy based on the old empty marker.
       if(marker===null){
        if(seenInProcess)return hold('PROJECTION_MARKER_UNVERIFIED');
        const beforeToken=await getToken();
        if(beforeToken!==token||!getCurrent()||!belongs(n,auth))return stale();
        try{await storage.setItem(PROJECTION_SEEN_KEY,UNRESOLVED);
         if(await storage.getItem(PROJECTION_SEEN_KEY)!==UNRESOLVED)return hold('PROJECTION_MARKER_UNVERIFIED');
        }catch{return hold('PROJECTION_MARKER_UNVERIFIED');}
        const afterWrite=await getToken();
        if(afterWrite!==token||!getCurrent()||!belongs(n,auth))return stale();
       }
       if(detail&&(await storage.getItem(key(request))!==null||!getCurrent()))return hold('ROUTE_RECONCILE_REQUIRED');
       const bound=await bridge.bind(request);
       if(bound.kind!=='session-bound')return hold('SESSION_UNVERIFIED');
       const t=bound.ticket,verified=await bridge.ordinary(request,t);
       if(detail&&verified.kind==='hidden')return getCurrent()&&bridge.isCurrent(request,t)?result('hidden'):stale();
       if(verified.kind!=='verified')return verified.kind==='stale'?stale():hold(verified.code==='PROJECTION_CONTRACT_REGRESSED'?'PROJECTION_CONTRACT_REGRESSED':'PROJECTION_UNVERIFIED');
       // The disabled projected branch requires the suppression contract.
       // Never clear unresolved history through a legacy response, even
       // from this request. The default legacy UI is a separate unchanged path.
       if(verified.routeProjectionContract==='legacy-v1')return hold('PROJECTION_CONTRACT_REGRESSED');
       {
        seenInProcess=true;
        if(marker!==STICKY){
         if(await storage.getItem(PROJECTION_SEEN_KEY)!==UNRESOLVED)return hold('PROJECTION_MARKER_UNVERIFIED');
         const saved=await bridge.admitLocal(request,t,()=>storage.setItem(PROJECTION_SEEN_KEY,STICKY));
         if(saved.kind!=='local-write-observed'||await storage.getItem(PROJECTION_SEEN_KEY)!==STICKY)return hold('PROJECTION_MARKER_UNVERIFIED');
        }
       }
       // Never infer admin/no-pending eligibility from ordinary flags alone.
       // This read-only slice displays verified rows even if mutation state
       // is pending/review/unknown, and exposes no mutation/export authority.
       let commandState=verified.projection.routeReviewRequired?'review':verified.projection.routeCommandPending?'pending':'unknown';
       const journal=await storage.getItem(key(request));
       if(journal!==null&&commandState==='unknown')commandState='recovery-required';
       let exportCandidate=false,commandCap=null;
       if(!detail&&auth.role==='admin'){
        const cap=await bridge.capability(request,t);
        if(cap.kind==='capability-verified')commandCap=cap;
        if(cap.kind==='capability-verified'&&cap.pending)commandState=commandState==='review'?'review':'pending';
        exportCandidate=neutral(verified.projection)&&journal===null&&cap.kind==='capability-verified'&&cap.pending===false;
       }else if(!detail&&neutral(verified.projection)&&journal===null){
        const decision=await bridge.authorizeNeutralRead(request,t,verified);
        exportCandidate=decision.kind==='neutral-read-authorized';
       }
       const finalJournal=await storage.getItem(key(request)),localJournalClear=journal===null&&finalJournal===null;
       if(!localJournalClear){exportCandidate=false;if(commandState==='unknown')commandState='recovery-required';if(detail)return hold('ROUTE_RECONCILE_REQUIRED');}
       if(exportCandidate)commandState='neutral';
       const afterToken=await getToken();
       if(afterToken!==token||!belongs(n,auth)||!getCurrent()||!bridge.isCurrent(request,t))return stale();
       const out=result('verified',{view:detail?'detail':'list',projection:verified.projection,routeProjectionContract:verified.routeProjectionContract,requestedRange:request.range,commandState,exportCandidate,localJournalClear,commandCanMutate:!!commands&&!detail&&auth.role==='admin'&&commandCap?.canMutate===true&&commandCap.pending===false&&exportCandidate&&localJournalClear,commandCanRecover:!!commands&&!detail&&auth.role==='admin'&&commandCap?.canRecover===true&&(commandCap.pending||!localJournalClear),...(detail?{listWitness:detail.listWitness}:{})});
       last={result:out,ticket:t};return out;
      }catch{return belongs(n,auth)?hold('ROUTE_READ_UNAVAILABLE'):stale();}
     });
   };
   // Enter command scope synchronously: revoke the old list's export/detail
   // evidence and sequence before the serialized controller does any work.
   // Preserve the original remaining list proof and trusted token version;
   // no command may use a newly rotated same-string token.
   const enterCommand=(evidence)=>{
    if(!commands||!currentEvidence(evidence)||evidence.view!=='list'||active.request.role!=='admin')return null;
    const witnessCurrent=witnessFrom(bridge.bindingBudget(active.request,last.ticket));
    if(!witnessCurrent)return null;
    const prior=active,request=Object.freeze({...prior.request,sequence:++sequence});
    last=null;active={...prior,request,detail:null,command:Object.freeze({witnessCurrent})};
    return getCurrent()?request:null;
   };
   const commandRequest=()=>liveOwner===owner&&active?.command&&getCurrent()?active.request:null;
   return Object.freeze({
    invalidate(){if(liveOwner===owner)reset();},
    close(){if(liveOwner===owner){reset();liveOwner=null;}},
    current:currentEvidence,
    read:(vehicleId,range)=>requestRead(vehicleId,range),
    prepareSelection(evidence,input){
     if(!commands||!currentEvidence(evidence)||evidence.view!=='list'||evidence.commandCanMutate!==true||evidence.exportCandidate!==true||evidence.localJournalClear!==true||
       !['hide','restore'].includes(input?.kind)||input.kind==='hide'&&!evidence.projection.trips.some(row=>row.id===input.tripId&&row.completed===true&&row.activityStatus==='completed'))return Promise.resolve(result('reconcile-required'));
     const request=enterCommand(evidence);
     return request?commands.select(request,input):Promise.resolve(result('reconcile-required'));
    },
    recoverCommand(evidence){
     if(!currentEvidence(evidence)||evidence.commandCanRecover!==true)return Promise.resolve(result('reconcile-required'));
     const request=enterCommand(evidence);
     return request?commands.recover(request):Promise.resolve(result('reconcile-required'));
    },
    commandCurrent:()=>!!commandRequest(),
    confirmCommand(input){
     // Even a stale owner attempt reaches ticket consumption with a null
     // scope; it can never reconfirm a recognized stale selection.
     return commands?commands.confirm(commandRequest(),input):null;
    },
    mutateCommand(ticket){
     return commands?commands.mutate(commandRequest(),ticket):Promise.resolve(result('reconcile-required'));
    },
    verifyExport(evidence){
     if(!currentEvidence(evidence)||evidence.view!=='list'||evidence.exportCandidate!==true)return Promise.resolve(false);
     const origin=last,{request}=active,t=origin.ticket;
     const still=()=>last===origin&&currentEvidence(evidence);
     const deny=()=>{if(still())reset();return false;};
     return run(async()=>{
      try{
       if(!still())return false;
       if(await storage.getItem(PROJECTION_SEEN_KEY)!==STICKY||await storage.getItem(key(request))!==null||!still())return deny();
       let cap=null;
       if(request.role==='admin'){
        cap=await bridge.capability(request,t);
        if(!still()||cap.kind!=='capability-verified'||cap.pending!==false)return deny();
       }
       // Never export a newly fetched unseen list. Reissue current scoped
       // primary projection and compare the entire immutable DTO including
       // flags and exact order; any difference invalidates the old evidence.
       const verified=await bridge.ordinary(request,t);
       if(!still()||verified.kind!=='verified'||verified.routeProjectionContract!=='suppression-v1'||verified.requestedRange!==request.range||
         !neutral(verified.projection)||!sameProjection(verified.projection,evidence.projection))return deny();
       if(request.role==='admin'){
        if(await storage.getItem(key(request))!==null||!still())return deny();
        const after=await bridge.capability(request,t);
        if(!still()||after.kind!=='capability-verified'||after.pending!==false||after.mode!==cap.mode||after.gateRevision!==cap.gateRevision)return deny();
       }else{
        const decision=await bridge.authorizeNeutralRead(request,t,verified);
        if(!still()||decision.kind!=='neutral-read-authorized')return deny();
       }
       if(await storage.getItem(key(request))!==null||!still())return deny();
       const token=await getToken();
       return token===request.token&&still()||deny();
      }catch{return deny();}
     });
    },
    detail(evidence,tripId){
     // The actual detail endpoint has no range field/query. Bind it to a
     // currently branded, verified selected-range list membership instead.
     if(!currentEvidence(evidence)||evidence.view!=='list'||evidence.localJournalClear!==true||!trip(tripId))return Promise.resolve(stale());
     const row=evidence.projection.trips.find(row=>row.id===tripId);if(!row)return Promise.resolve(stale());
     const listWitness=Object.freeze({id:row.id,vehicleId:row.vehicleId,completed:row.completed,activityStatus:row.activityStatus});
     const {request,tokenEpoch,auth}=active,witnessCurrent=witnessFrom(bridge.bindingBudget(request,last.ticket));
     if(!witnessCurrent)return Promise.resolve(stale());
     const detail=Object.freeze({tripId,token:request.token,tokenEpoch,auth,witnessCurrent,listWitness});
     return requestRead(request.vehicleId,request.range,detail);
    }
   });
  }
 });
 instances.set(storage,{apiBase,getToken,peekToken,getTokenGeneration,fetchRead,clock,commandFixtureOnly,commandFixtureFetch,runtime});return runtime;
}
