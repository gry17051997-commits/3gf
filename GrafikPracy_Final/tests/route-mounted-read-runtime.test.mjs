import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createRouteExpectedTokenAuthority} from '../routeExpectedTokenAuthority.mjs';
import {createRouteAuthEpoch} from '../routeAuthEpoch.mjs';
import {getMountedRouteReadRuntime,PROJECTION_SEEN_KEY} from '../routeMountedReadRuntime.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const user={uid:actorId,role:'employee',disabled:false,email:'fixture',displayName:'Fixture',personKey:'fixture'};
const list={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range:'recent',routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[]};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture({backing=new Map(),role='employee',enabled=true}={}){
 let rawToken='fixture-secret',reply=list,wait=null,clockNow=1700000000000,mono=0,cap={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
 const auth=createRouteAuthEpoch(),profile={...user,role};auth.confirm(auth.begin(),profile);
 const calls=[],io=[];
 const storage={getItem:async k=>{io.push(['read',k]);return backing.get(k)??null},setItem:async(k,v)=>{io.push(['write',k,v]);backing.set(k,v)}};
 const authority=createRouteExpectedTokenAuthority(async()=>rawToken);
 const fetchRead=async(url,o)=>{
  calls.push([url,o]);assert.equal(o.method,'GET');assert.equal(o.body,undefined);
  let body=url.endsWith('/me')?{user:profile}:url.includes('/capability?')?cap:reply;
  if(url.includes('/trips')&&wait)body=await wait.promise;
  return {status:200,json:async()=>body,headers:{get:k=>k==='cache-control'?(url.endsWith('/me')?'private, no-store':'no-store'):null}};
 };
 const config={enabled,storage,apiBase:'https://fixture.invalid/api',getToken:authority.read,peekToken:authority.current,getTokenGeneration:authority.version||(()=>0),fetchRead,clock:()=>({wall:clockNow,mono})};
 return {auth,authority,config,storage,backing,calls,io,runtime:getMountedRouteReadRuntime(config),list:x=>reply=x,cap:x=>cap=x,wait:x=>wait=x,
 rotate:x=>{const end=authority.beginChange();rawToken=x;end()},advance:x=>{clockNow+=x;mono+=x}};
}
test('expected-token authority synchronously invalidates on auth write and rejects stale storage read',async()=>{
 let raw='old',readWait=null;const a=createRouteExpectedTokenAuthority(async()=>readWait?readWait.promise:raw);
 assert.equal(await a.read(),'old');assert.equal(a.current(),'old');
 readWait=deferred();const old=a.read(),end=a.beginChange();assert.equal(a.current(),null);assert.equal(await a.read(),null);
 raw='new';end();readWait.resolve('old');assert.equal(await old,null);assert.equal(a.current(),null);readWait=null;
 assert.equal(await a.read(),'new');assert.equal(a.current(),'new');
 const e1=a.beginChange(),e2=a.beginChange();e2();assert.equal(await a.read(),null);e1();assert.equal(await a.read(),'new');
});
test('mounted singleton is GET-only; nonadmin never probes admin capability and marker is nonsensitive',async()=>{
 const f=fixture(),same=getMountedRouteReadRuntime(f.config);assert.equal(same,f.runtime);
 assert.throws(()=>getMountedRouteReadRuntime({...f.config,fetchRead:async()=>{}}));
 const a=f.runtime.attach(f.auth.snapshot),r=await a.read(vehicleId,'recent');assert.equal(r.kind,'verified');assert.ok(a.current(r));
 assert.equal(f.backing.get(PROJECTION_SEEN_KEY),'1');assert.ok(!JSON.stringify([...f.backing]).includes('fixture-secret'));assert.ok(f.calls.every(([u,o])=>!u.includes('/route-commands/')&&o.method==='GET'));
 const b=f.runtime.attach(f.auth.snapshot);assert.equal(a.current(r),false);assert.equal((await a.read(vehicleId,'recent')).kind,'stale');assert.equal((await b.read(vehicleId,'recent')).kind,'verified');
 const off=fixture({enabled:false});assert.equal(off.runtime.enabled,false);assert.equal(off.calls.length,0);assert.equal(off.io.length,0);
});
test('verified suppression marker prevents legacy downgrade across a new simulated process/storage identity',async()=>{
 const backing=new Map(),f=fixture({backing});assert.equal((await f.runtime.attach(f.auth.snapshot).read(vehicleId,'recent')).kind,'verified');
 const next=fixture({backing});next.list({...list,routeProjectionContract:'legacy-v1'});
 const read=await next.runtime.attach(next.auth.snapshot).read(vehicleId,'recent');assert.equal(read.code,'PROJECTION_CONTRACT_REGRESSED');assert.equal(next.backing.get(PROJECTION_SEEN_KEY),'1');
 const bad=fixture({backing:new Map([[PROJECTION_SEEN_KEY,'corrupt']])});assert.equal((await bad.runtime.attach(bad.auth.snapshot).read(vehicleId,'recent')).code,'PROJECTION_MARKER_UNKNOWN');assert.equal(bad.calls.length,0);
});
test('stale auth, expected token rotation, scope replacement and TTL do not display verified rows',async()=>{
 const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),wait=deferred();f.wait(wait);
 const old=lease.read(vehicleId,'recent');for(let i=0;i<5;i++)await tick();f.auth.invalidate();lease.invalidate();wait.resolve(list);
 assert.equal((await old).kind,'stale');
 f.auth.confirm(f.auth.begin(),user);f.wait(null);const r=await lease.read(vehicleId,'recent');assert.equal(r.kind,'verified');f.rotate('new-token');assert.equal(lease.current(r),false);
 const next=await lease.read(vehicleId,'recent');assert.equal(next.kind,'verified');f.advance(30000);assert.equal(lease.current(next),false);
});
test('admin capability pending/review is neutral; error never appears as confirmed empty',async()=>{
 const f=fixture({role:'admin'});f.cap({...{vehicleId,range:'recent',contract:'opaque-v1',mode:'drain',canMutate:false,canRecover:true,pending:true,gateRevision:'3'}});
 f.list({...list,routeReviewRequired:true});const lease=f.runtime.attach(f.auth.snapshot),r=await lease.read(vehicleId,'recent');
 assert.equal(r.kind,'verified');assert.equal(r.commandState,'review');assert.equal(r.actionsEnabled,false);
 f.list({...list,vehicleId:other});const bad=await lease.read(vehicleId,'recent');assert.equal(bad.kind,'unavailable');assert.equal(lease.current(r),false);assert.ok(!('projection' in bad));
});
const require=createRequire(import.meta.url),{transformSync}=require('@babel/core');
const compile=source=>transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
test('actual apiClient login/logout invalidate synchronous route token without changing legacy return or storage',async()=>{
 const data=new Map([['3gf-api-token-v1','old']]),wait=deferred(),storage={getItem:async k=>data.get(k)??null,setItem:async(k,v)=>data.set(k,v),removeItem:async k=>data.delete(k)};
 const source=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8'),out={};
 const fetch=async(url)=>{if(url.endsWith('/auth/login')){await wait.promise;return {ok:true,json:async()=>({token:'new',user})};}return {ok:true,json:async()=>({ok:true})};};
 new Function('exports','require','fetch','process',compile(source))(out,n=>n==='@react-native-async-storage/async-storage'?storage:{createRouteExpectedTokenAuthority},fetch,{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}});
 assert.equal(await out.apiRouteExpectedToken(),'old');const login=out.apiLogin('fixture','fixture');assert.equal(out.apiRouteCurrentToken(),null);assert.equal(await out.apiRouteExpectedToken(),null);
 wait.resolve();assert.deepEqual(await login,user);assert.equal(data.get('3gf-api-token-v1'),'new');assert.equal(await out.apiRouteExpectedToken(),'new');
 const logout=out.apiLogout();assert.equal(out.apiRouteCurrentToken(),null);await logout;assert.equal(await out.apiRouteExpectedToken(),null);assert.equal(data.has('3gf-api-token-v1'),false);
});
function mountPanel(f){
 const source=readFileSync(new URL('../MountedProjectedHistoryPanel.js',import.meta.url),'utf8'),out={},cells=[],effects=[];let cursor=0;
 const deps=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},useRef(value){const i=cursor++;return cells[i]??={current:value}},
 useEffect(fn,d){const i=cursor++,old=cells[i];if(!deps(old?.deps,d)){cells[i]={deps:d,effect:true};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},createElement(type,props,...children){return {type,props:props||{},children}},Fragment:'Fragment'};
 const native={Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity'};
 const runtimeFactory=()=>f.runtime,props={vehicleId,vehicleRegistration:'FIXTURE',getRouteAuthSnapshot:f.auth.snapshot,subscribeRouteAuth:f.auth.subscribe,runtimeFactory,subscribeToken:f.authority.subscribe};
 new Function('exports','require','setInterval','clearInterval',compile(source))(out,n=>n==='react'?react:n==='react-native'?native:n==='./mountedRouteReadRuntime'?{mountedRouteReadRuntime:runtimeFactory}:{subscribeRouteExpectedToken:f.authority.subscribe},()=>1,()=>{});
 const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(fn=>fn());return tree};
 const textOf=n=>Array.isArray(n)?n.map(textOf).join(' '):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 return {render,textOf,button:(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label)),unmount:()=>{for(const c of cells)if(c?.effect)c.cleanup?.()}};
}
test('actual mounted projected panel uses verified GET and clears confirmed empty on auth invalidation; no export/detail/mutation controls',async()=>{
 const f=fixture(),h=mountPanel(f);h.render();
 for(let i=0;i<6;i++)await tick();
 const verified=h.textOf(h.render());assert.match(verified,/Brak przejazdów w potwierdzonym zakresie/);assert.doesNotMatch(verified,/WYCZYŚĆ HISTORIĘ|ZAPISZ CSV/);
 f.auth.invalidate();const stale=h.textOf(h.render());assert.doesNotMatch(stale,/Brak przejazdów w potwierdzonym zakresie/);assert.match(stale,/Nie potwierdzono aktualnej historii/);h.unmount();
});

