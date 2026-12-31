import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as evidence from '../historyEvidence.js';
import * as filters from '../tripHistoryFilters.js';
import * as driverStats from '../driverStats.js';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from '../visibleTripHistoryExport.mjs';

const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const source=readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
const panel=transformSync(source,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]}).code;
const trip=(id='first',vehicleId='A',extra={})=>({id,vehicleId,startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z',
  completed:false,activityStatus:'historical_unconfirmed',startWarehouse:'PNT A',endWarehouse:'DC2',driverKey:'P',shiftNumber:1,
  points:[{latitude:51.123456,longitude:17.123456}],token:'PRIVATE_TOKEN',...extra});
const filter={historyRange:'recent',periodFilter:'all',driverFiltered:false,shiftFilter:''};
const makeFile=(rows=[trip()],extra={})=>formatVisibleTripHistoryCsv({rows,vehicleId:'A',filters:filter,exportedAtMs:Date.parse('2026-02-01T00:00:00Z'),...extra});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const tick=()=>new Promise(r=>setImmediate(r));
test('visible file whitelist, timing evidence and formula protection',()=>{
  const row=trip('PRIVATE_ID','A',{startWarehouse:'\u200b=HYPERLINK("x")',endWarehouse:'Łódź;"\nMagazyn',driverName:'PRIVATE_DRIVER',
    timingEvidence:{version:1,wallMs:600000,recognizedDrivingMs:60000,recognizedDrivingDistanceMeters:1000,verifiedStationaryMs:0,longSampleGapMs:180000,unclassifiedMs:360000}});
  const file=makeFile([row]);assert.equal(file.ok,true);assert.equal(file.scope,'visible_subset');assert.equal(file.complete,false);
  assert.match(file.csv,/nie pełna historia ani kopia zapasowa/);assert.match(file.csv,/bez osobnych postojów magazynowych/);
  assert.match(file.csv,/'\u200b=HYPERLINK\(""x""\)/);assert.match(file.csv,/Łódź;""\nMagazyn/);
  assert.match(file.csv,/"600";"60";"0";"180";"360";"1"/);
  assert.doesNotMatch(file.csv,/PRIVATE|51\.123456|17\.123456/);
});
test('unknown or invalid evidence never fabricates metrics; reject duplicate, foreign, malformed and future rows',()=>{
  const f=makeFile([trip('unknown')]);assert.equal(f.ok,true);assert.match(f.csv,/"";"";"";"";"";""\r\n$/);
  for(const rows of [[trip('x'),trip('x')],[trip('x','B')],[trip('x','A',{startedAt:'invalid'})],[trip('x','A',{endedAt:'2027-01-01T00:00:00Z'})]])
    assert.equal(makeFile(rows).ok,false);
  assert.equal(makeFile([trip()],{filters:{...filter,periodFilter:'bad'}}).ok,false);
  assert.match(makeFile([trip()],{filters:{...filter,periodFilter:'month',shiftFilter:'2'}}).csv,/bieżący miesiąc.*II zmiana/);
});
function harness(fixtures=[trip()],os='android'){
  const cells=[],effects=[],timers=new Map(),files=[],calls=[],links=[];
  let cursor=0,id='A',timer=0,listImpl,detailImpl,folderImpl,createImpl,writeImpl,props={};
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useMemo:fn=>fn(),
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(JSON.stringify(old?.deps)!==JSON.stringify(deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const reactNative={Platform:{OS:os},Alert:{alert(){}},Linking:{openURL:async url=>links.push(url)}};
  for(const name of ['Modal','ScrollView','Text','View','TouchableOpacity'])reactNative[name]=name;
  const fileSystem={StorageAccessFramework:{
    requestDirectoryPermissionsAsync:async()=>{calls.push('picker');return folderImpl?folderImpl():{granted:true,directoryUri:'fixture-folder'};},
    createFileAsync:async()=>{calls.push('create');return createImpl?createImpl():'fixture-file';},
    writeAsStringAsync:async(uri,csv)=>{calls.push('write');files.push(csv);return writeImpl?.();}
  }};
  const modules={react,'react-native':reactNative,'react-native-webview':{WebView:'WebView'},'expo-file-system/legacy':fileSystem,
    './visibleTripHistoryExport.mjs':{formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile},'./historyEvidence.js':evidence,
    './TripStops':'TripStops','./validTripStops.js':{validTripStops:()=>[]},'./tripMapHtml':{tripMapHtml:()=>''},
    './tripHistoryFilters':filters,'./driverStats':driverStats,'./warehouseLocations':{getTripWarehouseRoute:()=>({})},
    './apiClient':{apiGetGpsTrips:async vehicleId=>listImpl?listImpl(vehicleId):{vehicleId,trips:fixtures.filter(r=>r.vehicleId===vehicleId),warehouseStops:[]},
      apiGetGpsTrip:async()=>detailImpl?detailImpl():{vehicleId:id,trip:fixtures.find(r=>r.vehicleId===id)}}};
  const out={};new Function('exports','require','setInterval','clearInterval',panel)(out,name=>modules[name],(fn,ms)=>{const key=++timer;timers.set(key,{fn,ms});return key;},key=>timers.delete(key));
  const render=()=>{cursor=0;const tree=out.default({...props,vehicleId:id});effects.splice(0).forEach(fn=>fn());return tree;};
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  return {render,button,textOf,flatten,files,calls,links,list:fn=>listImpl=fn,detail:fn=>detailImpl=fn,folder:fn=>folderImpl=fn,
    create:fn=>createImpl=fn,write:fn=>writeImpl=fn,auto:()=>[...timers.values()].find(x=>x.ms===30000).fn(),vehicle:value=>id=value,
    props:value=>{props=value;id=value.vehicleId;},unmount:()=>{for(const cell of cells)cell?.cleanup?.();}};
}
const exportButton='ZAPISZ WIDOCZNE PRZEJAZDY CSV';
const manualButton='ODŚWIEŻ HISTORIĘ';
async function ready(h){h.render();await tick();return h.render();}
test('actual Android panel exports only visible selected-vehicle trips, no standalone warehouse stops',async()=>{
  const h=harness([trip(),trip('other','B')]);const tree=await ready(h);
  assert.match(h.textOf(tree),/Nie jest to pełna historia ani kopia zapasowa/);
  assert.equal(h.button(tree,exportButton).props.disabled,false);await h.button(tree,exportButton).props.onPress();
  assert.deepEqual(h.calls,['picker','create','write']);assert.equal(h.files.length,1);assert.doesNotMatch(h.files[0],/other|51\.123456/);
  assert.match(h.textOf(h.render()),/Zapisano plik CSV/);
});
for(const mode of ['auto','manual'])test('held SAF picker blocked synchronously at '+mode+' refresh start before render/403',async()=>{
  const h=harness(),tree=await ready(h);const folder=deferred(),network=deferred();h.folder(()=>folder.promise);
  const old=h.button(tree,exportButton).props.onPress;const pending=old();assert.deepEqual(h.calls,['picker']);
  h.list(()=>network.promise);const request=mode==='auto'?h.auto():h.button(tree,manualButton).props.onPress();
  folder.resolve({granted:true,directoryUri:'test'});await pending;assert.deepEqual(h.calls,['picker']);
  await old();assert.deepEqual(h.calls,['picker']);
  network.reject({status:403});await request;assert.equal(h.button(h.render(),exportButton).props.disabled,true);
});
test('concurrent auto/manual valid latest response permits only current new rows, stale older 403 revokes',async()=>{
  const h=harness(),tree=await ready(h);const pending1=deferred(),pending2=deferred();let count=0;h.list(()=>++count===1?pending1.promise:pending2.promise);
  const old=h.button(tree,exportButton).props.onPress;const auto=h.auto();const manual=h.button(tree,manualButton).props.onPress();
  pending2.resolve({vehicleId:'A',trips:[trip('new','A',{startWarehouse:'NOWY'})],warehouseStops:[]});await manual;
  await old();assert.equal(h.files.length,0);await h.button(h.render(),exportButton).props.onPress();assert.match(h.files[0],/NOWY/);
  pending1.reject({status:403});await auto;assert.equal(h.button(h.render(),exportButton).props.disabled,true);
});
test('late successful old list cannot override newer 403, then fresh legitimate list reenables',async()=>{
  const h=harness(),tree=await ready(h);const a=deferred(),m=deferred();let n=0;h.list(()=>++n===1?a.promise:m.promise);
  const auto=h.auto(),manual=h.button(tree,manualButton).props.onPress();m.reject({status:403});await manual;
  a.resolve({vehicleId:'A',trips:[trip()],warehouseStops:[]});await auto;assert.equal(h.button(h.render(),exportButton).props.disabled,true);
  h.list(()=>({vehicleId:'A',trips:[trip()],warehouseStops:[]}));await h.auto();assert.equal(h.button(h.render(),exportButton).props.disabled,false);
});
for(const mode of ['cancel','vehicle','filter','expiry','rollback','foreign'])test('held SAF picker does not create file after '+mode,async()=>{
  const h=harness([trip(),trip('B','B')]),tree=await ready(h);const folder=deferred();h.folder(()=>folder.promise);
  const pending=h.button(tree,exportButton).props.onPress(),real=Date.now,now=real();
  try{
    if(mode==='vehicle'){h.vehicle('B');h.render();await tick();}
    if(mode==='filter')h.button(tree,'Powyżej 30 dni').props.onPress();
    if(mode==='expiry')Date.now=()=>now+61000;
    if(mode==='rollback')Date.now=()=>now-61000;
    if(mode==='foreign'){h.list(()=>({vehicleId:'A',trips:[trip('B','B')],warehouseStops:[]}));await h.auto();}
    folder.resolve(mode==='cancel'?{granted:false}:{granted:true,directoryUri:'test'});await pending;
    assert.deepEqual(h.calls,['picker']);
  }finally{Date.now=real;}
});
test('revocation after SAF file creation prevents content write',async()=>{
  const h=harness(),tree=await ready(h);const creation=deferred();h.create(()=>creation.promise);
  const pending=h.button(tree,exportButton).props.onPress();await tick();assert.deepEqual(h.calls,['picker','create']);
  h.list(()=>Promise.reject({status:403}));await h.auto();creation.resolve('empty-fixture');await pending;assert.deepEqual(h.calls,['picker','create']);
  assert.match(h.textOf(h.render()),/niepełny plik/);
});
test('WWW local Blob request and cancellation before click, no remote access',async()=>{
 const actions=[],anchor={click:()=>actions.push('click'),remove:()=>actions.push('remove')};
 const web={document:{body:{appendChild:()=>actions.push('append')},createElement:()=>anchor},URL:{createObjectURL:()=>{actions.push('blob');return 'blob:fixture';},revokeObjectURL:()=>actions.push('revoke')},Blob,setTimeout:fn=>fn()};
 const result=await saveVisibleTripHistoryFile({file:makeFile(),platform:'web',authorize:()=>true,web});
 assert.equal(result.status,'download-requested');assert.deepEqual(actions,['blob','append','click','remove','revoke']);
 actions.length=0;let checks=0;const denied=await saveVisibleTripHistoryFile({file:makeFile(),platform:'web',authorize:()=>++checks===1,web});
 assert.equal(denied.status,'stale');assert.deepEqual(actions,['blob','append','remove','revoke']);
});

test('history pending, malformed, timeout and confirmed-empty are different mounted states',async()=>{
  const h=harness([]),p=deferred();h.list(()=>p.promise);
  let tree=h.render();assert.match(h.textOf(tree),/Ładowanie historii tras/);
  assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów|Łącznie tras: 0/);
  p.resolve({vehicleId:'A',warehouseStops:[]});await tick();tree=h.render();
  assert.match(h.textOf(tree),/nieprawidłową historię/);assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
  assert.equal(h.button(tree,exportButton).props.disabled,true);
  h.list(()=>Promise.reject({status:408,code:'API_TIMEOUT'}));await h.auto();tree=h.render();
  assert.match(h.textOf(tree),/Przekroczono czas pobierania historii/);assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów/);
  h.list(()=>({vehicleId:'A',trips:[],warehouseStops:[]}));await h.auto();tree=h.render();
  assert.match(h.textOf(tree),/Brak zapisanych przejazdów/);assert.doesNotMatch(h.textOf(tree),/Przekroczono czas|Ładowanie historii tras/);
});

test('same-context refresh retains explicitly stale rows and blocks CSV; scope switch ignores late response',async()=>{
  const h=harness([trip(),trip('other','B')]);let tree=await ready(h);
  const oldExport=h.button(tree,exportButton).props.onPress;
  const wait=deferred();h.list(()=>wait.promise);
  const request=h.auto();tree=h.render();
  assert.match(h.textOf(tree),/poprzednie dane \(nieaktualne\)/i);
  assert.equal(h.button(tree,exportButton).props.disabled,true);await oldExport();assert.deepEqual(h.calls,[]);
  wait.reject({status:408});await request;tree=h.render();
  assert.match(h.textOf(tree),/Wyświetlono poprzednie dane \(nieaktualne\)/);
  assert.equal(h.button(tree,exportButton).props.disabled,true);
  const late=deferred(),newList=deferred();h.list(id=>id==='A'?late.promise:newList.promise);
  const a=h.auto();h.vehicle('B');tree=h.render();
  assert.match(h.textOf(tree),/Ładowanie historii tras/);assert.doesNotMatch(h.textOf(tree),/poprzednie dane|Brak zapisanych przejazdów/);
  late.resolve({vehicleId:'A',trips:[trip('late','A')],warehouseStops:[]});await a;
  tree=h.render();assert.match(h.textOf(tree),/Ładowanie historii tras/);
  newList.resolve({vehicleId:'B',trips:[trip('b','B')],warehouseStops:[]});await tick();
  assert.equal(h.button(h.render(),exportButton).props.disabled,false);
});

test('dynamic P/R/unknown chips deduplicate, preserve absent selection and never broaden',async()=>{
  const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
  const rows=[trip('p','A',{...date,driverKey:'P',driverName:'Paweł'}),trip('r1','A',{...date,driverKey:'R',driverName:'Robert'}),
    trip('r2','A',{...date,driverKey:'r',driverName:'Robert'}),trip('u','A',{...date,driverKey:'',driverName:'Nieprzypisany'})];
  const h=harness(rows);let tree=await ready(h);
  const chips=label=>h.flatten(tree).filter(n=>n.type==='TouchableOpacity'&&h.textOf(n)===label);
  assert.equal(chips('Robert').length,2);assert.equal(chips('Paweł').length,2);assert.equal(chips('Nieprzypisany').length,2);
  assert.equal(chips('Mateusz').length,0);assert.equal(chips('Łukasz').length,0);
  chips('Robert')[0].props.onPress();chips('Robert')[1].props.onPress();tree=h.render();
  assert.equal(chips('Robert').every(n=>n.props.accessibilityState.selected===true),true);
  assert.match(h.textOf(tree),/Łącznie tras: 2/);
  await h.button(tree,exportButton).props.onPress();assert.equal(h.files.length,1);assert.equal(h.files[0].split('\r\n').length,4);
  chips('Nieprzypisany')[1].props.onPress();tree=h.render();assert.equal(chips('Nieprzypisany')[1].props.accessibilityState.selected,true);
  h.list(()=>({vehicleId:'A',trips:[rows[0]],warehouseStops:[]}));await h.auto();tree=h.render();tree=h.render();
  assert.equal(chips('Robert').length,0);assert.equal(chips('Nieprzypisany').length,0);
  assert.equal(chips('Wszyscy').every(n=>n.props.accessibilityState.selected===false),true);
  assert.equal(chips('Wybrany kierowca (brak w filtrze)').length,2);
  assert.equal(chips('Wybrany kierowca (brak w filtrze)').every(n=>n.props.accessibilityState.selected===true),true);
  assert.match(h.textOf(tree),/Łącznie tras: 0/);assert.match(h.textOf(tree),/Brak przejazdów i postojów dla wybranych filtrów/);
  assert.equal(h.button(tree,exportButton).props.disabled,true);
  chips('Wszyscy')[1].props.onPress();tree=h.render();assert.equal(h.button(tree,exportButton).props.disabled,false);
  await h.button(tree,exportButton).props.onPress();assert.match(h.files.at(-1),/wszyscy dostępni kierowcy/);
});

test('map button explicitly offers only start and end, never auto-opens or transmits intermediate points',async()=>{
  const item=trip('route','A',{points:[{latitude:51,longitude:16},{latitude:51.5,longitude:16.5},{latitude:52,longitude:17}]});
  const h=harness([item]);let tree=await ready(h);
  const row=h.flatten(tree).find(n=>n.type==='TouchableOpacity'&&n.props.key==='route');
  assert.ok(row);await row.props.onPress();tree=h.render();
  assert.match(h.textOf(tree),/Otwórz w Google Maps \(start → koniec\)/);
  assert.match(h.textOf(tree),/Nie odtwarza całego zapisanego śladu/);assert.deepEqual(h.links,[]);
  await h.button(tree,'Otwórz w Google Maps').props.onPress();
  assert.equal(h.links.length,1);assert.match(h.links[0],/origin=51%2C16&destination=52%2C17/);
  assert.doesNotMatch(h.links[0],/51\.5|16\.5|waypoints/);
});

test('actual list API decoder rejects absent/null/non-array trips and malformed optional stops without real network',async()=>{
  const source=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
  const compiled=transformSync(source,{babelrc:false,configFile:false,plugins:[require.resolve('@babel/plugin-transform-modules-commonjs')]}).code;
  const out={};let payload;
  const fetch=async()=>({ok:true,status:200,json:async()=>payload});
  new Function('exports','require','process','fetch',compiled)(out,()=>({getItem:async()=>null}),{env:{EXPO_PUBLIC_API_URL:'https://fixture.invalid'}},fetch);
  for(payload of [null,{}, {vehicleId:'A'}, {vehicleId:'A',trips:null}, {vehicleId:'A',trips:{}}, {vehicleId:'A',trips:[],warehouseStops:null}]){
    await assert.rejects(out.apiGetGpsTrips('A'),/HISTORY_INVALID_RESPONSE/);
  }
  payload={vehicleId:'A',trips:[]};assert.deepEqual(await out.apiGetGpsTrips('A'),{vehicleId:'A',registration:'',trips:[],warehouseStops:[]});
});

test('malformed warehouse stop cannot crash or become a confirmed empty history; valid stop remains rendered',async()=>{
  const h=harness([]),tree0=await ready(h);assert.match(h.textOf(tree0),/Brak zapisanych przejazdów/);
  const base={...trip('stop'),type:'warehouse_stop',warehouseName:'PNT A',durationSeconds:600};
  for(const stop of [{...base,warehouseName:{invalid:true}},{...base,warehouseName:''},{...base,durationSeconds:-1},{...base,durationSeconds:null}]){
    h.list(()=>({vehicleId:'A',trips:[],warehouseStops:[stop]}));await h.auto();
    const tree=h.render();assert.match(h.textOf(tree),/nieprawidłową historię/);assert.doesNotMatch(h.textOf(tree),/Brak zapisanych przejazdów|POSTÓJ:/);
  }
  h.list(()=>({vehicleId:'A',trips:[],warehouseStops:[base]}));await h.auto();
  assert.match(h.textOf(h.render()),/POSTÓJ: PNT A/);
});

test('driver named Wszyscy remains distinguishable from the all-drivers selection',async()=>{
  const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
  const h=harness([trip('p','A',{...date,driverKey:'P',driverName:'Wszyscy'})]);const tree=await ready(h);
  const labels=h.flatten(tree).filter(n=>n.type==='TouchableOpacity').map(h.textOf);
  assert.equal(labels.filter(x=>x==='Wszyscy').length,2);
  assert.equal(labels.filter(x=>x==='Wszyscy (P)').length,2);
});

test('changing shift or range preserves driver intersection and restores only that driver after reappearance',async()=>{
 const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
 const rows=[trip('p','A',{...date,driverKey:'P',driverName:'Paweł',shiftNumber:1,startWarehouse:'P_ONLY'}),trip('r','A',{...date,driverKey:'R',driverName:'Robert',shiftNumber:2,startWarehouse:'R_ONLY'})];
 const h=harness(rows);let tree=await ready(h);const chips=(label)=>h.flatten(tree).filter(n=>n.type==='TouchableOpacity'&&h.textOf(n)===label);
 chips('Paweł')[1].props.onPress();tree=h.render();assert.equal(h.button(tree,exportButton).props.disabled,false);
 chips('Zmiana II')[0].props.onPress();tree=h.render();assert.equal(h.button(tree,exportButton).props.disabled,true);assert.match(h.textOf(tree),/Brak przejazdów i postojów dla wybranych filtrów/);
 chips('Obie zmiany')[0].props.onPress();tree=h.render();assert.equal(chips('Paweł')[1].props.accessibilityState.selected,true);
 chips('Powyżej 30 dni')[0].props.onPress();h.render();await tick();tree=h.render();assert.equal(chips('Paweł')[1].props.accessibilityState.selected,true);
 await h.button(tree,exportButton).props.onPress();assert.match(h.files.at(-1),/P_ONLY/);assert.doesNotMatch(h.files.at(-1),/R_ONLY/);assert.match(h.files.at(-1),/wybrany kierowca/);
});

test('vehicle switch retains explicit key without old name and blocks broad CSV until explicit reset',async()=>{
 const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
 const h=harness([trip('p','A',{...date,driverKey:'P',driverName:'ONLY_OLD_NAME'}),trip('r','B',{...date,driverKey:'R',driverName:'New driver',startWarehouse:'NEW_SCOPE'})]);let tree=await ready(h);
 const chips=label=>h.flatten(tree).filter(n=>n.type==='TouchableOpacity'&&h.textOf(n)===label);
 chips('ONLY_OLD_NAME')[1].props.onPress();tree=h.render();assert.equal(h.button(tree,exportButton).props.disabled,false);
 h.vehicle('B');tree=h.render();assert.doesNotMatch(h.textOf(tree),/ONLY_OLD_NAME/);assert.equal(h.button(tree,exportButton).props.disabled,true);
 await tick();tree=h.render();assert.doesNotMatch(h.textOf(tree),/ONLY_OLD_NAME/);assert.equal(chips('Wybrany kierowca (brak w filtrze)').length,1);assert.equal(chips('Wybrany kierowca (brak w filtrze)')[0].props.accessibilityState.selected,true);assert.equal(h.button(tree,exportButton).props.disabled,true);
 chips('Wszyscy')[1].props.onPress();tree=h.render();await h.button(tree,exportButton).props.onPress();assert.match(h.files.at(-1),/NEW_SCOPE/);
});

 
test('date-period filter preserves both explicit driver choices and restores only that driver',async()=>{
 const real=Date.now,now=Date.parse('2026-12-31T12:00:00Z');Date.now=()=>now;
 try{
  const time=offset=>({startedAt:new Date(now-offset-60000).toISOString(),endedAt:new Date(now-offset-1000).toISOString()});
  const h=harness([trip('p','A',{...time(86400000),driverKey:'P',driverName:'P_DATE',startWarehouse:'P_ONLY_DATE'}),
    trip('r','A',{...time(0),driverKey:'R',driverName:'R_DATE',startWarehouse:'R_ONLY_DATE'})]);
  let tree=await ready(h);const chips=label=>h.flatten(tree).filter(n=>n.type==='TouchableOpacity'&&h.textOf(n)===label);
  chips('P_DATE')[0].props.onPress();tree=h.render();chips('P_DATE')[1].props.onPress();tree=h.render();
  chips('Dzień')[0].props.onPress();tree=h.render();
  assert.match(h.textOf(tree),/Łącznie tras: 0/);
  chips('Dzień')[1].props.onPress();tree=h.render();
  assert.equal(chips('Wybrany kierowca (brak w filtrze)').length,2);
  assert.equal(h.button(tree,exportButton).props.disabled,true);
  chips('Całość')[1].props.onPress();tree=h.render();
  assert.equal(chips('P_DATE')[0].props.accessibilityState.selected,true);
  await h.button(tree,exportButton).props.onPress();assert.match(h.files.at(-1),/P_ONLY_DATE/);assert.doesNotMatch(h.files.at(-1),/R_ONLY_DATE/);
 }finally{Date.now=real;}
});

// Mount the actual parent JSX with a synthetic hook/native/API boundary, then
// reconcile the real child element using the emitted React key. Prop-only
// harnesses miss the production A→B keyed unmount/remount.
const telematicsSource=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
const telematics=transformSync(telematicsSource,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]}).code;
function parentHarness(fixtures,{pinDisabled=true}={}){
  const cells=[],effects=[],timers=new Map(),appStateListeners=new Set();
  const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]));
  let cursor=0,timer=0,currentUser={uid:'fixture-user',role:'employee',email:'fixture@example.invalid',personKey:'P'};
  let child=null,childKey=null,logoutImpl,stopImpl,logoutCalls=0,stopCalls=0;
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useMemo(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn()};return cells[i].value;},
    useCallback(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps))cells[i]={deps,value:fn};return cells[i].value;},
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(!same(old?.deps,deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const reactNative={Platform:{OS:'android'},NativeModules:{},Alert:{alert(){}},
    AppState:{currentState:'active',addEventListener:(_event,fn)=>{appStateListeners.add(fn);return {remove(){appStateListeners.delete(fn);}};}},
    Linking:{getInitialURL:async()=>null,addEventListener:()=>({remove(){}}),openURL:async()=>{}}};
  for(const name of ['ActivityIndicator','SafeAreaView','ScrollView','Text','TextInput','TouchableOpacity','View'])reactNative[name]=name;
  const storage={getItem:async key=>key==='3gf-local-access-mode-v1'&&pinDisabled?'true':null,setItem:async()=>{},removeItem:async()=>{}};
  const vehicles=[{id:'A',registration:'FIXTURE-A'},{id:'B',registration:'FIXTURE-B'}];
  const api={apiMe:async()=>currentUser,apiLogin:async()=>currentUser,apiLogout:async()=>{logoutCalls++;return logoutImpl?.();},apiGetGps:async()=>vehicles,
    apiGetMyGps:async()=>null,apiGetAdminPinStatus:async()=>({configured:true}),apiVerifyAdminPin:async()=>{}};
  const location={getLocationDeviceToken:async()=>'',getVehicleLocationConfig:async()=>({}),getLocationDiagnostics:async()=>({}),
    getLocationPermissionQuality:async()=>'unknown',getGpsHealthEvidence:()=>null,getGpsTaskRegistration:async()=>null,
    ensureVehicleLocationTracking:async()=>{},stopVehicleLocationTracking:async()=>{stopCalls++;return stopImpl?.();}};
  const authComponents=Object.fromEntries(['AuthButton','AuthCaption','AuthCard','AuthField','AuthHeader','AuthMessage','AuthScreen'].map(name=>[name,name]));
  const modules={react,'react-native':reactNative,'@react-native-async-storage/async-storage':storage,'react-native-webview':{WebView:'WebView'},
    './apiClient':api,'./LocationService':location,'./TripHistoryPanel':'TripHistoryPanel','./warehouseLocations':{getWarehouseLocations:()=>[]},
    './appUpdateVersion':{isNewerVersion:()=>false},'./liveMapHtml':{buildLiveMapHtml:()=>''},'./WebLiveVehicleMap':'WebLiveVehicleMap',
    './ui/AuthComponents':authComponents,'./ui/authFieldErrors':{getPinFieldErrors:()=>({})},
    './gpsDiagnosticPresentation.mjs':{positionAgeLabel:()=>'',queueCountLabel:()=>''},'./app.json':{expo:{version:'fixture'}}};
  const out={};new Function('exports','require','setInterval','clearInterval',telematics)(out,name=>modules[name],(fn,ms)=>{const key=++timer;timers.set(key,{fn,ms});return key;},key=>timers.delete(key));
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const render=()=>{cursor=0;const tree=out.default();effects.splice(0).forEach(fn=>fn());return tree;};
  const reconcile=async tree=>{
    const node=flatten(tree).find(n=>n.type==='TripHistoryPanel');
    if(!node){child?.unmount();child=null;childKey=null;return null;}
    const changed=!child||childKey!==node.props.key;
    if(changed){child?.unmount();child=harness(fixtures);childKey=node.props.key;}
    child.props(node.props);
    let result=child.render();await tick();result=child.render();
    return {h:child,tree:result,key:childKey};
  };
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n)===label);
  const readyParent=async()=>{let tree;for(let i=0;i<8;i++){tree=render();await tick();}return render();};
  return {render,reconcile,button,readyParent,flatten,textOf,
    user:value=>{currentUser=value;cells[0]=value;},
    nextUser:value=>{currentUser=value;},logout:fn=>logoutImpl=fn,stop:fn=>stopImpl=fn,
    logoutCounts:()=>({logoutCalls,stopCalls}),background:async()=>{await Promise.all([...appStateListeners].map(fn=>fn('background')));}};
}
test('actual TelematicsApp keys remount child: same session retains both driver filters, stale old export is blocked, new scope resets',async()=>{
  const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
  const fixtures=[trip('a-p','A',{...date,driverKey:'P',driverName:'ONLY_OLD_NAME',startWarehouse:'A_P'}),
    trip('a-r','A',{...date,driverKey:'R',driverName:'A_OTHER',startWarehouse:'A_R'}),
    trip('b-r','B',{...date,driverKey:'R',driverName:'B_OTHER',startWarehouse:'B_R'})];
  const p=parentHarness(fixtures);
  let parent=await p.readyParent();let a=await p.reconcile(parent);
  assert.ok(a);assert.ok(p.button(parent,'FIXTURE-B'));
  const chips=(mounted,label)=>mounted.h.flatten(mounted.tree).filter(n=>n.type==='TouchableOpacity'&&mounted.h.textOf(n)===label);
  chips(a,'ONLY_OLD_NAME')[0].props.onPress();a.tree=a.h.render();
  chips(a,'ONLY_OLD_NAME')[1].props.onPress();a.tree=a.h.render();
  assert.equal(chips(a,'ONLY_OLD_NAME').every(n=>n.props.accessibilityState.selected),true);
  const oldChild=a.h,keyA=a.key,oldExport=a.h.button(a.tree,exportButton).props.onPress,oldHistoryChip=chips(a,'Wszyscy')[1].props.onPress;
  const picker=deferred();a.h.folder(()=>picker.promise);
  const pendingExport=oldExport();assert.deepEqual(a.h.calls,['picker']);
  p.button(parent,'FIXTURE-B').props.onPress();
  // Even before the next parent render, a held picker must not create/write.
  picker.resolve({granted:true,directoryUri:'fixture-folder'});await pendingExport;
  parent=p.render();
  // Parent has emitted the new element; the old child has not been disposed.
  await oldExport();const staleCalls=a.h.calls.slice();oldHistoryChip();
  let b=await p.reconcile(parent);
  assert.notEqual(b.key,keyA);
  assert.doesNotMatch(b.h.textOf(b.tree),/ONLY_OLD_NAME/);
  assert.equal(chips(b,'Wszyscy').every(n=>n.props.accessibilityState.selected===false),true);
  assert.equal(chips(b,'Wybrany kierowca (brak w filtrze)').length,2);
  assert.equal(chips(b,'Wybrany kierowca (brak w filtrze)').every(n=>n.props.accessibilityState.selected),true);
  assert.match(b.h.textOf(b.tree),/Łącznie tras: 0/);
  assert.equal(b.h.button(b.tree,exportButton).props.disabled,true);
  assert.deepEqual(staleCalls,['picker'],'held picker and old child click must not create/write after transition');
  p.button(parent,'FIXTURE-A').props.onPress();parent=p.render();
  a=await p.reconcile(parent);
  assert.equal(chips(a,'ONLY_OLD_NAME').every(n=>n.props.accessibilityState.selected),true);
  await a.h.button(a.tree,exportButton).props.onPress();
  assert.match(a.h.files.at(-1),/A_P/);assert.doesNotMatch(a.h.files.at(-1),/A_R/);
  await oldExport();assert.deepEqual(oldChild.calls,['picker']);
  // Explicit Wszyscy only (history independently of statistics), persists across remount.
  chips(a,'Wszyscy')[1].props.onPress();a.tree=a.h.render();
  p.button(parent,'FIXTURE-B').props.onPress();parent=p.render();b=await p.reconcile(parent);
  assert.equal(chips(b,'Wszyscy')[1].props.accessibilityState.selected,true);
  assert.equal(chips(b,'Wszyscy')[0].props.accessibilityState.selected,false);
  await b.h.button(b.tree,exportButton).props.onPress();assert.match(b.h.files.at(-1),/B_R/);
  p.button(parent,'FIXTURE-A').props.onPress();parent=p.render();a=await p.reconcile(parent);
  chips(a,'ONLY_OLD_NAME')[1].props.onPress();a.tree=a.h.render();
  await a.h.button(a.tree,exportButton).props.onPress();assert.equal(a.h.files.length,1);
  // Same uid but changed role/person assignment is a different scope.
  const beforeRoleKey=a.key;const staleRoleExport=a.h.button(a.tree,exportButton).props.onPress;
  p.user({uid:'fixture-user',role:'admin',personKey:'P',email:'fixture@example.invalid'});
  parent=p.render();await staleRoleExport();assert.equal(a.h.files.length,1);
  parent=await p.readyParent();
  a=await p.reconcile(parent);assert.notEqual(a.key,beforeRoleKey);
  assert.equal(chips(a,'Wszyscy').every(n=>n.props.accessibilityState.selected),true);
  chips(a,'ONLY_OLD_NAME')[1].props.onPress();a.tree=a.h.render();
  // Exercise actual parent logout (including null user render), then log in
  // as the same uid. No selection carries into the new login session.
  const logoutPicker=deferred();a.h.folder(()=>logoutPicker.promise);
  const logoutExport=a.h.button(a.tree,exportButton).props.onPress();assert.deepEqual(a.h.calls,['picker']);
  const logoutWait=deferred();p.logout(()=>logoutWait.promise);
  const logoutWork=p.button(parent,'WYLOGUJ').props.onPress();await tick();
  assert.equal(p.logoutCounts().logoutCalls,1);
  // User's logout is pending; both a held picker and old click must be blocked
  // before the API resolves, before child cleanup, and after a parent render.
  logoutPicker.resolve({granted:true,directoryUri:'fixture-folder'});await logoutExport;
  assert.deepEqual(a.h.calls,['picker']);parent=p.render();
  await a.h.button(a.tree,exportButton).props.onPress();assert.deepEqual(a.h.calls,['picker']);
  assert.equal(await p.reconcile(parent),null);
  logoutWait.resolve();await logoutWork;parent=p.render();assert.equal(await p.reconcile(parent),null);
  const fields=p.flatten(parent).filter(n=>n.type==='AuthField');
  fields.find(n=>n.props.label==='Adres e-mail').props.onChangeText('fixture@example.invalid');
  fields.find(n=>n.props.label==='Hasło').props.onChangeText('synthetic-only');
  parent=p.render();await p.flatten(parent).find(n=>n.type==='AuthButton'&&p.textOf(n)==='ZALOGUJ SIĘ').props.onPress();
  parent=await p.readyParent();a=await p.reconcile(parent);assert.ok(a);
  assert.equal(chips(a,'Wszyscy').every(n=>n.props.accessibilityState.selected),true);
});

