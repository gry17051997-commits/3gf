import {activityClock,captureActivityEvidence,historySummary,formatTripPeriod,aggregateTripTiming,formatTimingMs} from './historyEvidence.js';
import {validTripStops} from './validTripStops.js';
import TripStops from './TripStops';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Alert, Linking, Modal, Platform, ScrollView, Text, TouchableOpacity, View} from 'react-native';
import {WebView} from 'react-native-webview';
import {apiGetGpsTrips, apiGetGpsTrip, apiClearGpsTripHistory} from './apiClient';
import {filterTripHistory} from './tripHistoryFilters';
import {buildDriverStats,historyDriverKey,historyDriverOptions} from './driverStats';
import {tripMapHtml} from './tripMapHtml';

import {getTripWarehouseRoute} from './warehouseLocations';
import * as FileSystem from 'expo-file-system/legacy';
import {formatVisibleTripHistoryCsv,saveVisibleTripHistoryFile} from './visibleTripHistoryExport.mjs';

const MAPTILER_KEY = process.env.EXPO_PUBLIC_MAPTILER_KEY || '';
const EXPORT_FRESH_MS=60000;
const exportEvidenceFresh=(started,now=activityClock())=>{
  const wall=now.wall-started?.wall,mono=now.mono-started?.mono;
  return Number.isFinite(started?.wall)&&Number.isFinite(started?.mono)&&Number.isFinite(now.wall)&&Number.isFinite(now.mono)&&
    wall>=0&&mono>=0&&Math.max(wall,mono)<EXPORT_FRESH_MS;
};

// The list adapter validates the envelope; this panel validates renderable row
// identity and dates before treating a response as evidence of empty history.
function checkedHistoryRows(data,vehicleId,start){
  if(!data||String(data.vehicleId||'')!==String(vehicleId))throw new Error('HISTORY_VEHICLE_MISMATCH');
  if(!Array.isArray(data.trips)||!Array.isArray(data.warehouseStops))throw new Error('HISTORY_INVALID_RESPONSE');
  const validTimes=row=>row&&typeof row.id==='string'&&row.id&&typeof row.startedAt==='string'&&
    typeof row.endedAt==='string'&&Number.isFinite(Date.parse(row.startedAt))&&
    Number.isFinite(Date.parse(row.endedAt))&&Date.parse(row.endedAt)>=Date.parse(row.startedAt);
  const ids=new Set();
  const unique=row=>validTimes(row)&&!ids.has(row.id)&&(ids.add(row.id),true);
  if(data.trips.some(row=>!unique(row)||String(row.vehicleId??'')!==String(vehicleId))||
    data.warehouseStops.some(row=>!unique(row)||row.type!=='warehouse_stop'||typeof row.warehouseName!=='string'||!row.warehouseName.trim()||
      row.warehouseName.length>80||/[\u0000-\u001f\u007f-\u009f]/.test(row.warehouseName)||
      !Number.isFinite(row.durationSeconds)||row.durationSeconds<0||
      (row.vehicleId!=null&&row.vehicleId!==''&&String(row.vehicleId)!==String(vehicleId))))throw new Error('HISTORY_INVALID_RESPONSE');
  return data.trips.map(t=>captureActivityEvidence(t,start));
}
const historyFailure=e=>e?.message==='HISTORY_VEHICLE_MISMATCH'?'Serwer zwrócił historię innego pojazdu. Dane zostały zablokowane.':
  e?.message==='HISTORY_INVALID_RESPONSE'?'Serwer zwrócił nieprawidłową historię. Spróbuj ponownie.':
  e?.status===401||e?.status===403?'Brak dostępu do historii tego pojazdu.':
  e?.status===408||e?.code==='API_TIMEOUT'?'Przekroczono czas pobierania historii. Spróbuj ponownie.':'Nie udało się pobrać historii tras. Spróbuj ponownie.';
const historyAccessDenied=e=>e?.status===401||e?.status===403||e?.message==='HISTORY_VEHICLE_MISMATCH';