test('marker write failure refuses suppression view and cannot permit legacy fallback within this process',async()=>{
 const f=fixture(),original=f.storage.setItem;f.storage.setItem=async(k,v)=>{if(v==='1')throw Error('disk failure');return original(k,v);};
 const lease=f.runtime.attach(f.auth.snapshot),r=await lease.read(vehicleId,'recent');assert.equal(r.code,'PROJECTION_MARKER_UNVERIFIED');assert.ok(!('projection' in r));
 f.list({...list,routeProjectionContract:'legacy-v1'});const old=await lease.read(vehicleId,'recent');assert.equal(old.code,'PROJECTION_CONTRACT_REGRESSED');
});
test('mounted range change synchronously invalidates earlier list and a previous-render refresh cannot revive it',async()=>{
 const f=fixture(),h=mountPanel(f);h.render();for(let i=0;i<6;i++)await tick();
 const tree=h.render(),oldRefresh=h.button(tree,'ODŚWIEŻ HISTORIĘ');assert.match(h.textOf(tree),/Brak przejazdów w potwierdzonym zakresie/);
 h.button(tree,'Starsze').props.onPress();oldRefresh.props.onPress();
 f.list({...list,range:'older',routeReviewRequired:true});const loading=h.textOf(h.render());assert.doesNotMatch(loading,/Brak przejazdów w potwierdzonym zakresie/);
 for(let i=0;i<6;i++)await tick();
 const updated=h.textOf(h.render());assert.match(updated,/Historia wymaga weryfikacji/);assert.match(updated,/Brak przejazdów w potwierdzonym zakresie/);
 assert.equal(f.calls.filter(([url])=>url.includes('/trips?range=recent')).length,1);h.unmount();
});

