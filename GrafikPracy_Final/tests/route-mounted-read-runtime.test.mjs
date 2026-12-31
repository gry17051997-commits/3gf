import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createRouteExpectedTokenAuthority} from '../routeExpectedTokenAuthority.mjs';
import {createRouteAuthEpoch} from '../routeAuthEpoch.mjs';
import {getMountedRouteReadRuntime,PROJECTION_SEEN_KEY} from '../routeMountedReadRuntime.mjs';
import * as actualHistory from '../historyEvidence.js';
import * as actualMap from '../tripMapHtml.js';
import * as actualStops from '../validTripStops.js';
import * as actualWarehouse from '../warehouseLocations.js';
import * as actualFilters from '../tripHistoryFilters.js';
import * as actualExport from '../visibleTripHistoryExport.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const user={uid:actorId,role:'employee',disabled:false,email:'fixture',displayName:'Fixture',personKey:'fixture'};
const list={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range:'recent',routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[]};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture({backing=new Map(),role='employee',enabled=true}={}){
 let rawToken='fixture-secret',reply=list,wait=null,meWait=null,detailWait=null,detailResponse=null,detailStatus=200,detailCache='no-store',clockNow=1700000000000,mono=0,cap={vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'2'};
 const auth=createRouteAuthEpoch(),profile={...user,role};auth.confirm(auth.begin(),profile);
 const calls=[],io=[];
 const storage={getItem:async k=>{io.push(['read',k]);return backing.get(k)??null},setItem:async(k,v)=>{io.push(['write',k,v]);backing.set(k,v)}};
 const authority=createRouteExpectedTokenAuthority(async()=>rawToken);
 const fetchRead=async(url,o)=>{
  calls.push([url,o]);assert.equal(o.method,'GET');assert.equal(o.body,undefined);
  const isDetail=url.includes('/trips/');
  let body=url.endsWith('/me')?{user:profile}:url.includes('/capability?')?cap:isDetail?detailResponse:reply;
  if(url.endsWith('/me')&&meWait)await meWait.promise;
  if(isDetail&&detailWait)body=await detailWait.promise;
  if(!isDetail&&url.includes('/trips')&&wait)body=await wait.promise;
  return {status:isDetail?detailStatus:200,json:async()=>body,headers:{get:k=>k==='cache-control'?(url.endsWith('/me')?'private, no-store':isDetail?detailCache:'no-store'):null}};
 };
 const config={enabled,storage,apiBase:'https://fixture.invalid/api',getToken:authority.read,peekToken:authority.current,getTokenGeneration:authority.version||(()=>0),fetchRead,clock:()=>({wall:clockNow,mono})};
 return {auth,authority,config,storage,backing,calls,io,runtime:getMountedRouteReadRuntime(config),list:x=>reply=x,cap:x=>cap=x,wait:x=>wait=x,detail:(x,status=200,cache='no-store')=>{detailResponse=x;detailStatus=status;detailCache=cache;},detailWait:x=>detailWait=x,meWait:x=>meWait=x,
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
function mountPanel(f,initialTripId='',extra={}){
 const source=readFileSync(new URL('../MountedProjectedHistoryPanel.js',import.meta.url),'utf8'),out={},cells=[],effects=[];let cursor=0;
 const deps=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},useRef(value){const i=cursor++;return cells[i]??={current:value}},
 useEffect(fn,d){const i=cursor++,old=cells[i];if(!deps(old?.deps,d)){cells[i]={deps:d,effect:true};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},createElement(type,props,...children){return {type,props:props||{},children}},Fragment:'Fragment'};
 const native={Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity',Platform:{OS:'android'}};
 const runtimeFactory=()=>f.runtime,props={vehicleId,vehicleRegistration:'FIXTURE',initialTripId,getRouteAuthSnapshot:f.auth.snapshot,subscribeRouteAuth:f.auth.subscribe,runtimeFactory,subscribeToken:f.authority.subscribe,viewNow:()=>Date.parse('2026-01-03T12:00:00Z'),...extra};
 new Function('exports','require','setInterval','clearInterval',compile(source))(out,n=>n==='react'?react:n==='react-native'?native:n==='./mountedRouteReadRuntime'?{mountedRouteReadRuntime:runtimeFactory}:n==='./ReadOnlyProjectedTripDetail'?'ReadOnlyProjectedTripDetail':n==='./tripHistoryFilters'?actualFilters:n==='./historyEvidence.js'?actualHistory:n==='./visibleTripHistoryExport.mjs'?actualExport:n==='expo-file-system/legacy'?{}:{subscribeRouteExpectedToken:f.authority.subscribe},()=>1,()=>{});
 const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(fn=>fn());return tree};
 const textOf=n=>Array.isArray(n)?n.map(textOf).join(' '):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 return {render,textOf,detail:tree=>flatten(tree).find(n=>n.type==='ReadOnlyProjectedTripDetail'),button:(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label)),unmount:()=>{for(const c of cells)if(c?.effect)c.cleanup?.()}};
}
test('actual mounted projected panel uses verified GET and clears confirmed empty on auth invalidation; empty export disabled',async()=>{
 const f=fixture(),h=mountPanel(f);h.render();
 for(let i=0;i<6;i++)await tick();
 const tree=h.render(),verified=h.textOf(tree);assert.match(verified,/Brak przejazdów w potwierdzonym zakresie/);assert.doesNotMatch(verified,/WYCZYŚĆ HISTORIĘ/);assert.equal(h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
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

const tripId='trip-1';
const start='2026-01-01T00:00:00.000Z',end='2026-01-01T00:15:00.000Z';
const shift={driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null};
const stop={id:'stop-1',startedAt:'2026-01-01T00:01:00.000Z',endedAt:'2026-01-01T00:11:01.000Z',durationSeconds:601,latitude:51,longitude:16.9,accuracy:10,estimated:false};
const route={id:tripId,vehicleId,...shift,startedAt:start,endedAt:end,pointCount:2,distanceKm:1,distanceMetersExact:1000,durationSeconds:900,drivingSeconds:299,stopSeconds:601,
 averageSpeedKmh:12,averageIncludingStopsKmh:4,maxSpeedKmh:20,startWarehouse:null,endWarehouse:null,completed:true,activityStatus:'completed',
 start:{latitude:51,longitude:16.9},end:{latitude:51.01,longitude:16.91},stops:[stop],timingEvidence:null};
const point=(id,observedAt,latitude,longitude)=>({id,latitude,longitude,accuracy:10,altitude:null,speedKmh:10,heading:90,observedAt,receivedAt:null,...shift});
const detail={vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',routeCommandPending:false,routeReviewRequired:false,trip:{...route,points:[point('1',start,51,16.9),point('2',end,51.01,16.91)]},matched:true,matchedSegments:[[[51,16.9],[51.01,16.91]]]};
function routeFixture(){
 const f=fixture();f.list({...list,trips:[route]});f.detail(detail);return f;
}
test('exact verified list membership and selected scope bind matched detail; no raw range query or legacy fallback',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');assert.equal(history.kind,'verified');assert.equal(history.view,'list');
 assert.equal((await lease.detail({...history},tripId)).kind,'stale');assert.equal((await lease.detail(history,'trip-2')).kind,'stale');
 assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
 const opening=lease.detail(history,tripId);assert.equal(lease.current(history),false);
 const selected=await opening;assert.equal(selected.kind,'verified');assert.equal(selected.view,'detail');assert.equal(selected.requestedRange,'recent');assert.equal(selected.projection.trip.id,tripId);assert.deepEqual(selected.projection.trip.stops,[stop]);assert.deepEqual(selected.listWitness,{id:tripId,vehicleId,completed:true,activityStatus:'completed'});assert.ok(lease.current(selected));
 assert.ok(f.calls.some(([url])=>url==='https://fixture.invalid/api/gps/'+vehicleId+'/trips/'+tripId+'?matched=1'));
 assert.equal((await lease.detail(history,tripId)).kind,'stale');
 const fresh=await lease.read(vehicleId,'recent');assert.equal(fresh.kind,'verified');assert.equal(lease.current(selected),false);assert.equal(lease.current(fresh),true);
});
test('hidden410 exact no-store removes list authority; malformed, mismatched and cached detail never become verified',async()=>{
 for(const mode of ['hidden','cached-hidden','wrong-vehicle','wrong-trip','legacy','missing-stop','wrong-shape']){
  const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');
  if(mode==='hidden')f.detail({error:'TRIP_HIDDEN'},410);
  if(mode==='cached-hidden')f.detail({error:'TRIP_HIDDEN'},410,'public');
  if(mode==='wrong-vehicle')f.detail({...detail,vehicleId:other});
  if(mode==='wrong-trip')f.detail({...detail,trip:{...detail.trip,id:'trip-2'}});
  if(mode==='legacy')f.detail({...detail,routeProjectionContract:'legacy-v1'});
  if(mode==='missing-stop')f.detail({...detail,trip:{...detail.trip,stops:[{...stop,latitude:999}]}});
  if(mode==='wrong-shape')f.detail({...detail,range:'recent'});
  const selected=await lease.detail(history,tripId);assert.equal(selected.kind,mode==='hidden'?'hidden':'unavailable',mode);
  assert.equal(lease.current(history),false);assert.equal(lease.current(selected),false);assert.ok(!('projection' in selected));
 }
});
test('detail bound to captured list token generation; late detail after token rotation or replacement never displays',async()=>{
 for(const mode of ['same-token','scope','auth']){
  const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');
  const wait=deferred();f.detailWait(wait);const opening=lease.detail(history,tripId);for(let i=0;i<5;i++)await tick();
  if(mode==='same-token'){f.rotate('fixture-secret');await f.authority.read();}
  if(mode==='scope')lease.invalidate();
  if(mode==='auth')f.auth.invalidate();
  wait.resolve(detail);const got=await opening;assert.equal(got.kind,'stale',mode);assert.equal(lease.current(history),false);assert.equal(lease.current(got),false);
 }
});
test('mounted projected list opens detail, closes into fresh list, and hidden response never presents false empty',async()=>{
 const f=routeFixture(),h=mountPanel(f);h.render();for(let i=0;i<6;i++)await tick();
 const tree=h.render(),row=h.button(tree,'Zakończona');assert.ok(row);row.props.onPress();assert.doesNotMatch(h.textOf(h.render()),/Przejazdy w potwierdzonym zakresie/);
 for(let i=0;i<6;i++)await tick();const selected=h.detail(h.render());assert.ok(selected);assert.equal(selected.props.evidence.projection.trip.id,tripId);assert.equal(selected.props.isCurrent(),true);
 selected.props.onClose();assert.equal(selected.props.isCurrent(),false);for(let i=0;i<6;i++)await tick();assert.match(h.textOf(h.render()),/Przejazdy w potwierdzonym zakresie: 1/);
 f.detail({error:'TRIP_HIDDEN'},410);h.button(h.render(),'Zakończona').props.onPress();for(let i=0;i<6;i++)await tick();
 const hidden=h.textOf(h.render());assert.match(hidden,/Trasa nie jest już widoczna/);assert.doesNotMatch(hidden,/Brak przejazdów w potwierdzonym zakresie|Przejazdy w potwierdzonym zakresie/);assert.equal(h.detail(h.render()),undefined);h.unmount();
});
test('actual detail component renders existing map and valid stop list, and captured external map action checks current evidence',()=>{
 const source=readFileSync(new URL('../ReadOnlyProjectedTripDetail.js',import.meta.url),'utf8'),out={},links=[];
 const react={useRef:v=>({current:v}),createElement:(type,props,...children)=>({type,props:props||{},children}),Fragment:'Fragment'};
 const native={Alert:{alert(){}},Linking:{openURL:async url=>links.push(url)},Modal:'Modal',Platform:{OS:'web'},ScrollView:'ScrollView',Text:'Text',TouchableOpacity:'TouchableOpacity',View:'View'};
 const modules={react,'react-native':native,'react-native-webview':{WebView:'WebView'},'./historyEvidence.js':actualHistory,'./validTripStops.js':actualStops,'./warehouseLocations':actualWarehouse,'./tripMapHtml':actualMap,'./TripStops':'TripStops'};
 new Function('exports','require',compile(source))(out,n=>modules[n]);let current=true,closes=0;
 const props={evidence:{kind:'verified',view:'detail',projection:detail,listWitness:{id:tripId,vehicleId,completed:true,activityStatus:'completed'}},isCurrent:()=>current,onClose:()=>closes++};
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 const nodes=flatten(out.default(props)),map=nodes.find(n=>n.type==='iframe'),stops=nodes.find(n=>n.type==='TripStops');
 assert.ok(map?.props.srcDoc.includes('51.01'));assert.ok(map.props.srcDoc.includes('markers'));assert.deepEqual(stops.props.stops,[stop]);native.Platform.OS='android';const nativeMap=flatten(out.default(props)).find(n=>n.type==='WebView');assert.ok(nativeMap?.props.source.html.includes('51.01'));assert.equal(nativeMap.props.source.baseUrl,'https://www.openstreetmap.org/');
 const link=nodes.find(n=>n.type==='TouchableOpacity'&&n.children[0]?.children?.[0]==='Otwórz w Google Maps');
 const close=nodes.find(n=>n.type==='TouchableOpacity'&&n.children[0]?.children?.[0]==='ZAMKNIJ PRZEJAZD');
 link.props.onPress();assert.equal(links.length,1);close.props.onPress();assert.equal(closes,1);
 current=false;link.props.onPress();close.props.onPress();assert.equal(links.length,1);assert.equal(closes,1);assert.equal(stops.props.isCurrent(),false);assert.equal(out.default(props),null);
});
test('actual TripStops guards stale calendar/map callbacks before external location use; default legacy remains usable',async()=>{
 const source=readFileSync(new URL('../TripStops.js',import.meta.url),'utf8'),out={},links=[],lookups=[],permission=deferred();
 const react={useState:v=>[v,()=>{}],createElement:(type,props,...children)=>({type,props:props||{},children})};
 const native={Linking:{openURL:async url=>links.push(url)},Platform:{OS:'android'},Text:'Text',TouchableOpacity:'TouchableOpacity',View:'View'};
 const location={requestForegroundPermissionsAsync:()=>permission.promise,reverseGeocodeAsync:async props=>{lookups.push(props);return []}};
 const modules={react,'react-native':native,'expo-location':location};new Function('exports','require',compile(source))(out,n=>modules[n]);
 let current=true;
 const row=out.default({stops:[stop],isCurrent:()=>current})[0],tree=row.type(row.props);
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 const buttons=flatten(tree).filter(n=>n.type==='TouchableOpacity'),lookup=buttons.find(n=>n.props.accessibilityRole==='button'),link=buttons.find(n=>n.props.accessibilityRole==='link');
 const pending=lookup.props.onPress();current=false;permission.resolve({granted:true});await pending;link.props.onPress();assert.equal(lookups.length,0);assert.equal(links.length,0);
 const legacy=out.default({stops:[stop]})[0],oldLink=flatten(legacy.type(legacy.props)).find(n=>n.props.accessibilityRole==='link');oldLink.props.onPress();assert.equal(links.length,1);
});

test('token-generation change immediately after detail intent but before async dispatch denies old list proof',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');
 const opening=lease.detail(history,tripId);f.rotate('fixture-secret');
 assert.equal((await opening).kind,'stale');assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);assert.equal(lease.current(history),false);
});

test('mounted deep link requires freshly verified list membership and never reopens automatically after close',async()=>{
 for(const id of [tripId,'trip-2']){
  const f=routeFixture(),h=mountPanel(f,id);h.render();for(let i=0;i<6;i++)await tick();h.render();for(let i=0;i<6;i++)await tick();const tree=h.render(),selected=h.detail(tree);
  if(id===tripId){assert.ok(selected);selected.props.onClose();for(let i=0;i<6;i++)await tick();assert.equal(h.detail(h.render()),undefined);assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,1);}
  else{assert.equal(selected,undefined);assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);}
  h.unmount();
 }
});

