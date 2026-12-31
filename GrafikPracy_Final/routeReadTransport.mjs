import {validReadContext,sameReadContext,readProjectedResponse} from './projectedRouteHistory.mjs';
// Default false; no runtime fetch or provisional admin capability from this slice.
// Explicit enable is used only by injected synthetic tests until reviewed rollout.
export const PROJECTED_ROUTE_READ_ENABLED=false;
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const error=code=>Object.freeze({kind:'error',code,actionsEnabled:false});
const stale=()=>Object.freeze({kind:'stale',actionsEnabled:false});
const baseKeys=['vehicleId','registration','name','routeCommandPending','routeReviewRequired'];
const freeze=v=>Array.isArray(v)?Object.freeze(v.map(freeze)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,freeze(x)]))):v;
const validEpoch=r=>validReadContext(r)&&Number.isSafeInteger(r.authEpoch)&&r.authEpoch>0&&['admin','employee','locator','guest'].includes(r.role);
const sameEpoch=(a,b)=>validEpoch(a)&&validEpoch(b)&&a.authEpoch===b.authEpoch&&a.role===b.role&&sameReadContext(a,b);
function validBase(s){
 try{const u=new URL(s);return ['https:','http:'].includes(u.protocol)&&u.pathname==='/api'&&!u.username&&!u.password&&!u.search&&!u.hash&&!!u.hostname&&u.href===s;}catch{return false;}
}
// Proposed additive ordinary read contract, not inferred from old DTO. The
// server is not yet reviewed/deployed with these fields; no public call here.
export function readVersionedRouteProjection(response,request,current){
 if(!sameEpoch(request,current))return stale();
 if(response?.status!==200)return readProjectedResponse(response,request,current);
 const b=response.body,detail=request.tripId!==null;
 const fields=[...baseKeys,'routeProjectionContract',...(detail?['trip',...(request.matched?['matched','matchedSegments']:[])]:['range','trips','warehouseStops'])];
 if(!exact(b,fields)||!['legacy-v1','suppression-v1'].includes(b.routeProjectionContract)||
  !detail&&b.range!==request.range||b.routeProjectionContract==='legacy-v1'&&(b.routeCommandPending!==false||b.routeReviewRequired!==false)||
  typeof response.cacheControl!=='string'||!/(?:^|,)\s*no-store\s*(?:,|$)/i.test(response.cacheControl))return error('UNVERIFIED_PROJECTION_CONTRACT');
 const {routeProjectionContract,range,...body}=b;
 const verified=readProjectedResponse({...response,body},request,current);
 return verified.kind==='verified'?Object.freeze({...verified,routeProjectionContract,requestedRange:request.range}):verified;
}
export function createExpectedTokenRouteRead({enabled=PROJECTED_ROUTE_READ_ENABLED,apiBase,getToken,getAuthSnapshot,getCurrent,fetchImpl,timeoutMs=15000}={}){
 if(typeof enabled!=='boolean'||!validBase(apiBase)||[getToken,getAuthSnapshot,getCurrent,fetchImpl].some(f=>typeof f!=='function')||
  !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000)throw Error('ROUTE_READ_NOT_READY');
 return async request=>{
  if(enabled!==true)return error('ROUTE_READ_DISABLED');
  if(!validEpoch(request))return error('ROUTE_READ_CONTEXT_INVALID');
  // Raw token kept only in the captured ephemeral scope, never returned/logged.
  const captured=Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched','authEpoch','role'].map(k=>[k,request[k]])));
  let expired=false,timer;
  const controller=new AbortController();
  const current=()=>{try{const auth=getAuthSnapshot();return auth?.verified===true&&auth.epoch===captured.authEpoch&&auth.actorId===captured.actorId&&auth.role===captured.role&&sameEpoch(captured,getCurrent());}catch{return false;}};
  const guard=async()=>{try{if(expired||!current())return false;const token=await getToken();return !expired&&current()&&token===captured.token;}catch{return false;}};
  const operation=async()=>{
   try{
    if(!await guard()||expired||!current())return stale();
    const path='/gps/'+captured.vehicleId+'/trips'+(captured.tripId===null?'?range='+captured.range:'/'+captured.tripId+(captured.matched?'?matched=1':''));
    const res=await fetchImpl(apiBase+path,{method:'GET',headers:{Authorization:'Bearer '+captured.token,Accept:'application/json','Cache-Control':'no-cache'},signal:controller.signal});
    if(expired||!current())return stale();
    let body;
    try{body=freeze(await res.json());}catch{return await guard()&&current()?error('ROUTE_READ_INVALID_JSON'):stale();}
    if(!await guard()||expired||!current())return stale();
    return readVersionedRouteProjection({status:res.status,body,cacheControl:res.headers?.get?.('cache-control')},captured,getCurrent());
   }catch{return await guard()&&current()?error('ROUTE_READ_FAILED'):stale();}
  };
  try{
   const timeout=new Promise(resolve=>{timer=setTimeout(()=>{expired=true;controller.abort();resolve(stale());},timeoutMs);});
   return await Promise.race([operation(),timeout]);
  }finally{if(timer!==undefined)clearTimeout(timer);}
 };
}
