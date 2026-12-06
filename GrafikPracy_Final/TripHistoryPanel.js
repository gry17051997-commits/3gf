import React, {useEffect, useState} from 'react';
import {Alert, Modal, Platform, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiClearGpsTripHistory} from './apiClient';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const monthKey = value => { const d = new Date(value); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0'); };
const dayKey = value => { const d = new Date(value); return d.getFullYear() + '-' + String(d.getMonth()+1).padStart(2,'0') + '-' + String(d.getDate()).padStart(2,'0'); };
const monthLabel = key => { const [y,m] = key.split('-').map(Number); return new Date(y,m-1,1).toLocaleDateString('pl-PL',{month:'long',year:'numeric'}); };
const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const colorForTrip = trip => trip?.driverColor || ({P:'#4f8cff',M:'#8f6cff',L:'#35c98a'}[trip?.driverKey]) || paletteTripColor(trip?.id);
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff') => {
  const cleanPoints = (points || []).filter(p => Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)));
  const data = JSON.stringify(cleanPoints).replace(/</g, '\\u003c');
  const matched = JSON.stringify(matchedSegments || []);
  const tileUrl = MAPTILER_KEY ? 'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=' + MAPTILER_KEY : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css"><style>html,body,#map{height:100%;width:100%;margin:0;padding:0;background:#101722}.leaflet-container{height:100%;width:100%;background:#101722}</style></head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script><script>' +
    'const points=' + data + ';const matched=' + matched + ';const routeColor=' + JSON.stringify(assignedColor) + ';const map=L.map("map",{zoomControl:true}).setView([51,16.8],7);' +
    'let tileUrl=' + JSON.stringify(tileUrl) + ';let tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);let tileFallback=false;' +
    'tiles.on("tileerror",()=>{if(!tileFallback&&tileUrl.indexOf("api.maptiler.com")>=0){tileFallback=true;map.removeLayer(tiles);tileUrl="https://tile.openstreetmap.org/{z}/{x}/{y}.png";tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);}});' +
    'const rawSegments=[];let current=[],previous=null;const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};' +
    'points.forEach(p=>{const c=[Number(p.latitude),Number(p.longitude)],t=Date.parse(p.observedAt),acc=Number(p.accuracy);if(!Number.isFinite(c[0])||!Number.isFinite(c[1])||!Number.isFinite(t)||(Number.isFinite(acc)&&acc>100))return;if(previous){const dt=t-previous.t,meters=distance(previous.c,c),speed=dt>0?meters/(dt/1000)*3.6:Infinity;if(dt<=0||dt>120000||speed>200||meters>2500){if(current.length>1)rawSegments.push(current);current=[];}}current.push(c);previous={c,t};});if(current.length>1)rawSegments.push(current);' +
    'const roadSegments=Array.isArray(matched)?matched.filter(s=>Array.isArray(s)&&s.length>1&&s.every(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1])))):[];const drawSegments=roadSegments.length?roadSegments:rawSegments;const layers=[];' +
    'drawSegments.forEach(segment=>{const line=L.polyline(segment,{color:routeColor,weight:6,opacity:.95,lineCap:"round",lineJoin:"round"}).addTo(map);layers.push(line);});' +
    'if(drawSegments.length){const first=drawSegments[0][0],last=drawSegments[drawSegments.length-1].slice(-1)[0];L.circleMarker(first,{radius:7,color:"#fff",weight:2,fillColor:"#22c55e",fillOpacity:1}).bindPopup("START").addTo(map);L.circleMarker(last,{radius:7,color:"#fff",weight:2,fillColor:"#ef4444",fillOpacity:1}).bindPopup("KONIEC").addTo(map);}const bounds=L.featureGroup(layers).getBounds();const fitRoute=()=>{map.invalidateSize(true);if(bounds.isValid())map.fitBounds(bounds,{padding:[22,22],maxZoom:16});};' +
    'const resizeMap=()=>fitRoute();if(typeof ResizeObserver!=="undefined")new ResizeObserver(resizeMap).observe(document.getElementById("map"));window.addEventListener("resize",resizeMap);setTimeout(resizeMap,150);setTimeout(resizeMap,600);</script></body></html>';
};

