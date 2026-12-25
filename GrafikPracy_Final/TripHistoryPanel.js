import {validTripStops} from './validTripStops.js';
import TripStops from './TripStops';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Alert, Linking, Modal, Platform, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiClearGpsTripHistory} from './apiClient';
import {filterTripHistory} from './tripHistoryFilters';
import {buildDriverStats} from './driverStats';
import {tripMapHtml} from './tripMapHtml';

import {getTripWarehouseRoute} from './warehouseLocations';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};

export default function TripHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',isAdmin=false,warehouseGeo={}}) {
  const detailMapRef=useRef(null);
  const requestSequenceRef=useRef(0);
  const clearEpochRef=useRef(0);
  const detailRequestSequenceRef=useRef(0);
  const initialTripHandledRef=useRef('');
  const [tripRows, setTrips] = useState([]);
  const [stopRows,setWarehouseStops] = useState([]);

  const [historyRange,setHistoryRange] = useState('recent');
  const contextKey=JSON.stringify([vehicleId,historyRange]);
  const [loadedKey,setLoadedKey]=useState(null);
  const [historyError,setHistoryError]=useState('');
  const loaderRef=useRef(null);
  const hasHistory=loadedKey===contextKey;
  const trips=hasHistory?tripRows:[];
  const warehouseStops=hasHistory?stopRows:[];
  const [selected, setSelected] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [statsPeriod,setStatsPeriod]=useState('week');
  const [statsDriver,setStatsDriver]=useState('');
  const [historyFilterPeriod,setHistoryFilterPeriod]=useState('all');
  const [historyFilterDriver,setHistoryFilterDriver]=useState('');
  const [historyFilterShift,setHistoryFilterShift]=useState('');
  const clearing=useRef(false);
  const resetHistory=()=>{
    clearEpochRef.current++;
    requestSequenceRef.current++;
    detailRequestSequenceRef.current++;
    setLoading(false);
    // Never leave the previous vehicle's trips visible while the next vehicle loads.
    setLoadedKey(null);
    setHistoryError('');
    setRefreshing(false);
    setTrips([]);
    setWarehouseStops([]);
    setSelected(null);
    setSelectedPoint(null);
    setMatchedSegments([]);
    setMatchingStatus('');
    setError('');
  };
  const denied=e=>{
    if(e?.status!==401 && e?.status!==403)return false;
    resetHistory();
    setHistoryError('Brak dostępu do historii tras.');
    return true;
  };
  useEffect(() => {
    let active=true;
    let inFlight=0;
    resetHistory();
    const loadTrips = async (manual = false) => {
      if (!active || !vehicleId || clearing.current || (inFlight===requestSequenceRef.current && !manual)) return;
      const requestId=++requestSequenceRef.current;
      inFlight=requestId;
      if (active) setRefreshing(true);
      try {
        const data = await apiGetGpsTrips(vehicleId,{range:historyRange});
        if (active && requestId===requestSequenceRef.current) {
          if(String(data.vehicleId||'')!==String(vehicleId)) throw new Error('HISTORY_VEHICLE_MISMATCH');
          const stops=data.warehouseStops ?? [];
          if(!Array.isArray(data.trips) || !Array.isArray(stops)) throw new Error('HISTORY_INVALID_RESPONSE');
          // The envelope alone is insufficient: never display rows or statistics from another vehicle.
          const belongsToVehicle=row=>row && String(row.vehicleId??'')===String(vehicleId);
          if(!data.trips.every(belongsToVehicle) || !stops.every(belongsToVehicle)) throw new Error('HISTORY_VEHICLE_MISMATCH');
          setTrips(data.trips); setWarehouseStops(stops); setLoadedKey(contextKey); setHistoryError('');
        }
      } catch (e) {
        if (active && requestId===requestSequenceRef.current && !denied(e)) setHistoryError(e?.message==='HISTORY_VEHICLE_MISMATCH'?'Serwer zwrócił historię innego pojazdu. Dane zostały zablokowane.':String(e?.message || 'Nie udało się pobrać historii tras'));
      } finally {
        if(inFlight===requestId) inFlight=0;
        if (active && requestId===requestSequenceRef.current) setRefreshing(false);
      }
    };
    if (!vehicleId) { setTrips([]); setWarehouseStops([]); return () => { active = false; }; }
    loaderRef.current=loadTrips;
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; loaderRef.current=null; requestSequenceRef.current++; detailRequestSequenceRef.current++; clearInterval(timer); };
  }, [vehicleId,historyRange,isAdmin]);
  const stats = useMemo(()=>buildDriverStats(trips,statsPeriod,statsDriver),[trips,statsPeriod,statsDriver]);
  const refreshTrips = () => loaderRef.current?.(true);
  const clearHistory = () => {
    if (!isAdmin || !vehicleId) return;
    const owner=loaderRef.current;
    const generation=clearEpochRef.current;
    const title='Wyczyścić historię tras?';
    const message='Usuniesz wszystkie zapisane przejazdy i punkty GPS tego pojazdu. Tej operacji nie można cofnąć.';
    const confirmClear=async()=>{
      if(!owner || owner!==loaderRef.current || generation!==clearEpochRef.current || clearing.current){
        setError('Kontekst historii uległ zmianie. Ponów potwierdzenie, jeśli nadal chcesz wyczyścić historię.');
        return;
      }
      let reload=true;
      clearing.current=true;
      resetHistory();
      setRefreshing(true);
      try {
        await apiClearGpsTripHistory(vehicleId);
      } catch (e) {
        if(owner===loaderRef.current && denied(e))reload=false;
        else if(owner===loaderRef.current)setError(String(e?.message || 'Nie udało się wyczyścić historii tras'));
      } finally {
        clearing.current=false;
        if(reload)await loaderRef.current?.(true);
      }
    };
    if(Platform.OS==='web'){
      // React Native Web does not implement Alert.alert. Require explicit browser confirmation.
      if(typeof window!=='undefined' && typeof window.confirm==='function' && window.confirm(title+'\n\n'+message)){
        return confirmClear();
      }
      return;
    }
    Alert.alert(title,message,[
      {text:'Anuluj',style:'cancel'},
      {text:'Wyczyść historię',style:'destructive',onPress:confirmClear}
    ]);
  };
  const openTrip = async trip => {
    const tripId=String(typeof trip==='string'?trip:trip?.id||'');
    if(!tripId||!vehicleId||clearing.current)return;
    const requestId=++detailRequestSequenceRef.current;
    const requestedVehicle=String(vehicleId);
    try {
      setLoading(true); setError(''); setMatchedSegments([]);
      setMatchingStatus('Dopasowywanie śladu do dróg…');
      const result = await apiGetGpsTrip(requestedVehicle, tripId, {matched:true,range:historyRange});
      if(requestId!==detailRequestSequenceRef.current)return;
      if(String(result?.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      const detail = result?.trip || result;
      if(String(detail?.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      if(String(detail?.id??'')!==tripId)throw new Error('Niezgodny identyfikator przejazdu.');
      setSelected(detail ? {...detail,stops:validTripStops(detail.stops)} : null);
      const segments = result?.matched === true && Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) {
      if(requestId===detailRequestSequenceRef.current) {
        if(denied(e))return;
        if(e?.message==='HISTORY_VEHICLE_MISMATCH')setError('Serwer zwrócił przejazd innego pojazdu. Otwieranie zostało zablokowane.');
        else setError(String(e?.message || 'Nie udało się otworzyć trasy'));
      }
    } finally {
      if(requestId===detailRequestSequenceRef.current)setLoading(false);
    }
  };

  useEffect(()=>{
    const target=String(initialTripId||'').trim();
    if(!target){initialTripHandledRef.current='';return;}
    if(initialTripHandledRef.current===target)return;
    initialTripHandledRef.current=target;
    openTrip(target);
  },[initialTripId,vehicleId]);
  const filteredHistory=useMemo(()=>filterTripHistory({trips,warehouseStops,period:historyFilterPeriod,driver:historyFilterDriver,shift:historyFilterShift}),[trips,warehouseStops,historyFilterPeriod,historyFilterDriver,historyFilterShift]);
  const visibleTrips=filteredHistory.trips;
  const historyStats = visibleTrips.reduce((a,t)=>({km:a.km+(Number(t.distanceKm)||0),seconds:a.seconds+(Number(t.durationSeconds)||0),count:a.count+1}),{km:0,seconds:0,count:0});
  const openTripInGoogleMaps = () => {
    const points = (selected?.points || []).filter(point =>
      Number.isFinite(Number(point.latitude)) && Number.isFinite(Number(point.longitude))
    );
    if (points.length < 2) {
      Alert.alert('Brak punktów trasy', 'Nie ma wystarczających współrzędnych, aby otworzyć trasę w Google Maps.');
      return;
    }
    const first = points[0], last = points[points.length - 1];
    const origin = Number(first.latitude) + ',' + Number(first.longitude);
    const destination = Number(last.latitude) + ',' + Number(last.longitude);
    Linking.openURL('https://www.google.com/maps/dir/?api=1&origin=' + encodeURIComponent(origin) + '&destination=' + encodeURIComponent(destination) + '&travelmode=driving');
  };
  const timeline = [...visibleTrips.map(item=>({...item,type:'trip'})),...filteredHistory.warehouseStops].sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
  const card = {backgroundColor:'#141922',borderRadius:18,padding:14,marginBottom:10,borderWidth:1,borderColor:'#303a4a'};
  const title = {color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7};
  const sub = {color:'#aeb8c8',fontSize:12,marginTop:4};
  const row = {paddingVertical:10,borderBottomWidth:1,borderBottomColor:'#303a4a'};
  const button = {backgroundColor:'#303a4a',borderRadius:10,padding:11,alignItems:'center',marginTop:10};
  const buttonText = {color:'#fff',fontWeight:'800'};
  return <View style={card}>
    <View style={[card,{marginBottom:14}]}>
      <Text style={title}>STATYSTYKI KIEROWCÓW</Text>
      <Text style={sub}>Dane dla wybranego pojazdu. Przypisanie kierowcy zmienia się wyłącznie po wykryciu postoju w SP3.</Text>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:10}}>
        {[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setStatsPeriod(key)} style={{paddingVertical:8,paddingHorizontal:11,borderRadius:9,backgroundColor:statsPeriod===key?'#3478f6':'#263243'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
      </View>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:8}}>
        {[['','Wszyscy'],['P','Paweł'],['M','Mateusz'],['L','Łukasz']].map(([key,label])=><TouchableOpacity key={key||'all'} onPress={()=>setStatsDriver(key)} style={{paddingVertical:8,paddingHorizontal:11,borderRadius:9,backgroundColor:statsDriver===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
      </View>
      {hasHistory && stats?<View>
        <Text style={[sub,{marginTop:10}]}>Łącznie tras: {stats.totalTrips||0}</Text>
        {(stats.drivers||[]).filter(d=>!statsDriver||d.driverKey===statsDriver).map(d=><View key={d.driverKey} style={{backgroundColor:'#202a38',borderRadius:12,padding:12,marginTop:8}}>
          <Text style={{color:'#fff',fontWeight:'900',fontSize:15}}>{d.driverName}</Text>
          <View style={{flexDirection:'row',flexWrap:'wrap',gap:14,marginTop:7}}>
            <Text style={sub}>Trasy: {d.trips}</Text><Text style={sub}>Dystans: {d.distanceKm} km</Text><Text style={sub}>Śr. prędkość: {d.averageSpeedKmh} km/h</Text><Text style={sub}>Czas jazdy: {fmtDuration(d.drivingSeconds)}</Text>
          </View>
          {(stats.routes?.[d.driverKey]||[]).map(route=><View key={route.route} style={{borderTopWidth:1,borderTopColor:'#354154',marginTop:9,paddingTop:8}}>
            <Text style={{color:'#e4ebf5',fontWeight:'800'}}>{route.route}</Text>
            <Text style={sub}>Przejazdy: {route.trips} · Średni czas: {fmtDuration(route.averageDurationSeconds)} · Śr. prędkość: {route.averageSpeedKmh} km/h</Text>
          </View>)}
        </View>)}
      </View>:null}
    </View>
    <Text style={title}>HISTORIA TRAS · {vehicleRegistration || vehicleId}</Text>
    <Text style={sub}>Dane pobierane wyłącznie dla wybranego pojazdu. Wybierz trasę, aby zobaczyć jej przebieg na mapie.</Text>
    <View style={{flexDirection:'row',backgroundColor:'#202a38',borderRadius:12,padding:3,marginTop:12,marginBottom:8}}>
      {[["recent","30 dni"],["older","Powyżej 30 dni"]].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setHistoryRange(key)} style={{flex:1,padding:11,borderRadius:10,backgroundColor:historyRange===key?'#344152':'transparent',alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'800'}}>{label}</Text></TouchableOpacity>)}
    </View>
    <Text style={[sub,{marginTop:10}]}>FILTRY HISTORII PRZEJAZDÓW</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:8}}>
      {[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setHistoryFilterPeriod(key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:historyFilterPeriod===key?'#3478f6':'#263243'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:7}}>
      {[['','Wszyscy'],['P','Paweł'],['M','Mateusz'],['L','Łukasz']].map(([key,label])=><TouchableOpacity key={key||'all'} onPress={()=>setHistoryFilterDriver(key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:historyFilterDriver===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:7,marginBottom:8}}>
      {[['','Obie zmiany'],['1','Zmiana I'],['2','Zmiana II']].map(([key,label])=><TouchableOpacity key={key||'all'} onPress={()=>setHistoryFilterShift(key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:historyFilterShift===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <TouchableOpacity style={button} onPress={refreshTrips} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'ODŚWIEŻANIE…' : 'ODŚWIEŻ HISTORIĘ'}</Text>
    </TouchableOpacity>
    {isAdmin ? <TouchableOpacity style={[button,{backgroundColor:'#7b3039'}]} onPress={clearHistory} disabled={refreshing || !vehicleId}>
      <Text style={buttonText}>{refreshing ? 'PRZETWARZANIE…' : '🗑️ WYCZYŚĆ HISTORIĘ TRAS'}</Text>
    </TouchableOpacity> : null}
    {error ? <Text style={[sub,{color:'#f0b35a'}]}>{error}</Text> : null}
    {historyError ? <Text style={[sub,{color:'#f0b35a'}]}>{hasHistory?'Dane nieaktualne. ': 'Historia niedostępna. '}{historyError}</Text> : !hasHistory ? <Text style={sub}>Pobieranie historii…</Text> : null}
    {hasHistory ? <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,marginBottom:12}}>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.km.toFixed(1)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Kilometry</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.count}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Trasy</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{fmtDuration(historyStats.seconds)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Czas przejazdów</Text></View>
    </View> : null}
    {hasHistory && timeline.length ? timeline.map(item => item.type==='warehouse_stop' ? <View key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:'#eab308',paddingLeft:10,backgroundColor:'#1b2029'}]}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(item.startedAt).toLocaleDateString('pl-PL')} · {new Date(item.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(item.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fbbf24',fontSize:16,fontWeight:'900',marginTop:5}}>🏭 POSTÓJ: {item.warehouseName}</Text>
      <Text style={sub}>Czas postoju: {fmtDuration(item.durationSeconds)} · poza czasem trasy</Text>
    </View> : <TouchableOpacity key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:paletteTripColor(item.id),paddingLeft:10}]} disabled={loading} onPress={() => openTrip(item)}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(item.startedAt).toLocaleDateString('pl-PL')} · {new Date(item.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(item.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fff',fontSize:17,fontWeight:'900',marginTop:5}}>{Number(item.distanceKm).toFixed(2)} km · {fmtDuration(item.durationSeconds)}{item.completed===false?' · TRASA W TOKU':''}</Text>
      <Text style={sub}>Śr. {item.averageSpeedKmh} km/h · maks. {item.maxSpeedKmh} km/h ›</Text>{getTripWarehouseRoute(item, warehouseGeo).label ? <Text style={{color:'#fbbf24',fontSize:13,fontWeight:'800',marginTop:5}}>🏭 {getTripWarehouseRoute(item, warehouseGeo).label}</Text> : null}
    </TouchableOpacity>) : hasHistory && !historyError ? <Text style={sub}>Brak zapisanych przejazdów w tym zakresie.</Text> : null}
    <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
        <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
          <ScrollView>
            <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
            {selected ? <>
              <Text style={sub}>{new Date(selected.startedAt).toLocaleString('pl-PL')} do {new Date(selected.endedAt).toLocaleString('pl-PL')}</Text>
              <Text style={sub}>Dystans: {selected.distanceKm} km · czas całkowity: {fmtDuration(selected.durationSeconds)}</Text>{getTripWarehouseRoute(selected, warehouseGeo).label ? <Text style={{color:'#fbbf24',fontSize:14,fontWeight:'900',marginTop:5}}>🏭 {getTripWarehouseRoute(selected, warehouseGeo).label}</Text> : <Text style={sub}>Nie rozpoznano magazynu początkowego lub końcowego. Sprawdź kalibrację stref GPS.</Text>}
              <Text style={sub}>{matchingStatus || 'Mapa przejazdu'}</Text>
              <Text style={sub}>Czas jazdy: {fmtDuration(selected.drivingSeconds)} · postoje: {selected.stops?.length || 0}</Text>
              <Text style={sub}>Średnia podczas jazdy: {selected.averageSpeedKmh} km/h</Text>
              <Text style={sub}>Średnia z postojami: {selected.averageIncludingStopsKmh} km/h · maksymalna: {selected.maxSpeedKmh} km/h</Text>
              <View style={{height:260,width:'100%',marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo, selected.stops)} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo, selected.stops),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>{detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;');}} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#101722'}} />}
              </View>
              <TripStops stops={selected.stops}/>
              <TouchableOpacity style={button} onPress={openTripInGoogleMaps}>
                <Text style={buttonText}>Otwórz w Google Maps</Text>
              </TouchableOpacity>
            </> : null}
          </ScrollView>
          <TouchableOpacity style={button} onPress={() => setSelected(null)}><Text style={buttonText}>ZAMKNIJ PRZEJAZD</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    <Modal visible={!!selectedPoint} transparent animationType="fade" onRequestClose={() => setSelectedPoint(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:20}}>
        <View style={{backgroundColor:'#141922',borderRadius:16,padding:16}}>
          <Text style={title}>KONKRETNY POMIAR GPS</Text>
          {selectedPoint ? <>
            <Text style={sub}>Godzina: {new Date(selectedPoint.observedAt).toLocaleString('pl-PL')}</Text>
            <Text style={{color:'#fff',fontSize:24,fontWeight:'900',marginTop:8}}>{selectedPoint.speedKmh == null ? 'Brak pomiaru prędkości' : Math.round(selectedPoint.speedKmh) + ' km/h'}</Text>
            <Text style={sub}>Dokładność GPS: ±{Math.round(selectedPoint.accuracy || 0)} m</Text>
            <Text style={sub}>Współrzędne: {Number(selectedPoint.latitude).toFixed(6)}, {Number(selectedPoint.longitude).toFixed(6)}</Text>
          </> : null}
          <TouchableOpacity style={button} onPress={() => setSelectedPoint(null)}><Text style={buttonText}>WRÓĆ DO PRZEJAZDU</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  </View>;
}