test('original list witness expires during detail /me at 29s→31s; no detail GET may dispatch',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');f.advance(29000);
 const wait=deferred();f.meWait(wait);const opening=lease.detail(history,tripId);
 for(let i=0;i<5;i++)await tick();
 assert.equal(f.calls.filter(([url])=>url.endsWith('/me')).length,2);
 f.advance(2000);wait.resolve();const result=await opening;
 assert.notEqual(result.kind,'verified');assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
 assert.equal(lease.current(history),false);
});
for(const mode of ['marker','response'])test('original list witness expiry during '+mode+' await never becomes fresh evidence',async()=>{
  const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');f.advance(29000);
  const wait=deferred();
  if(mode==='marker'){const original=f.storage.getItem;f.storage.getItem=async k=>{if(k===PROJECTION_SEEN_KEY)await wait.promise;return original(k)};}
  else f.detailWait(wait);
  const opening=lease.detail(history,tripId);for(let i=0;i<5;i++)await tick();
  f.advance(2000);wait.resolve(detail);const got=await opening;
  assert.notEqual(got.kind,'verified',mode);assert.ok(!('projection' in got));assert.equal(lease.current(got),false);
  assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,mode==='marker'?0:1,mode);
});
test('observed original witness clock rollback during /me permanently revokes detail admission',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');f.advance(10000);
 const wait=deferred();f.meWait(wait);const opening=lease.detail(history,tripId);for(let i=0;i<5;i++)await tick();
 f.advance(-1000);wait.resolve();assert.notEqual((await opening).kind,'verified');assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
 f.advance(1000);assert.equal((await lease.detail(history,tripId)).kind,'stale');assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
});

