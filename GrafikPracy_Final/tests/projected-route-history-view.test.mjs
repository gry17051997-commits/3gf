import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {readProjectedResponse,readClearReceipt} from '../projectedRouteHistory.mjs';
import {createProjectedRouteHistoryView} from '../projectedRouteHistoryView.mjs';
const require=createRequire(import.meta.url),{transformSync}=require('@babel/core');
const source=readFileSync(new URL('../FixtureProjectedRouteHistoryPanel.js',import.meta.url),'utf8');
const compiled=transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',other='30000000-0000-0000-0000-000000000003';
const req={actorId,vehicleId,token:'PRIVATE_SESSION',sequence:1,range:'recent',tripId:null,matched:false},now=Date.parse('2026-01-03T00:00:00Z');
const trip=(id='trip-20',extra={})=>({id,vehicleId,driverKey:'P',driverName:'Fixture',driverColor:null,shiftDate:'2026-01-01',shiftNumber:1,shiftStartedAt:null,shiftEndedAt:null,
 startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z',pointCount:1,distanceKm:1,distanceMetersExact:1000,durationSeconds:600,
 drivingSeconds:600,stopSeconds:0,averageSpeedKmh:6,averageIncludingStopsKmh:6,maxSpeedKmh:10,startWarehouse:'PNT A',endWarehouse:'DC2',
 completed:true,activityStatus:'completed',start:{latitude:51,longitude:17},end:{latitude:51,longitude:17},stops:[],timingEvidence:null,...extra});
