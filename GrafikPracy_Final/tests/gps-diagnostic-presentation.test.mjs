import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {positionFreshness,positionAgeLabel,phoneGpsPresentation,queueCountLabel} from '../gpsDiagnosticPresentation.mjs';
const now=Date.UTC(2026,11,31,8),iso=x=>new Date(x).toISOString();
test('unknown/future/invalid timestamps are neutral, not zero age or online',()=>{
 for(const value of [undefined,null,'',false,{},[],NaN,Infinity,-1,0,'bad','2026-02-31T08:00:00Z',iso(now+1),iso(now+86400000)]){
  assert.deepEqual(positionFreshness(value,now),{status:'unknown',ageMinutes:null});
  assert.equal(positionAgeLabel(value,now),'czas pozycji nieznany');
  assert.deepEqual(phoneGpsPresentation({active:true,last_seen_at:value},now,true),{recentContact:false,label:'⚪ CZAS KONTAKTU NIEZNANY',lastSeen:'nieznany'});
 }
});
test('fresh/old boundary remains 180s inclusive, real zero age and disabled phone distinct',()=>{
 for(const [delta,status,ageMinutes] of [[0,'fresh',0],[179999,'fresh',2],[180000,'fresh',3],[180001,'stale',3]]){
  const value=iso(now-delta);assert.deepEqual(positionFreshness(value,now),{status,ageMinutes});
  assert.equal(phoneGpsPresentation({active:true,last_seen_at:value},now,true).recentContact,status==='fresh');
 }
 assert.equal(positionAgeLabel(iso(now),now),'0 min temu');
 assert.match(positionAgeLabel(iso(now-180001),now),/nieaktualna/);
 assert.equal(phoneGpsPresentation({active:false,last_seen_at:iso(now)},now,true).label,'🔴 TELEFON WYŁĄCZONY');
 assert.equal(phoneGpsPresentation({last_seen_at:iso(now)},now).recentContact,false);
});
test('queue missing, invalid, corrupt/read error never claims zero and persisted zero is historical',()=>{
 for(const diagnostics of [undefined,null,{}, {pendingGpsQueueLength:'0'},{pendingGpsQueueLength:-1},{pendingGpsQueueLength:1.2},{pendingGpsQueueLength:Infinity},{pendingGpsQueueLength:0,pendingGpsQueueCorrupt:true},{pendingGpsQueueLength:0,pendingGpsQueueReadError:'failure'}])
  assert.equal(queueCountLabel(diagnostics),'brak wiarygodnych danych');
 assert.equal(queueCountLabel({pendingGpsQueueLength:0}),'ostatni zapis: 0 (stan bieżący niepotwierdzony)');
 assert.equal(queueCountLabel({pendingGpsQueueLength:2}),'ostatni zapis: 2 (stan bieżący niepotwierdzony)');
});
test('actual screen expressions delegate to tested presentation helpers, no stale zero coercion',()=>{
 const app=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
 const fleet=readFileSync(new URL('../AdminFleetPanel.js',import.meta.url),'utf8');
 const ageSource=app.split('\n').find(line=>line.includes('const ageLabel='));
 const queueSource=app.match(/Kolejka offline \(diagnostyka\): \{([^}]*)\}/)?.[1];
 const age=Function('observedAt','positionAgeLabel',ageSource+';return ageLabel;');
 const queue=Function('diagnostics','queueCountLabel','return '+queueSource);
 assert.equal(age('invalid',value=>positionAgeLabel(value,now)),'czas pozycji nieznany');
 assert.equal(queue({},queueCountLabel),'brak wiarygodnych danych');
 assert.match(app,/\{' · '\+ageLabel\}/);
 assert.doesNotMatch(app,/Number\(diagnostics\.pendingGpsQueueLength\)\|\|0/);
 const phoneSource=fleet.match(/const gps=(phoneGpsPresentation\(p,Date\.now\(\),phonesReadConfirmed\));/)?.[1];
 const phone=Function('p','phoneGpsPresentation','phonesReadConfirmed','return '+phoneSource);
 assert.equal(phone({active:true,last_seen_at:iso(now+1)},(p,_now,confirmed)=>phoneGpsPresentation(p,now,confirmed),true).recentContact,false);
 assert.match(fleet,/\{gps\.label\} · ostatni zapis kontaktu: \{gps\.lastSeen\}/);
 assert.doesNotMatch(fleet,/const gpsOnline=/);
});

