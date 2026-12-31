import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {createRouteAuthEpoch} from '../routeAuthEpoch.mjs';
import {createExpectedTokenRouteRead,readVersionedRouteProjection,PROJECTED_ROUTE_READ_ENABLED} from '../routeReadTransport.mjs';
const require=createRequire(import.meta.url),{transformSync}=require('@babel/core');
const source=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
const compiled=transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const admin={uid:actorId,role:'admin',disabled:false,email:'fixture@invalid',displayName:'Fixture'};
const req={actorId,vehicleId,token:'FIXTURE_SESSION',sequence:1,range:'recent',tripId:null,matched:false,authEpoch:1,role:'admin'};
const empty={vehicleId,registration:'FIXTURE',name:null,routeCommandPending:false,routeReviewRequired:false,trips:[],warehouseStops:[],routeProjectionContract:'suppression-v1',range:'recent'};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function mount({cached=null,me=async()=>admin,pinDisabled=true,login=async()=>admin,logout=async()=>{},stop=async()=>{},roleVehicle=true,removePin=async()=>{},pinStatus=async()=>({configured:true}),verifyPin=async()=>{},projectedFlag=PROJECTED_ROUTE_READ_ENABLED}={}){
 const cells=[],effects=[],epochs=[],calls=[],appEvents=[],store=new Map();
 if(cached)store.set('3gf-cached-user-v1',JSON.stringify(cached));
 if(pinDisabled)store.set('3gf-local-access-mode-v1','true');
 let cursor=0;
 const depsSame=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={
  useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},
  useRef(value){const i=cursor++;return cells[i]??={current:value}},
  useMemo(fn,deps){const i=cursor++;if(!depsSame(cells[i]?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value},
  useCallback(fn,deps){const i=cursor++;if(!depsSame(cells[i]?.deps,deps))cells[i]={deps,value:fn};return cells[i].value},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!depsSame(old?.deps,deps)){cells[i]={deps,effect:true};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},
  createElement(type,props,...children){return {type,props:props||{},children}}
 };
 const native=Object.fromEntries(['ActivityIndicator','ScrollView','SafeAreaView','Text','TextInput','TouchableOpacity','View'].map(x=>[x,x]));
 Object.assign(native,{Alert:{alert(){}},AppState:{currentState:'active',addEventListener:(name,fn)=>{appEvents.push(fn);return {remove(){}}}},Linking:{getInitialURL:async()=>null,addEventListener:()=>({remove(){}}),openURL:async()=>{}},NativeModules:{},Platform:{OS:'web'}});
 const storage={getItem:async k=>store.get(k)??null,setItem:async(k,v)=>{store.set(k,v)},removeItem:async k=>{if(k==='3gf-local-access-mode-v1')await removePin();store.delete(k)}};
 const authui=Object.fromEntries(['AuthButton','AuthCaption','AuthCard','AuthField','AuthHeader','AuthMessage','AuthScreen'].map(x=>[x,x]));
 const api={apiMe:async()=>{calls.push('me');return me()},apiLogin:async(...a)=>{calls.push('login');return login(...a)},apiLogout:async()=>{calls.push('logout');return logout()},apiGetGps:async()=>roleVehicle?[{id:vehicleId,registration:'FIXTURE'}]:[],apiGetMyGps:async()=>null,apiGetAdminPinStatus:async()=>pinStatus(),apiSetAdminPin:async()=>{calls.push('pin-set')},apiVerifyAdminPin:async()=>verifyPin()};
 const gps={getLocationDeviceToken:async()=>'',setLocationDeviceToken:async()=>{},getVehicleLocationConfig:async()=>({enabled:false}),getLocationDiagnostics:async()=>({}),getLocationPermissionQuality:async()=> 'precise',getGpsHealthEvidence:()=>null,getGpsTaskRegistration:async()=>null,startVehicleLocationTracking:async()=>{},stopVehicleLocationTracking:async()=>{calls.push('stop');return stop()},ensureVehicleLocationTracking:async()=>{}};
 const modules={react,'react-native':native,'react-native-webview':{WebView:'WebView'},'@react-native-async-storage/async-storage':storage,'./apiClient':api,'./LocationService':gps,'./TripHistoryPanel':'TripHistoryPanel','./MountedProjectedHistoryPanel':'MountedProjectedHistoryPanel','./warehouseLocations':{getWarehouseLocations:()=>[]},'./appUpdateVersion':{isNewerVersion:()=>false},'./liveMapHtml':{buildLiveMapHtml:()=>''},'./ui/AuthComponents':authui,'./ui/authFieldErrors':{getPinFieldErrors:()=>({})},'./app.json':{expo:{version:'1.4.23'}},'./routeAuthEpoch.mjs':{createRouteAuthEpoch:()=>{const e=createRouteAuthEpoch();epochs.push(e);return e}},'./routeReadTransport.mjs':{PROJECTED_ROUTE_READ_ENABLED:projectedFlag}};
 const out={};new Function('exports','require','fetch','setInterval','clearInterval',compiled)(out,n=>modules[n],async()=>{throw Error('unexpected network')},()=>1,()=>{});
 const render=()=>{cursor=0;const tree=out.default();effects.splice(0).forEach(f=>f());return tree};
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 const textOf=n=>Array.isArray(n)?n.map(textOf).join(''):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
 const button=(tree,label)=>flatten(tree).find(n=>['AuthButton','TouchableOpacity'].includes(n.type)&&textOf(n)===label);
 const field=(tree,label)=>flatten(tree).find(n=>n.type==='AuthField'&&n.props.label===label);
 return {render,button,field,panel:t=>flatten(t).find(n=>n.type==='TripHistoryPanel'),projectedPanel:t=>flatten(t).find(n=>n.type==='MountedProjectedHistoryPanel'),calls,epochs,appEvents,textOf,unmount:()=>{for(const c of cells)if(c?.effect)c.cleanup?.()}};
}
async function settle(h,n=5){let t;for(let i=0;i<n;i++){t=h.render();await tick()}return h.render()}
const authSnap=()=>({epoch:1,verified:true,actorId,role:'admin'});
const response=(body=empty,status=200,cache='no-store')=>({status,json:async()=>body,headers:{get:k=>k==='cache-control'?cache:null}});
function readHarness(){
 let current=req,token=req.token,auth=authSnap(),calls=[],reply=response();
 const args={enabled:true,apiBase:'https://fixture.invalid/api',getToken:async()=>token,getAuthSnapshot:()=>auth,getCurrent:()=>current,fetchImpl:async(...x)=>{calls.push(x);return typeof reply==='function'?reply(...x):reply},timeoutMs:1000};
 return {args,calls,setCurrent:c=>current=c,setToken:t=>token=t,setAuth:a=>auth=a,reply:r=>reply=r};
}
test('auth epoch never blesses cache or stale lease; disabled/invalid role fails closed and no token stored',()=>{
 const e=createRouteAuthEpoch();assert.equal(e.confirm(0,admin),false);const a=e.begin();assert.equal(e.snapshot().verified,false);
 assert.equal(e.confirm(a,admin),true);assert.deepEqual(e.snapshot(),{epoch:a,verified:true,actorId,role:'admin'});
 const b=e.begin();assert.equal(e.confirm(a,admin),false);assert.equal(e.confirm(b,{...admin,disabled:true}),false);
 assert.equal(e.snapshot().verified,false);assert.equal(Object.hasOwn(e.snapshot(),'token'),false);
});
test('mounted cached profile remains ordinary UI but route epoch unverified until real me success; default flag false',async()=>{
 const pending=deferred(),h=mount({cached:admin,me:()=>pending.promise});h.render();await tick();assert.equal(h.epochs[0].snapshot().verified,false);
 pending.reject(Error('offline'));const tree=await settle(h);assert.equal(h.epochs[0].snapshot().verified,false);assert.ok(h.panel(tree));assert.equal(h.panel(tree).props.routeReadEnabled,false);assert.equal(h.panel(tree).props.isAdmin,true);
 const h2=mount({cached:admin,me:async()=>({...admin,role:'employee'})});const verified=await settle(h2);assert.equal(h2.epochs[0].snapshot().role,'employee');assert.ok(h2.panel(verified));assert.equal(h2.panel(verified).props.isAdmin,false);assert.equal(h2.panel(verified).props.routeReadEnabled,false);
});
test('mounted login and logout invalidate synchronously while legacy user/auth flows remain',async()=>{
 const login=deferred(),logout=deferred(),h=mount({me:async()=>{throw Object.assign(Error('no session'),{status:401})},login:()=>login.promise,logout:()=>h.calls.filter(x=>x==='logout').length===1?undefined:logout.promise});
 let tree=await settle(h);h.field(tree,'Adres e-mail').props.onChangeText('fixture@invalid');h.field(tree,'Hasło').props.onChangeText('fixture-secret');tree=h.render();
 const p=h.button(tree,'ZALOGUJ SIĘ').props.onPress();assert.equal(h.epochs[0].snapshot().verified,false);login.resolve(admin);await p;
 tree=await settle(h);assert.equal(h.epochs[0].snapshot().verified,true);assert.ok(h.panel(tree));
 const q=h.button(tree,'WYLOGUJ').props.onPress();assert.equal(h.epochs[0].snapshot().verified,false);logout.resolve();await q;tree=await settle(h);assert.equal(h.panel(tree),undefined);
});
test('mounted PIN reauthentication rotates epoch before login; wrong identity never verifies and successful reset remains existing flow',async()=>{
 const pending=deferred(),h=mount({cached:admin,pinDisabled:false,login:()=>pending.promise});let tree=await settle(h);
 assert.equal(h.epochs[0].snapshot().verified,true);
 for(const [label,value] of [['Hasło administratora','fixture-secret'],['Nowy 4-cyfrowy PIN','1234'],['Powtórz nowy PIN','1234']])h.field(tree,label).props.onChangeText(value);
 tree=h.render();const p=h.button(tree,'POTWIERDŹ HASŁEM I ZRESETUJ PIN').props.onPress();assert.equal(h.epochs[0].snapshot().verified,false);pending.resolve(admin);await p;
 tree=await settle(h);assert.equal(h.epochs[0].snapshot().verified,true);assert.equal(h.calls.includes('pin-set'),true);assert.ok(h.panel(tree));
 const h2=mount({cached:admin,pinDisabled:false,login:async()=>({...admin,uid:other})});let t2=await settle(h2);
 for(const [label,value] of [['Hasło administratora','fixture-secret'],['Nowy 4-cyfrowy PIN','1234'],['Powtórz nowy PIN','1234']])h2.field(t2,label).props.onChangeText(value);
 await h2.button(h2.render(),'POTWIERDŹ HASŁEM I ZRESETUJ PIN').props.onPress();assert.equal(h2.epochs[0].snapshot().verified,false);assert.equal(h2.calls.includes('pin-set'),false);assert.equal(h2.panel(await settle(h2)),undefined);
});
test('mounted unmount invalidates in-flight me; new mount independently verifies',async()=>{
 const pending=deferred(),h=mount({cached:admin,me:()=>pending.promise});h.render();await tick();h.unmount();pending.resolve(admin);await tick();assert.equal(h.epochs[0].snapshot().verified,false);
 const h2=mount({me:async()=>({...admin,uid:other})});await settle(h2);assert.equal(h2.epochs[0].snapshot().actorId,other);
});
test('strict ordinary versioned projection only explicit range/contract and no-store, no inferred capability',()=>{
 for(const bad of [{...empty,routeProjectionContract:'unknown'},{...empty,range:'older'},{...empty,routeProjectionContract:'legacy-v1',routeCommandPending:true},{...empty,proof:'private'}])
  assert.equal(readVersionedRouteProjection({status:200,body:bad,cacheControl:'no-store'},req,req).kind,'error');
 const old={...empty};delete old.routeProjectionContract;delete old.range;
 assert.equal(readVersionedRouteProjection({status:200,body:old,cacheControl:'no-store'},req,req).kind,'error');
 assert.equal(readVersionedRouteProjection({status:200,body:empty,cacheControl:'public'},req,req).kind,'error');
 const verified=readVersionedRouteProjection({status:200,body:empty,cacheControl:'no-store, no-cache'},req,req);
 assert.equal(verified.kind,'verified');assert.equal(verified.routeProjectionContract,'suppression-v1');assert.equal(verified.actionsEnabled,false);
 assert.equal(readVersionedRouteProjection({status:200,body:empty,cacheControl:'no-store'},req,{...req,authEpoch:2}).kind,'stale');
});
test('expected-token GET adapter default off, exact path/status/header, no capability or mutation dispatch',async()=>{
 const h=readHarness(),off=createExpectedTokenRouteRead({...h.args,enabled:undefined});assert.equal(PROJECTED_ROUTE_READ_ENABLED,false);assert.equal((await off(req)).code,'ROUTE_READ_DISABLED');assert.equal(h.calls.length,0);
 const read=createExpectedTokenRouteRead(h.args);const r=await read(req);assert.equal(r.kind,'verified');assert.equal(h.calls.length,1);assert.equal(h.calls[0][0],'https://fixture.invalid/api/gps/'+vehicleId+'/trips?range=recent');assert.equal(h.calls[0][1].method,'GET');assert.equal(h.calls[0][1].headers.Authorization,'Bearer '+req.token);
 h.reply(response({error:'GPS_VEHICLE_FORBIDDEN'},403));assert.equal((await read(req)).code,'AUTH_REQUIRED');
});
test('expected-token guard blocks stale token/role/epoch, late rejected response and timeout before token dispatch',async()=>{
 const h=readHarness();const read=createExpectedTokenRouteRead(h.args);
 h.setAuth({...authSnap(),verified:false});assert.equal((await read(req)).kind,'stale');assert.equal(h.calls.length,0);
 h.setAuth(authSnap());h.setToken('rotated');assert.equal((await read(req)).kind,'stale');assert.equal(h.calls.length,0);
 h.setToken(req.token);h.reply(()=>{h.setCurrent({...req,sequence:2});throw Error('private')});assert.equal((await read(req)).kind,'stale');assert.equal(h.calls.length,1);
 h.setCurrent(req);h.reply(()=>{h.setToken('rotated');return response()});assert.equal((await read(req)).kind,'stale');assert.equal(h.calls.length,2);
 h.setToken(req.token);const wait=deferred(),timed=createExpectedTokenRouteRead({...h.args,getToken:()=>wait.promise,timeoutMs:5});assert.equal((await timed(req)).kind,'stale');wait.resolve(req.token);await tick();assert.equal(h.calls.length,2);
});

