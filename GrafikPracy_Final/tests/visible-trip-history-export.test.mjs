import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import * as evidence from '../historyEvidence.js';
import * as filters from '../tripHistoryFilters.js';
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
  const cells=[],effects=[],timers=new Map(),files=[],calls=[];
  let cursor=0,id='A',timer=0,listImpl,detailImpl,folderImpl,createImpl,writeImpl;
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],v=>{cells[i]=typeof v==='function'?v(cells[i]):v;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useMemo:fn=>fn(),
    useEffect(fn,deps){const i=cursor++,old=cells[i];if(JSON.stringify(old?.deps)!==JSON.stringify(deps)){cells[i]={deps};effects.push(()=>{old?.cleanup?.();cells[i].cleanup=fn();});}},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const reactNative={Platform:{OS:os},Alert:{alert(){}},Linking:{openURL:async()=>{}}};
  for(const name of ['Modal','ScrollView','Text','View','TouchableOpacity'])reactNative[name]=name;
  const fileSystem={StorageAccessFramework:{
    requestDirectoryPermissionsAsync:async()=>{calls.push('picker');return folderImpl?folderImpl():{granted:true,directoryUri:'fixture-folder'};},
    createFileAsync:async()=>{calls.push('create');return createImpl?createImpl():'fixture-file';},
    writeAsStringAsync:async(uri,csv)=>{calls.push('write');files.push(csv);return writeImpl?.();}
  }};
  const modules={react,'react-native':reactNative,'react-native-webview':{WebView:'WebView'},'expo-file-system/legacy':fileSystem,
    './visibleTripHistoryExport.mjs':{formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile},'./historyEvidence.js':evidence,
    './TripStops':'TripStops','./validTripStops.js':{validTripStops:()=>[]},'./tripMapHtml':{tripMapHtml:()=>''},
    './tripHistoryFilters':filters,'./driverStats':{buildDriverStats:()=>({})},'./warehouseLocations':{getTripWarehouseRoute:()=>({})},
    './apiClient':{apiGetGpsTrips:async vehicleId=>listImpl?listImpl(vehicleId):{vehicleId,trips:fixtures.filter(r=>r.vehicleId===vehicleId),warehouseStops:[]},
      apiGetGpsTrip:async()=>detailImpl?detailImpl():{vehicleId:id,trip:fixtures.find(r=>r.vehicleId===id)}}};
  const out={};new Function('exports','require','setInterval','clearInterval',panel)(out,name=>modules[name],(fn,ms)=>{const key=++timer;timers.set(key,{fn,ms});return key;},key=>timers.delete(key));
  const render=()=>{cursor=0;const tree=out.default({vehicleId:id});effects.splice(0).forEach(fn=>fn());return tree;};
  const flatten=node=>Array.isArray(node)?node.flatMap(flatten):node&&typeof node==='object'?[node,...node.children.flatMap(flatten)]:[];
  const textOf=node=>Array.isArray(node)?node.map(textOf).join(''):node&&typeof node==='object'?textOf(node.children):typeof node==='string'||typeof node==='number'?String(node):'';
  const button=(tree,label)=>flatten(tree).find(n=>n.type==='TouchableOpacity'&&textOf(n).includes(label));
  return {render,button,textOf,files,calls,list:fn=>listImpl=fn,detail:fn=>detailImpl=fn,folder:fn=>folderImpl=fn,
    create:fn=>createImpl=fn,write:fn=>writeImpl=fn,auto:()=>[...timers.values()].find(x=>x.ms===30000).fn(),vehicle:value=>id=value};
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
