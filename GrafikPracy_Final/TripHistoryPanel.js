import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Alert, Linking, Modal, Platform, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiClearGpsTripHistory} from './apiClient';
import {filterTripHistory} from './tripHistoryFilters';
import {buildDriverStats} from './driverStats';

import {getTripWarehouseRoute, getWarehouseLocations} from './warehouseLocations';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};
const tripMapHtml = (points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff', warehouseGeo = {}) => {
  const cleanPoints = (points || []).filter(p => {
    const lat=Number(p.latitude),lon=Number(p.longitude);
    const stamp=p.observedAt||p.observed_at;
    return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180
      && Number.isFinite(Date.parse(stamp))
      && !(p.accuracy!=null&&Number.isFinite(Number(p.accuracy))&&Number(p.accuracy)>100);
  }).slice().sort((a,b)=>Date.parse(a.observedAt||a.observed_at)-Date.parse(b.observedAt||b.observed_at));
  const coords=cleanPoints.map(p=>[Number(p.latitude),Number(p.longitude)]);
  const rawSegments=[];let current=[],previous=null;
  const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};
  cleanPoints.forEach(p=>{const c=[Number(p.latitude),Number(p.longitude)],rawTime=p.observedAt??p.observed_at??p.receivedAt??p.received_at,t=typeof rawTime==="number"?(rawTime<1e12?rawTime*1000:rawTime):Date.parse(rawTime);if(!Number.isFinite(t))return;if(previous){const dt=t-previous.t,meters=distance(previous.c,c),speed=dt>0?meters/(dt/1000)*3.6:Infinity;if(dt<=0||dt>120000||speed>200||meters>2500){if(current.length>1)rawSegments.push(current);current=[];}}current.push(c);previous={c,t};});if(current.length>1)rawSegments.push(current);
  const matched=(Array.isArray(matchedSegments)?matchedSegments:[]).map(segment=>
    (Array.isArray(segment)?segment:segment?.points||[])
      .filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180)
      .map(p=>[Number(p[0]),Number(p[1])])
  ).filter(segment=>segment.length>1);
  const segments=matched.length?matched:rawSegments;
  const warehouses=getWarehouseLocations(warehouseGeo).map(w=>({name:w.name,latitude:Number(w.latitude),longitude:Number(w.longitude)}))
    .filter(w=>Number.isFinite(w.latitude)&&Number.isFinite(w.longitude));
  const payload=JSON.stringify({segments,warehouses,color:assignedColor}).replace(/</g,'\\u003c');
  const script=[
    '(()=>{const data=',payload,';const root=document.getElementById("map");const render=()=>{',
    'const W=Math.max(280,root.clientWidth||320),H=Math.max(220,root.clientHeight||260),tile=256;',
    'const all=data.segments.flat();const bounds=all.length?all:data.warehouses.map(w=>[w.latitude,w.longitude]);',
    'const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));',
    'const project=(lat,lon,z)=>{const n=Math.pow(2,z);const x=(lon+180)/360*n*tile;const s=Math.sin(clamp(lat,-85.05112878,85.05112878)*Math.PI/180);const y=(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n*tile;return [x,y];};',
    'let z=7,cx=51,cy=16.8;',
    'if(bounds.length){const lats=bounds.map(p=>p[0]),lons=bounds.map(p=>p[1]);cx=(Math.min(...lats)+Math.max(...lats))/2;cy=(Math.min(...lons)+Math.max(...lons))/2;',
    'for(let test=18;test>=3;test--){const pts=bounds.map(p=>project(p[0],p[1],test));const dx=Math.max(...pts.map(p=>p[0]))-Math.min(...pts.map(p=>p[0]));const dy=Math.max(...pts.map(p=>p[1]))-Math.min(...pts.map(p=>p[1]));if(dx<=W-72&&dy<=H-72){z=test;break;}}}',
    'const center=project(cx,cy,z),left=center[0]-W/2,top=center[1]-H/2;',
    'const minX=Math.floor(left/tile),maxX=Math.floor((left+W)/tile),minY=Math.floor(top/tile),maxY=Math.floor((top+H)/tile),n=Math.pow(2,z);',
    'root.innerHTML="";root.style.position="relative";root.style.overflow="hidden";root.style.background="#182333";',
    'const tiles=document.createElement("div");tiles.style.cssText="position:absolute;inset:0;overflow:hidden";root.appendChild(tiles);',
    'const sources=["https://tile.openstreetmap.org/{z}/{x}/{y}.png","https://tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"];',
    'for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){if(y<0||y>=n)continue;const img=document.createElement("img");img.alt="";img.draggable=false;img.style.cssText="position:absolute;width:256px;height:256px;max-width:none;left:"+(x*tile-left)+"px;top:"+(y*tile-top)+"px";let source=0;const setSource=()=>{img.src=sources[source].replace("{z}",z).replace("{x}",((x%n)+n)%n).replace("{y}",y)};img.onerror=()=>{if(source<sources.length-1){source++;setSource()}else img.style.display="none"};setSource();tiles.appendChild(img)}',
    'const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 "+W+" "+H);svg.setAttribute("width","100%");svg.setAttribute("height","100%");svg.style.cssText="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none";root.appendChild(svg);',
    'const xy=p=>{const q=project(p[0],p[1],z);return [q[0]-left,q[1]-top]};',
    'data.segments.forEach(segment=>{if(segment.length<2)return;const points=segment.map(p=>xy(p).join(",")).join(" ");const casing=document.createElementNS(svg.namespaceURI,"polyline");casing.setAttribute("points",points);casing.setAttribute("fill","none");casing.setAttribute("stroke","#ffffff");casing.setAttribute("stroke-opacity","0.72");casing.setAttribute("stroke-width","4.2");casing.setAttribute("stroke-linecap","round");casing.setAttribute("stroke-linejoin","round");casing.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(casing);const path=document.createElementNS(svg.namespaceURI,"polyline");path.setAttribute("points",points);path.setAttribute("fill","none");path.setAttribute("stroke",data.color||"#64748b");path.setAttribute("stroke-width","2.4");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");path.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(path);});',
    'if(data.segments.length){const first=data.segments[0][0],last=data.segments[data.segments.length-1].slice(-1)[0];[[first,"#22c55e"],[last,"#ef4444"]].forEach(item=>{const p=xy(item[0]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","5.5");dot.setAttribute("fill",item[1]);dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});}',
    'data.warehouses.forEach(w=>{const p=xy([w.latitude,w.longitude]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","4");dot.setAttribute("fill","#f59e0b");dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});',
    'const attribution=document.createElement("div");attribution.textContent="© OpenStreetMap contributors";attribution.style.cssText="position:absolute;right:3px;bottom:2px;padding:2px 4px;background:rgba(255,255,255,.82);color:#222;font:10px sans-serif;border-radius:3px";root.appendChild(attribution);',
    'if(!data.segments.length){const note=document.createElement("div");note.textContent="Brak poprawnych punktów GPS dla tego przejazdu";note.style.cssText="position:absolute;left:8px;top:8px;padding:6px 8px;background:rgba(15,23,42,.86);color:#fff;font:12px sans-serif;border-radius:5px";root.appendChild(note)}',
    '};window.setTripMapSize=render;window.addEventListener("resize",render);render();})();'
  ].join('');
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,user-scalable=yes"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;overflow:hidden;background:#182333}*{box-sizing:border-box}</style></head><body><div id="map"></div><script>'+script+'</script></body></html>';
};