test('logout STOP failure preserves session and driver selection only through a fresh generation',async()=>{
 const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
 const p=parentHarness([trip('p','A',{...date,driverKey:'P',driverName:'P_STOP',startWarehouse:'P_ONLY_STOP'}),
   trip('r','A',{...date,driverKey:'R',driverName:'R_STOP',startWarehouse:'R_ONLY_STOP'})]);
 let parent=await p.readyParent();p.user({uid:'fixture-user',role:'locator',email:'fixture@example.invalid',personKey:'P'});
 parent=await p.readyParent();let a=await p.reconcile(parent);assert.ok(a);
 const chip=(mounted,label)=>mounted.h.flatten(mounted.tree).filter(n=>n.type==='TouchableOpacity'&&mounted.h.textOf(n)===label);
 chip(a,'P_STOP')[1].props.onPress();a.tree=a.h.render();
 const oldKey=a.key,old=a.h,oldExport=old.button(a.tree,exportButton).props.onPress;
 const picker=deferred(),stop=deferred();old.folder(()=>picker.promise);p.stop(()=>stop.promise);
 const pending=oldExport();const logout=p.button(parent,'WYLOGUJ').props.onPress();await tick();
 assert.deepEqual(p.logoutCounts(),{logoutCalls:0,stopCalls:1});
 picker.resolve({granted:true,directoryUri:'fixture-folder'});await pending;assert.deepEqual(old.calls,['picker']);
 parent=p.render();assert.equal(await p.reconcile(parent),null);
 stop.reject(Error('synthetic STOP failure'));await logout;
 parent=await p.readyParent();a=await p.reconcile(parent);assert.ok(a);
 assert.notEqual(a.key,oldKey);assert.equal(chip(a,'P_STOP')[1].props.accessibilityState.selected,true);
 assert.match(p.textOf(parent),/Nie udało się bezpiecznie zatrzymać GPS/);
 assert.deepEqual(p.logoutCounts(),{logoutCalls:0,stopCalls:1});
 await oldExport();assert.deepEqual(old.calls,['picker']);
 await a.h.button(a.tree,exportButton).props.onPress();assert.match(a.h.files.at(-1),/P_ONLY_STOP/);assert.doesNotMatch(a.h.files.at(-1),/R_ONLY_STOP/);
});

