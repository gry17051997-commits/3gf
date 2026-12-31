import React,{useEffect,useRef,useState} from 'react';
import {View,Text,TouchableOpacity,TextInput} from 'react-native';
// Internal fixture-only mount. No import by the actual TripHistoryPanel.
const colors={bg:'#17212f',panel:'#263243',accent:'#3478f6',text:'#fff',muted:'#b7c5d8',warn:'#f59e0b'};
const titleFor={hide:'Ukryj trasę',restore:'Przywróć ukrytą trasę',clear:'Wyczyść całą historię',execute:'Wykonaj zarezerwowane polecenie',cancel:'Anuluj polecenie'};
const clearPhrase='WYCZYŚĆ HISTORIĘ';
const button=(label,onPress,disabled=false,key=label)=><TouchableOpacity key={key} accessibilityRole="button" disabled={disabled} onPress={onPress} style={{padding:10,borderRadius:9,backgroundColor:disabled?'#42536a':colors.accent,opacity:disabled?0.65:1}}><Text style={{color:colors.text,fontWeight:'800'}}>{label}</Text></TouchableOpacity>;
const textStyle={color:colors.text};
export default function FixtureProjectedRouteHistoryPanel({fixtureOnly=false,model,onAction,onRefresh,onExport,onFilter}={}){
 const [dialog,setDialog]=useState(null),[typed,setTyped]=useState(''),[selected,setSelected]=useState(null),[held,setHeld]=useState(false),[,setInvalidated]=useState(0);
 const latest=useRef(null),locked=useRef(false),dialogRef=useRef(null),typedRef=useRef(''),invalidRef=useRef(null),exportModelRef=useRef(null),exportBusyRef=useRef(false);latest.current={fixtureOnly,model,onAction,onRefresh,onExport,onFilter};
 useEffect(()=>{if(selected&&(selected.scopeKey!==model?.scopeKey||selected.id===model?.detailHidden||!model?.rows?.some(r=>r.id===selected.id)))setSelected(null);},[model,selected]);
 if(fixtureOnly!==true||!model?.valid)return <View><Text>Podgląd historii niedostępny</Text></View>;
 const sameModel=()=>latest.current.fixtureOnly===true&&latest.current.model===model;
 const active=()=>sameModel()&&invalidRef.current!==model.scopeKey;
 const invalidNow=invalidRef.current===model.scopeKey;
 const invalidate=()=>{invalidRef.current=model.scopeKey;dialogRef.current=null;typedRef.current='';setDialog(null);setTyped('');setInvalidated(v=>v+1);};
 const sameRow=id=>model.rows.some(r=>r.id===id);
 const allowed=(kind,id)=>{
  if(!active()||locked.current||typeof latest.current.onAction!=='function')return false;
  if(kind==='hide')return model.canMutate&&model.rows.some(r=>r.id===id&&r.hideEligible===true);
  if(kind==='restore')return model.canMutate&&model.restoreTrips.some(x=>x.tripId===id);
  if(kind==='clear')return model.canClear;
  if(kind==='execute'||kind==='cancel')return model.canOwnPending&&model.ownCommand?.id===id;
  return false;
 };
 const open=(kind,id=null)=>{if(allowed(kind,id)){typedRef.current='';setTyped('');const d={kind,id,model};dialogRef.current=d;setDialog(d);}};
 const visibleDialog=dialog?.model===model&&allowed(dialog.kind,dialog.id)?dialog:null;
 const submit=()=>{
  const d=visibleDialog;if(!d||dialogRef.current!==d||!allowed(d.kind,d.id)||d.kind==='clear'&&typedRef.current!==clearPhrase)return;
  // Synchronous latch before calling the fake collaborator. Never unlock on
  // a timeout or plain list response; real durable reconciliation is separate.
  locked.current=true;setHeld(true);dialogRef.current=null;typedRef.current='';setDialog(null);setTyped('');
  const intent=d.kind==='clear'?{kind:'clear',confirmation:clearPhrase}:d.kind==='execute'||d.kind==='cancel'?{kind:d.kind,commandId:d.id}:{kind:d.kind,tripId:d.id};
  try{return Promise.resolve(latest.current.onAction(intent)).catch(()=>{});}catch{return;}
 };
 const refresh=()=>{if(active()&&typeof latest.current.onRefresh==='function'){invalidate();return latest.current.onRefresh();}};
 const exportVisible=()=>{
  if(!active()||locked.current||!model.canExport||exportBusyRef.current||exportModelRef.current===model.scopeKey||typeof latest.current.onExport!=='function')return;
  // Same verified scope/sequence admits at most one export. A later fresh model can
  // admit an explicit new export once the earlier fake callback settles.
  exportModelRef.current=model.scopeKey;exportBusyRef.current=true;setInvalidated(v=>v+1);
  const settle=()=>{exportBusyRef.current=false;setInvalidated(v=>v+1);};
  try{return Promise.resolve(latest.current.onExport({rows:model.exportRows,filters:model.filters})).catch(()=>{}).finally(settle);}catch{settle();}
 };
 const recover=()=>{if(active()&&(model.canRecover||locked.current&&(model.canMutate||model.canOwnPending))&&typeof latest.current.onAction==='function')return latest.current.onAction({kind:'recover'});};
 const filter=(key,value)=>{if(active()&&!locked.current&&typeof latest.current.onFilter==='function'){invalidate();return latest.current.onFilter({[key]:value});}};
 const detail=selected&&selected.scopeKey===model.scopeKey&&selected.id!==model.detailHidden&&sameRow(selected.id)?model.rows.find(r=>r.id===selected.id):null;
 return <View style={{backgroundColor:colors.bg,padding:12,gap:10}}>
  <Text style={{color:colors.text,fontSize:18,fontWeight:'800'}}>Historia tras</Text>
  <Text style={{color:colors.muted}}>{model.notice}</Text>
  {held?<Text style={{color:colors.warn}}>Polecenie przekazane do sprawdzenia. Niczego nie usuwamy z widoku przed potwierdzeniem.</Text>:null}
  {model.pending==='foreign'?<Text style={{color:colors.warn}}>Trwa inne polecenie dotyczące pojazdu. Dane polecenia są niedostępne.</Text>:null}
  {model.pending==='own'?<Text style={{color:colors.warn}}>Oczekujące własne polecenie. Wymaga osobnego potwierdzenia.</Text>:null}
  {model.pending==='terminal'?<Text style={{color:colors.warn}}>Polecenie zakończone. Potrzebne ponowne pobranie potwierdzonej historii.</Text>:null}
  <View style={{flexDirection:'row',flexWrap:'wrap',gap:6}}>
   {[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']].map(([value,label])=>button(label,()=>filter('period',value),held||invalidNow,'period-'+value))}
   {[['','Obie zmiany'],['1','Zmiana I'],['2','Zmiana II']].map(([value,label])=>button(label,()=>filter('shift',value),held||invalidNow,'shift-'+value))}
  </View>
  <Text style={{color:colors.muted}}>Zakres: {model.filters.historyRange==='recent'?'Ostatnie 30 dni':'Starsze przejazdy'}</Text>
  {model.stats&&!held&&!invalidNow?<View><Text style={textStyle}>Widoczne przejazdy: {model.stats.count}</Text><Text style={textStyle}>Dystans: {model.stats.km===null?'brak danych':model.stats.km.toFixed(2)+' km'}</Text></View>:null}
  {model.phase==='verified'&&!held&&!invalidNow&&model.rows.length===0?<Text style={textStyle}>Brak przejazdów w wybranym zakresie i filtrach.</Text>:null}
  {model.rows.map((row,index)=><View key={row.id} style={{backgroundColor:colors.panel,padding:10,gap:5}}>
    <Text style={textStyle}>Trasa {index+1}: {row.startWarehouse||'Nieznane miejsce'} → {row.endWarehouse||'Nieznane miejsce'}</Text>
    {button('Szczegóły',()=>{if(active())setSelected({id:row.id,scopeKey:model.scopeKey});},false,'detail-'+row.id)}
    {model.canMutate&&row.hideEligible?button('Ukryj trasę',()=>open('hide',row.id),held||invalidNow,'hide-'+row.id):null}
  </View>)}
  {detail?<View><Text style={textStyle}>Szczegóły wybranej trasy</Text><Text style={textStyle}>{detail.startWarehouse||'Nieznane miejsce'} → {detail.endWarehouse||'Nieznane miejsce'}</Text>{button('Zamknij szczegóły',()=>setSelected(null))}</View>:null}
  {model.canMutate?model.restoreTrips.map((r,i)=><View key={r.tripId}><Text style={textStyle}>Ukryta trasa {i+1}</Text>{button('Przywróć ukrytą trasę',()=>open('restore',r.tripId),held||invalidNow,'restore-'+r.tripId)}</View>):null}
  {model.canOwnPending?<View>{button('Wykonaj zarezerwowane polecenie',()=>open('execute',model.ownCommand.id),held||invalidNow)}{button('Anuluj polecenie',()=>open('cancel',model.ownCommand.id),held||invalidNow)}</View>:null}
  {model.canRecover||held&&(model.canMutate||model.canOwnPending)?button('Sprawdź stan polecenia',recover):null}
  {button('ODŚWIEŻ HISTORIĘ',refresh,invalidNow)}
  {button('ZAPISZ WIDOCZNE PRZEJAZDY CSV',exportVisible,!model.canExport||held||invalidNow||exportBusyRef.current||exportModelRef.current===model.scopeKey||typeof onExport!=='function')}
  <Text style={{color:colors.muted}}>CSV obejmuje widoczne przejazdy. Nie jest to pełna historia ani kopia zapasowa.</Text>
  {model.canClear?button('Wyczyść całą historię wybranego pojazdu',()=>open('clear'),held||invalidNow):null}
  {visibleDialog?<View style={{backgroundColor:colors.panel,padding:12,gap:6}}>
   <Text style={textStyle}>{titleFor[visibleDialog.kind]}</Text>
   <Text style={{color:colors.warn}}>{visibleDialog.kind==='hide'?'Ukrycie nie usuwa fizycznie punktów GPS. Można je odwrócić.':visibleDialog.kind==='clear'?'To trwałe czyszczenie całej historii GPS wybranego pojazdu, nie tylko widocznego filtra. Nie jest to ukrycie ani kopia.':'Wymagane osobne potwierdzenie. Nie wykonujemy poleceń automatycznie.'}</Text>
   {visibleDialog.kind==='clear'?<View><Text style={textStyle}>Wpisz: {clearPhrase}</Text><TextInput accessibilityLabel="Potwierdzenie czyszczenia" value={typed} onChangeText={v=>{typedRef.current=v;setTyped(v);}} style={{color:colors.text,borderColor:colors.muted,borderWidth:1,padding:8}}/></View>:null}
   {button('Potwierdź',submit,visibleDialog.kind==='clear'&&typed!==clearPhrase)}
   {button('Wróć',()=>{dialogRef.current=null;typedRef.current='';setDialog(null);setTyped('');})}
  </View>:null}
 </View>;
}