export default function TripHistoryPanel({vehicleId,isAdmin=false}) {
  const [trips, setTrips] = useState([]);
  const [historyRange,setHistoryRange] = useState('recent');
  const [selected, setSelected] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [expandedMonths, setExpandedMonths] = useState({});
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      if (manual && active) setRefreshing(true);
      try {
        const rows = await apiGetGpsTrips(vehicleId,{range:historyRange});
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
  }, [vehicleId,historyRange]);
  const refreshTrips = async () => {
    if (refreshing || !vehicleId) return;
    setRefreshing(true);
    try { const rows = await apiGetGpsTrips(vehicleId,{range:historyRange}); setTrips(rows || []); setError(''); }
    catch (e) { setError(String(e?.message || 'Nie udało się odświeżyć historii tras')); }
    finally { setRefreshing(false); }
  };
  const clearHistory = () => {
    if (!isAdmin || !vehicleId) return;
    Alert.alert(
      'Wyczyścić historię tras?',
      'Usuniesz wszystkie zapisane przejazdy i punkty GPS tego pojazdu. Tej operacji nie można cofnąć.',
      [
        {text:'Anuluj',style:'cancel'},
        {text:'Wyczyść historię',style:'destructive',onPress:async()=>{
          try {
            setRefreshing(true);
            await apiClearGpsTripHistory(vehicleId);
            setTrips([]);
            setSelected(null);
            setSelectedPoint(null);
            setError('');
          } catch (e) {
            setError(String(e?.message || 'Nie udało się wyczyścić historii tras'));
          } finally {
            setRefreshing(false);
          }
        }}
      ]
    );
  };
  const openTrip = async trip => {
    try {
      setLoading(true); setError(''); setMatchedSegments([]);
      setMatchingStatus('Dopasowywanie śladu do dróg…');
      const result = await apiGetGpsTrip(vehicleId, trip.id, {matched:true,range:historyRange});
      const detail = result?.trip || result;
      setSelected(detail);
      const segments = Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) { setError(String(e?.message || 'Nie udało się otworzyć trasy')); }
    finally { setLoading(false); }
  };
  const historyStats = trips.reduce((a,t)=>({km:a.km+(Number(t.distanceKm)||0),seconds:a.seconds+(Number(t.drivingSeconds ?? t.durationSeconds)||0),count:a.count+1}),{km:0,seconds:0,count:0});
  const groupedByDay = trips.reduce((groups,trip)=>{const key=dayKey(trip.startedAt);(groups[key]||(groups[key]=[])).push(trip);return groups;},{});
  const groupedByMonth = trips.reduce((groups,trip)=>{const key=monthKey(trip.startedAt);(groups[key]||(groups[key]=[])).push(trip);return groups;},{});
  const recentChart = Array.from({length:30},(_,index)=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()-(29-index));const key=dayKey(d);const km=(groupedByDay[key]||[]).reduce((sum,t)=>sum+(Number(t.distanceKm)||0),0);return {key,label:index%5===0||index===29?String(d.getDate()):'',km};});
  const monthChart = Object.entries(groupedByMonth).sort((a,b)=>b[0].localeCompare(a[0])).slice(0,12).reverse().map(([key,items])=>({key,label:key.slice(5),km:items.reduce((sum,t)=>sum+(Number(t.distanceKm)||0),0)}));
  const chartRows = historyRange==='older'?monthChart:recentChart;
  const chartMax = Math.max(1,...chartRows.map(item=>item.km));
  const card = {backgroundColor:'#141922',borderRadius:18,padding:14,marginBottom:10,borderWidth:1,borderColor:'#303a4a'};
  const title = {color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7};
  const sub = {color:'#aeb8c8',fontSize:12,marginTop:4};
  const row = {paddingVertical:10,borderBottomWidth:1,borderBottomColor:'#303a4a'};
  const button = {backgroundColor:'#303a4a',borderRadius:10,padding:11,alignItems:'center',marginTop:10};
  const buttonText = {color:'#fff',fontWeight:'800'};
  return <View style={card}>
    <Text style={title}>HISTORIA TRAS</Text>
    <Text style={sub}>Podsumowanie zapisanych przejazdów. Wybierz trasę, aby zobaczyć jej przebieg na mapie.</Text>
    <View style={{flexDirection:'row',backgroundColor:'#202a38',borderRadius:12,padding:3,marginTop:12,marginBottom:8}}>
      {[["recent","30 dni"],["older","Powyżej 30 dni"]].map(([key,label])=><TouchableOpacity key={key} onPress={()=>setHistoryRange(key)} style={{flex:1,padding:11,borderRadius:10,backgroundColor:historyRange===key?'#344152':'transparent',alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'800'}}>{label}</Text></TouchableOpacity>)}
    </View>
    <TouchableOpacity style={button} onPress={refreshTrips} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'ODŚWIEŻANIE…' : 'ODŚWIEŻ HISTORIĘ'}</Text>
    </TouchableOpacity>
    {isAdmin ? <TouchableOpacity style={[button,{backgroundColor:'#7b3039'}]} onPress={clearHistory} disabled={refreshing || !vehicleId}>
      <Text style={buttonText}>{refreshing ? 'PRZETWARZANIE…' : '🗑️ WYCZYŚĆ HISTORIĘ TRAS'}</Text>
    </TouchableOpacity> : null}
    {error ? <Text style={[sub,{color:'#f0b35a'}]}>{error}</Text> : null}
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,marginBottom:12}}>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.km.toFixed(1)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Kilometry</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.count}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Trasy</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{fmtDuration(historyStats.seconds)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Czas jazdy</Text></View>
    </View>
    <Text style={[title,{marginTop:12}]}>KILOMETRY {historyRange==='older'?'MIESIĘCZNIE':'W OSTATNICH 14 DNIACH'}</Text>
    <View style={{height:132,flexDirection:'row',alignItems:'flex-end',justifyContent:'space-between',paddingHorizontal:2,paddingTop:8}}>
      {chartRows.map(item=><View key={item.key} style={{flex:1,alignItems:'center',justifyContent:'flex-end',height:'100%'}}>
        <View style={{width:historyRange==='older'?12:7,height:Math.max(3,Math.round((item.km/chartMax)*94)),backgroundColor:'#a52b25',borderRadius:5}} />
        <Text style={{color:'#aeb8c8',fontSize:9,marginTop:5}}>{item.label}</Text>
      </View>)}
    </View>
    {historyRange==='older' ? Object.entries(groupedByMonth).sort((a,b)=>b[0].localeCompare(a[0])).map(([key,items])=>{
      const km=items.reduce((sum,t)=>sum+(Number(t.distanceKm)||0),0);
      const expanded=!!expandedMonths[key];
      return <View key={key} style={{borderTopWidth:1,borderTopColor:'#303a4a'}}>
        <TouchableOpacity onPress={()=>setExpandedMonths(old=>({...old,[key]:!old[key]}))} style={{paddingVertical:14,flexDirection:'row',alignItems:'center',justifyContent:'space-between'}}>
          <View style={{flex:1}}><Text style={{color:'#fff',fontSize:16,fontWeight:'800',textTransform:'capitalize'}}>{monthLabel(key)}</Text><Text style={sub}>{km.toFixed(1)} km · {items.length} tras</Text></View>
          <Text style={{color:'#aeb8c8',fontSize:20}}>{expanded?'⌃':'⌄'}</Text>
        </TouchableOpacity>
        {expanded ? items.map(trip=><TouchableOpacity key={trip.id} style={[row,{paddingLeft:12}]} disabled={loading} onPress={()=>openTrip(trip)}>
          <Text style={{color:'#aeb8c8',fontSize:12}}>{new Date(trip.startedAt).toLocaleDateString('pl-PL',{day:'numeric',month:'long',year:'numeric'})}</Text>
          <Text style={{color:'#fff',fontSize:16,fontWeight:'900',marginTop:4}}>{Number(trip.distanceKm).toFixed(1)} km · {fmtDuration(trip.durationSeconds)}</Text>
          <Text style={sub}>{new Date(trip.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(trip.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} · śr. {trip.averageSpeedKmh} km/h ›</Text>
        </TouchableOpacity>):null}
      </View>;
    }) : Object.entries(groupedByDay).sort((a,b)=>b[0].localeCompare(a[0])).map(([key,items])=><View key={key}>
      <Text style={{color:'#aeb8c8',fontSize:14,fontWeight:'800',paddingTop:13,paddingBottom:4}}>{new Date(key+'T12:00:00').toLocaleDateString('pl-PL',{day:'numeric',month:'long',year:'numeric'})}</Text>
      {items.map(trip=><TouchableOpacity key={trip.id} style={row} disabled={loading} onPress={()=>openTrip(trip)}>
        <Text style={{color:'#fff',fontSize:16,fontWeight:'900'}}>{Number(trip.distanceKm).toFixed(1)} km · {fmtDuration(trip.durationSeconds)}</Text>
        <Text style={sub}>{new Date(trip.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(trip.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} · śr. {trip.averageSpeedKmh} km/h ›</Text>
      </TouchableOpacity>)}
    </View>)}
    {!trips.length ? <Text style={sub}>Brak zapisanych przejazdów w tym zakresie.</Text> : null}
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
              <View style={{height:340,width:'100%',marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, colorForTrip(selected))} style={{width:'100%',height:'100%',border:0}} /> : <WebView key={selected.id} originWhitelist={['*']} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments)}} javaScriptEnabled domStorageEnabled androidLayerType="software" onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:'100%'}} />}
              </View>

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
