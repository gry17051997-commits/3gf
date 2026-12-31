import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as actualHistory from '../historyEvidence.js';
import * as actualFilters from '../tripHistoryFilters.js';
import * as actualExport from '../visibleTripHistoryExport.mjs';
import {getMountedRouteReadRuntime,PROJECTION_SEEN_KEY} from '../routeMountedReadRuntime.mjs';
import {createRouteAuthEpoch} from '../routeAuthEpoch.mjs';
import {createRouteExpectedTokenAuthority} from '../routeExpectedTokenAuthority.mjs';


const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',tripId='trip-1';
const journalKey='3gf-route-command-v1:'+actorId+':'+vehicleId;
const user={uid:actorId,role:'admin',disabled:false,email:'fixture',displayName:'Fixture',personKey:'fixture'};
const start='2026-01-01T00:00:00.000Z',end='2026-01-01T00:15:00.000Z';
const route={id:tripId,vehicleId,driverKey:null,driverName:null,driverColor:null,shiftDate:null,shiftNumber:null,shiftStartedAt:null,shiftEndedAt:null,
 startedAt:start,endedAt:end,pointCount:2,distanceKm:1,distanceMetersExact:1000,durationSeconds:900,drivingSeconds:900,stopSeconds:0,
 averageSpeedKmh:4,averageIncludingStopsKmh:4,maxSpeedKmh:20,startWarehouse:null,endWarehouse:null,completed:true,activityStatus:'completed',
 start:{latitude:51,longitude:16.9},end:{latitude:51.01,longitude:16.91},stops:[],timingEvidence:null};
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const committed={...pending,state:'committed',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const journal={actorId,vehicleId,commandId,tripId,stage:'uncertain'};
const now=1700000000000,expires=(Math.floor(now/150000)+2)*150000,proofRevision='a'.repeat(64);
const preview={ok:true,eligibility:'CONFIRMABLE',mutationEnabled:true,vehicleId,tripId,range:'recent',startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString(),pointCount:3,activityStatus:'completed',snapshotAt:new Date(now).toISOString(),proofRevision,expiresAt:new Date(expires).toISOString()};
const confirm=(lease,action,selection)=>lease.confirmCommand({action,confirmation:{reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'}[action],commandId,tripId,...(action==='reserve'?{selection}:{})});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture({role='admin',commands=true,initialCommand=null,initialJournal=null,initialHidden=false,foreign=false,managementItems=[],reviewRequired=false,unselectableCount=0,managementOverride=null,activeRoute=false,initialMode='active'}={}){
 const profile={...user,role},auth=createRouteAuthEpoch();auth.confirm(auth.begin(),profile);
 let token='fixture-token',command=initialCommand,gate=initialCommand?.state==='pending'?3:2,hidden=initialHidden,restoredRow=null,mode=initialMode,wall=now,mono=0,listWait=null,postWait=null;
 const backing=new Map(initialJournal?[[journalKey,JSON.stringify(initialJournal)]]:[]),storage={getItem:async k=>backing.get(k)??null,setItem:async(k,v)=>backing.set(k,v),removeItem:async k=>backing.delete(k)};
 const authority=createRouteExpectedTokenAuthority(async()=>token),calls=[];
 const response=(body,cache='no-store',status=200)=>({status,json:async()=>body,headers:{get:k=>k==='cache-control'?cache:null}});
 const list=range=>({vehicleId,registration:'FIXTURE',name:null,routeProjectionContract:'suppression-v1',range,routeCommandPending:command?.state==='pending',routeReviewRequired:false,trips:hidden?[]:[restoredRow??(activeRoute?{...route,completed:false,activityStatus:'historical_unconfirmed'}:route)],warehouseStops:[]});
 const fetchRead=async(url,o)=>{
  assert.equal(o.method,'GET');calls.push({kind:'GET',url});
  if(url.endsWith('/me'))return response({user:profile},'private, no-store');
  if(url.includes('/capability?'))return response({vehicleId,range:url.endsWith('older')?'older':'recent',contract:'opaque-v1',mode,canMutate:mode==='active',canRecover:true,pending:command?.state==='pending',gateRevision:String(gate)});
  if(url.includes('/preview?'))return response(preview);
  if(url.includes('/management?'))return response(managementOverride??{vehicleId,range:'recent',items:managementItems,reviewRequired,unselectableCount});
  if(url.endsWith('/pending'))return response({pending:command?.state==='pending',command:command?.state==='pending'&&!foreign?command:null});
  if(url.endsWith('/route-commands/'+commandId))return command?response({command}):response({error:'ROUTE_COMMAND_NOT_FOUND'},'no-store',404);
  if(url.includes('/trips?range=')){if(listWait)await listWait.promise;return response(list(url.endsWith('older')?'older':'recent'));}
  if(url.includes('/trips/'))return response({error:'TRIP_HIDDEN'},'no-store',410);
  throw Error('unexpected GET');
 };
 const commandFixtureFetch=async(url,o)=>{
  assert.equal(o.method,'POST');assert.equal(o.redirect,'error');const stored=JSON.parse(backing.get(journalKey));calls.push({kind:'POST',url,body:JSON.parse(o.body),stored});
  const body=JSON.parse(o.body);
  if(url.endsWith('/reserve')){
   assert.equal(stored.stage,'uncertain');assert.equal(stored.tripId,body.tripId);
   command={...pending,tripId:body.tripId,kind:body.kind,...(body.kind==='restore'?{expectedRevision:'1'}:{})};gate=3;
  }else if(url.endsWith('/execute')){
   assert.equal(stored.stage,'action-uncertain');
   const restore=command.kind==='restore';command={...command,state:'committed',outcome:{ok:true,...(restore?{}:{id:command.id}),vehicleId,tripId:command.tripId,revision:restore?'2':'1',restored:restore}};
   gate=4;hidden=!restore;if(restore)restoredRow={...route,id:command.tripId};
  }else if(url.endsWith('/cancel')){
   assert.equal(stored.stage,'action-uncertain');command={...command,state:'cancelled',outcome:{error:'ROUTE_COMMAND_CANCELLED'}};gate=4;
  }else throw Error('unexpected POST');
  if(postWait)await postWait.promise;
  return response({command});
 };
 const config={enabled:true,storage,apiBase:'https://fixture.invalid/api',getToken:authority.read,peekToken:authority.current,getTokenGeneration:authority.version,fetchRead,clock:()=>({wall,mono}),...(commands?{commandFixtureOnly:true,commandFixtureFetch}:{})};
 return {config,runtime:getMountedRouteReadRuntime(config),auth,authority,storage,backing,calls,listWait:x=>listWait=x,postWait:x=>postWait=x,mode:x=>mode=x,
  rotate:x=>{const end=authority.beginChange();token=x;end()},advance:x=>{wall+=x;mono+=x}};
}
const posts=f=>f.calls.filter(x=>x.kind==='POST');
async function prepare(lease,history){
 const selecting=lease.prepareSelection(history,{kind:'hide',commandId,tripId});assert.equal(lease.current(history),false);
 const selected=await selecting;assert.equal(selected.kind,'selection-observed');return selected.ticket;
}

const require=createRequire(import.meta.url),{transformSync}=require('@babel/core');
const source=readFileSync(new URL('../MountedProjectedHistoryPanel.js',import.meta.url),'utf8');
const compiled=transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
function mount(f){
 const out={},cells=[],effects=[];let cursor=0;
 const deps=(a,b)=>a&&b&&a.length===b.length&&a.every((x,i)=>Object.is(x,b[i]));
 const react={useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}]},useRef(value){const i=cursor++;return cells[i]??={current:value}},
 useEffect(fn,d){const i=cursor++,old=cells[i];if(!deps(old?.deps,d)){cells[i]={deps:d,effect:true};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn()})}},createElement(type,props,...children){return {type,props:props||{},children}},Fragment:'Fragment'};
 const native={Text:'Text',View:'View',TouchableOpacity:'TouchableOpacity',Platform:{OS:'android'}};
 const runtimeFactory=()=>f.runtime,props={vehicleId,vehicleRegistration:'FIXTURE',getRouteAuthSnapshot:f.auth.snapshot,subscribeRouteAuth:f.auth.subscribe,runtimeFactory,subscribeToken:f.authority.subscribe,fixtureCommandIdFactory:()=>commandId,viewNow:()=>Date.parse('2026-01-03T12:00:00Z')};
 const modules={react,'react-native':native,'./mountedRouteReadRuntime':{mountedRouteReadRuntime:runtimeFactory},'./apiClient':{subscribeRouteExpectedToken:f.authority.subscribe},'./ReadOnlyProjectedTripDetail':'ReadOnlyProjectedTripDetail','./tripHistoryFilters':actualFilters,'./historyEvidence.js':actualHistory,'./visibleTripHistoryExport.mjs':actualExport,'expo-file-system/legacy':{}};
 new Function('exports','require','setInterval','clearInterval',compiled)(out,n=>modules[n],()=>1,()=>{});
 const render=()=>{cursor=0;const tree=out.default(props);effects.splice(0).forEach(fn=>fn());return tree};
 const textOf=n=>Array.isArray(n)?n.map(textOf).join(' '):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
 return {render,textOf,button,unmount:()=>{for(const c of cells)if(c?.effect)c.cleanup?.()}};
}
async function settle(h,n=10){let tree=h.render();for(let i=0;i<n;i++)await tick();return h.render();}
const summary=(label)=>({startedAt:start,endedAt:end,startWarehouse:label,endWarehouse:'DC2',distanceMeters:1000});
const item=(id,label,mark)=>({tripId:id,handle:'v1.1700000060000.'+mark.repeat(64),expiresAt:new Date(now+60000).toISOString(),summary:summary(label)});
test('actual mounted admin hide is reversible and requires distinct fresh explicit reserve then execute; duplicate presses do not send',async()=>{
 const f=fixture(),h=mount(f);let tree=await settle(h);
 const hide=h.button(tree,'UKRYJ TRASĘ');assert.ok(hide);hide.props.onPress();hide.props.onPress();tree=await settle(h);
 assert.match(h.textOf(tree),/Punkty GPS pozostają zapisane/);assert.equal(posts(f).length,0);
 const reserveButton=h.button(tree,'POTWIERDŹ ZAMIAR UKRYCIA');assert.ok(reserveButton);reserveButton.props.onPress();reserveButton.props.onPress();tree=await settle(h,20);
 assert.equal(posts(f).length,1);assert.equal(posts(f)[0].body.kind,'hide');assert.match(h.textOf(tree),/Własne polecenie ukrycia oczekuje/);
 assert.equal(h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);assert.equal(h.button(tree,'UKRYJ TRASĘ'),undefined);
 const execute=h.button(tree,'WYKONAJ UKRYCIE');assert.ok(execute);execute.props.onPress();execute.props.onPress();tree=await settle(h,25);
 assert.equal(posts(f).length,2);assert.equal(posts(f)[1].body.confirmation,'EXECUTE_ONE_ROUTE_COMMAND');assert.ok(!f.backing.has(journalKey));
 assert.match(h.textOf(tree),/Stan polecenia uzgodniony/);assert.match(h.textOf(tree),/Brak przejazdów w potwierdzonym zakresie/);assert.doesNotMatch(h.textOf(tree),new RegExp(commandId+'|'+tripId+'|'+proofRevision+'|fixture-token'));h.unmount();
});
test('synthetic new management summary permits human-selected distinct restore, never displays raw IDs/handles',async()=>{
 const items=[item('trip-1','MAGAZYN A','b'),item('trip-2','MAGAZYN B','c')],f=fixture({initialHidden:true,managementItems:items}),h=mount(f);
 let tree=await settle(h);h.button(tree,'PRZYWRÓĆ UKRYTĄ TRASĘ').props.onPress();tree=await settle(h);
 assert.match(h.textOf(tree),/MAGAZYN A/);assert.match(h.textOf(tree),/MAGAZYN B/);assert.doesNotMatch(h.textOf(tree),/trip-[12]|v1\.1700000060000/);assert.equal(posts(f).length,0);
 h.button(tree,'MAGAZYN B').props.onPress();tree=h.render();assert.match(h.textOf(tree),/MAGAZYN B/);assert.doesNotMatch(h.textOf(tree),/MAGAZYN A|trip-2|v1\./);
 h.button(tree,'POTWIERDŹ ZAMIAR PRZYWRÓCENIA').props.onPress();tree=await settle(h,20);
 assert.equal(posts(f).length,1);assert.equal(posts(f)[0].body.kind,'restore');assert.equal(posts(f)[0].body.tripId,'trip-2');assert.equal(posts(f)[0].body.handle,items[1].handle);assert.ok(!JSON.stringify([...f.backing]).includes(items[1].handle));
 assert.match(h.textOf(tree),/MAGAZYN B/);h.button(tree,'WYKONAJ PRZYWRÓCENIE').props.onPress();tree=await settle(h,25);
 assert.equal(posts(f).length,2);assert.match(h.textOf(tree),/Przejazdy w potwierdzonym zakresie: 1/);assert.ok(!f.backing.has(journalKey));h.unmount();
});
test('management review, duplicates, malformed bounds/scope and old shape hold; no raw selectable identifiers',async()=>{
 for(const mode of ['review','duplicate','visual-duplicate','bad-label','bad-distance','bad-scope','old-shape']){
  const first=item('trip-1','MAGAZYN A','b'),second=item('trip-2',mode==='duplicate'?'MAGAZYN A':mode==='visual-duplicate'?'MAGAZYN\u200b A':'MAGAZYN B','c');
  if(mode==='bad-label')second.summary.startWarehouse=' bad ';
  if(mode==='bad-distance')second.summary.distanceMeters=1000000001;
  const response={vehicleId:mode==='bad-scope'?'40000000-0000-0000-0000-000000000004':vehicleId,range:'recent',items:[first,second],reviewRequired:mode==='review',unselectableCount:mode==='review'?1:0};
  const f=fixture({initialHidden:true,managementOverride:mode==='old-shape'?{items:[first]}:response}),h=mount(f);
  let tree=await settle(h);h.button(tree,'PRZYWRÓĆ UKRYTĄ TRASĘ').props.onPress();tree=await settle(h);
  assert.equal(h.button(tree,'MAGAZYN A'),undefined,mode);assert.equal(h.button(tree,'POTWIERDŹ ZAMIAR PRZYWRÓCENIA'),undefined,mode);
  assert.equal(posts(f).length,0,mode);assert.doesNotMatch(h.textOf(tree),/trip-[12]|v1\.1700000060000/,mode);h.unmount();
 }
});
test('restart own pending performs no auto replay or status/execute; explicit recover permits cancel only without human summary',async()=>{
 const f=fixture({initialCommand:pending,initialJournal:journal}),h=mount(f);
 let tree=await settle(h);assert.equal(posts(f).length,0);assert.equal(f.calls.filter(x=>x.url.endsWith('/route-commands/'+commandId)).length,0);
 assert.equal(h.button(tree,'UKRYJ TRASĘ'),undefined);assert.equal(h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
 h.button(tree,'UZGODNIJ STAN POLECENIA').props.onPress();tree=await settle(h);
 assert.match(h.textOf(tree),/opis trasy nie jest dostępny/);assert.equal(h.button(tree,'WYKONAJ UKRYCIE'),undefined);const cancel=h.button(tree,'ANULUJ POLECENIE');assert.ok(cancel);
 cancel.props.onPress();tree=await settle(h,25);assert.equal(posts(f).length,1);assert.equal(posts(f)[0].body.confirmation,'CANCEL_ONE_ROUTE_COMMAND');assert.ok(!f.backing.has(journalKey));assert.match(h.textOf(tree),/Przejazdy w potwierdzonym zakresie: 1/);h.unmount();
});
test('foreign pending neutral, nonadmin/default no controls and incomplete visible trip cannot be hidden',async()=>{
 const foreignFixture=fixture({initialCommand:pending,foreign:true}),fh=mount(foreignFixture);let tree=await settle(fh);
 fh.button(tree,'UZGODNIJ STAN POLECENIA').props.onPress();tree=await settle(fh);assert.match(fh.textOf(tree),/Inne polecenie oczekuje/);assert.equal(fh.button(tree,'ANULUJ POLECENIE'),undefined);assert.equal(posts(foreignFixture).length,0);assert.doesNotMatch(fh.textOf(tree),new RegExp(commandId+'|'+tripId));fh.unmount();
 for(const opts of [{role:'employee'},{commands:false},{activeRoute:true},{initialMode:'drain'}]){
  const f=fixture(opts),h=mount(f);const tree=await settle(h);assert.equal(h.button(tree,'UKRYJ TRASĘ'),undefined);
  if(!opts.activeRoute)assert.equal(h.button(tree,'PRZYWRÓĆ UKRYTĄ TRASĘ'),undefined);
  assert.equal(posts(f).length,0);if(opts.role==='employee')assert.ok(f.calls.every(x=>!x.url.includes('/route-commands/')));h.unmount();
 }
});
test('filter/scope invalidates stale captured confirmation and no automatic replay after ambiguous response',async()=>{
 const f=fixture(),h=mount(f);let tree=await settle(h);
 h.button(tree,'UKRYJ TRASĘ').props.onPress();tree=await settle(h);const old=h.button(tree,'POTWIERDŹ ZAMIAR UKRYCIA');
 h.button(tree,'Paweł').props.onPress();old.props.onPress();assert.equal(posts(f).length,0);h.unmount();
 const second=fixture(),sh=mount(second);tree=await settle(sh);sh.button(tree,'UKRYJ TRASĘ').props.onPress();tree=await settle(sh);
 const waiting=deferred();second.postWait(waiting);const reserve=sh.button(tree,'POTWIERDŹ ZAMIAR UKRYCIA');reserve.props.onPress();for(let i=0;i<8;i++)await tick();
 waiting.reject(Error('synthetic lost ACK'));tree=await settle(sh,20);
 assert.equal(posts(second).length,1);assert.match(sh.textOf(tree),/Nie potwierdzono wyniku/);assert.equal(sh.button(tree,'WYKONAJ UKRYCIE'),undefined);assert.ok(second.backing.has(journalKey));
 sh.unmount();
});

test('stale auth before explicit reserve and capability changes to drain before execute deny old captured actions',async()=>{
 const f=fixture(),h=mount(f);let tree=await settle(h);h.button(tree,'UKRYJ TRASĘ').props.onPress();tree=await settle(h);
 const reserve=h.button(tree,'POTWIERDŹ ZAMIAR UKRYCIA');f.auth.invalidate();reserve.props.onPress();assert.equal(posts(f).length,0);h.unmount();
 const next=fixture(),n=mount(next);tree=await settle(n);n.button(tree,'UKRYJ TRASĘ').props.onPress();tree=await settle(n);
 n.button(tree,'POTWIERDŹ ZAMIAR UKRYCIA').props.onPress();tree=await settle(n,20);const execute=n.button(tree,'WYKONAJ UKRYCIE');assert.ok(execute);
 next.mode('drain');execute.props.onPress();tree=await settle(n,20);assert.equal(posts(next).length,1);assert.ok(next.backing.has(journalKey));assert.equal(n.button(tree,'WYKONAJ UKRYCIE'),undefined);
 n.button(tree,'UZGODNIJ STAN POLECENIA').props.onPress();tree=await settle(n);assert.equal(n.button(tree,'WYKONAJ UKRYCIE'),undefined);assert.ok(n.button(tree,'ANULUJ POLECENIE'));n.unmount();
});