test('failed sticky write after observed suppression leaves unresolved sentinel; restart refuses legacy and can recover exact suppression',async()=>{
 const backing=new Map(),first=fixture({backing}),original=first.storage.setItem;
 first.storage.setItem=async(k,v)=>{if(v==='1')throw Error('sticky disk failure');return original(k,v);};
 const a=first.runtime.attach(first.auth.snapshot),r=await a.read(vehicleId,'recent');assert.equal(r.code,'PROJECTION_MARKER_UNVERIFIED');
 const next=fixture({backing});next.list({...list,routeProjectionContract:'legacy-v1'});
 const b=next.runtime.attach(next.auth.snapshot),legacy=await b.read(vehicleId,'recent');
 assert.equal(legacy.code,'PROJECTION_CONTRACT_REGRESSED');assert.equal(backing.get(PROJECTION_SEEN_KEY),'pending-v1');
 next.list(list);assert.equal((await b.read(vehicleId,'recent')).kind,'verified');assert.equal(backing.get(PROJECTION_SEEN_KEY),'1');
});
test('unresolved sentinel must be durable and read back before any network; legacy cannot clear it',async()=>{
 for(const failure of ['throw','noop']){
  const f=fixture();f.storage.setItem=async()=>{if(failure==='throw')throw Error('disk failure');};
  const r=await f.runtime.attach(f.auth.snapshot).read(vehicleId,'recent');assert.equal(r.code,'PROJECTION_MARKER_UNVERIFIED');assert.equal(f.calls.length,0);
 }
 const f=fixture();f.list({...list,routeProjectionContract:'legacy-v1'});
 const lease=f.runtime.attach(f.auth.snapshot);assert.equal((await lease.read(vehicleId,'recent')).code,'PROJECTION_CONTRACT_REGRESSED');assert.equal(f.backing.get(PROJECTION_SEEN_KEY),'pending-v1');
 const writes=f.io.filter(e=>e[0]==='write');assert.deepEqual(writes.map(e=>e[2]),['pending-v1']);
 const wait=deferred();f.wait(wait);const late=lease.read(vehicleId,'recent');
 for(let i=0;i<5;i++)await tick();
 assert.equal(f.backing.get(PROJECTION_SEEN_KEY),'pending-v1');
 lease.invalidate();wait.resolve({...list,routeProjectionContract:'legacy-v1'});assert.equal((await late).kind,'stale');assert.equal(f.backing.get(PROJECTION_SEEN_KEY),'pending-v1');
});
test('same raw token after observed auth-storage transition never revives prior projection; new read may verify',async()=>{
 const f=fixture(),lease=f.runtime.attach(f.auth.snapshot),old=await lease.read(vehicleId,'recent');
 assert.equal(old.kind,'verified');assert.equal(lease.current(old),true);
 f.rotate('fixture-secret');assert.equal(lease.current(old),false);assert.equal(await f.authority.read(),'fixture-secret');
 assert.equal(lease.current(old),false);
 const next=await lease.read(vehicleId,'recent');assert.equal(next.kind,'verified');assert.equal(lease.current(next),true);
});
test('same-lease mismatching actor or role invalidates epoch permanently and notifies mounted subscribers',()=>{
 for(const conflict of [{...user,uid:other},{...user,role:'admin'}]){
  const auth=createRouteAuthEpoch(),lease=auth.begin(),events=[];auth.subscribe(()=>events.push(auth.snapshot()));
  assert.equal(auth.confirm(lease,user),true);assert.equal(auth.confirm(lease,conflict),false);
  assert.equal(events.at(-1).verified,false);assert.equal(auth.snapshot().verified,false);
  assert.equal(auth.confirm(lease,user),false);assert.equal(auth.snapshot().verified,false);
 }
});
