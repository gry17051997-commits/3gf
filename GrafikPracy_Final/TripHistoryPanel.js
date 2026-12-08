import React, {useEffect, useRef, useState} from 'react';
import {Alert, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiPatchGpsPoint, apiClearGpsTripHistory} from './apiClient';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const safeDate = value => { const date = new Date(value); return Number.isFinite(date.getTime()) ? date : null; };
const isoDay = value => { const date = safeDate(value); return date ? date.toISOString().slice(0,10) : ''; };
const displayDay = value => { const date = safeDate(value); return date ? date.toLocaleDateString('pl-PL') : 'Nieznana data'; };
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff') => {
  const cleanPoints = (points || []).filter(p => Number.isFinite(Number(p.latitude))
    && Number.isFinite(Number(p.longitude))
    && Math.abs(Number(p.latitude)) <= 90
    && Math.abs(Number(p.longitude)) <= 180
    && Number.isFinite(Date.parse(p.observedAt))
    && !(p.accuracy != null && Number.isFinite(Number(p.accuracy)) && Number(p.accuracy) > 100)
  ).slice().sort((a,b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));
  const data = JSON.stringify(cleanPoints).replace(/</g, '\\u003c');
  const matched = JSON.stringify(matchedSegments || []);
  const tileUrl = MAPTILER_KEY ? 'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=' + MAPTILER_KEY : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,user-scalable=yes"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;overflow:hidden;background:#101722}.leaflet-container{height:100%;width:100%;background:#101722;outline:0}</style></head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>' +
    'const points=' + data + ';const matched=' + matched + ';const routeColor=' + JSON.stringify(assignedColor) + ';' +
    'const map=L.map("map",{zoomControl:true,preferCanvas:true,zoomSnap:0.5,zoomDelta:0.5}).setView([51,16.8],7);const renderer=L.canvas({padding:0.5});' +
    'let tileUrl=' + JSON.stringify(tileUrl) + ';let tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);let tileFallback=false;' +
    'tiles.on("tileerror",()=>{if(!tileFallback&&tileUrl.indexOf("api.maptiler.com")>=0){tileFallback=true;map.removeLayer(tiles);tileUrl="https://tile.openstreetmap.org/{z}/{x}/{y}.png";tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);}});' +
    'const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};' +
    'const rawSegments=[];let current=[],previous=null;const flush=()=>{if(current.length>1)rawSegments.push(current);current=[];};' +
    'points.forEach(p=>{const coord=[Number(p.latitude),Number(p.longitude)],time=Date.parse(p.observedAt),speed=Math.max(0,Number(p.speedKmh)||0),driver=String(p.driverKey||p.driver_key||"");if(!Number.isFinite(time))return;const moved=previous?distance(previous.coord,coord):0,gap=previous?time-previous.time:0,continuous=!!previous&&gap>0&&gap<=15*60*1000,sameDriver=!previous||driver===previous.driver;if(previous&&continuous&&!sameDriver)flush();if(!continuous)flush();const moving=speed>=5||moved>=25;if(continuous&&sameDriver&&moving){if(!current.length){current.push(previous.coord);}if(moved>=8)current.push(coord);}else flush();previous={coord,time,driver};});flush();' +
    'const roadSegments=Array.isArray(matched)?matched.map(s=>Array.isArray(s)?s.filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180).map(p=>[Number(p[0]),Number(p[1])]):[]).filter(s=>s.length>1):[];' +
    'const drawSegments=roadSegments.length?roadSegments:rawSegments;const layers=[];drawSegments.forEach(segment=>{const line=L.polyline(segment,{color:routeColor,weight:6,opacity:.96,lineCap:"round",lineJoin:"round",renderer}).addTo(map);layers.push(line);});' +
    'if(drawSegments.length){const first=drawSegments[0][0],last=drawSegments[drawSegments.length-1].slice(-1)[0];L.circleMarker(first,{radius:7,color:"#fff",weight:2,fillColor:"#22c55e",fillOpacity:1}).bindPopup("START").addTo(map);L.circleMarker(last,{radius:7,color:"#fff",weight:2,fillColor:"#ef4444",fillOpacity:1}).bindPopup("KONIEC").addTo(map);const bounds=L.featureGroup(layers).getBounds();if(bounds.isValid()){const fit=()=>map.fitBounds(bounds,{padding:[22,22],maxZoom:16,animate:false});map.whenReady(()=>{fit();requestAnimationFrame(()=>{map.invalidateSize(true);fit();});setTimeout(()=>{map.invalidateSize(true);fit();},350);});}}' +
    'window.setTripMapSize=function(width,height){const el=document.getElementById("map");if(el&&width>0&&height>0){el.style.width=Math.round(width)+"px";el.style.height=Math.round(height)+"px";map.invalidateSize(true);}};window.addEventListener("resize",()=>map.invalidateSize(true));map.whenReady(()=>{setTimeout(()=>map.invalidateSize(true),100);});' +
    '</script></body></html>';
};

