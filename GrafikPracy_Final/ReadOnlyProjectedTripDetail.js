import React,{useRef} from 'react';
import {Alert,Linking,Modal,Platform,ScrollView,Text,TouchableOpacity,View} from 'react-native';
import {WebView} from 'react-native-webview';
import {formatTripPeriod,historySummary,activityClock} from './historyEvidence.js';
import {validTripStops} from './validTripStops.js';
import {getTripWarehouseRoute} from './warehouseLocations';
import {tripMapHtml} from './tripMapHtml';
import TripStops from './TripStops';
const title={color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7},sub={color:'#aeb8c8',fontSize:12,marginTop:4},button={backgroundColor:'#303a4a',borderRadius:10,padding:11,alignItems:'center',marginTop:10},buttonText={color:'#fff',fontWeight:'800'};
// Verified detail only. No raw point editing, route commands or export.
export default function ReadOnlyProjectedTripDetail({evidence,isCurrent,onClose,warehouseGeo={}}){
 const mapRef=useRef(null);
 const admitted=()=>{try{return isCurrent()===true;}catch{return false;}};
 if(!admitted()||evidence?.kind!=='verified'||evidence.view!=='detail')return null;
 const projection=evidence.projection,trip=projection.trip,stops=validTripStops(trip.stops);
 const close=()=>{if(admitted())onClose();};
 const openMaps=()=>{
  if(!admitted())return;
  const points=trip.points;if(points.length<2){Alert.alert('Brak punktów trasy','Nie ma wystarczających współrzędnych, aby otworzyć trasę w Google Maps.');return;}
  const first=points[0],last=points[points.length-1],origin=first.latitude+','+first.longitude,destination=last.latitude+','+last.longitude;
  if(admitted())Linking.openURL('https://www.google.com/maps/dir/?api=1&origin='+encodeURIComponent(origin)+'&destination='+encodeURIComponent(destination)+'&travelmode=driving').catch(()=>{});
 };
 const html=tripMapHtml(trip.points,trip.id,projection.matchedSegments,'#2d7cff',warehouseGeo,stops);
 const warehouse=getTripWarehouseRoute(trip,warehouseGeo).label;
 return <Modal visible transparent animationType="slide" onRequestClose={close}>
  <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
   <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
    <ScrollView>
     <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
     <Text style={sub}>{formatTripPeriod(trip)}</Text>
     <Text style={sub}>{Number.isFinite(trip.distanceKm)?trip.distanceKm.toFixed(2)+' km':'Dystans niedostępny'}</Text>
     <Text style={sub}>{historySummary(trip,activityClock(),evidence.listWitness??null,false)}</Text>
     <Text style={sub}>{evidence.commandState==='review'?'Historia wymaga weryfikacji.':evidence.commandState==='pending'?'Zmiana historii oczekuje na potwierdzenie.':evidence.commandState==='recovery-required'?'Historia wymaga uzgodnienia po wcześniejszej operacji.':'Stan poleceń niepotwierdzony.'}</Text>
     {warehouse?<Text style={{color:'#fbbf24',fontSize:14,fontWeight:'900',marginTop:5}}>🏭 {warehouse}</Text>:<Text style={sub}>Nie rozpoznano magazynu początkowego lub końcowego. Sprawdź kalibrację stref GPS.</Text>}
     <Text style={sub}>{projection.matched?'Ślad dopasowany do przebiegu dróg':'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne'}</Text>
     <View style={{height:260,width:'100%',marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
      {Platform.OS==='web'?<iframe title="Mapa wybranego przejazdu" srcDoc={html} style={{width:'100%',height:'100%',border:0}}/>:
       <WebView ref={mapRef} key={trip.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html,baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware"
        onLayout={event=>{if(!admitted())return;const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)mapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}}
        onLoadEnd={()=>{if(admitted())mapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;');}}
        style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#101722'}}/>}
     </View>
     <TripStops stops={stops} isCurrent={admitted}/>
     <TouchableOpacity style={button} onPress={openMaps}><Text style={buttonText}>Otwórz w Google Maps</Text></TouchableOpacity>
    </ScrollView>
    <TouchableOpacity style={button} onPress={close}><Text style={buttonText}>ZAMKNIJ PRZEJAZD</Text></TouchableOpacity>
   </View>
  </View>
 </Modal>;
}
