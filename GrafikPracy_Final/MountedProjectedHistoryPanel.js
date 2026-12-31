import React,{useEffect,useRef,useState} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
import {mountedRouteReadRuntime} from './mountedRouteReadRuntime';
import {subscribeRouteExpectedToken} from './apiClient';
import ReadOnlyProjectedTripDetail from './ReadOnlyProjectedTripDetail';
// Deliberately read-only first mounted slice, behind a false feature flag.
// Export/commands and physical clear are not mounted here.
const labels={pending:'Zmiana historii oczekuje na potwierdzenie.',review:'Historia wymaga weryfikacji.',unknown:'Stan poleceń niepotwierdzony.', 'recovery-required':'Historia wymaga uzgodnienia po wcześniejszej operacji.'};
const S={card:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:18,padding:14,marginBottom:12},text:{color:'#e4e9f2',fontSize:14},title:{color:'#e4e9f2',fontSize:17,fontWeight:'700'},muted:{color:'#a7b3c5',fontSize:13},button:{backgroundColor:'#25344a',padding:10,borderRadius:10,marginVertical:4}};
export default function MountedProjectedHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',getRouteAuthSnapshot,subscribeRouteAuth,runtimeFactory=mountedRouteReadRuntime,subscribeToken=subscribeRouteExpectedToken}){
 const [range,setRange]=useState('recent'),[state,setState]=useState({kind:'loading'}),[,tick]=useState(0);
 const owner=useRef(null),request=useRef(0),context=useRef(null),stateContext=useRef(null),initialHandled=useRef('');
 const contextKey=JSON.stringify([vehicleId,range]);context.current=contextKey;
 const refresh=async()=>{
  const lease=owner.current;if(!lease||context.current!==contextKey)return;
  const n=++request.current;stateContext.current=null;setState({kind:'loading'});
  try{const next=await lease.read(String(vehicleId),range);
   if(owner.current===lease&&request.current===n&&context.current===contextKey){stateContext.current=contextKey;setState(next);}
  }catch{if(owner.current===lease&&request.current===n&&context.current===contextKey)setState({kind:'unavailable'});}
 };
 useEffect(()=>{
  let offAuth,offToken,timer,lease;
  try{
   const runtime=runtimeFactory();if(!runtime?.enabled){setState({kind:'disabled'});return;}
   lease=runtime.attach(getRouteAuthSnapshot);owner.current=lease;
   offAuth=subscribeRouteAuth?.(()=>{request.current++;lease.invalidate();setState({kind:'stale'});tick(x=>x+1);});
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
  const lease=owner.current;if(!lease||evidence.view!=='list'||!admitted(evidence))return;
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
  if(initialHandled.current===key||!current||state.view!=='list'||!state.projection.trips.some(t=>t.id===target))return;
  initialHandled.current=key;openDetail(state,target);
 },[initialTripId,vehicleId,state,current]);
 const selectRange=next=>{if(next!==range){context.current=JSON.stringify([vehicleId,next]);stateContext.current=null;request.current++;owner.current?.invalidate();setState({kind:'loading'});setRange(next);}};
 const rows=current&&!detailCurrent?state.projection.trips:[];
 return <View style={S.card}>
  <Text style={S.title}>Historia tras · {vehicleRegistration}</Text>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('recent')}><Text style={S.text}>Ostatnie 30 dni{range==='recent'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('older')}><Text style={S.text}>Starsze{range==='older'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={refresh}><Text style={S.text}>ODŚWIEŻ HISTORIĘ</Text></TouchableOpacity>
  {detailCurrent?<ReadOnlyProjectedTripDetail evidence={state} isCurrent={()=>admitted(state)} onClose={refresh}/>:!current?<Text style={S.muted}>{state.kind==='loading'?'Pobieranie historii…':state.kind==='loading-detail'?'Pobieranie szczegółów…':state.kind==='hidden'?'Trasa nie jest już widoczna. Odśwież historię.':state.kind==='disabled'?'Widok nieaktywny.':'Nie potwierdzono aktualnej historii. Odśwież dane.'}</Text>:<>
   <Text style={S.muted}>{labels[state.commandState]||'Stan poleceń niepotwierdzony.'}</Text>
   <Text style={S.text}>{rows.length===0?'Brak przejazdów w potwierdzonym zakresie.':'Przejazdy w potwierdzonym zakresie: '+rows.length}</Text>
   {rows.map(t=><TouchableOpacity key={t.id} style={{paddingVertical:6}} onPress={()=>openDetail(state,t.id)}><Text style={S.text}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text><Text style={S.muted}>{t.distanceKm===null?'Dystans niepotwierdzony':t.distanceKm+' km'} · {t.activityStatus==='completed'?'Zakończona':'Niepotwierdzona jako zakończona'}</Text></TouchableOpacity>)}
  </>}
  <Text style={S.muted}>Widok tylko do odczytu. Eksport wymaga osobnej weryfikacji.</Text>
 </View>;
}