test('remaining original binding budget is charged from its initial /me, not list publication time',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),first=deferred();f.meWait(first);
 const reading=lease.read(vehicleId,'recent');for(let i=0;i<5;i++)await tick();
 f.advance(10000);first.resolve();const history=await reading;assert.equal(history.kind,'verified');
 f.advance(19000);const next=deferred();f.meWait(next);const opening=lease.detail(history,tripId);for(let i=0;i<5;i++)await tick();
 f.advance(2000);next.resolve();assert.notEqual((await opening).kind,'verified');assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
});
test('original witness rollback observed after marker read denies /me even before a new binding exists',async()=>{
 const f=routeFixture(),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');f.advance(10000);
 const wait=deferred(),original=f.storage.getItem;f.storage.getItem=async k=>{if(k===PROJECTION_SEEN_KEY)await wait.promise;return original(k)};
 const opening=lease.detail(history,tripId);for(let i=0;i<5;i++)await tick();f.advance(-1000);wait.resolve();
 assert.notEqual((await opening).kind,'verified');assert.equal(f.calls.filter(([url])=>url.endsWith('/me')).length,1);assert.equal(f.calls.filter(([url])=>url.includes('/trips/')).length,0);
});

function fileFixture({picker=null,create=null,write=null}={}){
 const calls=[],writes=[];
 const fileSystem={StorageAccessFramework:{
  requestDirectoryPermissionsAsync:async()=>{calls.push('picker');return picker?picker.promise:{granted:true,directoryUri:'fixture-folder'}},
  createFileAsync:async(...a)=>{calls.push('create');return create?create.promise:'fixture-file'},
  writeAsStringAsync:async(uri,csv,options)=>{calls.push('write');writes.push({uri,csv,options});if(write)await write.promise}
 }};
 return {fileSystem,calls,writes};
}
async function renderSettled(h,n=10){let tree=h.render();for(let i=0;i<n;i++)await tick();return h.render();}
const exportButton=(h,tree)=>h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV');
function exportFixture(role='employee'){
 const f=fixture({role}),first={...route,driverKey:'P',driverName:'Fixture A',shiftNumber:1,startWarehouse:'=FIXTURE_A',endWarehouse:'PNT A'},second={...route,id:'trip-2',driverKey:'M',driverName:'Fixture B',shiftNumber:2,startWarehouse:'UNICO',endWarehouse:'DC2'};
 f.list({...list,trips:[first,second]});return f;
}
test('mounted nonadmin filtered CSV exports only rendered trip, re-verifies after picker and create with no admin capability',async()=>{
 const f=exportFixture(),fs=fileFixture(),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem,exportPlatform:'android'});
 let tree=await renderSettled(h);assert.match(h.textOf(tree),/Przejazdy w potwierdzonym zakresie: 2/);
 h.button(tree,'Paweł').props.onPress();tree=h.render();h.button(tree,'Zmiana I').props.onPress();tree=h.render();
 assert.match(h.textOf(tree),/Przejazdy w potwierdzonym zakresie: 1/);
 const button=exportButton(h,tree);assert.equal(button.props.disabled,false);
 const writing=button.props.onPress();button.props.onPress();await writing;
 assert.deepEqual(fs.calls,['picker','create','write']);assert.equal(fs.writes.length,1);const csv=fs.writes[0].csv;
 assert.match(csv,/wybrany kierowca/);assert.match(csv,/I zmiana/);assert.match(csv,/'=FIXTURE_A/);assert.doesNotMatch(csv,/UNICO|trip-1|trip-2|fixture-secret|51\.01/);
 assert.equal(f.calls.filter(([url])=>url.includes('/trips?range=recent')).length,4);assert.ok(f.calls.every(([url])=>!url.includes('/route-commands/')));
 assert.match(h.textOf(h.render()),/Zapisano CSV/);h.unmount();
});
test('mounted SAF picker stale filter, token generation, remote pending/review or own journal deny before file creation',async()=>{
 for(const mode of ['filter','token','pending','review','journal','changed-row']){
  const f=exportFixture(),picker=deferred(),fs=fileFixture({picker}),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem});
  const tree=await renderSettled(h),task=exportButton(h,tree).props.onPress();for(let i=0;i<8;i++)await tick();
  assert.deepEqual(fs.calls,['picker'],mode);
  if(mode==='filter')h.button(h.render(),'Paweł').props.onPress();
  if(mode==='token'){f.rotate('fixture-secret');await f.authority.read();}
  if(mode==='pending')f.list({...list,trips:[route],routeCommandPending:true});
  if(mode==='review')f.list({...list,trips:[route],routeReviewRequired:true});
  if(mode==='journal')f.backing.set('3gf-route-command-v1:'+actorId+':'+vehicleId,'unresolved');
  if(mode==='changed-row')f.list({...list,trips:[route]});
  picker.resolve({granted:true,directoryUri:'fixture-folder'});await task;
  assert.deepEqual(fs.calls,['picker'],mode);assert.equal(fs.writes.length,0);assert.match(h.textOf(h.render()),/Nie zapisano danych/,mode);h.unmount();
 }
});
test('stale after SAF creates possible empty artifact; no content write or deletion',async()=>{
 const f=exportFixture(),created=deferred(),fs=fileFixture({create:created}),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem});
 const tree=await renderSettled(h),task=exportButton(h,tree).props.onPress();for(let i=0;i<10;i++)await tick();
 assert.deepEqual(fs.calls,['picker','create']);f.rotate('fixture-secret');await f.authority.read();created.resolve('fixture-file');await task;
 assert.deepEqual(fs.calls,['picker','create']);assert.equal(fs.writes.length,0);assert.match(h.textOf(h.render()),/mógł utworzyć pusty plik/);h.unmount();
});
test('admin export exact current neutral bracket rejects monotonic gate change despite identical projected list',async()=>{
 const f=exportFixture('admin'),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');assert.ok(history.exportCandidate);
 const wait=deferred();f.wait(wait);const verify=lease.verifyExport(history);for(let i=0;i<5;i++)await tick();
 f.cap({vehicleId,range:'recent',contract:'opaque-v1',mode:'active',canMutate:true,canRecover:true,pending:false,gateRevision:'4'});wait.resolve(history.projection?{...history.projection,routeProjectionContract:'suppression-v1',range:'recent'}:list);
 assert.equal(await verify,false);assert.equal(lease.current(history),false);
});
test('captured old export callback after detail starts cannot create file; pending/review empty is not exportable',async()=>{
 const f=exportFixture(),fs=fileFixture(),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem});const tree=await renderSettled(h),old=exportButton(h,tree);
 f.detail(detail);h.button(tree,'Zakończona').props.onPress();await old.props.onPress();assert.equal(fs.calls.length,0);h.unmount();
 for(const flag of ['routeCommandPending','routeReviewRequired']){
  const f2=exportFixture(),fs2=fileFixture();f2.list({...list,trips:[route],[flag]:true});
  const h2=mountPanel(f2,'',{exportFileSystem:fs2.fileSystem});const t=await renderSettled(h2);assert.equal(exportButton(h2,t).props.disabled,true);await exportButton(h2,t).props.onPress();assert.equal(fs2.calls.length,0);h2.unmount();
 }
});
test('WWW optional async freshness guard runs before download click, stale leaves no download',async()=>{
 const formatted=actualExport.formatVisibleTripHistoryCsv({rows:[route],vehicleId,filters:{historyRange:'recent',periodFilter:'all',driverFiltered:false,shiftFilter:''},exportedAtMs:Date.parse('2026-01-03T12:00:00Z')});
 for(const stale of [false,true]){
  let checks=0,clicks=0,revokes=0;const anchor={click:()=>clicks++,remove(){}};
  const web={document:{body:{appendChild(){}},createElement:()=>anchor},URL:{createObjectURL:()=>'blob:fixture',revokeObjectURL:()=>revokes++},Blob:class{},setTimeout:fn=>fn()};
  const saved=await actualExport.saveVisibleTripHistoryFile({file:formatted,platform:'web',authorize:()=>true,authorizeFresh:async()=>++checks===1||!stale,web});
  assert.equal(saved.status,stale?'stale':'download-requested');assert.equal(clicks,stale?0:1);assert.equal(revokes,1);assert.equal(checks,2);
 }
});

