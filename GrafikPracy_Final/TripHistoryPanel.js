import React, {useEffect, useRef, useState} from 'react';
import {Alert, Modal, Platform, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiClearGpsTripHistory} from './apiClient';

import {getTripWarehouseRoute, getWarehouseLocations} from './warehouseLocations';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff', warehouseGeo = {}) => {
  const cleanPoints = (points || []).filter(p => Number.isFinite(Number(p.latitude)) && Number.isFinite(Number(p.longitude)));
  const data = JSON.stringify(cleanPoints).replace(/</g, '\\u003c');
  const matched = JSON.stringify(matchedSegments || []);
  const warehouses = JSON.stringify(getWarehouseLocations(warehouseGeo)).replace(/</g, '\\u003c');
  const tileUrl = MAPTILER_KEY ? 'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key=' + MAPTILER_KEY : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3"><link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" onerror="this.onerror=null;this.href=&quot;https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css&quot;"><style>html,body,#map{height:100%;width:100%;margin:0;padding:0;background:#101722}.leaflet-container{height:100%;width:100%;background:#101722}</style></head><body><div id="map"></div><script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" onerror="this.onerror=null;this.src=&quot;https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js&quot;"></script><script>' +
    'const points=' + data + ';const matched=' + matched + ';const warehouses=' + warehouses + ';const routeColor=' + JSON.stringify(assignedColor) + ';let map=null;' +
    'let tileUrl=' + JSON.stringify(tileUrl) + ';let tiles=null;let tileFallback=false;' +
    'const rawSegments=[];let current=[],previous=null;const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};' +
    'points.forEach(p=>{const c=[Number(p.latitude),Number(p.longitude)],rawTime=p.observedAt??p.observed_at??p.receivedAt??p.received_at,t=typeof rawTime===\"number\"?(rawTime<1e12?rawTime*1000:rawTime):Date.parse(rawTime),acc=Number(p.accuracy);if(!Number.isFinite(c[0])||!Number.isFinite(c[1])||!Number.isFinite(t)||(Number.isFinite(acc)&&acc>100))return;if(previous){const dt=t-previous.t,meters=distance(previous.c,c),speed=dt>0?meters/(dt/1000)*3.6:Infinity;if(dt<=0||dt>120000||speed>200||meters>2500){if(current.length>1)rawSegments.push(current);current=[];}}current.push(c);previous={c,t};});if(current.length>1)rawSegments.push(current);' +
    'if(typeof L==="undefined"){const routeSegments=Array.isArray(matched)&&matched.length?matched:rawSegments;const coords=routeSegments.flat();if(coords.length>1){const lats=coords.map(p=>Number(p[0])),lons=coords.map(p=>Number(p[1])),minLat=Math.min(...lats),maxLat=Math.max(...lats),minLon=Math.min(...lons),maxLon=Math.max(...lons),dx=Math.max(maxLon-minLon,0.00001),dy=Math.max(maxLat-minLat,0.00001),xy=p=>[40+(Number(p[1])-minLon)/dx*920,460-(Number(p[0])-minLat)/dy*420],paths=routeSegments.map(seg=>seg.map((p,i)=>(i?"L":"M")+xy(p).map(v=>v.toFixed(1)).join(",")).join(" ")).join(" ");const first=xy(coords[0]),last=xy(coords[coords.length-1]);document.getElementById("map").innerHTML="<svg viewBox=\\"0 0 1000 500\\" width=\\"100%\\" height=\\"100%\\" xmlns=\\"http://www.w3.org/2000/svg\\"><rect width=\\"1000\\" height=\\"500\\" fill=\\"#101722\\"/><path d=\\""+paths+"\\" fill=\\"none\\" stroke=\\"#2d7cff\\" stroke-width=\\"9\\" stroke-linecap=\\"round\\" stroke-linejoin=\\"round\\"/><circle cx=\\""+first[0]+"\\" cy=\\""+first[1]+"\\" r=\\"11\\" fill=\\"#22c55e\\" stroke=\\"white\\" stroke-width=\\"3\\"/><circle cx=\\""+last[0]+"\\" cy=\\""+last[1]+"\\" r=\\"11\\" fill=\\"#ef4444\\" stroke=\\"white\\" stroke-width=\\"3\\"/><text x=\\"24\\" y=\\"34\\" fill=\\"#fff\\" font-size=\\"22\\">Ślad GPS · mapa uproszczona</text></svg>";}else{document.getElementById("map").innerHTML="<div style=\\"color:#fff;padding:20px\\">Brak poprawnych punktów GPS dla tej trasy.</div>";}}else{const map=L.map("map",{zoomControl:true}).setView([51,16.8],7);tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);tiles.on("tileerror",()=>{if(!tileFallback&&tileUrl.indexOf("api.maptiler.com")>=0){tileFallback=true;map.removeLayer(tiles);tileUrl="https://tile.openstreetmap.org/{z}/{x}/{y}.png";tiles=L.tileLayer(tileUrl,{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);}});' +
    'const roadSegments=Array.isArray(matched)?matched.filter(s=>Array.isArray(s)&&s.length>1&&s.every(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1])))):[];const drawSegments=roadSegments.length?roadSegments:rawSegments;const layers=[];const warehouseLayers=[];warehouses.forEach(w=>{const marker=L.circleMarker([w.latitude,w.longitude],{radius:8,color:"#fff",weight:2,fillColor:"#f59e0b",fillOpacity:1}).addTo(map);marker.bindTooltip(w.name,{permanent:true,direction:"top",className:"warehouse-label"});marker.bindPopup("<b>"+w.name+"</b><br><a href=\""+w.mapUrl+"\" target=\"_blank\">Otwórz w Google Maps</a>");warehouseLayers.push(marker);});' +
    'drawSegments.forEach(segment=>{const line=L.polyline(segment,{color:routeColor,weight:6,opacity:.95,lineCap:"round",lineJoin:"round"}).addTo(map);layers.push(line);});' +
    'if(drawSegments.length){const first=drawSegments[0][0],last=drawSegments[drawSegments.length-1].slice(-1)[0];L.circleMarker(first,{radius:7,color:"#fff",weight:2,fillColor:"#22c55e",fillOpacity:1}).bindPopup("START").addTo(map);L.circleMarker(last,{radius:7,color:"#fff",weight:2,fillColor:"#ef4444",fillOpacity:1}).bindPopup("KONIEC").addTo(map);const bounds=L.featureGroup([...layers,...warehouseLayers]).getBounds();if(bounds.isValid())map.fitBounds(bounds,{padding:[22,22],maxZoom:16});}' +
    'if(!drawSegments.length&&warehouseLayers.length){const b=L.featureGroup(warehouseLayers).getBounds();if(b.isValid())map.fitBounds(b,{padding:[22,22],maxZoom:13});}' +
    'const fitRoute=()=>{map.invalidateSize(true);const routeBounds=L.featureGroup(layers).getBounds();if(routeBounds.isValid())map.fitBounds(routeBounds,{padding:[22,22],maxZoom:16});else if(warehouseLayers.length){const warehouseBounds=L.featureGroup(warehouseLayers).getBounds();if(warehouseBounds.isValid())map.fitBounds(warehouseBounds,{padding:[22,22],maxZoom:13});}};window.setTripMapSize=function(width,height){const el=document.getElementById("map");if(el&&width>0&&height>0){el.style.width=Math.round(width)+"px";el.style.height=Math.round(height)+"px";fitRoute();setTimeout(fitRoute,120);setTimeout(fitRoute,450);}};window.addEventListener("resize",fitRoute);if(typeof ResizeObserver!=="undefined")new ResizeObserver(fitRoute).observe(document.getElementById("map"));setTimeout(fitRoute,120);setTimeout(fitRoute,450);setTimeout(fitRoute,900);}</script></body></html>';
};