test('actual phone refresh callback preserves historical receipt but revokes current contact on failure or stale response',async()=>{
 const fleet=readFileSync(new URL('../AdminFleetPanel.js',import.meta.url),'utf8');
 const start=fleet.indexOf(' const load=async'),end=fleet.indexOf('\n useEffect(',start);
 const source=fleet.slice(start,end);
 const waiters=[];let phones=[],confirmed=false;
 const api=path=>path==='/phones'?new Promise((resolve,reject)=>waiters.push({resolve,reject})):Promise.resolve({});
 const load=Function('api','setPhones','setPhonesReadConfirmed','phonesReadSequence','setVehicles','setUsers','setAssignments','setError','setSuccess',source+';return load;')(api,v=>phones=v,v=>confirmed=v,{current:0},()=>{},()=>{},()=>{},()=>{},()=>{});
 const fixture={active:true,last_seen_at:iso(now)};
 let work=load();waiters[0].resolve({phones:[fixture]});await work;
 assert.equal(confirmed,true);assert.match(phoneGpsPresentation(phones[0],now,confirmed).label,/KONTAKT W OSTATNICH/);
 assert.doesNotMatch(phoneGpsPresentation(phones[0],now,confirmed).label,/GPS ONLINE/);
 let old=load();assert.equal(confirmed,false);
 let latest=load();waiters[2].reject(Error('synthetic timeout'));await assert.rejects(latest,/timeout/);
 waiters[1].resolve({phones:[fixture]});await old;
 assert.equal(confirmed,false);assert.deepEqual(phones,[fixture]);
 const display=phoneGpsPresentation(phones[0],now,confirmed);
 assert.equal(display.recentContact,false);assert.match(display.label,/NIEPOTWIERDZONY/);assert.notEqual(display.lastSeen,'nieznany');
 work=load();waiters[3].resolve({phones:null});await work;assert.equal(confirmed,false);
 work=load();waiters[4].resolve({phones:[fixture]});await work;assert.equal(confirmed,true);
});
test('vehicle observation uses explicit observed_at only, never generic updated or receipt',()=>{
 const app=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
 const expression=app.split('\n').find(line=>line.includes('const observedAt='));
 const observed=Function('selectedVehicle',expression+';return observedAt;');
 assert.equal(observed({updatedAt:iso(now),received_at:iso(now)}),null);
 assert.equal(observed({observed_at:iso(now-1000),received_at:iso(now)}),iso(now-1000));
});

const vehicleAppSource=()=>readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');