test('filter change before rerender and during picker freshness await vetoes captured export callback',async()=>{
 const f=exportFixture(),picker=deferred(),fs=fileFixture({picker}),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem});
 const tree=await renderSettled(h),old=exportButton(h,tree);h.button(tree,'Paweł').props.onPress();await old.props.onPress();assert.equal(fs.calls.length,0);
 const selected=h.render(),task=exportButton(h,selected).props.onPress();for(let i=0;i<8;i++)await tick();assert.deepEqual(fs.calls,['picker']);
 const wait=deferred();f.wait(wait);picker.resolve({granted:true,directoryUri:'fixture-folder'});
 for(let i=0;i<5;i++)await tick();h.button(h.render(),'Wszyscy').props.onPress();wait.resolve({...list,trips:frozenTrips(f)});
 await task;assert.deepEqual(fs.calls,['picker']);assert.equal(fs.writes.length,0);h.unmount();
 function frozenTrips(f){return [{...route,driverKey:'P',driverName:'Fixture A',shiftNumber:1,startWarehouse:'=FIXTURE_A',endWarehouse:'PNT A'},{...route,id:'trip-2',driverKey:'M',driverName:'Fixture B',shiftNumber:2,startWarehouse:'UNICO',endWarehouse:'DC2'}]}
});
test('successful write followed by context loss is honestly saved-context-changed, not rollback or deletion',async()=>{
 const f=exportFixture(),writing=deferred(),fs=fileFixture({write:writing}),h=mountPanel(f,'',{exportFileSystem:fs.fileSystem});
 const tree=await renderSettled(h),task=exportButton(h,tree).props.onPress();for(let i=0;i<12;i++)await tick();
 assert.deepEqual(fs.calls,['picker','create','write']);assert.equal(fs.writes.length,1);f.rotate('fixture-secret');await f.authority.read();writing.resolve();await task;
 assert.match(h.textOf(h.render()),/Plik zapisano, ale kontekst zmienił się/);assert.equal(fs.writes.length,1);h.unmount();
});
test('admin neutral export proof requires exact bracket and remains current on unchanged verified projection',async()=>{
 const f=exportFixture('admin'),lease=f.runtime.attach(f.auth.snapshot),history=await lease.read(vehicleId,'recent');assert.ok(history.exportCandidate);
 assert.equal(await lease.verifyExport(history),true);assert.equal(lease.current(history),true);
 assert.equal(f.calls.filter(([url])=>url.includes('/route-commands/capability?')).length,3);
});

test('WWW context invalidated in queued microtask after fresh guard resolves cannot click download anchor',async()=>{
 const file=actualExport.formatVisibleTripHistoryCsv({rows:[route],vehicleId,filters:{historyRange:'recent',periodFilter:'all',driverFiltered:false,shiftFilter:''},exportedAtMs:Date.parse('2026-01-03T12:00:00Z')});
 let current=true,checks=0,scheduled=false,clicks=0,removed=0,revoked=0;
 const web={document:{body:{appendChild(){}},createElement:()=>({click:()=>clicks++,remove:()=>removed++})},URL:{createObjectURL:()=>'blob:fixture',revokeObjectURL:()=>revoked++},Blob:class{},setTimeout:fn=>fn()};
 const authorize=()=>{if(checks===2&&!scheduled){scheduled=true;queueMicrotask(()=>{current=false;});}return current;};
 const saved=await actualExport.saveVisibleTripHistoryFile({file,platform:'web',authorize,authorizeFresh:async()=>{checks++;return true;},web});
 assert.equal(saved.status,'stale');assert.equal(clicks,0);assert.equal(removed,1);assert.equal(revoked,1);assert.equal(checks,2);
});