const paletteTripColor = id => ['#2d7cff','#f97316','#a855f7','#14b8a6','#eab308','#ec4899','#22c55e','#ef4444'][[...String(id)].reduce((sum,ch)=>sum+ch.charCodeAt(0),0)%8];
const speedLabel = value => value==null ? 'brak danych' : value+' km/h';
const drivingLabel = seconds => formatTimingMs(seconds==null ? null : Math.round(seconds*1000));
const fmtDuration = seconds => {
  const s = Math.max(0, Number(seconds) || 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + ' godz. ' + m + ' min' : m + ' min';
};

export default function TripHistoryPanel({vehicleId,vehicleRegistration='',initialTripId='',isAdmin=false,warehouseGeo={},driverSelection=null,isDriverSelectionCurrent=null}) {
  const detailMapRef=useRef(null);
  const requestSequenceRef=useRef(0);
  const detailRequestSequenceRef=useRef(0);
  const initialTripHandledRef=useRef('');
  const [trips, setTrips] = useState([]);
  const [warehouseStops,setWarehouseStops] = useState([]);
  const [historyRange,setHistoryRange] = useState('recent');
  const contextKey=JSON.stringify([vehicleId,historyRange]);
  const currentKeyRef=useRef(contextKey);currentKeyRef.current=contextKey;
  const exportEvidenceRef=useRef(null),exportViewRef=useRef(null),exportRevisionRef=useRef(0),exportFilterRevisionRef=useRef(0);
  const exportBusyRef=useRef(false),exportAliveRef=useRef(true),exportMutationRef=useRef(0);
  const driverContextCurrent=()=>!isDriverSelectionCurrent||isDriverSelectionCurrent()===true;
  const [,setExportPending]=useState(false);
  const [exportBusy,setExportBusy]=useState(false),[exportNotice,setExportNotice]=useState(null);
  useEffect(()=>{exportAliveRef.current=true;return()=>{exportAliveRef.current=false;exportEvidenceRef.current=null;exportRevisionRef.current++;};},[]);
  const invalidateExport=()=>{exportEvidenceRef.current=null;return ++exportRevisionRef.current;};
  const beginExportCheck=()=>{const revision=invalidateExport();setExportPending(true);return revision;};
  const confirmExportCheck=(revision,requestId,data,nextRows,started)=>{
    if(exportAliveRef.current&&driverContextCurrent()&&contextKey===currentKeyRef.current&&revision===exportRevisionRef.current&&
       requestId===requestSequenceRef.current&&!exportMutationRef.current&&Array.isArray(data?.trips)&&
       nextRows.every(row=>String(row?.vehicleId??'')===String(vehicleId)))
      exportEvidenceRef.current={contextKey,revision,requestId,rows:nextRows,started};
  };
  const changeExportFilter=(setter,value)=>{exportFilterRevisionRef.current++;setter(value);};
  const [selected, setSelected] = useState(null);
  const selectedContextRef=useRef(null);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [freshListVehicle,setFreshListVehicle] = useState(null);
  const [error, setError] = useState('');
  const [listState,setListState]=useState({key:null,phase:'loading',hasData:false,message:''});
  const listInScope=listState.key===contextKey;
  const listHasData=listInScope&&listState.hasData;
  const listCurrent=listInScope&&listState.phase==='current';
  const scopedTrips=listHasData?trips:[];
  const scopedStops=listHasData?warehouseStops:[];
  const startListRead=()=>setListState(previous=>({key:contextKey,phase:'loading',hasData:previous.key===contextKey&&previous.hasData,message:''}));
  const finishListRead=()=>setListState({key:contextKey,phase:'current',hasData:true,message:''});
  const failListRead=e=>{
    if(historyAccessDenied(e)){setTrips([]);setWarehouseStops([]);setSelected(null);setSelectedPoint(null);}
    setListState(previous=>({key:contextKey,phase:'error',hasData:!historyAccessDenied(e)&&previous.key===contextKey&&previous.hasData,message:historyFailure(e)}));
  };
  const [matchedSegments, setMatchedSegments] = useState([]);
  const [matchingStatus, setMatchingStatus] = useState('');
  const [statsPeriod,setStatsPeriod]=useState('week');
  const [statsDriver,setStatsDriver]=useState(driverSelection?.statsDriver||'');
  const [historyFilterPeriod,setHistoryFilterPeriod]=useState('all');
  const [historyFilterDriver,setHistoryFilterDriver]=useState(driverSelection?.historyDriver||'');
  const chooseStatsDriver=key=>{
    if(!exportAliveRef.current||!driverContextCurrent())return;
    if(driverSelection)driverSelection.statsDriver=key;
    setStatsDriver(key);
  };
  const chooseHistoryDriver=key=>{
    if(!exportAliveRef.current||!driverContextCurrent())return;
    if(driverSelection)driverSelection.historyDriver=key;
    changeExportFilter(setHistoryFilterDriver,key);
  };
  const [historyFilterShift,setHistoryFilterShift]=useState('');
  useEffect(() => {
    let active = true;
    let inFlight = false;
    invalidateExport();setExportPending(false);
    // Never leave the previous vehicle's trips visible while the next vehicle loads.
    setFreshListVehicle(null);
    setListState({key:contextKey,phase:'loading',hasData:false,message:''});
    // Keep an explicit driver choice even when the new authorized view has no matching rows.
    setTrips([]);
    setWarehouseStops([]);
    setSelected(null);
    selectedContextRef.current=null;
    setSelectedPoint(null);
    setLoading(false);
    setMatchedSegments([]);
    setMatchingStatus('');
    setError('');
    const loadTrips = async (manual = false) => {
      if (!vehicleId || inFlight) return;
      inFlight = true;
      const requestId=++requestSequenceRef.current;
      const revision=beginExportCheck();startListRead();
      if (manual && active) setRefreshing(true);
      try {
        const start=activityClock();
        const data = await apiGetGpsTrips(vehicleId,{range:historyRange});
        if (active && contextKey===currentKeyRef.current && requestId===requestSequenceRef.current) {
          if(String(data?.vehicleId||'')!==String(vehicleId)) throw new Error('HISTORY_VEHICLE_MISMATCH');
          const nextRows=checkedHistoryRows(data,vehicleId,start);
          confirmExportCheck(revision,requestId,data,nextRows,start);
          setTrips(nextRows); setWarehouseStops(data.warehouseStops || []); setError('');finishListRead();
          setFreshListVehicle(historyRange==='recent' ? String(vehicleId) : null);
        }
      } catch (e) {
        if(active&&contextKey===currentKeyRef.current&&(e?.status===401||e?.status===403)){invalidateExport();failListRead(e);setFreshListVehicle(null);}
        if (active && contextKey===currentKeyRef.current && requestId===requestSequenceRef.current) {
          invalidateExport();
          setFreshListVehicle(null);
          failListRead(e);
        }
      } finally {
        inFlight = false;
        if (active && requestId===requestSequenceRef.current){setExportPending(false);if(!exportMutationRef.current)setRefreshing(false);}
      }
    };
    if (!vehicleId) { setTrips([]); setWarehouseStops([]); return () => { active = false; }; }
    loadTrips();
    const timer = setInterval(() => loadTrips(), 30000);
    return () => { active = false; invalidateExport();requestSequenceRef.current++; detailRequestSequenceRef.current++; clearInterval(timer); };
  }, [vehicleId,historyRange]);
  const allPeriodStats=useMemo(()=>buildDriverStats(scopedTrips,statsPeriod,'',true),[scopedTrips,statsPeriod]);
  const selectedStatsDriver=statsDriver;
  const statsOptions=(allPeriodStats.drivers||[]).map(d=>[d.driverKey,d.driverName]);
  if(selectedStatsDriver&&!statsOptions.some(([key])=>key===selectedStatsDriver))statsOptions.push([selectedStatsDriver,'Wybrany kierowca (brak w filtrze)']);
  const stats=selectedStatsDriver?buildDriverStats(scopedTrips,statsPeriod,selectedStatsDriver,true):allPeriodStats;
  const refreshTrips = async () => {
    if (refreshing || !vehicleId || contextKey!==currentKeyRef.current) return;
    const requestId=++requestSequenceRef.current, requestedVehicle=String(vehicleId);
    const revision=beginExportCheck();startListRead();
    setRefreshing(true);
    try {
      const start=activityClock();
      const data = await apiGetGpsTrips(requestedVehicle,{range:historyRange});
      if(requestId!==requestSequenceRef.current||contextKey!==currentKeyRef.current)return;
      if(!data||String(data.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      const nextRows=checkedHistoryRows(data,vehicleId,start);
      confirmExportCheck(revision,requestId,data,nextRows,start);
      setTrips(nextRows); setWarehouseStops(data.warehouseStops || []); setError('');finishListRead();
      setFreshListVehicle(historyRange==='recent' ? String(vehicleId) : null);
    } catch (e) {
      if(contextKey===currentKeyRef.current&&(e?.status===401||e?.status===403)){invalidateExport();failListRead(e);setFreshListVehicle(null);}
      if(requestId===requestSequenceRef.current&&contextKey===currentKeyRef.current) {
        invalidateExport();setFreshListVehicle(null);
        failListRead(e);
      }
    }
    finally { if(requestId===requestSequenceRef.current){setExportPending(false);if(!exportMutationRef.current)setRefreshing(false);} }
  };
  const clearHistory = () => {
    if (!isAdmin || !vehicleId) return;
    Alert.alert(
      'Wyczyścić historię tras?',
      'Usuniesz wszystkie zapisane przejazdy i punkty GPS tego pojazdu. Tej operacji nie można cofnąć.',
      [
        {text:'Anuluj',style:'cancel'},
        {text:'Wyczyść historię',style:'destructive',onPress:async()=>{
          exportMutationRef.current++;invalidateExport();
          try {
            setRefreshing(true);
            await apiClearGpsTripHistory(vehicleId);
            setTrips([]); setWarehouseStops([]);
            setListState({key:contextKey,phase:'loading',hasData:false,message:''});
            setSelected(null);
            setSelectedPoint(null);
            setError('');
          } catch (e) {
            setError(String(e?.message || 'Nie udało się wyczyścić historii tras'));
          } finally {
            exportMutationRef.current--;invalidateExport();setRefreshing(false);
          }
        }}
      ]
    );
  };
  const openTrip = async trip => {
    const tripId=String(typeof trip==='string'?trip:trip?.id||'');
    if(!tripId||!vehicleId||contextKey!==currentKeyRef.current)return;
    const requestId=++detailRequestSequenceRef.current;
    const requestedVehicle=String(vehicleId);
    try {
      setLoading(true); setError(''); setMatchedSegments([]);
      setMatchingStatus('Dopasowywanie śladu do dróg…');
      const start=activityClock();
      const result = await apiGetGpsTrip(requestedVehicle, tripId, {matched:true,range:historyRange});
      if(requestId!==detailRequestSequenceRef.current||contextKey!==currentKeyRef.current)return;
      if(String(result?.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      const detail = result?.trip || result;
      if(String(detail?.vehicleId||'')!==requestedVehicle)throw new Error('HISTORY_VEHICLE_MISMATCH');
      selectedContextRef.current=contextKey;
      setSelected(detail ? {...captureActivityEvidence(detail,start),stops:validTripStops(detail.stops)} : null);
      const segments = result?.matched === true && Array.isArray(result?.matchedSegments) ? result.matchedSegments : [];
      setMatchedSegments(segments);
      setMatchingStatus(result?.matched ? 'Ślad dopasowany do przebiegu dróg' : 'Pokazano oczyszczony ślad GPS, dopasowanie drogowe niedostępne');
    } catch (e) {
      if(contextKey===currentKeyRef.current&&(e?.status===401||e?.status===403||e?.message==='HISTORY_VEHICLE_MISMATCH'))invalidateExport();
      if(requestId===detailRequestSequenceRef.current&&contextKey===currentKeyRef.current) {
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
  const periodHistory=useMemo(()=>filterTripHistory({trips:scopedTrips,warehouseStops:scopedStops,period:historyFilterPeriod,shift:historyFilterShift}),[scopedTrips,scopedStops,historyFilterPeriod,historyFilterShift]);
  const historyOptions=historyDriverOptions([...periodHistory.trips,...periodHistory.warehouseStops]);
  const selectedHistoryDriver=historyFilterDriver;
  // No fallback to all drivers: an empty intersection is a valid result.
  // Do not retain or reveal a previous name after a vehicle/context switch.
  if(selectedHistoryDriver&&!historyOptions.some(([key])=>key===selectedHistoryDriver))historyOptions.push([selectedHistoryDriver,'Wybrany kierowca (brak w filtrze)']);
  const filteredHistory={trips:periodHistory.trips.filter(row=>!selectedHistoryDriver||historyDriverKey(row)===selectedHistoryDriver),
    warehouseStops:periodHistory.warehouseStops.filter(row=>!selectedHistoryDriver||historyDriverKey(row)===selectedHistoryDriver)};
  const visibleTrips=filteredHistory.trips;
  const historyStats = aggregateTripTiming(visibleTrips);
  // Only latest validated response in the current rendered context; no export
  // while either automatic/manual check is pending, or after known denial.
  const exportFilters={historyRange,periodFilter:historyFilterPeriod,driverFiltered:!!selectedHistoryDriver,shiftFilter:historyFilterShift};
  const exportFilterKey=JSON.stringify([historyRange,historyFilterPeriod,historyFilterDriver,historyFilterShift]);
  const evidence=exportEvidenceRef.current;
  const evidenceCurrent=()=>{
    if(!driverContextCurrent()||!evidence||evidence!==exportEvidenceRef.current||evidence.contextKey!==currentKeyRef.current||
       evidence.revision!==exportRevisionRef.current||evidence.requestId!==requestSequenceRef.current||
       evidence.rows!==trips||exportMutationRef.current)return false;
    if(!exportEvidenceFresh(evidence.started)){invalidateExport();return false;}
    return true;
  };
  const exportAvailable=listCurrent&&!error&&!refreshing&&visibleTrips.length>0&&evidenceCurrent();
  let view=exportViewRef.current;
  if(!view||view.evidence!==evidence||view.filterKey!==exportFilterKey||view.filterRevision!==exportFilterRevisionRef.current||
     view.available!==exportAvailable||view.rows.length!==visibleTrips.length||view.rows.some((row,i)=>row!==visibleTrips[i])){
    view={evidence,filterKey:exportFilterKey,filterRevision:exportFilterRevisionRef.current,available:exportAvailable,rows:visibleTrips};
    exportViewRef.current=view;
  }
  const exportNoticeKey=JSON.stringify([contextKey,exportFilterKey]);
  const saveVisibleHistory=async()=>{
    const authorize=()=>exportAliveRef.current&&view.available&&exportViewRef.current===view&&
      view.filterRevision===exportFilterRevisionRef.current&&evidenceCurrent();
    if(exportBusyRef.current||!authorize())return;
    exportBusyRef.current=true;setExportBusy(true);setExportNotice(null);
    try{
      const file=formatVisibleTripHistoryCsv({rows:view.rows,vehicleId:String(vehicleId??''),filters:exportFilters,exportedAtMs:Date.now()});
      if(!file.ok){if(authorize())setExportNotice({key:exportNoticeKey,text:'Nie można utworzyć CSV z widocznych przejazdów. Odśwież dane.'});return;}
      const result=await saveVisibleTripHistoryFile({file,platform:Platform.OS,authorize,fileSystem:FileSystem,web:globalThis});
      if(!exportAliveRef.current)return;
      if(!authorize()){
        if(result.fileCreated)setExportNotice({key:null,text:result.status==='saved-context-changed'?'Widok zmienił się podczas zapisu. Plik został zapisany z wcześniejszego widoku.':'Widok zmienił się podczas eksportu; mógł powstać niepełny plik.'});
        return;
      }
      const messages={saved:'Zapisano plik CSV w wybranym folderze.','download-requested':'Rozpoczęto pobieranie CSV.',cancelled:'Anulowano zapis.',unsupported:'Zapis CSV niedostępny na tej platformie.',stale:'Odśwież historię przed zapisem.'};
      setExportNotice({key:exportNoticeKey,text:messages[result.status]||(result.fileCreated?'Nie udało się dokończyć zapisu CSV; mógł powstać niepełny plik.':'Nie udało się zapisać CSV.')});
    }catch{if(authorize())setExportNotice({key:exportNoticeKey,text:'Nie udało się zapisać CSV.'});}
    finally{exportBusyRef.current=false;if(exportAliveRef.current)setExportBusy(false);}
  };
  const [,tick]=useState(0);
  useEffect(()=>{
    if(!trips.some(t=>t._activityEvidence))return;
    const timer=setInterval(()=>tick(n=>n+1),1000);
    return ()=>clearInterval(timer);
  },[trips]);
  const allowRecent=listCurrent&&historyRange==='recent' && freshListVehicle===String(vehicleId) && !error;
  const now=activityClock();
  const listTrip=scopedTrips.find(t=>t.id===selected?.id && String(t.vehicleId)===String(vehicleId)) ?? null;
  const openTripInGoogleMaps = () => {
    if(contextKey!==currentKeyRef.current)return;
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
        {[['','Wszyscy'],...statsOptions].map(([key,label])=><TouchableOpacity key={key||'all'} accessibilityRole="button" accessibilityState={{selected:selectedStatsDriver===key}} onPress={()=>chooseStatsDriver(key)} style={{paddingVertical:8,paddingHorizontal:11,borderRadius:9,backgroundColor:selectedStatsDriver===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
      </View>
      {listHasData&&!listCurrent?<Text style={sub}>Poprzednie statystyki — dane nieaktualne.</Text>:null}
      {listHasData&&stats?<View>
        <Text style={[sub,{marginTop:10}]}>Łącznie tras: {stats.totalTrips||0}</Text>
        {(stats.drivers||[]).map(d=><View key={d.driverKey} style={{backgroundColor:'#202a38',borderRadius:12,padding:12,marginTop:8}}>
          <Text style={{color:'#fff',fontWeight:'900',fontSize:15}}>{d.driverName}</Text>
          <View style={{flexDirection:'row',flexWrap:'wrap',gap:14,marginTop:7}}>
            <Text style={sub}>Trasy: {d.trips} · Z podziałem czasu: {d.timingCount}/{d.trips}</Text><Text style={sub}>Dystans: {d.distanceKm} km</Text><Text style={sub}>Śr. prędkość: {speedLabel(d.averageSpeedKmh)}</Text><Text style={sub}>Rozpoznana jazda: {drivingLabel(d.drivingSeconds)}</Text>
          </View>
          {(stats.routes?.[d.driverKey]||[]).map(route=><View key={route.route} style={{borderTopWidth:1,borderTopColor:'#354154',marginTop:9,paddingTop:8}}>
            <Text style={{color:'#e4ebf5',fontWeight:'800'}}>{route.route}</Text>
            <Text style={sub}>Przejazdy: {route.trips} · Z podziałem czasu: {route.timingCount}/{route.trips} · Średni czas rozpoznanej jazdy: {drivingLabel(route.averageDurationSeconds)} · Śr. prędkość: {speedLabel(route.averageSpeedKmh)}</Text>
          </View>)}
        </View>)}
      </View>:null}
    </View>
    <Text style={title}>HISTORIA TRAS · {vehicleRegistration || vehicleId}</Text>
    <Text style={sub}>Dane pobierane wyłącznie dla wybranego pojazdu. Wybierz trasę, aby zobaczyć jej przebieg na mapie.</Text>
    <View style={{flexDirection:'row',backgroundColor:'#202a38',borderRadius:12,padding:3,marginTop:12,marginBottom:8}}>
      {[["recent","30 dni"],["older","Powyżej 30 dni"]].map(([key,label])=><TouchableOpacity key={key} onPress={()=>changeExportFilter(setHistoryRange,key)} style={{flex:1,padding:11,borderRadius:10,backgroundColor:historyRange===key?'#344152':'transparent',alignItems:'center'}}><Text style={{color:'#fff',fontWeight:'800'}}>{label}</Text></TouchableOpacity>)}
    </View>
    <Text style={[sub,{marginTop:10}]}>FILTRY HISTORII PRZEJAZDÓW</Text>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:8}}>
      {[['day','Dzień'],['week','Tydzień'],['month','Miesiąc'],['year','Rok'],['all','Całość']].map(([key,label])=><TouchableOpacity key={key} onPress={()=>changeExportFilter(setHistoryFilterPeriod,key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:historyFilterPeriod===key?'#3478f6':'#263243'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:7}}>
      {[['','Wszyscy'],...historyOptions].map(([key,label])=><TouchableOpacity key={key||'all'} accessibilityRole="button" accessibilityState={{selected:selectedHistoryDriver===key}} onPress={()=>chooseHistoryDriver(key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:selectedHistoryDriver===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <View style={{flexDirection:'row',flexWrap:'wrap',gap:6,marginTop:7,marginBottom:8}}>
      {[['','Obie zmiany'],['1','Zmiana I'],['2','Zmiana II']].map(([key,label])=><TouchableOpacity key={key||'all'} onPress={()=>changeExportFilter(setHistoryFilterShift,key)} style={{paddingVertical:7,paddingHorizontal:10,borderRadius:9,backgroundColor:historyFilterShift===key?'#42536a':'#202a38'}}><Text style={{color:'#fff',fontWeight:'800',fontSize:12}}>{label}</Text></TouchableOpacity>)}
    </View>
    <TouchableOpacity style={button} onPress={refreshTrips} disabled={refreshing}>
      <Text style={buttonText}>{refreshing ? 'ODŚWIEŻANIE…' : 'ODŚWIEŻ HISTORIĘ'}</Text>
    </TouchableOpacity>
    <TouchableOpacity style={[button,{opacity:exportAvailable&&!exportBusy?1:0.5}]} disabled={!exportAvailable||exportBusy} accessibilityRole="button" onPress={saveVisibleHistory}>
      <Text style={buttonText}>{exportBusy?'ZAPISYWANIE…':'ZAPISZ WIDOCZNE PRZEJAZDY CSV'}</Text>
    </TouchableOpacity>
    <Text style={sub}>Tylko wczytane przejazdy wybranego pojazdu po filtrach; bez osobnych postojów magazynowych. Nie jest to pełna historia ani kopia zapasowa.</Text>
    {exportNotice&&(exportNotice.key===null||exportNotice.key===exportNoticeKey)?<Text style={sub}>{exportNotice.text}</Text>:null}
    {isAdmin ? <TouchableOpacity style={[button,{backgroundColor:'#7b3039'}]} onPress={clearHistory} disabled={refreshing || !vehicleId}>
      <Text style={buttonText}>{refreshing ? 'PRZETWARZANIE…' : '🗑️ WYCZYŚĆ HISTORIĘ TRAS'}</Text>
    </TouchableOpacity> : null}
    {error ? <Text style={[sub,{color:'#f0b35a'}]}>{error}</Text> : null}
    {!listInScope||listState.phase==='loading'?<Text style={sub} accessibilityLiveRegion="polite">{listHasData?'Odświeżanie historii — poprzednie dane (nieaktualne).':'Ładowanie historii tras…'}</Text>:null}
    {listInScope&&listState.phase==='error'?<Text style={[sub,{color:'#f0b35a'}]} accessibilityLiveRegion="polite">{listState.message}{listHasData?' Wyświetlono poprzednie dane (nieaktualne).':''}</Text>:null}
    {listHasData?<View style={{flexDirection:'row',flexWrap:'wrap',gap:8,marginTop:14,marginBottom:12}}>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.km?.toFixed(1) ?? '—'}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Kilometry ({historyStats.distanceCount}/{historyStats.count})</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:22,fontWeight:'900'}}>{historyStats.count}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Trasy</Text></View>
      <View style={{flexGrow:1,minWidth:'28%',backgroundColor:'#202a38',borderRadius:12,padding:12}}><Text style={{color:'#fff',fontSize:18,fontWeight:'900'}}>{formatTimingMs(historyStats.recognizedDrivingMs)}</Text><Text style={{color:'#aeb8c8',fontSize:12}}>Rozpoznana jazda ({historyStats.timingCount}/{historyStats.count})</Text></View>
    </View>:null}
    {timeline.length ? timeline.map(item => item.type==='warehouse_stop' ? <View key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:'#eab308',paddingLeft:10,backgroundColor:'#1b2029'}]}>
      <Text style={{color:'#fff',fontWeight:'800'}}>{new Date(item.startedAt).toLocaleDateString('pl-PL')} · {new Date(item.startedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})} do {new Date(item.endedAt).toLocaleTimeString('pl-PL',{hour:'2-digit',minute:'2-digit'})}</Text>
      <Text style={{color:'#fbbf24',fontSize:16,fontWeight:'900',marginTop:5}}>🏭 POSTÓJ: {item.warehouseName}</Text>
      <Text style={sub}>Czas postoju: {fmtDuration(item.durationSeconds)} · poza czasem trasy</Text>
    </View> : <TouchableOpacity key={item.id} style={[row,{borderLeftWidth:4,borderLeftColor:paletteTripColor(item.id),paddingLeft:10}]} disabled={loading} onPress={() => openTrip(item)}>
      <Text style={sub}>{formatTripPeriod(item)}</Text>
      <Text style={sub}>{Number.isFinite(item.distanceKm) && item.distanceKm>=0 ? item.distanceKm.toFixed(2)+' km' : 'Dystans niedostępny'}</Text>
      <Text style={sub}>{historySummary(item,now,undefined,allowRecent)}</Text>
{getTripWarehouseRoute(item, warehouseGeo).label ? <Text style={{color:'#fbbf24',fontSize:13,fontWeight:'800',marginTop:5}}>🏭 {getTripWarehouseRoute(item, warehouseGeo).label}</Text> : null}
    </TouchableOpacity>) : listCurrent?<Text style={sub}>{scopedTrips.length||scopedStops.length?'Brak przejazdów i postojów dla wybranych filtrów.':'Brak zapisanych przejazdów w tym zakresie.'}</Text>:null}
    <Modal visible={selectedContextRef.current===contextKey&&!!selected} transparent animationType="slide" onRequestClose={() => setSelected(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:12}}>
        <View style={{backgroundColor:'#141922',borderRadius:18,padding:14,maxHeight:'94%',borderWidth:1,borderColor:'#303a4a'}}>
          <ScrollView>
            <Text style={title}>📍 SZCZEGÓŁY PRZEJAZDU</Text>
            {selectedContextRef.current===contextKey&&selected ? <>
      <Text style={sub}>{formatTripPeriod(selected)}</Text>
      <Text style={sub}>{Number.isFinite(selected.distanceKm) && selected.distanceKm>=0 ? selected.distanceKm.toFixed(2)+' km' : 'Dystans niedostępny'}</Text>
      <Text style={sub}>{historySummary(selected,now,listTrip,allowRecent)}</Text>{getTripWarehouseRoute(selected, warehouseGeo).label ? <Text style={{color:'#fbbf24',fontSize:14,fontWeight:'900',marginTop:5}}>🏭 {getTripWarehouseRoute(selected, warehouseGeo).label}</Text> : <Text style={sub}>Nie rozpoznano magazynu początkowego lub końcowego. Sprawdź kalibrację stref GPS.</Text>}
              <Text style={sub}>{matchingStatus || 'Mapa przejazdu'}</Text>
              <View style={{height:260,width:'100%',marginTop:12,borderRadius:12,overflow:'hidden',backgroundColor:'#101722'}}>
                {Platform.OS === 'web' ? <iframe title="Mapa wybranego przejazdu" srcDoc={tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo, selected.stops)} style={{width:'100%',height:'100%',border:0}} /> : <WebView ref={detailMapRef} key={selected.id} originWhitelist={['*']} mixedContentMode="compatibility" setSupportMultipleWindows={false} scrollEnabled={false} source={{html:tripMapHtml(selected.points, selected.id, matchedSegments, '#2d7cff', warehouseGeo, selected.stops),baseUrl:'https://www.openstreetmap.org/'}} javaScriptEnabled domStorageEnabled androidLayerType="hardware" onLayout={event=>{const {width,height}=event.nativeEvent.layout;if(width>0&&height>0)detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize('+Math.round(width)+','+Math.round(height)+'); true;');}} onLoadEnd={()=>{detailMapRef.current?.injectJavaScript('window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight); setTimeout(()=>window.setTripMapSize&&window.setTripMapSize(window.innerWidth,window.innerHeight),250); true;');}} onMessage={event => { try { const message = JSON.parse(event.nativeEvent.data); if (message?.type === "gpsPoint" && message.point) setSelectedPoint(message.point); } catch {} }} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#101722'}} />}
              </View>
              <TripStops stops={selected.stops}/>
              <TouchableOpacity style={button} onPress={openTripInGoogleMaps}>
                <Text style={buttonText}>Otwórz w Google Maps (start → koniec)</Text>
              </TouchableOpacity>
              <Text style={sub}>Google Maps wyznaczy własną trasę od pierwszego do ostatniego punktu GPS. Nie odtwarza całego zapisanego śladu.</Text>
            </> : null}
          </ScrollView>
          <TouchableOpacity style={button} onPress={() => setSelected(null)}><Text style={buttonText}>ZAMKNIJ PRZEJAZD</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
    <Modal visible={selectedContextRef.current===contextKey&&!!selectedPoint} transparent animationType="fade" onRequestClose={() => setSelectedPoint(null)}>
      <View style={{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'center',padding:20}}>
        <View style={{backgroundColor:'#141922',borderRadius:16,padding:16}}>
          <Text style={title}>KONKRETNY POMIAR GPS</Text>
          {selectedContextRef.current===contextKey&&selectedPoint ? <>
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