function vehicleReadHarness(){
 const app=vehicleAppSource(),pending=[];
 const state={user:null,vehicles:[],selected:'',status:'loading',readError:'',loading:false,globalError:''};
 const refs={vehicleReadContextRef:{current:{user:null}},vehicleReadSequence:{current:0},vehicleReadMountedRef:{current:true},historyDriverOwnerRef:{current:null},historyPanelRef:{current:null}};
 const source=(start,end)=>{
  const from=app.indexOf(start),to=app.indexOf(end,from+start.length);
  assert.ok(from>=0&&to>from,'production source boundary: '+start);
  return app.slice(from,to);
 };
 const scopeSource=source('const historyDriverScopeFor=','\nconst styles=');
 const historyDriverScopeFor=Function(scopeSource+';return historyDriverScopeFor;')();
 const env={
  ...refs,historyDriverScopeFor,useCallback:fn=>fn,
  apiGetGps:()=>new Promise((resolve,reject)=>pending.push({resolve,reject})),
  setAuthUser:next=>{state.user=next;},
  setVehicles:next=>{state.vehicles=next;},
  setSelectedVehicleId:next=>{state.selected=typeof next==='function'?next(state.selected):next;},
  setLoading:next=>{state.loading=next;},
  setVehicleReadStatus:next=>{state.status=next;state.loading=next==='loading';},
  setVehicleReadError:next=>{state.readError=next;},
  setError:next=>{state.globalError=next;}
 };
 const evaluate=(code,ret,extra={})=>{
  const args={...env,...extra};
  return Function(...Object.keys(args),code+'\nreturn '+ret+';')(...Object.values(args));
 };
 const setUser=evaluate(source('  const setUser=','\n  const setSelectedVehicleId='),'setUser');
 const makeRefresh=()=>evaluate(source('  const refreshVehicles=','\n  const refreshAll='),'refreshVehicles',{user:state.user,vehicleReadContext:refs.vehicleReadContextRef.current});
 let cleanup=()=>{};
 const mountMarker='  useEffect(()=>{\n    vehicleReadMountedRef.current=true;';
 if(app.includes(mountMarker)){
  const body=source(mountMarker,'\n  },[]);')+'\n  },[]);';
  evaluate(body,'undefined',{useEffect:fn=>{cleanup=fn();}});
 }
 const renderMessage=()=>{
  const declaration=app.split('\n').find(line=>line.includes('const vehicleReadMessage='));
  // Old source renders this expression only when no vehicle is selected.
  // Compile that actual expression as the regression oracle rather than
  // treating a missing new helper as a failing test.
  const legacy=app.split('\n').find(line=>line.includes('Brak przypisanego pojazdu lub brak dostępu'))?.match(/>\{(loading\?[^}]+)\}<\/Text>/)?.[1];
  const code=declaration||('const vehicleReadMessage='+legacy+';');
  return evaluate(code,'vehicleReadMessage',{vehicleReadStatus:state.status,vehicleReadError:state.readError,vehicles:state.vehicles,loading:state.loading});
 };
 const renderRefreshLabel=()=>{
  const declaration=app.split('\n').find(line=>line.includes('const vehicleRefreshLabel='));
  const legacy=app.split('\n').find(line=>line.includes("loading?'ODŚWIEŻANIE…':'ODŚWIEŻ'"))?.match(/>\{(loading\?[^}]+)\}<\/Text>/)?.[1];
  return evaluate(declaration||('const vehicleRefreshLabel='+legacy+';'),'vehicleRefreshLabel',{vehicleReadStatus:state.status,loading:state.loading});
 };
 return {state,refs,pending,setUser,makeRefresh,renderMessage,renderRefreshLabel,unmount:()=>cleanup()};
}
const vehicleAccountA={uid:'a',role:'employee',personKey:'A'},vehicleAccountB={uid:'b',role:'locator'};
const vehicleRows=[{id:'one',registration:'FIXTURE-1'},{id:'two',registration:'FIXTURE-2'}];

test('vehicle read rejection is not confirmed empty; explicit retry can confirm an empty list',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 let work=refresh();assert.equal(h.pending.length,1);assert.match(h.renderMessage(),/Pobieranie|Odświeżanie/i);
 h.pending[0].reject(Error('synthetic timeout'));await work;
 assert.match(h.renderMessage(),/Nie udało|Błąd/i);assert.doesNotMatch(h.renderMessage(),/Brak przypisanego|Brak dostępnych/i);
 assert.equal(h.state.status,'error');assert.equal(h.state.loading,false);assert.equal(h.renderRefreshLabel(),'PONÓW');
 work=refresh();assert.equal(h.pending.length,2);h.pending[1].resolve([]);await work;
 assert.equal(h.state.status,'confirmed-empty');assert.match(h.renderMessage(),/Brak dostępnych pojazdów/i);assert.equal(h.renderRefreshLabel(),'ODŚWIEŻ');
 assert.equal(h.state.selected,'');
});

