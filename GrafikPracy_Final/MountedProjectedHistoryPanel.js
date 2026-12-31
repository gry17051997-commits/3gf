import React,{useEffect,useRef,useState} from 'react';
import {Platform,Text,TouchableOpacity,View} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import {mountedRouteReadRuntime} from './mountedRouteReadRuntime';
import {subscribeRouteExpectedToken} from './apiClient';
import ReadOnlyProjectedTripDetail from './ReadOnlyProjectedTripDetail';
import {filterTripHistory} from './tripHistoryFilters';
import {aggregateTripTiming,formatTimingMs} from './historyEvidence.js';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from './visibleTripHistoryExport.mjs';
// Deliberately read-only first mounted slice, behind a false feature flag.
// CSV exports only current verified visible rows. Commands/clear not mounted.
const labels={neutral:'Brak sygnału blokady w potwierdzonym widoku.',pending:'Zmiana historii oczekuje na potwierdzenie.',review:'Historia wymaga weryfikacji.',unknown:'Stan poleceń niepotwierdzony.', 'recovery-required':'Historia wymaga uzgodnienia po wcześniejszej operacji.'};
const S={card:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:18,padding:14,marginBottom:12},text:{color:'#e4e9f2',fontSize:14},title:{color:'#e4e9f2',fontSize:17,fontWeight:'700'},muted:{color:'#a7b3c5',fontSize:13},button:{backgroundColor:'#25344a',padding:10,borderRadius:10,marginVertical:4}};
export default function MountedProjectedHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',getRouteAuthSnapshot,subscribeRouteAuth,runtimeFactory=mountedRouteReadRuntime,subscribeToken=subscribeRouteExpectedToken,exportFileSystem=FileSystem,exportPlatform=Platform.OS,exportWeb=null,viewNow=Date.now}){
 const [range,setRange]=useState('recent'),[state,setState]=useState({kind:'loading'}),[,tick]=useState(0);
 const [filters,setFilters]=useState({period:'all',driver:'',shift:''}),[exportBusy,setExportBusy]=useState(false),[exportNotice,setExportNotice]=useState('');
 const filtersRef=useRef(filters),filterRevision=useRef(0),exportOwner=useRef(null),exportAlive=useRef(true);
 useEffect(()=>{exportAlive.current=true;return()=>{exportAlive.current=false;exportOwner.current=null;};},[]);
 const owner=useRef(null),request=useRef(0),context=useRef(null),stateContext=useRef(null),initialHandled=useRef('');
 const contextKey=JSON.stringify([vehicleId,range]);context.current=contextKey;
 const refresh=async()=>{
  const lease=owner.current;if(!lease||context.current!==contextKey)return;
  const n=++request.current;stateContext.current=null;setExportNotice('');setState({kind:'loading'});
  try{const next=await lease.read(String(vehicleId),range);
   if(owner.current===lease&&request.current===n&&context.current===contextKey){stateContext.current=contextKey;setState(next);}
  }catch{if(owner.current===lease&&request.current===n&&context.current===contextKey)setState({kind:'unavailable'});}
 };
 useEffect(()=>{
  let offAuth,offToken,timer,lease;
  try{
   const runtime=runtimeFactory();if(!runtime?.enabled){setState({kind:'disabled'});return;}
   lease=runtime.attach(getRouteAuthSnapshot);owner.current=lease;
   offAuth=subscribeRouteAuth?.(()=>{request.current++;lease.invalidate();setExportNotice('');setState({kind:'stale'});tick(x=>x+1);});
   offToken=subscribeToken?.(()=>tick(x=>x+1));
   timer=setInterval(()=>tick(x=>x+1),5000);
   refresh();
  }catch{setState({kind:'unavailable'});}
  return()=>{request.current++;if(owner.current===lease)owner.current=null;lease?.close();offAuth?.();offToken?.();if(timer!==undefined)clearInterval(timer);};
 },[vehicleId,range,getRouteAuthSnapshot,subscribeRouteAuth,runtimeFactory,subscribeToken]);
 const admitted=evidence=>stateContext.current===contextKey&&context.current===contextKey&&owner.current?.current(evidence)===true;
 const current=state.kind==='verified'&&admitted(state);
 const detailCurrent=current&&state.view==='detail';
 const openDetail=async(evidence,tripId)=>{
  const lease=owner.current;if(!lease||evidence.view!=='list'||evidence.localJournalClear!==true||!admitted(evidence))return;
  const n=++request.current;stateContext.current=null;setState({kind:'loading-detail'});
  try{const next=await lease.detail(evidence,tripId);
   if(owner.current===lease&&request.current===n&&context.current===contextKey){stateContext.current=contextKey;setState(next);}
  }catch{if(owner.current===lease&&request.current===n&&context.current===contextKey)setState({kind:'unavailable'});}
 };
 useEffect(()=>{
  const target=String(initialTripId||'');if(!target){initialHandled.current='';return;}
  const key=JSON.stringify([vehicleId,target]);
  // Deep links are not an arbitrary detail lookup: wait for current
  // selected-range membership, once only, never auto-reopen on close.
  if(initialHandled.current===key||!current||state.view!=='list'||state.localJournalClear!==true||!state.projection.trips.some(t=>t.id===target))return;
  initialHandled.current=key;openDetail(state,target);
 },[initialTripId,vehicleId,state,current]);
 const selectRange=next=>{if(next!==range){context.current=JSON.stringify([vehicleId,next]);stateContext.current=null;request.current++;owner.current?.invalidate();setState({kind:'loading'});setRange(next);}};
 const filteredFor=(evidence,selection,time)=>{
  if(!Number.isFinite(time))return null;
  const filtered=filterTripHistory({trips:evidence.projection.trips,warehouseStops:evidence.projection.warehouseStops,...selection,now:time});
  return {trips:[...filtered.trips].sort((a,b)=>Date.parse(b.startedAt)-Date.parse(a.startedAt)),warehouseStops:filtered.warehouseStops};
 };
 const visible=current&&!detailCurrent?filteredFor(state,filters,viewNow()):null;
 const rows=visible?.trips??[],timeline=visible?[...rows.map(item=>({item,stop:false})),...visible.warehouseStops.map(item=>({item,stop:true}))].sort((a,b)=>Date.parse(b.item.startedAt)-Date.parse(a.item.startedAt)):[];
 const stats=visible?aggregateTripTiming(rows):null;
 const changeFilter=(key,value)=>{
  if(filtersRef.current[key]===value)return;
  const next=Object.freeze({...filtersRef.current,[key]:value});filterRevision.current++;filtersRef.current=next;setExportNotice('');setFilters(next);
 };
 const exportAvailable=!!visible&&state.exportCandidate===true&&rows.length>0;
 const exportVisible=async()=>{
  if(exportOwner.current||!exportAlive.current||!exportAvailable||!admitted(state)||state.view!=='list')return;
  const evidence=state,lease=owner.current,selection=filtersRef.current,revision=filterRevision.current,requestId=request.current;
  if(selection!==filters||!lease)return;
  const time=viewNow(),exactRows=filteredFor(evidence,selection,time)?.trips;
  if(!exactRows||exactRows.length!==rows.length||exactRows.some((x,i)=>x!==rows[i]))return;
  const formatted=formatVisibleTripHistoryCsv({rows:exactRows,vehicleId:String(vehicleId),filters:{historyRange:range,periodFilter:selection.period,driverFiltered:!!selection.driver,shiftFilter:selection.shift},exportedAtMs:time});
  if(!formatted.ok){setExportNotice('Nie przygotowano pliku CSV. Odśwież historię.');return;}
  const intent={};exportOwner.current=intent;setExportBusy(true);setExportNotice('');
  const authorize=()=>{
   if(!exportAlive.current||exportOwner.current!==intent||owner.current!==lease||request.current!==requestId||filterRevision.current!==revision||
     filtersRef.current!==selection||!admitted(evidence)||evidence.exportCandidate!==true)return false;
   const latest=filteredFor(evidence,selection,viewNow())?.trips;
   return !!latest&&latest.length===exactRows.length&&latest.every((x,i)=>x===exactRows[i]);
  };
  const authorizeFresh=async()=>authorize()&&await lease.verifyExport(evidence)===true&&authorize();
  try{
   const status=await saveVisibleTripHistoryFile({file:formatted,platform:exportPlatform,authorize,authorizeFresh,fileSystem:exportFileSystem,
    web:exportWeb??{document:globalThis.document,URL:globalThis.URL,Blob:globalThis.Blob,setTimeout:globalThis.setTimeout}});
   if(!exportAlive.current||exportOwner.current!==intent)return;
   setExportNotice(status.status==='saved'?'Zapisano CSV z widocznymi przejazdami.':
    status.status==='download-requested'?'Przeglądarka otrzymała żądanie pobrania CSV.':
    status.status==='saved-context-changed'?'Plik zapisano, ale kontekst zmienił się podczas zapisu.':
    status.status==='cancelled'?'Anulowano zapis.':
    status.status==='stale'&&status.fileCreated?'Nie zapisano danych. System mógł utworzyć pusty plik.':
    status.status==='stale'?'Nie zapisano danych. Odśwież aktualną historię.':
    status.fileCreated?'Zapis niepotwierdzony. Plik mógł zostać utworzony; nie usuwano go.':
    'Nie zapisano pliku CSV.');
  }finally{if(exportOwner.current===intent){exportOwner.current=null;if(exportAlive.current)setExportBusy(false);}}
 };
 const filterButtons=(key,choices)=><View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginVertical:4}}>
  {choices.map(([value,label])=><TouchableOpacity key={key+':'+value} style={[S.button,{backgroundColor:filters[key]===value?'#3478f6':'#263243',padding:7}]} onPress={()=>changeFilter(key,value)}><Text style={S.text}>{label}</Text></TouchableOpacity>)}
 </View>;
 return <View style={S.card}>
  <Text style={S.title}>Historia tras · {vehicleRegistration}</Text>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('recent')}><Text style={S.text}>Ostatnie 30 dni{range==='recent'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('older')}><Text style={S.text}>Starsze{range==='older'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={refresh}><Text style={S.text}>ODŚWIEŻ HISTORIĘ</Text></TouchableOpacity>
  <Text style={S.muted}>FILTRY HISTORII PRZEJAZDÓW</Text>
  {filterButtons('period',[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']])}
  {filterButtons('driver',[['','Wszyscy'],['P','Paweł'],['M','Mateusz'],['L','Łukasz']])}
  {filterButtons('shift',[['','Obie zmiany'],['1','Zmiana I'],['2','Zmiana II']])}
  <TouchableOpacity style={[S.button,{opacity:exportAvailable&&!exportBusy?1:0.5}]} disabled={!exportAvailable||exportBusy} accessibilityRole="button" onPress={exportVisible}><Text style={S.text}>{exportBusy?'ZAPISYWANIE…':'ZAPISZ WIDOCZNE PRZEJAZDY CSV'}</Text></TouchableOpacity>
  <Text style={S.muted}>Tylko wczytane przejazdy wybranego pojazdu po filtrach; bez osobnych postojów magazynowych. Nie jest to pełna historia ani kopia zapasowa.</Text>
  {!!exportNotice&&<Text style={S.muted}>{exportNotice}</Text>}
  {detailCurrent?<ReadOnlyProjectedTripDetail evidence={state} isCurrent={()=>admitted(state)} onClose={refresh}/>:!current||!visible?<Text style={S.muted}>{state.kind==='loading'?'Pobieranie historii…':state.kind==='loading-detail'?'Pobieranie szczegółów…':state.kind==='hidden'?'Trasa nie jest już widoczna. Odśwież historię.':state.kind==='disabled'?'Widok nieaktywny.':'Nie potwierdzono aktualnej historii. Odśwież dane.'}</Text>:<>
   <Text style={S.muted}>{labels[state.commandState]||'Stan poleceń niepotwierdzony.'}</Text>
   <Text style={S.text}>{rows.length===0?'Brak przejazdów w potwierdzonym zakresie.':'Przejazdy w potwierdzonym zakresie: '+rows.length}</Text>
   {stats&&<Text style={S.muted}>Dystans: {stats.km?.toFixed(1)??'—'} km · Rozpoznana jazda: {formatTimingMs(stats.recognizedDrivingMs)}</Text>}
   {timeline.map(({item:t,stop})=>stop?<View key={t.id} style={{paddingVertical:6,borderLeftWidth:4,borderLeftColor:'#eab308'}}><Text style={S.text}>🏭 POSTÓJ: {t.warehouseName}</Text><Text style={S.muted}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text></View>:<TouchableOpacity key={t.id} style={{paddingVertical:6}} disabled={state.localJournalClear!==true} onPress={()=>openDetail(state,t.id)}><Text style={S.text}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text><Text style={S.muted}>{t.distanceKm===null?'Dystans niepotwierdzony':t.distanceKm+' km'} · {t.activityStatus==='completed'?'Zakończona':'Niepotwierdzona jako zakończona'}</Text></TouchableOpacity>)}
  </>}
  <Text style={S.muted}>Widok tylko do odczytu; zapis CSV nie zmienia historii.</Text>
 </View>;
}