test('actual PIN background lock retires held export before render; same session can unlock with selected driver',async()=>{
 const now=Date.now(),date={startedAt:new Date(now-60000).toISOString(),endedAt:new Date(now-1000).toISOString()};
 const p=parentHarness([trip('p','A',{...date,driverKey:'P',driverName:'P_LOCK'}),trip('r','A',{...date,driverKey:'R',driverName:'R_LOCK'})],{pinDisabled:false});
 const unlock=async()=>{
  let tree=await p.readyParent();
  p.flatten(tree).find(n=>n.type==='AuthField'&&n.props.label==='4-cyfrowy PIN').props.onChangeText('1234');
  tree=p.render();await p.flatten(tree).find(n=>n.type==='AuthButton'&&p.textOf(n)==='ODBLOKUJ 3gf').props.onPress();
  return p.readyParent();
 };
 let parent=await unlock(),a=await p.reconcile(parent);assert.ok(a);
 const chip=(mounted,label)=>mounted.h.flatten(mounted.tree).filter(n=>n.type==='TouchableOpacity'&&mounted.h.textOf(n)===label);
 chip(a,'P_LOCK')[1].props.onPress();a.tree=a.h.render();
 const old=a.h,oldKey=a.key,oldExport=old.button(a.tree,exportButton).props.onPress,folder=deferred();old.folder(()=>folder.promise);
 const pending=oldExport();await p.background();
 folder.resolve({granted:true,directoryUri:'fixture-folder'});await pending;assert.deepEqual(old.calls,['picker']);
 parent=p.render();assert.equal(await p.reconcile(parent),null);
 parent=await unlock();a=await p.reconcile(parent);assert.ok(a);assert.notEqual(a.key,oldKey);
 assert.equal(chip(a,'P_LOCK')[1].props.accessibilityState.selected,true);
 await oldExport();assert.deepEqual(old.calls,['picker']);
});