test('same-session stale rows stay visible and marked after failed or malformed refresh; a valid empty array clears them',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 h.state.selected='two';
 let work=refresh();h.pending[0].resolve(vehicleRows);await work;
 assert.equal(h.state.status,'ready');assert.deepEqual(h.state.vehicles,vehicleRows);assert.equal(h.state.selected,'two');assert.equal(h.renderMessage(),'');
 work=refresh();assert.match(h.renderMessage(),/poprzednie|nieaktualne|nieodświeżone/i);
 h.pending[1].reject(Error('network'));await work;
 assert.equal(h.state.status,'error');assert.match(h.renderMessage(),/poprzednie|nieaktualne|nieodświeżone/i);assert.deepEqual(h.state.vehicles,vehicleRows);assert.equal(h.state.selected,'two');
 for(const malformed of [undefined,null,{},'not-array']){
  work=refresh();h.pending.at(-1).resolve(malformed);await work;
  assert.equal(h.state.status,'error');assert.deepEqual(h.state.vehicles,vehicleRows);
 }
 work=refresh();h.pending.at(-1).resolve([]);await work;
 assert.equal(h.state.status,'confirmed-empty');assert.deepEqual(h.state.vehicles,[]);assert.equal(h.state.selected,'');
});

test('older overlapping responses cannot overwrite the newest vehicle rows or read status',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 const older=refresh(),latest=refresh();assert.equal(h.pending.length,2);
 h.pending[1].resolve(vehicleRows);await latest;
 h.pending[0].resolve([]);await older;
 assert.equal(h.state.status,'ready');assert.deepEqual(h.state.vehicles,vehicleRows);
 const staleError=refresh(),current=refresh();
 h.pending[2].reject(Error('old error'));await staleError;
 assert.equal(h.state.status,'loading');assert.equal(h.state.loading,true);
 h.pending[3].resolve(vehicleRows);await current;
 assert.equal(h.state.status,'ready');assert.equal(h.state.readError,'');
});

test('account changes clear prior rows and retire late responses and old refresh callbacks, even A→B→A',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refreshA=h.makeRefresh();
 let work=refreshA();h.pending[0].resolve(vehicleRows);await work;
 const lateA=refreshA();
 h.setUser(vehicleAccountB);const refreshB=h.makeRefresh();
 assert.deepEqual(h.state.vehicles,[]);assert.equal(h.state.status,'loading');
 await refreshA();assert.equal(h.pending.length,2);
 const lateB=refreshB();h.setUser(vehicleAccountA);const freshA=h.makeRefresh();
 const newest=freshA();h.pending[3].resolve([{id:'fresh'}]);await newest;
 h.pending[1].resolve([]);h.pending[2].reject(Error('old account'));await Promise.all([lateA,lateB]);
 assert.deepEqual(h.state.vehicles,[{id:'fresh'}]);assert.equal(h.state.status,'ready');assert.equal(h.state.readError,'');
 h.setUser(null);assert.deepEqual(h.state.vehicles,[]);
});

test('unmount retires a pending vehicle read and prevents subsequent calls from the old callback',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 const work=refresh();h.unmount();const before={...h.state};
 h.pending[0].resolve(vehicleRows);await work;assert.deepEqual(h.state,before);
 await refresh();assert.equal(h.pending.length,1);
});