export default function TripHistoryPanel({vehicleId,initialTripId='',personColors={P:'#4f8cff',M:'#8f6cff',L:'#35c98a'},shiftTimes={},isAdmin=false}) {
  const [trips, setTrips] = useState([]);
  const detailMapRef=useRef(null);
  const [selected, setSelected] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [showGpsPoints,setShowGpsPoints] = useState(false);
  const [editPoint,setEditPoint]=useState(null);
  const [editError,setEditError]=useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [driverFilter,setDriverFilter]=useState('all');
  const [periodFilter,setPeriodFilter]=useState('all');
  const [dateFilter,setDateFilter]=useState('');
  const [shiftFilter,setShiftFilter]=useState('all');
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      if (manual && active) setRefreshing(true);
      try {
        const rows = await apiGetGpsTrips(vehicleId);
        if (active) { setTrips(rows || []); setError(''); }
      } catch (e) {
        if (active) setError(String(e?.message || 'Nie udało się pobrać historii tras'));
      } finally {
        inFlight = false;
        if (manual && active) setRefreshing(false);
      }
    };
    if (!vehicleId) { setTrips([]); return () => { active = false; }; }
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; clearInterval(timer); };
  }, [vehicleId]);
  const refreshTrips = async () => {
    if (refreshing || !vehicleId) return;
    setRefreshing(true);
    try { const rows = await apiGetGpsTrips(vehicleId); setTrips(rows || []); setError(''); }
    catch (e) { setError(String(e?.message || 'Nie udało się odświeżyć historii tras')); }
    finally { setRefreshing(false); }
  };
  const clearTripHistory = () => {
    if (!isAdmin || !vehicleId || refreshing) return;
    const performClear = async () => {
      try {
        setRefreshing(true);
        await apiClearGpsTripHistory(vehicleId);
        setTrips([]);
        setSelected(null);
        setSelectedPoint(null);
        setEditPoint(null);
        setError('');
      } catch (e) {
        setError(String(e?.message || 'Nie udało się usunąć historii tras'));
      } finally {
        setRefreshing(false);
      }
    };
    if (Platform.OS === 'web') {
      if (typeof window !== 'undefined' && window.confirm('Usunąć całą historię tras z ostatnich 7 dni dla tego pojazdu? Tej operacji nie można cofnąć.')) performClear();
    } else {
      Alert.alert('Usunąć historię tras?', 'Zostaną usunięte wszystkie zapisane trasy GPS tego pojazdu. Bieżąca lokalizacja pojazdu pozostanie bez zmian.', [
        {text:'Anuluj',style:'cancel'},
        {text:'Usuń historię',style:'destructive',onPress:performClear}
      ]);
    }
  };
  const openTrip = async trip => {
    try {
      setLoading(true); setError(''); setMatchedSegments([]); setMatchingStatus('Dopasowywanie śladu GPS do przebiegu dróg…');
      const detail = await apiGetGpsTrip(vehicleId, trip.id);
      setSelected(detail);
      setMatchedSegments(detail.matchedSegments||[]);
      setMatchingStatus(detail.matched
        ? 'Przebieg dopasowany do sieci dróg OpenStreetMap. Punkty GPS pozostają dostępne do kontroli.'
        : 'Nie udało się dopasować trasy do dróg. Pokazuję surowy ślad GPS bez sztucznego przesuwania punktów.');
    } catch (e) { setError(String(e?.message || 'Nie udało się otworzyć trasy')); }
    finally { setLoading(false); }
  };
  const openedInitialTrip=useRef('');
  useEffect(()=>{
    if(!initialTripId||!vehicleId||!trips.length||openedInitialTrip.current===String(initialTripId))return;
    const trip=trips.find(item=>String(item.id)===String(initialTripId));
    if(!trip)return;
    openedInitialTrip.current=String(initialTripId);
    openTrip(trip);
  },[initialTripId,vehicleId,trips]);
  const filteredTrips=trips.filter(trip=>{
    if(driverFilter!=='all'&&(trip.driverKey||'UNASSIGNED')!==driverFilter)return false;
    const d=safeDate(trip.startedAt),now=new Date();if(!d)return false;
    if(periodFilter==='day'&&d.toDateString()!==now.toDateString())return false;
    if(periodFilter==='week'&&(now-d)>7*86400000)return false;
    if(dateFilter&&d.toISOString().slice(0,10)!==dateFilter)return false;
    if(shiftFilter!=='all'){
      const minutes=d.getHours()*60+d.getMinutes();
      const firstStart=Number(shiftTimes.firstStart??360),firstEnd=Number(shiftTimes.firstEnd??1080);
      const isFirst=firstEnd>firstStart?(minutes>=firstStart&&minutes<firstEnd):(minutes>=firstStart||minutes<firstEnd);
      const assignedFirst=trip.shiftNumber!=null?Number(trip.shiftNumber)===1:isFirst;
      if((shiftFilter==='first')!==assignedFirst)return false;
    }
    return true;
  });
  const colorForTrip=trip=>trip.driverColor||personColors[trip.driverKey]||'#94a3b8';
  const tripsByDriver = filteredTrips.reduce((groups,trip)=>{const key=trip.driverKey||'UNASSIGNED';let group=groups.find(item=>item.key===key);if(!group){group={key,label:trip.driverName||'Nieprzypisany kierowca',trips:[]};groups.push(group);}group.trips.push(trip);return groups;},[]);
  const shiftSummary=filteredTrips.reduce((groups,trip)=>{const d=safeDate(trip.startedAt);if(!d)return groups;const shiftDate=isoDay(trip.shiftDate)||isoDay(d);if(!shiftDate)return groups;const shiftNumber=Number(trip.shiftNumber)||(()=>{const minute=d.getHours()*60+d.getMinutes(),firstStart=Number(shiftTimes.firstStart??360),firstEnd=Number(shiftTimes.firstEnd??1080);return firstEnd>firstStart?(minute>=firstStart&&minute<firstEnd?1:2):(minute>=firstStart||minute<firstEnd?1:2);})();const first=shiftNumber===1;const key=(trip.driverKey||'UNASSIGNED')+'_'+shiftDate+'_'+shiftNumber;let g=groups.find(x=>x.key===key);if(!g){g={key,driver:trip.driverName||'Nieprzypisany',date:displayDay(shiftDate+'T12:00:00'),shift:first?'I':'II',count:0,distance:0,driving:0,stops:0,max:0};groups.push(g);}g.count++;g.distance+=Number(trip.distanceKm)||0;g.driving+=Number(trip.drivingSeconds)||0;g.stops+=Number(trip.stopSeconds)||0;g.max=Math.max(g.max,Number(trip.maxSpeedKmh)||0);return groups;},[]);
  const savePointEdit=async()=>{try{setEditError('');await apiPatchGpsPoint(vehicleId,editPoint.id,{latitude:Number(editPoint.latitude),longitude:Number(editPoint.longitude),speedKmh:editPoint.speedKmh===''?null:Number(editPoint.speedKmh),accuracy:editPoint.accuracy===''?null:Number(editPoint.accuracy)});const detail=await apiGetGpsTrip(vehicleId,selected.id);setSelected(detail);setSelectedPoint(null);setEditPoint(null);const rows=await apiGetGpsTrips(vehicleId);setTrips(rows||[]);}catch(e){setEditError(String(e?.message||'Nie udało się zapisać korekty'));}};
  const card = {backgroundColor:'#141922',borderRadius:18,padding:14,marginBottom:10,borderWidth:1,borderColor:'#303a4a'};
  const title = {color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7};
  const sub = {color:'#aeb8c8',fontSize:12,marginTop:4};
  const row = {paddingVertical:10,borderBottomWidth:1,borderBottomColor:'#303a4a'};
  const button = {backgroundColor:'#303a4a',borderRadius:10,padding:11,alignItems:'center',marginTop:10};
  const buttonText = {color:'#fff',fontWeight:'800'};
  return <View style={card}>
    <Text style={title}>🛣️ HISTORIA PRZEJAZDÓW · 7 DNI</Text>
    <Text style={sub}>Każdy przejazd ma osobną mapę i statystyki. Historia odświeża się automatycznie co 30 s.</Text>
    <TouchableOpacity style={button} onPress={refreshTrips} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'ODŚWIEŻANIE…' : 'ODŚWIEŻ HISTORIĘ'}</Text>
    </TouchableOpacity>
    {isAdmin && !!vehicleId ? <TouchableOpacity style={[button,{backgroundColor:'#7f1d1d'}]} onPress={clearTripHistory} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'PRZETWARZANIE…' : '🗑️ USUŃ CAŁĄ HISTORIĘ TRAS'}</Text>
    </TouchableOpacity> : null}
    {error ? <Text style={[sub,{color:'#f0b35a'}]}>{error}</Text> : null}
    <View style={{marginTop:12,gap:8}}>
      <Text style={sub}>FILTRY HISTORII</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7}}>
        {['all',...Array.from(new Set(trips.map(trip=>trip.driverKey||'UNASSIGNED')))].map(key=><TouchableOpacity key={key} onPress={()=>setDriverFilter(key)} style={{backgroundColor:driverFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff',fontWeight:'800'}}>{key==='all'?'Wszyscy':key==='UNASSIGNED'?'Nieprzypisany':(trips.find(trip=>(trip.driverKey||'UNASSIGNED')===key)?.driverName||({P:'Paweł',M:'Mateusz',L:'Łukasz'}[key]||key))}</Text></TouchableOpacity>)}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:7}}>
        {[['all','Wszystkie z 7 dni'],['day','Dzisiaj'],['week','Ostatnie 7 dni']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setPeriodFilter(key)} style={{backgroundColor:periodFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff'}}>{label}</Text></TouchableOpacity>)}
        {[['all','Każda zmiana'],['first','I zmiana'],['second','II zmiana']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setShiftFilter(key)} style={{backgroundColor:shiftFilter===key?'#315b91':'#303a4a',padding:9,borderRadius:9}}><Text style={{color:'#fff'}}>{label}</Text></TouchableOpacity>)}
      </ScrollView>
      <TextInput value={dateFilter} onChangeText={setDateFilter} placeholder="Data: RRRR-MM-DD" placeholderTextColor="#8290a4" style={{color:'#fff',borderWidth:1,borderColor:'#39465a',borderRadius:9,padding:10}} />
    </View>
    {shiftSummary.map(summary=><View key={summary.key} style={{...card,marginTop:8,marginBottom:0}}><Text style={title}>PODSUMOWANIE ZMIANY · {summary.shift}</Text><Text style={sub}>{summary.driver} · {summary.date}</Text><Text style={{color:'#fff',fontWeight:'800'}}>{summary.count} tras · {summary.distance.toFixed(2)} km</Text><Text style={sub}>Jazda: {fmtDuration(summary.driving)} · postoje: {fmtDuration(summary.stops)} · maks.: {summary.max.toFixed(1)} km/h</Text></View>)}
    {filteredTrips.length ? tripsByDriver.map(group => <View key={group.key} style={{marginTop:8}}><Text style={{color:'#8fb6ff',fontWeight:'900',fontSize:14,marginBottom:5}}>KIEROWCA: {group.label.toUpperCase()}</Text>{group.trips.map(trip => <TouchableOpacity key={trip.id} style={[row,{borderLeftWidth:4,borderLeftColor:colorForTrip(trip),paddingLeft:10}]} disabled={loading} onPress={() => openTrip(trip)}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(trip.startedAt).toLocaleDateString('pl-PL')} · {new Date(trip.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(trip.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fff',fontSize:17,fontWeight:'900',marginTop:5}}>{Number(trip.distanceKm).toFixed(2)} km · {fmtDuration(trip.durationSeconds)}</Text>
      <Text style={sub}>Śr. {trip.averageSpeedKmh} km/h · maks. {trip.maxSpeedKmh} km/h · {trip.pointCount} punktów GPS ›</Text>
    </TouchableOpacity>)}</View>) : <Text style={sub}>Brak tras dla wybranych filtrów.</Text>}
    <Modal visible={!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
        <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
          <ScrollView>
            <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
            {selected ? <>
              <Text style={sub}>{new Date(selected.startedAt).toLocaleString('pl-PL')} do {new Date(selected.endedAt).toLocaleString('pl-PL')}</Text>
              <Text style={sub}>Dystans: {selected.distanceKm} km · czas całkowity: {fmtDuration(selected.durationSeconds)}</Text>
              <Text style={sub}>{matchingStatus || 'Mapa przejazdu'}</Text>
              <Text style={sub}>Czas jazdy: {fmtDuration(selected.drivingSeconds)} · postoje: {selected.stops?.length || 0}</Text>
              <Text style={sub}>Średnia podczas jazdy: {selected.averageSpeedKmh} km/h</Text>
              <Text style={sub}>Średnia z postojami: {selected.averageIncludingStopsKmh} km/h · maksymalna: {selected.maxSpeedKmh} km/h</Text>
              <View style={{height:260,marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected))} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected)),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="software" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); true;')} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:"100%",alignSelf:"stretch"}} />}
              </View>
              <TouchableOpacity style={[button,{marginTop:14}]} onPress={()=>setShowGpsPoints(value=>!value)}><Text style={buttonText}>{showGpsPoints?'UKRYJ POMIARY GPS':'POKAŻ POMIARY GPS'}</Text></TouchableOpacity>
              {showGpsPoints ? (selected.points || []).map(point => <TouchableOpacity key={point.id} style={row} onPress={() => setSelectedPoint(point)}>
                <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(point.observedAt).toLocaleString('pl-PL')} · {point.speedKmh == null ? 'brak prędkości' : Math.round(point.speedKmh) + ' km/h'}</Text>
                <Text style={sub}>±{Math.round(point.accuracy || 0)} m · {Number(point.latitude).toFixed(5)}, {Number(point.longitude).toFixed(5)} · szczegóły ›</Text>
              </TouchableOpacity>) : null}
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
            <TouchableOpacity style={button} onPress={()=>{setEditError('');setEditPoint({...selectedPoint, speedKmh:selectedPoint.speedKmh==null?'':String(selectedPoint.speedKmh),latitude:String(selectedPoint.latitude),longitude:String(selectedPoint.longitude),accuracy:String(selectedPoint.accuracy??'')});}}><Text style={buttonText}>EDYTUJ BŁĘDNY POMIAR</Text></TouchableOpacity>
          </> : null}
          <TouchableOpacity style={button} onPress={() => setSelectedPoint(null)}><Text style={buttonText}>WRÓĆ DO PRZEJAZDU</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    <Modal visible={!!editPoint} transparent animationType="slide" onRequestClose={()=>setEditPoint(null)}><View style={{flex:1,backgroundColor:'rgba(0,0,0,0.8)',justifyContent:'center',padding:20}}><View style={{backgroundColor:'#141922',padding:16,borderRadius:16}}><Text style={title}>KOREKTA POMIARU GPS</Text>{[['latitude','Szerokość geograficzna'],['longitude','Długość geograficzna'],['speedKmh','Prędkość km/h'],['accuracy','Dokładność GPS m']].map(([key,label])=><View key={key} style={{marginTop:9}}><Text style={sub}>{label}</Text><TextInput value={editPoint?.[key]??''} onChangeText={value=>setEditPoint(old=>({...old,[key]:value}))} keyboardType="decimal-pad" placeholderTextColor="#8290a4" style={{color:'#fff',borderWidth:1,borderColor:'#39465a',borderRadius:8,padding:10}} /></View>)}{editError?<Text style={{color:'#f59e0b',marginTop:8}}>{editError}</Text>:null}<TouchableOpacity style={button} onPress={savePointEdit}><Text style={buttonText}>ZAPISZ KOREKTĘ</Text></TouchableOpacity><TouchableOpacity style={button} onPress={()=>setEditPoint(null)}><Text style={buttonText}>ANULUJ</Text></TouchableOpacity></View></View></Modal>
  </View>;
}