const list=(rows=[trip()],extra={})=>({vehicleId,registration:'FIXTURE',name:null,routeCommandPending:false,routeReviewRequired:false,trips:rows,warehouseStops:[],...extra});
const read=(scope=req,body=list())=>({scope,result:readProjectedResponse({status:200,body},scope,scope)});
const cap=(scope=req)=>({scope,result:{kind:'capability-verified',protocol:'opaque-v1',actionsEnabled:false}});
const noPending=(scope=req)=>({scope,result:{kind:'no-pending-observed',actionsEnabled:false}});
const view=(extra={})=>createProjectedRouteHistoryView({current:req,read:read(),capability:cap(),recovery:noPending(),isAdmin:true,now,...extra});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {resolve,promise}};
function harness(initial=view(),fixtureOnly=true){
 let model=initial,cursor=0;const cells=[],effects=[],calls=[];
 const react={
  useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
  useRef(value){const i=cursor++;return cells[i]??={current:value};},
  useEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||old.deps.length!==deps.length||deps.some((v,j)=>!Object.is(v,old.deps[j]))){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn();});}},
  createElement(type,props,...children){return {type,props:props||{},children};}
 };
 const native=Object.fromEntries(['View','Text','TouchableOpacity','TextInput'].map(n=>[n,n]));
 const modules={react,'react-native':native},out={};new Function('exports','require',compiled)(out,n=>modules[n]);
 let actionImpl=()=>undefined;
 const render=()=>{cursor=0;const tree=out.default({fixtureOnly,model,onAction:i=>{calls.push(['action',i]);return actionImpl(i)},onRefresh:()=>calls.push(['refresh']),onExport:x=>calls.push(['export',x]),onFilter:x=>calls.push(['filter',x])});effects.splice(0).forEach(f=>f());return tree;};
 const flatten=n=>Array.isArray(n)?n.flatMap(flatten):n&&typeof n==='object'?[n,...n.children.flatMap(flatten)]:[];
 const textOf=n=>Array.isArray(n)?n.map(textOf).join(''):n&&typeof n==='object'?textOf(n.children):typeof n==='string'||typeof n==='number'?String(n):'';
 const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n)===label);
 return {render,textOf,button,input:tree=>flatten(tree).find(n=>n.type==='TextInput'),calls,model:m=>model=m,action:fn=>actionImpl=fn};
}
test('verified visible list/stats/export use same filters; stale/errors/auth never fabricated zero',()=>{
 const rows=[trip(),trip('trip-21',{driverKey:'M',shiftNumber:2,distanceKm:3,distanceMetersExact:3000})];
 const v=view({read:read(req,list(rows)),filters:{period:'all',driver:'P',shift:'1'}});
 assert.equal(v.rows.length,1);assert.equal(v.stats.count,1);assert.equal(v.stats.km,1);assert.deepEqual(v.exportRows.map(x=>x.id),['trip-20']);
 const current={...req,sequence:2},last=read(req,list(rows));
 const loading=view({current,read:null,lastVerified:last,capability:cap(current)});assert.equal(loading.rows.length,2);assert.equal(loading.stats,null);assert.equal(loading.canExport,false);assert.equal(loading.phase,'loading');
 const auth={scope:current,result:readProjectedResponse({status:403,body:{}},current,current)};
 const denied=view({current,read:auth,lastVerified:last});assert.equal(denied.rows.length,0);assert.equal(denied.stats,null);assert.equal(denied.canMutate,false);
 assert.equal(view({read:read(req,list([]))}).stats.count,0);
 const newSession={...current,token:'NEW_PRIVATE_SESSION'};assert.equal(view({current:newSession,read:null,lastVerified:last,capability:cap(newSession)}).rows.length,0);
});
test('mounted ordinary non-admin and absent capability preserve visible history/export, no admin actions',()=>{
 for(const extra of [{isAdmin:false},{capability:null}]){
  const h=harness(view(extra)),t=h.render();assert.match(h.textOf(t),/Widoczne przejazdy: 1/);
  assert.equal(h.button(t,'Ukryj trasę'),undefined);assert.equal(h.button(t,'Wyczyść całą historię wybranego pojazdu'),undefined);
  assert.equal(h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,false);
  h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress();assert.equal(h.calls[0][0],'export');assert.equal(h.calls[0][1].rows.length,1);
 }
 const h=harness(view(),false);assert.equal(h.button(h.render(),'Ukryj trasę'),undefined);
});
test('mounted admin hide is explicit reversible label, one synchronous fake action, no optimistic delete',async()=>{
 const h=harness(),t=h.render();assert.equal(h.button(t,'Ukryj trasę').props.disabled,false);
 h.button(t,'Ukryj trasę').props.onPress();const modal=h.render();assert.match(h.textOf(modal),/Ukrycie nie usuwa fizycznie punktów GPS/);
 assert.equal(h.calls.length,0);const confirm=h.button(modal,'Potwierdź').props.onPress,late=deferred();h.action(()=>late.promise);
 const p=confirm();confirm();assert.deepEqual(h.calls,[['action',{kind:'hide',tripId:'trip-20'}]]);
 const held=h.render();assert.match(h.textOf(held),/PNT A/);assert.equal(h.button(held,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
 h.button(held,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress();assert.equal(h.calls.length,1);late.resolve();await p;
 assert.equal(h.button(h.render(),'Ukryj trasę').props.disabled,true);
});
test('mounted explicit physical clear phrase, stale close/typed change cannot submit, receipt refresh not zero',()=>{
 const h=harness();h.button(h.render(),'Wyczyść całą historię wybranego pojazdu').props.onPress();let t=h.render();
 assert.match(h.textOf(t),/trwałe czyszczenie całej historii GPS wybranego pojazdu/);assert.equal(h.button(t,'Potwierdź').props.disabled,true);
 h.button(t,'Potwierdź').props.onPress();assert.equal(h.calls.length,0);
 h.input(t).props.onChangeText('WYCZYŚĆ HISTORIĘ');t=h.render();const staleConfirm=h.button(t,'Potwierdź').props.onPress;
 h.input(t).props.onChangeText('');staleConfirm();assert.equal(h.calls.length,0);
 h.input(h.render()).props.onChangeText('WYCZYŚĆ HISTORIĘ');t=h.render();h.button(t,'Wróć').props.onPress();staleConfirm();assert.equal(h.calls.length,0);
 h.button(h.render(),'Wyczyść całą historię wybranego pojazdu').props.onPress();h.input(h.render()).props.onChangeText('WYCZYŚĆ HISTORIĘ');h.button(h.render(),'Potwierdź').props.onPress();
 assert.deepEqual(h.calls,[['action',{kind:'clear',confirmation:'WYCZYŚĆ HISTORIĘ'}]]);
 const receipt=readClearReceipt({status:200,clearHeader:'v1',body:{ok:true,vehicleId,deletedCount:1,method:'DELETE'}},req,req);
 h.model(view({mutation:{scope:req,result:receipt}}));t=h.render();assert.match(h.textOf(t),/Czyszczenie potwierdzone/);assert.doesNotMatch(h.textOf(t),/Widoczne przejazdy: 0|Brak przejazdów/);
 h.button(t,'ODŚWIEŻ HISTORIĘ').props.onPress();assert.deepEqual(h.calls.at(-1),['refresh']);
});
test('mounted neutral pending/review blocks mutations/export, own pending only explicit recovery and no IDs rendered',()=>{
 const pending={id:other,state:'pending',kind:'hide',vehicleId,tripId:'trip-20',range:'recent'};
 for(const recovery of [{kind:'foreign-neutral-pending',actionsEnabled:false},{kind:'own-pending',actionsEnabled:false,command:pending,journal:{actorId,vehicleId,commandId:pending.id,tripId:pending.tripId,stage:'uncertain'}}]){
  const h=harness(view({read:read(req,list([trip()],{routeCommandPending:true})),recovery:{scope:req,result:recovery}})),t=h.render(),txt=h.textOf(t);
  assert.doesNotMatch(txt,/trip-20|PRIVATE_SESSION|30000000-/);assert.equal(h.button(t,'Ukryj trasę'),undefined);
  assert.equal(h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
  h.button(t,'Sprawdź stan polecenia').props.onPress();assert.deepEqual(h.calls,[['action',{kind:'recover'}]]);
  assert.equal(!!h.button(t,'Wykonaj zarezerwowane polecenie'),recovery.kind==='own-pending');
 }
 const h=harness(view({read:read(req,list([trip()],{routeReviewRequired:true}))})),t=h.render();assert.equal(h.button(t,'Ukryj trasę'),undefined);assert.equal(h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
});
test('mounted restore candidate no ID/handle exposure; stale model confirmation rejected; hidden detail closes',()=>{
 const management={scope:req,result:{kind:'management-observed',tickets:[{kind:'restore',tripId:'trip-21',expiresAt:new Date(now+10000).toISOString()}]}};
 const h=harness(view({management}));let t=h.render();assert.doesNotMatch(h.textOf(t),/trip-21|PRIVATE_SESSION/);
 h.button(t,'Przywróć ukrytą trasę').props.onPress();const old=h.button(h.render(),'Potwierdź').props.onPress;
 h.model(view());h.render();old();assert.equal(h.calls.length,0);
 h.button(h.render(),'Szczegóły').props.onPress();assert.match(h.textOf(h.render()),/Szczegóły wybranej trasy/);
 const d={...req,tripId:'trip-20'},detail={scope:d,result:readProjectedResponse({status:410,body:{error:'TRIP_HIDDEN'}},d,d)};
 h.model(view({detail}));assert.doesNotMatch(h.textOf(h.render()),/Szczegóły wybranej trasy/);
 h.model(view());assert.doesNotMatch(h.textOf(h.render()),/Szczegóły wybranej trasy/);
});

test('mounted refresh/filter invalidate old export and confirmation synchronously before new model',()=>{
 for(const mode of ['refresh','filter']){
  const h=harness(),tree=h.render(),oldExport=h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress;
  h.button(tree,'Ukryj trasę').props.onPress();const modal=h.render(),oldConfirm=h.button(modal,'Potwierdź').props.onPress;
  h.button(modal,mode==='refresh'?'ODŚWIEŻ HISTORIĘ':'Dzień').props.onPress();
  oldExport();oldConfirm();assert.equal(h.calls.length,1);assert.equal(h.calls[0][0],mode);assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
 }
});

test('mounted fresh restore explicitly confirms only trip selection, no secret or optimistic row change',()=>{
 const management={scope:req,result:{kind:'management-observed',tickets:[{kind:'restore',tripId:'trip-21',expiresAt:new Date(now+10000).toISOString()}]}};
 const h=harness(view({management}));h.button(h.render(),'Przywróć ukrytą trasę').props.onPress();assert.equal(h.calls.length,0);
 h.button(h.render(),'Potwierdź').props.onPress();assert.deepEqual(h.calls,[['action',{kind:'restore',tripId:'trip-21'}]]);
 assert.match(h.textOf(h.render()),/PNT A/);assert.doesNotMatch(h.textOf(h.render()),/trip-21|PRIVATE_SESSION/);
});

test('mounted active/unconfirmed routes remain visible but not eligible to hide',()=>{
 const active=trip('trip-20',{completed:false,activityStatus:'recent_open',activityAsOf:Date.parse('2026-01-01T10:10:01Z'),activityExpiresAt:Date.parse('2026-01-01T10:13:00Z')});
 const unconfirmed=trip('trip-21',{activityStatus:'historical_unconfirmed'});
 const h=harness(view({read:read(req,list([active,unconfirmed]))})),t=h.render();
 assert.match(h.textOf(t),/Widoczne przejazdy: 2/);assert.equal(h.button(t,'Ukryj trasę'),undefined);
});

test('mounted missing, unknown, stale or malformed startup recovery is unknown HOLD even with verified no-pending projection',()=>{
 for(const recovery of [undefined,null,{scope:req,result:{kind:'unrecognized',actionsEnabled:false}},{scope:req,result:{kind:'no-pending-observed'}},{scope:{...req,sequence:2},result:{kind:'no-pending-observed',actionsEnabled:false}}]){
  const m=view({recovery});assert.equal(m.pending,'unknown');assert.equal(m.canMutate,false);assert.equal(m.canClear,false);assert.equal(m.canExport,false);
  const h=harness(m),tree=h.render();assert.equal(h.button(tree,'Ukryj trasę'),undefined);assert.equal(h.button(tree,'Wyczyść całą historię wybranego pojazdu'),undefined);assert.equal(h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
 }
 assert.equal(view().pending,'none');assert.equal(view().canMutate,true);
});
test('mounted malformed own pending never exposes execute/cancel; exact own receipt plus journal required',()=>{
 const command={id:other,state:'pending',kind:'hide',vehicleId,tripId:'trip-20',range:'recent'};
 const journal={actorId,vehicleId,commandId:other,tripId:'trip-20',stage:'uncertain'};
 for(const result of [{kind:'own-pending',actionsEnabled:false,command:{...command,id:'not-a-uuid'},journal:{...journal,commandId:'not-a-uuid'}},
  {kind:'own-pending',actionsEnabled:false,command},{kind:'own-pending',actionsEnabled:false,command,journal:{...journal,actorId:other}},
  {kind:'own-pending',actionsEnabled:false,command:{...command,handle:'private'},journal}]){
  const m=view({read:read(req,list([trip()],{routeCommandPending:true})),recovery:{scope:req,result}});assert.equal(m.pending,'unknown');assert.equal(m.canOwnPending,false);
  const h=harness(m),tree=h.render();assert.equal(h.button(tree,'Wykonaj zarezerwowane polecenie'),undefined);assert.equal(h.button(tree,'Anuluj polecenie'),undefined);
 }
 const m=view({read:read(req,list([trip()],{routeCommandPending:true})),recovery:{scope:req,result:{kind:'own-pending',actionsEnabled:false,command,journal}}});assert.equal(m.canOwnPending,true);
});
test('mounted duplicate refresh same render invokes once and new verified model permits fresh explicit refresh',()=>{
 const h=harness(),tree=h.render(),refresh=h.button(tree,'ODŚWIEŻ HISTORIĘ').props.onPress;
 refresh();refresh();assert.deepEqual(h.calls,[['refresh']]);assert.equal(h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.disabled,true);
 h.model(view());h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.onPress();assert.equal(h.calls.length,1);
 const next={...req,sequence:2};h.model(view({current:next,read:read(next),capability:cap(next),recovery:noPending(next)}));
 h.button(h.render(),'ODŚWIEŻ HISTORIĘ').props.onPress();assert.deepEqual(h.calls,[['refresh'],['refresh']]);
});
test('mounted duplicate export same fresh model invokes once; newer verified model permits later explicit export',async()=>{
 const h=harness(),tree=h.render(),save=h.button(tree,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress;
 await save();await save();assert.equal(h.calls.length,1);assert.equal(h.calls[0][0],'export');assert.equal(h.button(h.render(),'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,true);
 h.model(view());await h.button(h.render(),'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress();assert.equal(h.calls.length,1);
 const next={...req,sequence:2};h.model(view({current:next,read:read(next),capability:cap(next),recovery:noPending(next)}));
 const t=h.render();assert.equal(h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.disabled,false);
 await h.button(t,'ZAPISZ WIDOCZNE PRZEJAZDY CSV').props.onPress();assert.equal(h.calls.length,2);
});
