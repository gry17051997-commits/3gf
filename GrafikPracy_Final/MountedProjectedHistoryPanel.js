import React,{useEffect,useRef,useState} from 'react';
import {Text,TouchableOpacity,View} from 'react-native';
import {mountedRouteReadRuntime} from './mountedRouteReadRuntime';
import {subscribeRouteExpectedToken} from './apiClient';
// Deliberately read-only first mounted slice, behind a false feature flag.
// Export/detail/commands and physical clear are not mounted here.
const labels={pending:'Zmiana historii oczekuje na potwierdzenie.',review:'Historia wymaga weryfikacji.',unknown:'Stan poleceń niepotwierdzony.', 'recovery-required':'Historia wymaga uzgodnienia po wcześniejszej operacji.'};
const S={card:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:18,padding:14,marginBottom:12},text:{color:'#e4e9f2',fontSize:14},title:{color:'#e4e9f2',fontSize:17,fontWeight:'700'},muted:{color:'#a7b3c5',fontSize:13},button:{backgroundColor:'#25344a',padding:10,borderRadius:10,marginVertical:4}};
export default function MountedProjectedHistoryPanel({vehicleId,vehicleRegistration='',getRouteAuthSnapshot,subscribeRouteAuth,runtimeFactory=mountedRouteReadRuntime,subscribeToken=subscribeRouteExpectedToken}){
 const [range,setRange]=useState('recent'),[state,setState]=useState({kind:'loading'}),[,tick]=useState(0);
 const owner=useRef(null),request=useRef(0),context=useRef(null),stateContext=useRef(null);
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
 const current=state.kind==='verified'&&stateContext.current===contextKey&&owner.current?.current(state)===true;
 const selectRange=next=>{if(next!==range){context.current=JSON.stringify([vehicleId,next]);stateContext.current=null;request.current++;owner.current?.invalidate();setState({kind:'loading'});setRange(next);}};
 const rows=current?state.projection.trips:[];
 return <View style={S.card}>
  <Text style={S.title}>Historia tras · {vehicleRegistration}</Text>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('recent')}><Text style={S.text}>Ostatnie 30 dni{range==='recent'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={()=>selectRange('older')}><Text style={S.text}>Starsze{range==='older'?' ✓':''}</Text></TouchableOpacity>
  <TouchableOpacity style={S.button} onPress={refresh}><Text style={S.text}>ODŚWIEŻ HISTORIĘ</Text></TouchableOpacity>
  {!current?<Text style={S.muted}>{state.kind==='loading'?'Pobieranie historii…':state.kind==='disabled'?'Widok nieaktywny.':'Nie potwierdzono aktualnej historii. Odśwież dane.'}</Text>:<>
   <Text style={S.muted}>{labels[state.commandState]||'Stan poleceń niepotwierdzony.'}</Text>
   <Text style={S.text}>{rows.length===0?'Brak przejazdów w potwierdzonym zakresie.':'Przejazdy w potwierdzonym zakresie: '+rows.length}</Text>
   {rows.map(t=><View key={t.id} style={{paddingVertical:6}}><Text style={S.text}>{new Date(t.startedAt).toLocaleString('pl-PL')} · {new Date(t.endedAt).toLocaleString('pl-PL')}</Text><Text style={S.muted}>{t.distanceKm===null?'Dystans niepotwierdzony':t.distanceKm+' km'} · {t.activityStatus==='completed'?'Zakończona':'Niepotwierdzona jako zakończona'}</Text></View>)}
  </>}
  <Text style={S.muted}>Widok tylko do odczytu. Eksport i szczegóły wymagają osobnej weryfikacji.</Text>
 </View>;
}