test('mounted background PIN lock synchronously invalidates route epoch without changing existing lock or GPS',async()=>{
 const h=mount({cached:admin,pinDisabled:false});let tree=await settle(h);
 h.field(tree,'4-cyfrowy PIN').props.onChangeText('1234');await h.button(h.render(),'ODBLOKUJ 3gf').props.onPress();tree=await settle(h);assert.ok(h.panel(tree));assert.equal(h.epochs[0].snapshot().verified,true);
 await h.appEvents.at(-1)('background');assert.equal(h.epochs[0].snapshot().verified,false);assert.equal(h.panel(await settle(h)),undefined);
});
test('expected-token bounded response timeout aborts injected GET and ignores late body',async()=>{
 const h=readHarness(),wait=deferred();h.reply(()=>wait.promise);
 const read=createExpectedTokenRouteRead({...h.args,timeoutMs:5});const p=read(req);const r=await p;
 assert.equal(r.kind,'stale');assert.equal(h.calls.length,1);assert.equal(h.calls[0][1].signal.aborted,true);
 wait.resolve(response());await tick();assert.equal(h.calls.length,1);
});

test('mounted enabling local PIN lock fences route epoch before storage await; legacy panel locks only after write',async()=>{
 const pending=deferred(),h=mount({cached:admin,pinDisabled:true,removePin:()=>pending.promise});const tree=await settle(h);
 assert.ok(h.panel(tree));assert.equal(h.epochs[0].snapshot().verified,true);
 const p=h.button(tree,'WŁĄCZ BLOKADĘ PIN').props.onPress();
 assert.equal(h.epochs[0].snapshot().verified,false);assert.ok(h.panel(h.render()));assert.equal(h.calls.includes('stop'),false);assert.equal(h.calls.includes('logout'),false);
 pending.resolve();await p;assert.equal(h.panel(await settle(h)),undefined);
});
test('mounted current verified PIN status 401/403 invalidates only route epoch, not ordinary cached profile',async()=>{
 for(const status of [401,403]){
  const wait=deferred(),h=mount({cached:admin,pinDisabled:true,pinStatus:()=>wait.promise});
  const tree=await settle(h);assert.ok(h.panel(tree));assert.equal(h.epochs[0].snapshot().verified,true);
  wait.reject(Object.assign(Error('fixture PIN status'),{status}));await tick();
  assert.equal(h.epochs[0].snapshot().verified,false);assert.ok(h.panel(await settle(h)));assert.equal(h.calls.includes('logout'),false);
 }
});
test('mounted current PIN verify 401/403 invalidates route epoch while legacy PIN remains locked',async()=>{
 for(const status of [401,403]){
  const wait=deferred(),h=mount({cached:admin,pinDisabled:false,verifyPin:()=>wait.promise});
  let tree=await settle(h);assert.equal(h.epochs[0].snapshot().verified,true);
  h.field(tree,'4-cyfrowy PIN').props.onChangeText('1234');tree=h.render();const p=h.button(tree,'ODBLOKUJ 3gf').props.onPress();
  wait.reject(Object.assign(Error('fixture PIN verify'),{status}));await p;
  assert.equal(h.epochs[0].snapshot().verified,false);assert.equal(h.panel(await settle(h)),undefined);assert.equal(h.calls.includes('logout'),false);
 }
});
test('mounted late PIN status/verify 401 cannot invalidate newer authenticated route epoch',async()=>{
 const oldStatus=deferred();let statusCalls=0;
 const h=mount({cached:admin,pinDisabled:true,pinStatus:()=>++statusCalls===1?oldStatus.promise:Promise.resolve({configured:true}),login:async()=>({...admin,uid:other})});
 let tree=await settle(h);assert.equal(h.epochs[0].snapshot().verified,true);
 await h.button(tree,'WYLOGUJ').props.onPress();tree=await settle(h);h.field(tree,'Adres e-mail').props.onChangeText('fixture@invalid');h.field(tree,'Hasło').props.onChangeText('fixture-secret');
 await h.button(h.render(),'ZALOGUJ SIĘ').props.onPress();await settle(h);assert.equal(h.epochs[0].snapshot().actorId,other);
 oldStatus.reject(Object.assign(Error('late PIN status'),{status:401}));await tick();assert.equal(h.epochs[0].snapshot().actorId,other);
 const oldVerify=deferred(),h2=mount({cached:admin,pinDisabled:false,verifyPin:()=>oldVerify.promise});let t2=await settle(h2);
 h2.field(t2,'4-cyfrowy PIN').props.onChangeText('1234');const verify=h2.button(h2.render(),'ODBLOKUJ 3gf').props.onPress();t2=h2.render();
 for(const [label,value] of [['Hasło administratora','fixture-secret'],['Nowy 4-cyfrowy PIN','1234'],['Powtórz nowy PIN','1234']])h2.field(t2,label).props.onChangeText(value);
 await h2.button(h2.render(),'POTWIERDŹ HASŁEM I ZRESETUJ PIN').props.onPress();const newEpoch=h2.epochs[0].snapshot();assert.equal(newEpoch.verified,true);
 oldVerify.reject(Object.assign(Error('late PIN verify'),{status:401}));await verify;assert.deepEqual(h2.epochs[0].snapshot(),newEpoch);
});