export default function TripHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',isAdmin=false,warehouseGeo={}}) {
  const detailMapRef=useRef(null);
  const requestSequenceRef=useRef(0);
  const detailRequestSequenceRef=useRef(0);
  const initialTripHandledRef=useRef('');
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
  const [statsPeriod,setStatsPeriod]=useState('week');
  const [statsDriver,setStatsDriver]=useState('');
  const [historyFilterPeriod,setHistoryFilterPeriod]=useState('all');
  const [historyFilterDriver,setHistoryFilterDriver]=useState('');
  const [historyFilterShift,setHistoryFilterShift]=useState('');
  useEffect(() => {
    let active = true;
    let inFlight = false;
    // Never leave the previous vehicle's trips visible while the next vehicle loads.
    setTrips([]);
    setWarehouseStops([]);
    setSelected(null);
    setSelectedPoint(null);
    setMatchedSegments([]);
    setMatchingStatus('');
    setError('');
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      const requestId=++requestSequenceRef.current;
      if (manual && active) setRefreshing(true);
      try {
        const data = await apiGetGpsTrips(vehicleId,{range:historyRange});
        if (active && requestId===requestSequenceRef.current) {
          if(String(data.vehicleId||'')!==String(vehicleId)) throw new Error('HISTORY_VEHICLE_MISMATCH');
          setTrips(data.trips || []); setWarehouseStops(data.warehouseStops || []); setError('');
        }
      } catch (e) {
        if (active && requestId===requestSequenceRef.current) setError(e?.message==='HISTORY_VEHICLE_MISMATCH'?'Serwer zwrócił historię innego pojazdu. Dane zostały zablokowane.':String(e?.message || 'Nie udało się pobrać historii tras'));
      } finally {
        inFlight = false;
        if (manual && active && requestId===requestSequenceRef.current) setRefreshing(false);
      }
    };
    if (!vehicleId) { setTrips([]); setWarehouseStops([]); return () => { active = false; }; }
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; requestSequenceRef.current++; detailRequestSequenceRef.current++; clearInterval(timer); };
  }, [vehicleId,historyRange]);
  const stats = useMemo(()=>buildDriverStats(trips,statsPeriod,statsDriver),[trips,statsPeriod,statsDriver]);
  const refreshTrips = async () => {
    if (refreshing || !vehicleId) return;
    const requestId=++requestSequenceRef.current, requestedVehicle=String(vehicleId);
    setRefreshing(true);
    try {
      const data = await apiGetGpsTrips(requestedVehicle,{range:historyRange});
      if(requestId!==requestSequenceRef.current)return;
      if(String(data.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      setTrips(data.trips || []); setWarehouseStops(data.warehouseStops || []); setError('');
    } catch (e) { if(requestId===requestSequenceRef.current)setError(e?.message==='HISTORY_VEHICLE_MISMATCH'?'Serwer zwrócił historię innego pojazdu. Dane zostały zablokowane.':String(e?.message || 'Nie udało się odświeżyć historii tras')); }
    finally { if(requestId===requestSequenceRef.current)setRefreshing(false); }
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
    const tripId=String(typeof trip==='string'?trip:trip?.id||'');
    if(!tripId||!vehicleId)return;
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
      setSelected(detail);
      const segments = result?.matched === true && Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) {
      if(requestId===detailRequestSequenceRef.current) {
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
      {stats?<View>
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
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo)} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>{detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;');}} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#101722'}} />}
              </View>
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
