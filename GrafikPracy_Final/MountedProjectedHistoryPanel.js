import React,{useEffect,useRef,useState} from 'react';
import {Platform,Text,TouchableOpacity,View} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import {mountedRouteReadRuntime} from './mountedRouteReadRuntime';
import {subscribeRouteExpectedToken} from './apiClient';
import ReadOnlyProjectedTripDetail from './ReadOnlyProjectedTripDetail';
import {filterTripHistory} from './tripHistoryFilters';
import {aggregateTripTiming,formatTimingMs} from './historyEvidence.js';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from './visibleTripHistoryExport.mjs';
// Default false. Visible CSV plus explicitly injected synthetic command
// controls only; no real command transport or physical clear.
const labels={neutral:'Brak sygnału blokady w potwierdzonym widoku.',pending:'Zmiana historii oczekuje na potwierdzenie.',review:'Historia wymaga weryfikacji.',unknown:'Stan poleceń niepotwierdzony.', 'recovery-required':'Historia wymaga uzgodnienia po wcześniejszej operacji.'};
const summaryTime=value=>{
 try{return new Intl.DateTimeFormat('pl-PL',{timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,timeZoneName:'shortOffset',hourCycle:'h23'}).format(new Date(value));}
 catch{return value;}
};
const displayWarehouse=value=>typeof value==='string'?value.normalize('NFC').replace(/\p{Default_Ignorable_Code_Point}/gu,'').replace(/\s+/gu,' ').trim()||'Nie rozpoznano magazynu':'Nie rozpoznano magazynu';
const summaryLabel=s=>summaryTime(s.startedAt)+' – '+summaryTime(s.endedAt)+'\nPoczątek: '+displayWarehouse(s.startWarehouse)+' · Koniec: '+displayWarehouse(s.endWarehouse)+'\nDystans: '+(s.distanceMeters===null?'brak danych':(s.distanceMeters/1000).toFixed(3)+' km');
const S={card:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:18,padding:14,marginBottom:12},text:{color:'#e4e9f2',fontSize:14},title:{color:'#e4e9f2',fontSize:17,fontWeight:'700'},muted:{color:'#a7b3c5',fontSize:13},button:{backgroundColor:'#25344a',padding:10,borderRadius:10,marginVertical:4}};
export default function MountedProjectedHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',getRouteAuthSnapshot,subscribeRouteAuth,runtimeFactory=mountedRouteReadRuntime,subscribeToken=subscribeRouteExpectedToken,exportFileSystem=FileSystem,exportPlatform=Platform.OS,exportWeb=null,viewNow=Date.now,fixtureCommandIdFactory=null}){
 const [range,setRange]=useState('recent'),[state,setState]=useState({kind:'loading'}),[,tick]=useState(0);
 const [flow,setFlow]=useState(null),[commandNotice,setCommandNotice]=useState(''),flowRef=useRef(null);
 const publishFlow=next=>{flowRef.current=next;setFlow(next);};
 const [filters,setFilters]=useState({period:'all',driver:'',shift:''}),[exportBusy,setExportBusy]=useState(false),[exportNotice,setExportNotice]=useState('');
 const filtersRef=useRef(filters),filterRevision=useRef(0),exportOwner=useRef(null),exportAlive=useRef(true);
 useEffect(()=>{exportAlive.current=true;return()=>{exportAlive.current=false;exportOwner.current=null;flowRef.current=null;};},[]);
 const owner=useRef(null),request=useRef(0),context=useRef(null),stateContext=useRef(null),initialHandled=useRef('');
 const contextKey=JSON.stringify([vehicleId,range]);context.current=contextKey;
 const refresh=async()=>{
  const lease=owner.current;if(!lease||context.current!==contextKey||flowRef.current?.phase==='working')return;
  if(flowRef.current){publishFlow(null);setCommandNotice('Wybór zamknięty. Aktualny stan polecenia wymaga osobnego uzgodnienia, jeśli było wysłane.');}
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
   offAuth=subscribeRouteAuth?.(()=>{request.current++;lease.invalidate();if(flowRef.current){publishFlow(null);setCommandNotice('Sesja zmieniona. Nie ponawiaj polecenia bez uzgodnienia.');}setExportNotice('');setState({kind:'stale'});tick(x=>x+1);});
   offToken=subscribeToken?.(()=>{if(flowRef.current&&!lease.commandCurrent()){publishFlow(null);setCommandNotice('Sesja zmieniona. Nie ponawiaj polecenia bez uzgodnienia.');}tick(x=>x+1);});
   timer=setInterval(()=>tick(x=>x+1),5000);
   refresh();
  }catch{setState({kind:'unavailable'});}
  return()=>{request.current++;if(flowRef.current?.lease===lease)flowRef.current=null;if(owner.current===lease)owner.current=null;lease?.close();offAuth?.();offToken?.();if(timer!==undefined)clearInterval(timer);};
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
 const selectRange=next=>{if(next!==range){if(flowRef.current){publishFlow(null);setCommandNotice('Zakres zmieniony. Wcześniejsze polecenie może wymagać uzgodnienia.');}context.current=JSON.stringify([vehicleId,next]);stateContext.current=null;request.current++;owner.current?.invalidate();setState({kind:'loading'});setRange(next);}};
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
  if(flowRef.current){publishFlow(null);owner.current?.invalidate();request.current++;stateContext.current=null;setState({kind:'stale'});setCommandNotice('Filtr zmieniony. Odśwież historię przed kolejnym poleceniem.');}
  const next=Object.freeze({...filtersRef.current,[key]:value});filterRevision.current++;filtersRef.current=next;setExportNotice('');setFilters(next);
 };
 const exportAvailable=!!visible&&state.exportCandidate===true&&rows.length>0&&!flow;
 const exportVisible=async()=>{
  if(flowRef.current||exportOwner.current||!exportAlive.current||!exportAvailable||!admitted(state)||state.view!=='list')return;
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
 const idFactory=()=>{
  try{const id=fixtureCommandIdFactory?.();return typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)?id:null;}catch{return null;}
 };
 const flowAlive=op=>{try{const a=getRouteAuthSnapshot();return exportAlive.current&&flowRef.current===op&&owner.current===op.lease&&context.current===op.contextKey&&a?.verified===true&&a.actorId===op.auth.actorId&&a.role===op.auth.role&&a.epoch===op.auth.epoch;}catch{return false;}};
 const flowCurrent=op=>flowAlive(op)&&op.lease.commandCurrent()===true;
 const beginFlow=(evidence,kind)=>{
  const lease=owner.current;
  if(flowRef.current||exportOwner.current||!lease||!admitted(evidence)||evidence.view!=='list')return null;
  let auth;try{const a=getRouteAuthSnapshot();if(a?.verified!==true||a.role!=='admin')return null;auth=Object.freeze({actorId:a.actorId,role:a.role,epoch:a.epoch});}catch{return null;}
  const op={phase:'working',kind,lease,contextKey,vehicleId:String(vehicleId),range,auth};
  publishFlow(op);request.current++;stateContext.current=null;setState({kind:'stale'});setCommandNotice('');setExportNotice('');return op;
 };
 const finishList=async(op,notice)=>{
  try{const next=await op.lease.read(op.vehicleId,op.range);
   if(!flowAlive(op))return;
   publishFlow(null);stateContext.current=op.contextKey;setState(next);setCommandNotice(next.kind==='verified'&&op.lease.current(next)?notice:notice.replace('Historia odświeżona.','Historii nie udało się ponownie potwierdzić.'));
  }catch{if(flowAlive(op)){publishFlow(null);setState({kind:'unavailable'});setCommandNotice(notice);}}
 };
 const showOwnPending=(op,outcome)=>{
  if(!flowAlive(op)||!op.lease.commandCurrent()||outcome.kind!=='own-pending')return false;
  const c=outcome.command;if(!c||!['hide','restore'].includes(c.kind)||typeof c.id!=='string'||typeof c.tripId!=='string')return false;
  const identified=typeof op.summary==='string'&&op.commandId===c.id&&op.tripId===c.tripId&&op.kind===c.kind;
  publishFlow({...op,phase:'pending',kind:c.kind,commandId:c.id,tripId:c.tripId,summary:identified?op.summary:null,canExecute:identified&&outcome.canExecute===true,canCancel:outcome.canCancel===true});
  setCommandNotice(identified?'Własne polecenie oczekuje. Nie wykonano jeszcze kolejnego kroku.':'Własne polecenie oczekuje, ale opis trasy nie jest dostępny. Można je anulować; nie wykonuj nierozpoznanej trasy.');return true;
 };
 const handleRecovery=async(op,outcome)=>{
  if(!flowAlive(op))return;
  if(showOwnPending(op,outcome))return;
  await finishList(op,outcome.kind==='terminal-reconciled'?'Stan polecenia uzgodniony. Historia odświeżona.':
   outcome.kind==='foreign-neutral-pending'?'Inne polecenie oczekuje. Nie można wykonać zmiany.':
   outcome.kind==='no-pending-observed'?'Nie zaobserwowano polecenia oczekującego.':
   'Wyniku nie potwierdzono. Nie ponawiaj polecenia bez uzgodnienia.');
 };
 const reconcileAfterExplicit=async op=>{
  try{
   const fresh=await op.lease.read(op.vehicleId,op.range);
   if(!flowAlive(op))return;
   if(fresh.kind==='verified'&&fresh.commandCanRecover===true){const outcome=await op.lease.recoverCommand(fresh);await handleRecovery(op,outcome);return;}
   publishFlow(null);stateContext.current=op.contextKey;setState(fresh);
   setCommandNotice('Stan wymaga potwierdzenia aktualnej historii przed kolejną zmianą.');
  }catch{if(flowAlive(op)){publishFlow(null);setState({kind:'unavailable'});setCommandNotice('Nie potwierdzono stanu polecenia.');}}
 };
 const prepare=async(evidence,kind,row=null)=>{
  if(flowRef.current||exportOwner.current||typeof fixtureCommandIdFactory!=='function'||evidence.commandCanMutate!==true||filtersRef.current!==filters)return;
  if(kind==='hide'&&(!row||row.completed!==true||row.activityStatus!=='completed'||!filteredFor(evidence,filters,viewNow())?.trips.includes(row)))return;
  let commandId=kind==='hide'?idFactory():null;
  if(kind==='hide'&&!commandId){setCommandNotice('Nie przygotowano bezpiecznego identyfikatora polecenia.');return;}
  const op=beginFlow(evidence,kind);if(!op)return;
  try{
   const selected=await op.lease.prepareSelection(evidence,kind==='hide'?{kind,commandId,tripId:row.id}:{kind});
   if(!flowAlive(op))return;
   if(kind==='restore'&&selected.kind==='management-review'){
    await finishList(op,'Historia wymaga weryfikacji. '+(selected.unselectableCount>0?'Niejednoznaczne ukryte trasy: '+selected.unselectableCount+'. ':'')+'Przywracanie wstrzymane.');return;
   }
   if(kind==='restore'&&selected.kind==='management-observed'){
    if(!Array.isArray(selected.choices)||!flowCurrent(op)){await finishList(op,'Nie potwierdzono bezpiecznych opisów ukrytych tras.');return;}
    if(selected.choices.length===0){await finishList(op,'Brak ukrytych tras w potwierdzonym zakresie.');return;}
    const choices=selected.choices.map(choice=>Object.freeze({choice,label:summaryLabel(choice.summary)}));
    if(new Set(choices.map(i=>i.label.normalize('NFC').toLocaleLowerCase('pl-PL'))).size!==choices.length){await finishList(op,'Nie można jednoznacznie wskazać ukrytej trasy. Przywracanie wstrzymane.');return;}
    publishFlow({...op,phase:'choose-restore',choices:Object.freeze(choices)});return;
   }
   if(kind==='hide'&&selected.kind==='selection-observed'&&flowCurrent(op)){
    const summary=summaryLabel({startedAt:row.startedAt,endedAt:row.endedAt,startWarehouse:row.startWarehouse,endWarehouse:row.endWarehouse,distanceMeters:Number.isFinite(row.distanceMetersExact)?Math.round(row.distanceMetersExact):null});
    publishFlow({...op,phase:'confirm-reserve',commandId,tripId:row.id,summary,selection:selected.ticket});return;
   }
   await finishList(op,'Nie potwierdzono możliwości zmiany. Odśwież historię.');
  }catch{if(flowAlive(op))await finishList(op,'Nie potwierdzono możliwości zmiany.');}
 };
 const chooseRestore=(op,selected)=>{
  if(!flowCurrent(op)||op.phase!=='choose-restore'||!op.choices.includes(selected))return;
  const commandId=idFactory();if(!commandId){finishList(op,'Nie przygotowano bezpiecznego identyfikatora polecenia.');return;}
  publishFlow({...op,phase:'confirm-reserve',commandId,tripId:selected.choice.ticket.tripId,selection:selected.choice.ticket,summary:selected.label,choices:undefined});
 };
 const explicitRecover=async evidence=>{
  if(evidence.commandCanRecover!==true)return;
  const op=beginFlow(evidence,'recovery');if(!op)return;
  try{const outcome=await op.lease.recoverCommand(evidence);await handleRecovery(op,outcome);}
  catch{if(flowAlive(op))await finishList(op,'Nie potwierdzono stanu polecenia.');}
 };
 const act=async(op,action)=>{
  if(!flowCurrent(op)||op.phase!==(action==='reserve'?'confirm-reserve':'pending')||
     action==='execute'&&!op.canExecute||action==='cancel'&&!op.canCancel)return;
  const next={...op,phase:'working'};publishFlow(next);
  const confirmation={reserve:'RESERVE_ONE_ROUTE_COMMAND',execute:'EXECUTE_ONE_ROUTE_COMMAND',cancel:'CANCEL_ONE_ROUTE_COMMAND'}[action];
  try{
   const ticket=op.lease.confirmCommand({action,confirmation,commandId:op.commandId,tripId:op.tripId,...(action==='reserve'?{selection:op.selection}:{})});
   if(!ticket){await finishList(next,'Potwierdzenie nieaktualne. Nie wysłano kolejnego polecenia.');return;}
   const outcome=await op.lease.mutateCommand(ticket);
   if(!flowAlive(next))return;
   if(outcome.kind==='pending-observed'||outcome.kind==='terminal-observed-refresh-required'){await reconcileAfterExplicit(next);return;}
   await finishList(next,'Nie potwierdzono wyniku. Nie ponawiaj polecenia bez uzgodnienia.');
  }catch{if(flowAlive(next))await finishList(next,'Nie potwierdzono wyniku. Nie ponawiaj bez uzgodnienia.');}
 };
 const abandonSelection=op=>{if(!flowCurrent(op)||!['confirm-reserve','choose-restore'].includes(op.phase))return;publishFlow(null);op.lease.invalidate();refresh();};
 const commandControls=typeof fixtureCommandIdFactory==='function'&&!!visible&&state.commandCanMutate===true&&!flow&&!exportBusy;
 const filterButtons=(key,choices)=><View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginVertical:4}}>
  {choices.map(([value,label])=><TouchableOpacity key={key+':'+value} style={[S.button,{backgroundColor:filters[key]===value?'#3478f6':'#263243',padding:7}]} onPress={()=>changeFilter(key,value)}><Text style={S.text}>{label}</Text></TouchableOpacity>)}
 </View>;
 return <View style={S.card}>
  <Text style={S.title}>Historia tras · {vehicleRegistration}</Text>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('recent')}><Text style={S.text}>Ostatnie 30 dni{range==='recent'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('older')}><Text style={S.text}>Starsze{range==='older'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} disabled={flow?.phase==='working'} onPress={refresh}><Text style={S.text}>ODŚWIEŻ HISTORIĘ</Text></TouchableOpacity>
  <Text style={S.muted}>FILTRY HISTORII PRZEJAZDÓW</Text>
  {filterButtons('period',[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']])}
  {filterButtons('driver',[['','Wszyscy'],['P','Paweł'],['M','Mateusz'],['L','Łukasz']])}
  {filterButtons('shift',[['','Obie zmiany'],['1','Zmiana I'],['2','Zmiana II']])}
  <TouchableOpacity style={[S.button,{opacity:exportAvailable&&!exportBusy?1:0.5}]} disabled={!exportAvailable||exportBusy} accessibilityRole="button" onPress={exportVisible}><Text style={S.text}>{exportBusy?'ZAPISYWANIE…':'ZAPISZ WIDOCZNE PRZEJAZDY CSV'}</Text></TouchableOpacity>
  <Text style={S.muted}>Tylko wczytane przejazdy wybranego pojazdu po filtrach; bez osobnych postojów magazynowych. Nie jest to pełna historia ani kopia zapasowa.</Text>
  {!!exportNotice&&<Text style={S.muted}>{exportNotice}</Text>}
  {!!commandNotice&&<Text style={S.muted}>{commandNotice}</Text>}
  {flow&&<View style={[S.card,{borderColor:'#d6a64d'}]}>
   <Text style={S.title}>Zarządzanie historią</Text>
   {flow.phase==='working'?<Text style={S.muted}>Sprawdzanie stanu polecenia…</Text>:!flowCurrent(flow)?<Text style={S.muted}>Potwierdzenie nieaktualne. Odśwież historię.</Text>:flow.phase==='choose-restore'?<>
    <Text style={S.text}>Wybierz ukrytą trasę do przywrócenia według opisu.</Text>
    {flow.choices.map((choice,i)=><TouchableOpacity key={i} style={S.button} onPress={()=>chooseRestore(flow,choice)}><Text style={S.text}>{choice.label}</Text></TouchableOpacity>)}
    <TouchableOpacity style={S.button} onPress={()=>abandonSelection(flow)}><Text style={S.text}>ANULUJ WYBÓR</Text></TouchableOpacity>
   </>:flow.phase==='confirm-reserve'?<>
    <Text style={S.text}>{flow.kind==='hide'?'Ukryj trasę w historii. Punkty GPS pozostają zapisane; trasę można przywrócić.':'Przywróć wybraną ukrytą trasę w historii.'}</Text>
    {!!flow.summary&&<Text style={S.muted}>{flow.summary}</Text>}
    <Text style={S.muted}>Najpierw potwierdź zamiar; wykonanie wymaga kolejnego potwierdzenia.</Text>
    <TouchableOpacity style={S.button} onPress={()=>act(flow,'reserve')}><Text style={S.text}>{flow.kind==='hide'?'POTWIERDŹ ZAMIAR UKRYCIA':'POTWIERDŹ ZAMIAR PRZYWRÓCENIA'}</Text></TouchableOpacity>
    <TouchableOpacity style={S.button} onPress={()=>abandonSelection(flow)}><Text style={S.text}>ANULUJ WYBÓR</Text></TouchableOpacity>
   </>:<>
    <Text style={S.text}>{flow.kind==='hide'?'Własne polecenie ukrycia oczekuje.':'Własne polecenie przywrócenia oczekuje.'}</Text>
    {!!flow.summary&&<Text style={S.muted}>{flow.summary}</Text>}
    {flow.canExecute&&<TouchableOpacity style={S.button} onPress={()=>act(flow,'execute')}><Text style={S.text}>{flow.kind==='hide'?'WYKONAJ UKRYCIE':'WYKONAJ PRZYWRÓCENIE'}</Text></TouchableOpacity>}
    {flow.canCancel&&<TouchableOpacity style={S.button} onPress={()=>act(flow,'cancel')}><Text style={S.text}>ANULUJ POLECENIE</Text></TouchableOpacity>}
   </>}
  </View>}
  {detailCurrent?<ReadOnlyProjectedTripDetail evidence={state} isCurrent={()=>admitted(state)} onClose={refresh}/>:!current||!visible?<Text style={S.muted}>{state.kind==='loading'?'Pobieranie historii…':state.kind==='loading-detail'?'Pobieranie szczegółów…':state.kind==='hidden'?'Trasa nie jest już widoczna. Odśwież historię.':state.kind==='disabled'?'Widok nieaktywny.':'Nie potwierdzono aktualnej historii. Odśwież dane.'}</Text>:<>
   <Text style={S.muted}>{labels[state.commandState]||'Stan poleceń niepotwierdzony.'}</Text>
   {commandControls&&<TouchableOpacity style={S.button} onPress={()=>prepare(state,'restore')}><Text style={S.text}>PRZYWRÓĆ UKRYTĄ TRASĘ</Text></TouchableOpacity>}
   {state.commandCanRecover===true&&!flow&&!exportBusy&&<TouchableOpacity style={S.button} onPress={()=>explicitRecover(state)}><Text style={S.text}>UZGODNIJ STAN POLECENIA</Text></TouchableOpacity>}
   <Text style={S.text}>{rows.length===0?'Brak przejazdów w potwierdzonym zakresie.':'Przejazdy w potwierdzonym zakresie: '+rows.length}</Text>
   {stats&&<Text style={S.muted}>Dystans: {stats.km?.toFixed(1)??'—'} km · Rozpoznana jazda: {formatTimingMs(stats.recognizedDrivingMs)}</Text>}
   {timeline.map(({item:t,stop})=>stop?<View key={t.id} style={{paddingVertical:6,borderLeftWidth:4,borderLeftColor:'#eab308'}}><Text style={S.text}>🏭 POSTÓJ: {t.warehouseName}</Text><Text style={S.muted}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text></View> :<View key={t.id}><TouchableOpacity style={{paddingVertical:6}} disabled={state.localJournalClear!==true} onPress={()=>openDetail(state,t.id)}><Text style={S.text}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text><Text style={S.muted}>{t.distanceKm===null?'Dystans niepotwierdzony':t.distanceKm+' km'} · {t.activityStatus==='completed'?'Zakończona':'Niepotwierdzona jako zakończona'}</Text></TouchableOpacity>{commandControls&&t.completed===true&&t.activityStatus==='completed'&&<TouchableOpacity style={S.button} onPress={()=>prepare(state,'hide',t)}><Text style={S.text}>UKRYJ TRASĘ</Text></TouchableOpacity>}</View>)}
  </>}
  <Text style={S.muted}>Zapis CSV nie zmienia historii. Ukrywanie jest odwracalne, nie usuwa punktów GPS.</Text>
 </View>;
}