test('mounted PIN status started from unverified cache cannot revoke later current verified me; non-auth PIN error stays scoped',async()=>{
 const me=deferred(),status=deferred();let count=0;
 const h=mount({cached:admin,me:()=>me.promise,pinStatus:()=>++count===1?status.promise:Promise.resolve({configured:true})});h.render();await tick();h.render();await tick();
 assert.equal(h.epochs[0].snapshot().verified,false);me.resolve({...admin});await settle(h);const verified=h.epochs[0].snapshot();assert.equal(verified.verified,true);
 status.reject(Object.assign(Error('late cached status'),{status:403}));await tick();assert.deepEqual(h.epochs[0].snapshot(),verified);
 const h2=mount({cached:admin,pinDisabled:false,verifyPin:async()=>{throw Object.assign(Error('PIN_INVALID'),{status:400})}});let tree=await settle(h2);const before=h2.epochs[0].snapshot();
 h2.field(tree,'4-cyfrowy PIN').props.onChangeText('1234');await h2.button(h2.render(),'ODBLOKUJ 3gf').props.onPress();assert.deepEqual(h2.epochs[0].snapshot(),before);
});

test('actual TelematicsApp default retains legacy panel; synthetic flag mounts only read-only projected panel with auth authority',async()=>{
 const off=mount();const normal=await settle(off);assert.ok(off.panel(normal));assert.equal(off.projectedPanel(normal),undefined);off.unmount();
 const on=mount({projectedFlag:true});const active=await settle(on);const projected=on.projectedPanel(active);assert.ok(projected);assert.equal(on.panel(active),undefined);
 assert.equal(projected.props.getRouteAuthSnapshot().verified,true);assert.equal(typeof projected.props.subscribeRouteAuth,'function');assert.equal(projected.props.vehicleId,vehicleId);on.unmount();
});