export default function TripHistoryPanel({vehicleId,isAdmin=false,warehouseGeo={}}) {
  const detailMapRef=useRef(null);
  const [trips, setTrips] = useState([]);
  const [warehouseStops,setWarehouseStops] = useState([]);
  const [historyRange,setHistoryRange] = useState('recent');
  const [selected, setSelected] = useState(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  useEffect(() => {
    let active = true;
    let inFlight = false;
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      if (manual && active) setRefreshing(true);
      try {
        const data = await apiGetGpsTrips(vehicleId,{range:historyRange});
        if (active) { setTrips(data.trips || []); setWarehouseStops(data.warehouseStops || []); setError(''); }
      } catch (e) {
        if (active) setError(String(e?.message || 'Nie udało się pobrać historii tras'));
      } finally {
        inFlight = false;
        if (manual && active) setRefreshing(false);
      }
    };
    if (!vehicleId) { setTrips([]); setWarehouseStops([]); return () => { active = false; }; }
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; clearInterval(timer); };
  }, [vehicleId,historyRange]);
  const refreshTrips = async () => {
    if (refreshing || !vehicleId) return;
    setRefreshing(true);
    try { const data = await apiGetGpsTrips(vehicleId); setTrips(data.trips || []); setWarehouseStops(data.warehouseStops || []); setError(''); }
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
            setTrips([]); setWarehouseStops([]);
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
      const segments = result?.matched === true && Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) { setError(String(e?.message || 'Nie udało się otworzyć trasy')); }
    finally { setLoading(false); }
  };
  const historyStats = trips.reduce((a,t)=>({km:a.km+(Number(t.distanceKm)||0),seconds:a.seconds+(Number(t.durationSeconds)||0),count:a.count+1}),{km:0,seconds:0,count:0});
  const timeline = [...trips.map(item=>({...item,type:'trip'})),...warehouseStops].sort((a,b)=>new Date(b.startedAt)-new Date(a.startedAt));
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
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{fmtDuration(historyStats.seconds)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Czas przejazdów</Text></View>
    </View>
    {timeline.length ? timeline.map(item => item.type==='warehouse_stop' ? <View key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:'#eab308',paddingLeft:10,backgroundColor:'#1b2029'}]}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(item.startedAt).toLocaleDateString('pl-PL')} · {new Date(item.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(item.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fbbf24',fontSize:16,fontWeight:'900',marginTop:5}}>🏭 POSTÓJ: {item.warehouseName}</Text>
      <Text style={sub}>Czas postoju: {fmtDuration(item.durationSeconds)} · poza czasem trasy</Text>
    </View> : <TouchableOpacity key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:paletteTripColor(item.id),paddingLeft:10}]} disabled={loading} onPress={() => openTrip(item)}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(item.startedAt).toLocaleDateString('pl-PL')} · {new Date(item.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(item.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fff',fontSize:17,fontWeight:'900',marginTop:5}}>{Number(item.distanceKm).toFixed(2)} km · {fmtDuration(item.durationSeconds)}{item.completed===false?' · TRASA W TOKU':''}</Text>
      <Text style={sub}>Śr. {item.averageSpeedKmh} km/h · maks. {item.maxSpeedKmh} km/h ›</Text>{getTripWarehouseRoute(item, warehouseGeo).label ? <Text style={{color:'#fbbf24',fontSize:13,fontWeight:'800',marginTop:5}}>🏭 {getTripWarehouseRoute(item, warehouseGeo).label}</Text> : null}
    </TouchableOpacity>) : <Text style={sub}>Brak zapisanych przejazdów w tym zakresie.</Text>}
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
                {Platform.OS === 'web' ? <iframe key={'trip-map-'+selected.id} title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo)} style={{display:'block',width:'100%',height:260,minHeight:260,border:0,backgroundColor:'#101722'}} onLoad={event=>{const frame=event.currentTarget;const resize=()=>{try{frame.contentWindow?.setTripMapSize?.(frame.clientWidth,frame.clientHeight);}catch{}};resize();if(typeof requestAnimationFrame==='function')requestAnimationFrame(resize);setTimeout(resize,120);setTimeout(resize,450);}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled nestedScrollEnabled androidLayerType="software" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>{detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); true; setTimeout(function(){window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight);},350);');}} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{width:'100%',height:260,flex:0,backgroundColor:'#101722'}} />}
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