test('vehicle feedback and manual retry remain bound to the real GPS card',()=>{
 const app=vehicleAppSource();
 assert.match(app,/onPress=\{refreshAll\} disabled=\{loading\}/);
 assert.match(app,/>\{vehicleRefreshLabel\}<\/Text>/);
 assert.match(app,/\{vehicleReadStatus!=='ready'&&<Text[^>]*accessibilityLiveRegion="polite"[^>]*>\{vehicleReadMessage\}<\/Text>/);
 assert.doesNotMatch(app,/Brak przypisanego pojazdu lub brak dostępu do lokalizacji/);
});

test('explicit session or access rejection does not display previous vehicle rows as current or confirmed empty',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 for(const status of [401,403]){
  let work=refresh();h.pending.at(-1).resolve(vehicleRows);await work;
  work=refresh();h.pending.at(-1).reject(Object.assign(Error('rejected'),{status}));await work;
  assert.equal(h.state.status,'error');assert.deepEqual(h.state.vehicles,[]);assert.equal(h.state.selected,'');
  assert.match(h.renderMessage(),/Nie udało|Błąd/i);assert.doesNotMatch(h.renderMessage(),/Brak dostępnych pojazdów/i);
 }
});
test('refreshed same-scope user profile retires previous responses but preserves stale list until confirmation',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const old=h.makeRefresh();
 let work=old();h.pending[0].resolve(vehicleRows);await work;
 const late=old();h.setUser({...vehicleAccountA});const current=h.makeRefresh();
 assert.deepEqual(h.state.vehicles,vehicleRows);assert.equal(h.state.status,'loading');assert.match(h.renderMessage(),/poprzednie|nieaktualne|nieodświeżone/i);
 const newest=current();h.pending[2].resolve([{id:'current'}]);await newest;
 h.pending[1].resolve([]);await late;assert.deepEqual(h.state.vehicles,[{id:'current'}]);assert.equal(h.state.status,'ready');
});

for(const [label,malformed] of [
 ['missing ID',[{}]],
 ['empty ID',[{id:''}]],
 ['whitespace-only ID',[{id:'   '}]],
 ['padded ID',[{id:' valid '}]],
 ['numeric ID',[{id:12}]],
 ['null ID',[{id:null}]],
 ['duplicate ID',[{id:'dupe'},{id:'dupe'}]],
 ['mixed valid and missing ID',[{id:'valid'},{}]],
 ['mixed valid and duplicated ID',[{id:'valid'},{id:'same'},{id:'same'}]]
]){
 test('malformed vehicle list rejects entire read and preserves last confirmed rows: '+label,async()=>{
  const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
  h.state.selected='two';
  let work=refresh();h.pending[0].resolve(vehicleRows);await work;
  assert.equal(h.state.status,'ready');
  const panel={vehicleId:'two'};h.refs.historyPanelRef.current=panel;
  work=refresh();h.pending[1].resolve(malformed);await work;
  assert.equal(h.state.status,'error');assert.equal(h.state.loading,false);
  assert.deepEqual(h.state.vehicles,vehicleRows);assert.equal(h.state.selected,'two');
  assert.equal(h.refs.historyPanelRef.current,panel);
  assert.match(h.renderMessage(),/poprzednie|nieaktualne|nieodświeżone/i);
  assert.doesNotMatch(h.renderMessage(),/Brak dostępnych pojazdów/i);
 });
}
test('valid non-UUID vehicle IDs remain eligible with absent or null GPS; only genuine empty array confirms no vehicles',async()=>{
 const h=vehicleReadHarness();h.setUser(vehicleAccountA);const refresh=h.makeRefresh();
 const rows=[{id:'plain-id'},{id:'other',latitude:null,longitude:null,speed:null,observed_at:null}];
 let work=refresh();h.pending[0].resolve(rows);await work;
 assert.equal(h.state.status,'ready');assert.deepEqual(h.state.vehicles,rows);assert.equal(h.state.selected,'plain-id');
 work=refresh();h.pending[1].resolve([]);await work;
 assert.equal(h.state.status,'confirmed-empty');assert.deepEqual(h.state.vehicles,[]);assert.equal(h.state.selected,'');
});
