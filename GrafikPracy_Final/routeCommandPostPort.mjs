import {validReadContext,sameReadContext} from './projectedRouteHistory.mjs';
// Unmounted exact opaque command HTTP port. Explicit activation only;
// never supplies a default fetch or accepts a generic endpoint. The owning
// controller must first durably admit an explicit one-use command.
export const PROJECTED_ROUTE_MUTATION_ENABLED=false;
const CENTRAL_API_BASE='https://grafik-pracy-api-fra.onrender.com/api';
const FIXTURE_API_BASE='https://fixture.invalid/api';
const uuid='[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const pathPattern=new RegExp('^/gps/('+uuid+')/route-commands/('+uuid+')/(reserve|execute|cancel)$');
const trip=v=>typeof v==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(v)&&BigInt(v.slice(5))<=9223372036854775807n&&v==='trip-'+BigInt(v.slice(5)).toString();
const exact=(v,k)=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const scope=r=>validReadContext(r)&&r.role==='admin'&&Number.isSafeInteger(r.authEpoch)&&r.authEpoch>0&&r.tripId===null&&!r.matched;
const same=(a,b)=>scope(a)&&scope(b)&&a.authEpoch===b.authEpoch&&a.role===b.role&&sameReadContext(a,b);
const capture=r=>Object.freeze(Object.fromEntries(['actorId','vehicleId','range','token','sequence','tripId','matched','authEpoch','role'].map(k=>[k,r[k]])));
const confirmations={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'};
const validClock=c=>Number.isSafeInteger(c?.wall)&&Number.isFinite(c?.mono);
const elapsed=(a,b)=>validClock(a)&&validClock(b)&&b.wall>=a.wall&&b.mono>=a.mono?Math.max(b.wall-a.wall,b.mono-a.mono):Infinity;
const freeze=v=>Array.isArray(v)?Object.freeze(v.map(freeze)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,freeze(x)]))):v;
function validBase(s,fixtureOnly){
 try{const u=new URL(s);return u.protocol==='https:'&&u.pathname==='/api'&&!u.username&&!u.password&&!u.search&&!u.hash&&!!u.hostname&&u.href===s&&s===(fixtureOnly?FIXTURE_API_BASE:CENTRAL_API_BASE);}catch{return false;}
}
function bodyValid(body,action,r){
 if(body?.confirmation!==confirmations[action])return false;
 if(action!=='reserve')return exact(body,['confirmation']);
 if(body.range!==r.range||!trip(body.tripId))return false;
 return body.kind==='hide'&&exact(body,['confirmation','kind','tripId','range','proofRevision'])&&typeof body.proofRevision==='string'&&body.proofRevision.length===64&&/^[0-9a-f]{64}$/.test(body.proofRevision)||
  body.kind==='restore'&&exact(body,['confirmation','kind','tripId','range','handle'])&&typeof body.handle==='string'&&body.handle.length===81&&/^v1\.[0-9]{13}\.[0-9a-f]{64}$/.test(body.handle);
}
const headersFor=token=>Object.freeze({Authorization:'Bearer '+token,Accept:'application/json','Cache-Control':'no-cache, no-store',Pragma:'no-cache','Content-Type':'application/json'});
const error=code=>new Error(code);
export function createExpectedTokenRouteCommandPort({enabled=PROJECTED_ROUTE_MUTATION_ENABLED,fixtureOnly=false,transportNoFollowVerified=false,apiBase,fetchImpl,getCurrent,getAuthSnapshot,peekToken,getTokenGeneration,clock,timeoutMs=15000}={}){
 if(typeof enabled!=='boolean'||typeof fixtureOnly!=='boolean'||typeof transportNoFollowVerified!=='boolean'||enabled&&!fixtureOnly&&!transportNoFollowVerified||!validBase(apiBase,fixtureOnly)||[fetchImpl,getCurrent,getAuthSnapshot,peekToken,getTokenGeneration,clock].some(f=>typeof f!=='function')||
   !Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>15000)throw error('ROUTE_COMMAND_PORT_NOT_READY');
 const dispatchedSignals=new WeakSet();
 return async input=>{
  try{
  if(!enabled)throw error('ROUTE_COMMAND_PORT_DISABLED');
  if(!exact(input,['path','method','headers','body','signal'])||input.method!=='POST'||typeof input.path!=='string')throw error('ROUTE_COMMAND_PORT_INVALID');
  const suppliedPath=input.path,route=pathPattern.exec(suppliedPath),bodyInput=input.body&&typeof input.body==='object'&&!Array.isArray(input.body)?Object.freeze(Object.fromEntries(Object.entries(input.body))):input.body;
  const initial=getCurrent();
  if(!route||!scope(initial)||/[\s\u0000-\u001f\u007f]/u.test(initial.token)||route[1]!==initial.vehicleId||!bodyValid(bodyInput,route[3],initial))throw error('ROUTE_COMMAND_PORT_INVALID');
  const r=capture(initial),headers=headersFor(r.token);
  if(!exact(input.headers,Object.keys(headers))||Object.keys(headers).some(k=>input.headers[k]!==headers[k]))throw error('ROUTE_COMMAND_PORT_INVALID');
  const upstream=input.signal;
  if(!upstream||typeof upstream.aborted!=='boolean'||typeof upstream.addEventListener!=='function'||typeof upstream.removeEventListener!=='function'||upstream.aborted||dispatchedSignals.has(upstream))throw error('ROUTE_COMMAND_PORT_STALE');
  const tokenEpoch=getTokenGeneration(),first=clock();
  if(!Number.isSafeInteger(tokenEpoch)||tokenEpoch<0||!validClock(first))throw error('ROUTE_COMMAND_PORT_STALE');
  const start=Object.freeze({wall:first.wall,mono:first.mono});
  let last=start,expired=false,timer,terminate;
  const controller=new AbortController();
  const admitted=()=>{
   if(expired||upstream.aborted)return false;
   try{
    const auth=getAuthSnapshot(),now=clock();
    if(auth?.verified!==true||auth.epoch!==r.authEpoch||auth.actorId!==r.actorId||auth.role!==r.role||
      !same(r,getCurrent())||peekToken()!==r.token||getTokenGeneration()!==tokenEpoch||
      elapsed(last,now)===Infinity||elapsed(start,now)>=timeoutMs){expired=true;return false;}
    last=Object.freeze({wall:now.wall,mono:now.mono});return true;
   }catch{expired=true;return false;}
  };
  const path='/gps/'+r.vehicleId+'/route-commands/'+route[2]+'/'+route[3];
  if(suppliedPath!==path)throw error('ROUTE_COMMAND_PORT_INVALID');
  const body=JSON.stringify(bodyInput);
  const stop=()=>{expired=true;controller.abort();terminate?.(error('ROUTE_COMMAND_PORT_STALE'));};
  const boundary=new Promise((_,reject)=>{terminate=reject;});
  upstream.addEventListener('abort',stop,{once:true});
  timer=setTimeout(()=>{expired=true;controller.abort();terminate(error('ROUTE_COMMAND_PORT_TIMEOUT'));},timeoutMs);
  try{
   const operation=async()=>{
    // The owning bridge has just performed a fresh asynchronous expected
    // token check. No further await here before the exact synchronous scope,
    // token-generation and clock check and the sole transport invocation.
    if(!admitted()||dispatchedSignals.has(upstream))throw error('ROUTE_COMMAND_PORT_STALE');
    dispatchedSignals.add(upstream);
    // Transport must enforce no-follow before sending any redirected
    // bytes. Runtime activation is prohibited until the actual platform
    // implementation is independently verified to honor this policy.
    const url=apiBase+path;
    const res=await fetchImpl(url,{method:'POST',headers,body,signal:controller.signal,redirect:'error',credentials:'omit',referrer:'',referrerPolicy:'no-referrer'});
    if(!admitted())throw error('ROUTE_COMMAND_PORT_STALE');
    // Defense in depth only; post-response metadata is NOT a substitute
    // for a no-follow transport (redirected bytes would already be sent).
    if(!Number.isInteger(res?.status)||res.status<100||res.status>599||res.status>=300&&res.status<400||res.redirected===true||typeof res.url==='string'&&res.url!==''&&res.url!==url)throw error('ROUTE_COMMAND_PORT_RESPONSE');
    const status=res.status,cache=res.headers?.get?.('cache-control')??null,age=res.headers?.get?.('age')??null;
    const facade=(value,malformed=false)=>Object.freeze({status,headers:Object.freeze({get:k=>k==='cache-control'?cache:k==='age'?age:null}),
      json:async()=>{if(malformed)throw error('ROUTE_COMMAND_PORT_RESPONSE');return value;}});
    // A verified current 401/403 must reach the bridge immediately, even
    // when the response has no JSON, so the active binding is retired.
    if(status===401||status===403){if(!admitted())throw error('ROUTE_COMMAND_PORT_STALE');return facade(null);}
    let value,malformed=false;
    try{value=freeze(await res.json());}catch{malformed=true;}
    if(!admitted())throw error('ROUTE_COMMAND_PORT_STALE');
    return facade(value,malformed);
   };
   return await Promise.race([operation(),boundary]);
  }finally{clearTimeout(timer);upstream.removeEventListener('abort',stop);}
  }catch(e){const code=['ROUTE_COMMAND_PORT_DISABLED','ROUTE_COMMAND_PORT_INVALID','ROUTE_COMMAND_PORT_STALE','ROUTE_COMMAND_PORT_TIMEOUT','ROUTE_COMMAND_PORT_RESPONSE'].includes(e?.message)?e.message:'ROUTE_COMMAND_PORT_RESPONSE';throw error(code);}
 };
}
