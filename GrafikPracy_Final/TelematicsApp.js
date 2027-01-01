import React,{useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {ActivityIndicator,Alert,AppState,Linking,NativeModules,Platform,SafeAreaView,ScrollView,Text,TextInput,TouchableOpacity,View} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {WebView} from 'react-native-webview';
import {apiLogin,apiLogout,apiMe,apiGetGps,apiGetMyGps,apiGetAdminPinStatus,apiSetAdminPin,apiVerifyAdminPin} from './apiClient';
import {getLocationDeviceToken,setLocationDeviceToken,getVehicleLocationConfig,getLocationDiagnostics,getLocationPermissionQuality,getGpsHealthEvidence,getGpsTaskRegistration,startVehicleLocationTracking,stopVehicleLocationTracking,ensureVehicleLocationTracking} from './LocationService';
import TripHistoryPanel from './TripHistoryPanel';
import {getWarehouseLocations} from './warehouseLocations';
import {isNewerVersion} from './appUpdateVersion';
import {buildLiveMapHtml} from './liveMapHtml';
import WebLiveVehicleMap from './WebLiveVehicleMap';
import {AuthButton,AuthCaption,AuthCard,AuthField,AuthHeader,AuthMessage,AuthScreen} from './ui/AuthComponents';
import {getPinFieldErrors} from './ui/authFieldErrors';
import {positionAgeLabel,queueCountLabel} from './gpsDiagnosticPresentation.mjs';

const USER_CACHE_KEY='3gf-cached-user-v1';
const PIN_DISABLED_KEY='3gf-local-access-mode-v1';
const APP_VERSION=require('./app.json').expo.version;
const APP_UPDATE_CHECK_KEY='threegf-app-update-check-v1';
const MAPTILER_KEY=String(process.env.EXPO_PUBLIC_MAPTILER_KEY||'').trim();
const TILE_URL=MAPTILER_KEY
  ? 'https://api.maptiler.com/maps/streets-v2/{z}/{x}/{y}.png?key='+MAPTILER_KEY
  : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const MAP_HTML=buildLiveMapHtml({tileUrl:TILE_URL,warehouses:getWarehouseLocations({})});
const healthCategoryLabels={
  'callback-observed':'paczka z czasem pomiaru','callback-empty':'pusta paczka','callback-error':'błąd zadania GPS','callback-unknown':'brak potwierdzonego czasu pomiaru',
  'queue-committed':'zapis kolejki','queue-error':'błąd przyjęcia lub zapisu kolejki','queue-delete-error':'błąd usunięcia potwierdzonego elementu kolejki','queue-retry-error':'błąd zapisu ponowienia',
  'transport-ack-inserted':'potwierdzenie zapisu przez serwer','transport-ack-duplicate':'potwierdzenie powtórzonego punktu przez serwer',
  'transport-unverified':'odpowiedź nie potwierdza jednoznacznie punktu','transport-error':'błąd wysyłki','transport-backoff':'oczekiwanie na ponowienie','transport-blocked':'wysyłka wstrzymana',
  'one-shot':'jednorazowy odczyt','session-begin':'początek nowej sesji','session-confirmed':'uruchomienie sesji'
};
function healthAge(evidence,active){
  if(!Number.isFinite(evidence?.ageMs))return 'brak danych';
  const seconds=Math.floor(evidence.ageMs/1000);
  const age=seconds<60?seconds+' s':Math.floor(seconds/60)+' min '+seconds%60+' s';
  return age+' temu'+(active&&evidence.status==='stale'?' · dłuższy odstęp':'');
}

const historyDriverScopeFor=user=>typeof user?.uid==='string'&&!!user.uid&&['admin','employee','locator','guest'].includes(user.role)&&user.disabled!==true
  ?JSON.stringify([user.uid,user.role,user.personKey??null]):null;

const styles={
  root:{flex:1,backgroundColor:'#0b0f16'},
  page:{padding:14,paddingBottom:110},
  header:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:18,padding:16,marginBottom:12},
  brand:{color:'#fff',fontSize:25,fontWeight:'900',letterSpacing:1},
  subtitle:{color:'#9aa8bb',fontSize:13,marginTop:4},
  card:{backgroundColor:'#151c27',borderWidth:1,borderColor:'#293446',borderRadius:16,padding:14,marginBottom:12},
  title:{color:'#fff',fontSize:17,fontWeight:'900',marginBottom:8},
  text:{color:'#d8e0eb',fontSize:14,lineHeight:20},
  muted:{color:'#91a0b4',fontSize:12,lineHeight:18,marginTop:5},
  input:{backgroundColor:'#0d131d',borderWidth:1,borderColor:'#344258',borderRadius:11,padding:12,color:'#fff',fontSize:15,marginTop:8},
  button:{backgroundColor:'#3478f6',borderRadius:12,padding:13,alignItems:'center',justifyContent:'center',marginTop:9,minHeight:46},
  secondary:{backgroundColor:'#293548'},
  danger:{backgroundColor:'#8b3440'},
  buttonText:{color:'#fff',fontWeight:'900',fontSize:13},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  map:{height:280,width:'100%',overflow:'hidden',borderRadius:13,backgroundColor:'#0d131d',marginTop:8},
  pill:{paddingVertical:7,paddingHorizontal:10,borderRadius:10,backgroundColor:'#243247',marginRight:7,marginBottom:7},
  selected:{backgroundColor:'#3478f6'},
  error:{color:'#ff9a9a',fontSize:13,marginTop:8},
  good:{color:'#65d6a0',fontWeight:'800'},
  warning:{color:'#ffc46b',fontWeight:'800'}
};

export default function TelematicsApp(){
  const [user,setAuthUser]=useState(null);
  const [booting,setBooting]=useState(true);
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [deviceToken,setDeviceToken]=useState('');
  const [tokenSaved,setTokenSaved]=useState(false);
  const [vehicles,setVehicles]=useState([]);
  const [selectedVehicleId,setSelectedVehicleState]=useState('');
  const [initialTripId,setInitialTripId]=useState('');
  const [initialTripVehicleId,setInitialTripVehicleId]=useState('');
  const [config,setConfig]=useState({});
  const [diagnostics,setDiagnostics]=useState({});
  const [gpsHealth,setGpsHealth]=useState(null);
  const [taskRegistration,setTaskRegistration]=useState(null);
  const [permissionQuality,setPermissionQuality]=useState('unknown');
  const [vehicleReadStatus,setVehicleReadStatus]=useState('loading');
  const [vehicleReadError,setVehicleReadError]=useState('');
  const loading=vehicleReadStatus==='loading';
  const vehicleRefreshLabel=loading?'ODŚWIEŻANIE…':vehicleReadStatus==='error'?'PONÓW':'ODŚWIEŻ';
  const vehicleReadMessage=loading?(vehicles.length?'Odświeżanie pojazdów… Poprzednie dane nie są jeszcze odświeżone.':'Pobieranie danych pojazdów…'):vehicleReadStatus==='error'?('Nie udało się odczytać pojazdów: '+vehicleReadError+(vehicles.length?' · Pokazuję poprzednie, nieodświeżone dane.':'')+' Ponów odczyt.'):vehicleReadStatus==='confirmed-empty'?'Brak dostępnych pojazdów (potwierdzony odczyt).':'';

  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [sessionRetry,setSessionRetry]=useState(false);
  const [retrySessionKey,setRetrySessionKey]=useState(0);
  const [mapReady,setMapReady]=useState(false);
  const [tab,setTab]=useState('live');
  const [warehousesExpanded,setWarehousesExpanded]=useState(false);
  const [appUpdate,setAppUpdate]=useState(null);
  const [updateCheckBusy,setUpdateCheckBusy]=useState(false);
  const [updateMessage,setUpdateMessage]=useState('');
  const [updateDownloadBusy,setUpdateDownloadBusy]=useState(false);
  const [updateDownloaded,setUpdateDownloaded]=useState(false);
  const [updateInstallStatus,setUpdateInstallStatus]=useState('');
  const [pinUnlocked,setPinUnlockedState]=useState(false);
  const [pinDisabled,setPinDisabled]=useState(false);
  const [pinPreferenceLoaded,setPinPreferenceLoaded]=useState(false);
  const [pinConfigured,setPinConfigured]=useState(false);
  const [pinStatusLoading,setPinStatusLoading]=useState(true);
  const [pinValue,setPinValue]=useState('');
  const [pinConfirm,setPinConfirm]=useState('');
  const [pinBusy,setPinBusy]=useState(false);
  const [pinMessage,setPinMessage]=useState('');
  const [pinChangeValue,setPinChangeValue]=useState('');
  const [pinChangeConfirm,setPinChangeConfirm]=useState('');
  const [pinChangeBusy,setPinChangeBusy]=useState(false);
  const [pinChangeMessage,setPinChangeMessage]=useState('');
  const [pinRecoveryPassword,setPinRecoveryPassword]=useState('');
  const [pinRecoveryValue,setPinRecoveryValue]=useState('');
  const [pinRecoveryConfirm,setPinRecoveryConfirm]=useState('');
  const [pinRecoveryBusy,setPinRecoveryBusy]=useState(false);
  const [pinRecoveryMessage,setPinRecoveryMessage]=useState('');
  const mapRef=useRef(null);
  // Driver choice lives in this authenticated shell, not the vehicle-keyed panel.
  // Only stable keys are retained in memory; no previous driver names or rows.
  const historyDriverOwnerRef=useRef(null),historyPanelRef=useRef(null),historyPanelSequence=useRef(0);
  const historyLogoutPendingRef=useRef(false),historyPinBlockedRef=useRef(true);
  // A read belongs to the exact profile context that started it, not just
  // a UID (A→B→A could otherwise admit the first A's late response).
  const vehicleReadContextRef=useRef({user:null}),vehicleReadSequence=useRef(0),vehicleReadMountedRef=useRef(true);
  const vehicleReadContext=vehicleReadContextRef.current;
  const setUser=next=>{
    const previous=vehicleReadContextRef.current.user;
    if(previous!==next){
      vehicleReadContextRef.current={user:next};
      vehicleReadSequence.current++;
      const nextScope=historyDriverScopeFor(next);
      if(!nextScope||historyDriverScopeFor(previous)!==nextScope)setVehicles([]);
      setVehicleReadStatus('loading');setVehicleReadError('');
    }
    if(!next||historyDriverOwnerRef.current?.scope!==historyDriverScopeFor(next)){
      historyDriverOwnerRef.current=null;historyPanelRef.current=null;
    }
    setAuthUser(next);
  };
  const setSelectedVehicleId=next=>{
    if(typeof next!=='function'&&historyPanelRef.current?.vehicleId!==String(next))historyPanelRef.current=null;
    setSelectedVehicleState(next);
  };
  const setPinUnlocked=next=>{
    historyPinBlockedRef.current=next!==true;
    if(historyPinBlockedRef.current)historyPanelRef.current=null;
    setPinUnlockedState(next);
  };

  const checkForUpdates=useCallback(async()=>{
    if(Platform.OS!=='android'){setUpdateMessage('Sprawdzanie aktualizacji jest dostępne w aplikacji Android.');return;}
    setUpdateCheckBusy(true);setUpdateMessage('');
    try{
      const response=await fetch('https://api.github.com/repos/gry17051997-commits/3gf/releases/latest',{headers:{Accept:'application/vnd.github+json'}});
      if(!response.ok)throw new Error('HTTP '+response.status);
      const release=await response.json();
      const version=String(release.tag_name||'').replace(/^v/i,'');
      const apk=(release.assets||[]).find(x=>/\.apk$/i.test(x.name||''));
      if(!version||!apk?.browser_download_url)throw new Error('Brak pliku APK w najnowszym wydaniu.');
      await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY,String(Date.now()));
      if(isNewerVersion(version,APP_VERSION)){
        setAppUpdate({version,url:apk.browser_download_url,notes:String(release.body||'').trim()});
        setUpdateDownloaded(false);setUpdateInstallStatus('');
        setUpdateMessage('Dostępna jest nowa wersja 3gf v'+version+'.');
      }else{
        setAppUpdate(null);setUpdateMessage('Masz najnowszą wersję aplikacji 3gf v'+APP_VERSION+'.');
      }
    }catch(e){setUpdateMessage('Nie udało się sprawdzić aktualizacji: '+String(e?.message||'błąd połączenia'));}
    finally{setUpdateCheckBusy(false);}
  },[]);
  const downloadUpdate=async()=>{
    if(!appUpdate?.url)return;
    setUpdateDownloadBusy(true);setUpdateInstallStatus('Pobieranie aktualizacji…');
    try{
      if(!NativeModules.AppUpdater)throw new Error('Moduł instalatora nie jest dostępny. Otwieram pobieranie w przeglądarce.');
      await NativeModules.AppUpdater.downloadAndInstall(appUpdate.url);
      setUpdateDownloaded(true);setUpdateInstallStatus('APK pobrany. Naciśnij ZAINSTALUJ, aby otworzyć instalator Androida.');
    }catch(e){
      if(!NativeModules.AppUpdater){
        try{await Linking.openURL(appUpdate.url);setUpdateInstallStatus('Otworzono pobieranie APK w przeglądarce. Po pobraniu otwórz plik, aby zainstalować aktualizację.');}
        catch{setUpdateInstallStatus(String(e?.message||'Nie udało się pobrać aktualizacji.'));}
      }else{
        setUpdateInstallStatus(String(e?.message||'Nie udało się pobrać aktualizacji.'));
        Alert.alert('Aktualizacja',String(e?.message||'Nie udało się pobrać APK.'));
      }
    }finally{setUpdateDownloadBusy(false);}
  };
  const installUpdate=async()=>{
    if(!NativeModules.AppUpdater){setUpdateInstallStatus('Instalator aplikacji nie jest dostępny. Otwórz pobrany plik APK z powiadomienia lub folderu Pobrane.');return;}
    try{
      const result=await NativeModules.AppUpdater.installDownloaded();
      setUpdateInstallStatus(result==='permission_required'?'Włącz „Zezwalaj z tego źródła” dla 3gf w ustawieniach Androida, wróć do aplikacji i ponownie naciśnij ZAINSTALUJ.':'Otworzono instalator Androida. Zatwierdź aktualizację, aby zachować dane.');
    }catch(e){setUpdateInstallStatus(String(e?.message||'Nie udało się uruchomić instalatora.'));}
  };

  const selectedVehicle=useMemo(()=>vehicles.find(v=>String(v.id)===String(selectedVehicleId))||vehicles[0]||null,[vehicles,selectedVehicleId]);
  const historyOwnerScope=historyDriverScopeFor(user);
  if(!historyOwnerScope)historyDriverOwnerRef.current=null;
  else if(historyDriverOwnerRef.current?.scope!==historyOwnerScope)
    historyDriverOwnerRef.current={scope:historyOwnerScope,statsDriver:'',historyDriver:''};
  const historyDriverSelection=historyDriverOwnerRef.current;
  const historyVehicleId=!historyLogoutPendingRef.current&&!historyPinBlockedRef.current&&!booting&&pinPreferenceLoaded&&(pinUnlocked||pinDisabled)&&tab!=='updates'&&selectedVehicle?.id
    ?String(selectedVehicle.id):null;
  if(!historyVehicleId||!historyDriverSelection)historyPanelRef.current=null;
  else if(historyPanelRef.current?.vehicleId!==historyVehicleId||historyPanelRef.current?.owner!==historyDriverSelection)
    historyPanelRef.current={vehicleId:historyVehicleId,owner:historyDriverSelection,generation:++historyPanelSequence.current};
  const historyPanelContext=historyPanelRef.current;
  const isHistoryPanelCurrent=()=>!historyLogoutPendingRef.current&&!historyPinBlockedRef.current&&!!historyPanelContext&&historyPanelRef.current===historyPanelContext&&historyDriverOwnerRef.current===historyDriverSelection;
  const latitude=Number(selectedVehicle?.latitude);
  const longitude=Number(selectedVehicle?.longitude);
  const hasPosition=selectedVehicle?.latitude!=null&&selectedVehicle?.longitude!=null&&selectedVehicle.latitude!==''&&selectedVehicle.longitude!==''&&Number.isFinite(latitude)&&Number.isFinite(longitude);
  // The central /gps/vehicles response explicitly distinguishes observation from receipt.
  const observedAt=selectedVehicle?.observed_at??null;
  const ageLabel=positionAgeLabel(observedAt);


  const refreshPinStatus=useCallback(async()=>{
    if(!user)return;
    setPinStatusLoading(true);
    try{
      const status=await apiGetAdminPinStatus();
      setPinConfigured(status?.configured===true);
      setPinMessage(status?.configured?'':'Administrator musi najpierw ustawić wspólny PIN 3gf.');
    }catch(e){
      setPinMessage('Nie można sprawdzić konfiguracji PIN-u: '+String(e?.message||'błąd połączenia'));
    }finally{setPinStatusLoading(false);}
  },[user]);

  useEffect(()=>{
    let active=true;
    if(!user){setPinPreferenceLoaded(false);setPinDisabled(false);return;}
    setPinPreferenceLoaded(false);
    AsyncStorage.getItem(PIN_DISABLED_KEY).then(value=>{
      if(!active)return;
      const disabled=value==='true';
      setPinDisabled(disabled);
      setPinUnlocked(disabled);
      setPinPreferenceLoaded(true);
    }).catch(()=>{if(active){setPinDisabled(false);setPinUnlocked(false);setPinPreferenceLoaded(true);}});
    setPinValue('');
    refreshPinStatus();
    return()=>{active=false;};
  },[user,refreshPinStatus]);

  const saveAdminPin=async()=>{
    if(!/^\d{4}$/.test(pinValue)){setPinMessage('PIN musi zawierać dokładnie 4 cyfry.');return;}
    if(pinValue!==pinConfirm){setPinMessage('Wpisane kody PIN nie są identyczne.');return;}
    setPinBusy(true);setPinMessage('');
    try{
      await apiSetAdminPin(pinValue);
      setPinConfigured(true);
      setPinUnlocked(true);
      setPinValue('');setPinConfirm('');
      setPinMessage('');
    }catch(e){setPinMessage(String(e?.message||'Nie udało się zapisać PIN-u.'));}
    finally{setPinBusy(false);}
  };

  const saveChangedAdminPin=async()=>{
    if(user?.role!=='admin')return;
    if(!/^\d{4}$/.test(pinChangeValue)){setPinChangeMessage('Nowy PIN musi zawierać dokładnie 4 cyfry.');return;}
    if(pinChangeValue!==pinChangeConfirm){setPinChangeMessage('Wpisane kody PIN nie są identyczne.');return;}
    setPinChangeBusy(true);setPinChangeMessage('');
    try{
      await apiSetAdminPin(pinChangeValue);
      setPinConfigured(true);
      setPinChangeValue('');setPinChangeConfirm('');
      setPinChangeMessage('PIN administratora został zmieniony. Pozostałe urządzenia użyją nowego PIN-u przy następnym odblokowaniu.');
    }catch(e){setPinChangeMessage(String(e?.message||'Nie udało się zmienić PIN-u.'))}
    finally{setPinChangeBusy(false);}
  };

  const recoverAdminPin=async()=>{
    if(user?.role!=='admin')return;
    if(!pinRecoveryPassword){setPinRecoveryMessage('Wpisz hasło do konta administratora.');return;}
    if(!/^[0-9]{4}$/.test(pinRecoveryValue)){setPinRecoveryMessage('Nowy PIN musi zawierać dokładnie 4 cyfry.');return;}
    if(pinRecoveryValue!==pinRecoveryConfirm){setPinRecoveryMessage('Wpisane kody PIN nie są identyczne.');return;}
    setPinRecoveryBusy(true);setPinRecoveryMessage('');
    try{
      const verified=await apiLogin(user.email,pinRecoveryPassword);
      historyDriverOwnerRef.current=null;historyPanelRef.current=null;
      if(!verified?.uid||verified.uid!==user.uid)throw new Error('ADMIN_ACCOUNT_MISMATCH');
      await apiSetAdminPin(pinRecoveryValue);
      setPinConfigured(true);setPinUnlocked(true);
      setPinValue('');setPinRecoveryPassword('');setPinRecoveryValue('');setPinRecoveryConfirm('');
      setPinRecoveryMessage('PIN został zresetowany. Aplikacja jest odblokowana.');
    }catch(e){
      const code=String(e?.code||e?.message||'');
      setPinRecoveryMessage(code.includes('INVALID_CREDENTIALS')?'Nieprawidłowe hasło administratora.':code==='ADMIN_ACCOUNT_MISMATCH'?'Potwierdź to samo konto administratora, na którym jesteś zalogowany.':String(e?.message||'Nie udało się zresetować PIN-u.'));
    }finally{setPinRecoveryBusy(false);}
  };

  const unlockWithPin=async()=>{
    if(!/^\d{4}$/.test(pinValue)){setPinMessage('Wpisz czterocyfrowy PIN administratora.');return;}
    setPinBusy(true);setPinMessage('');
    try{
      await apiVerifyAdminPin(pinValue);
      setPinUnlocked(true);setPinValue('');setPinMessage('');
    }catch(e){
      const code=String(e?.code||e?.message||'');
      if(code.includes('PIN_TEMPORARILY_LOCKED'))setPinMessage('Zbyt wiele błędnych prób. Dostęp zablokowany na 5 minut.');
      else if(code.includes('PIN_INVALID'))setPinMessage('Nieprawidłowy PIN.');
      else if(code.includes('PIN_NOT_CONFIGURED'))setPinMessage('Administrator nie skonfigurował jeszcze PIN-u.');
      else setPinMessage(String(e?.message||'Nie udało się zweryfikować PIN-u.'));
    }finally{setPinBusy(false);}
  };

  const refreshDiagnostics=useCallback(async()=>{
    try{
      const [nextConfig,nextDiagnostics,nextPermissionQuality]=await Promise.all([getVehicleLocationConfig(),getLocationDiagnostics(),user?.role==='locator'?getLocationPermissionQuality():Promise.resolve('not-applicable')]);
      setConfig(nextConfig||{});
      setDiagnostics(nextDiagnostics||{});
      setPermissionQuality(nextPermissionQuality);
      if(user?.role==='locator'&&Platform.OS!=='web'){
        setGpsHealth(getGpsHealthEvidence(nextDiagnostics?.lastManualStartAt));
        getGpsTaskRegistration().then(setTaskRegistration).catch(()=>setTaskRegistration(null));
      }
    }catch(e){setError(String(e?.message||'Nie udało się odczytać diagnostyki GPS.'));}
  },[user?.role]);

  useEffect(()=>{
    vehicleReadMountedRef.current=true;
    return()=>{vehicleReadMountedRef.current=false;vehicleReadSequence.current++;};
  },[]);

  const refreshVehicles=useCallback(async()=>{
    if(!user||!vehicleReadMountedRef.current||vehicleReadContext.user!==user||vehicleReadContextRef.current!==vehicleReadContext)return;
    const sequence=++vehicleReadSequence.current;
    const isCurrent=()=>vehicleReadMountedRef.current&&vehicleReadContextRef.current===vehicleReadContext&&vehicleReadSequence.current===sequence;
    setVehicleReadStatus('loading');setVehicleReadError('');
    try{
      // Każdy zalogowany użytkownik poza gościem widzi całą aktywną flotę.
      // apiGetMyGps pozostaje wyłącznie mechanizmem przypisania urządzenia GPS.
      const rows=await apiGetGps();
      if(!isCurrent())return;
      // A malformed list must not replace the previous confirmed snapshot.
      // Vehicle IDs are stable keys for selection, history and rendering;
      // GPS fields may legitimately be absent or null.
      const vehicleIds=new Set();
      if(!Array.isArray(rows)||rows.some(v=>{
        if(!v||typeof v!=='object'||Array.isArray(v)||typeof v.id!=='string'||!v.id||v.id!==v.id.trim()||vehicleIds.has(v.id))return true;
        vehicleIds.add(v.id);return false;
      }))throw new Error('Nieprawidłowa odpowiedź listy pojazdów.');
      if(historyPanelRef.current&&!rows.some(v=>String(v.id)===historyPanelRef.current?.vehicleId))historyPanelRef.current=null;
      setVehicles(rows);
      setSelectedVehicleId(current=>current&&rows.some(v=>String(v.id)===String(current))?current:String(rows[0]?.id||''));
      setVehicleReadStatus(rows.length?'ready':'confirmed-empty');
      setError('');
    }catch(e){
      if(!isCurrent())return;
      // An explicit session/access rejection is not an ordinary network
      // failure; do not keep previously visible rows after it.
      if(e?.status===401||e?.status===403){
        historyPanelRef.current=null;setVehicles([]);setSelectedVehicleId('');
      }
      setVehicleReadError(String(e?.message||'Nie udało się pobrać lokalizacji z API.'));
      setVehicleReadStatus('error');
    }
  },[user,vehicleReadContext]);

  const refreshAll=useCallback(async()=>{
    await Promise.all([refreshVehicles(),refreshDiagnostics()]);
  },[refreshVehicles,refreshDiagnostics]);

  useEffect(()=>{
    let active=true;
    getLocationDeviceToken().then(token=>{
      if(active){setDeviceToken(token||'');setTokenSaved(!!token);}
    }).catch(()=>{});
    return()=>{active=false;};
  },[]);

  useEffect(()=>{
    let alive=true;
    setBooting(true);
    (async()=>{
      let cachedUser=null;
      try{
        const raw=await AsyncStorage.getItem(USER_CACHE_KEY);
        cachedUser=raw?JSON.parse(raw):null;
        if(alive&&cachedUser)setUser(cachedUser);
      }catch{}
      try{
        const current=await apiMe();
        await AsyncStorage.setItem(USER_CACHE_KEY,JSON.stringify(current));
        if(alive){setUser(current);setSessionRetry(false);setError('');}
      }catch(e){
        if(e?.status===401||e?.status===403){
          try{await apiLogout();}catch{}
          try{await AsyncStorage.removeItem(USER_CACHE_KEY);}catch{}
          if(alive){setUser(null);setSessionRetry(false);setError('Sesja wygasła. Zaloguj się ponownie.');}
        }else if(alive){
          if(cachedUser)setUser(cachedUser);
          setSessionRetry(true);
          setError(cachedUser?'Brak internetu. Pokazuję zapisany profil i lokalną diagnostykę; dane live odświeżą się po połączeniu.':'Nie można połączyć się z serwerem. Sprawdź internet i ponów próbę.');
        }
      }finally{if(alive)setBooting(false);}
    })();
    return()=>{alive=false;};
  },[retrySessionKey]);

  useEffect(()=>{
    if(!user)return;
    refreshAll();
    const timer=setInterval(()=>{refreshVehicles();refreshDiagnostics();},15000);
    // Secondary foreground watchdog. The native foreground location service
    // remains responsible for background tracking; this only repairs it while
    // the app process is awake and visible.
    const gpsWatchdog=setInterval(()=>{
      if(user.role==='locator'&&AppState.currentState==='active')ensureVehicleLocationTracking().catch(error=>console.log('GPS_WATCHDOG_ERROR',error));
    },60000);
    const subscription=AppState.addEventListener('change',async state=>{
      if(state==='background'){
        if(!pinDisabled)setPinUnlocked(false);
        setPinValue('');
        setPinConfirm('');
        setPinChangeValue('');
        setPinChangeConfirm('');
        setPinChangeMessage('');
        setPinRecoveryPassword('');
        setPinRecoveryValue('');
        setPinRecoveryConfirm('');
        setPinRecoveryMessage('');
        return;
      }
      if(state!=='active')return;
      try{
        const cfg=await getVehicleLocationConfig();
        if(user.role==='locator'&&cfg.enabled===true)await ensureVehicleLocationTracking();
      }catch(e){setError(String(e?.message||'Nie udało się wznowić kontroli GPS.'));}
      refreshAll();
    });
    return()=>{clearInterval(timer);clearInterval(gpsWatchdog);subscription.remove();};
  },[user,refreshAll,refreshVehicles,refreshDiagnostics,pinDisabled]);

  useEffect(()=>{setMapReady(false);},[selectedVehicleId]);

  useEffect(()=>{
    if(!mapReady||!mapRef.current)return;
    if(!hasPosition){mapRef.current.injectJavaScript('window.clearVehiclePoint&&window.clearVehiclePoint(); true;');return;}
    mapRef.current.injectJavaScript('window.setVehiclePoint&&window.setVehiclePoint('+latitude+','+longitude+'); true;');
  },[mapReady,latitude,longitude,hasPosition,selectedVehicleId]);

  useEffect(()=>{
    const applyDeepLink=rawUrl=>{
      try{
        const parsed=new URL(rawUrl);
        if(parsed.protocol!=='grafikpracy3gf:')return;
        const parts=parsed.pathname.split('/').filter(Boolean);
        if(parsed.hostname==='vehicle'&&parts[0]){
          setSelectedVehicleId(decodeURIComponent(parts[0]));
          setInitialTripId('');
          setInitialTripVehicleId('');
        }else if(parsed.hostname==='trip'&&parts[0]&&parts[1]){
          const vehicleId=decodeURIComponent(parts[0]);
          setSelectedVehicleId(vehicleId);
          setInitialTripVehicleId(vehicleId);
          setInitialTripId(decodeURIComponent(parts[1]));
        }
      }catch{}
    };
    Linking.getInitialURL().then(url=>{if(url)applyDeepLink(url);}).catch(()=>{});
    const subscription=Linking.addEventListener('url',event=>applyDeepLink(event.url));
    return()=>subscription.remove();
  },[]);

  const login=async()=>{
    if(!email.trim()||!password)return;
    setBusy(true);setError('');
    try{const next=await apiLogin(email.trim(),password);historyDriverOwnerRef.current=null;historyPanelRef.current=null;await AsyncStorage.setItem(USER_CACHE_KEY,JSON.stringify(next));setUser(next);historyLogoutPendingRef.current=false;setSessionRetry(false);setPassword('');}
    catch(e){setError(e?.message==='INVALID_CREDENTIALS'?'Nieprawidłowy e-mail lub hasło.':String(e?.message||'Logowanie nie powiodło się.'));}
    finally{setBusy(false);}
  };

  const saveToken=async()=>{
    const value=deviceToken.trim();
    if(!value){setError('Wklej token urządzenia otrzymany od administratora.');return;}
    setBusy(true);setError('');
    try{await setLocationDeviceToken(value);setTokenSaved(true);await refreshDiagnostics();setError('');}
    catch(e){setError(String(e?.message||'Nie udało się zapisać tokenu urządzenia.'));}
    finally{setBusy(false);}
  };

  const startTracking=async()=>{
    if(user?.role!=='locator'){setError('Śledzenie można uruchomić wyłącznie na koncie lokalizatora.');return;}
    if(!tokenSaved){setError('Najpierw zapisz token urządzenia.');return;}
    setBusy(true);setError('');
    try{
      const result=await startVehicleLocationTracking({vehicleId:selectedVehicle?.id,registration:selectedVehicle?.registration});
      if(!result.ok){
        if(result.reason==='precise-location-required')setPermissionQuality('coarse');
        const messages={
          'device-token-missing':'Brak tokenu urządzenia.',
          'device-not-assigned':'Telefon nie jest przypisany do pojazdu.',
          'foreground-permission':'Brak zgody na lokalizację.',
          'precise-location-required':'Android udostępnia tylko przybliżoną lokalizację. W ustawieniach 3GF → Uprawnienia → Lokalizacja włącz „Używaj dokładnej lokalizacji”, potem spróbuj ponownie.',
          'background-permission':'Wymagana jest zgoda na lokalizację w tle.',
          'location-services-disabled':'Włącz lokalizację GPS w telefonie.',
          'api-not-configured':'Brak konfiguracji centralnego API.'
        };
        throw new Error(messages[result.reason]||('Nie udało się uruchomić GPS: '+result.reason));
      }
      await refreshAll();
    }catch(e){setError(String(e?.message||'Nie udało się uruchomić śledzenia GPS.'));}
    finally{setBusy(false);}
  };

  const stopTracking=async()=>{
    setBusy(true);setError('');
    try{await stopVehicleLocationTracking();await refreshDiagnostics();}
    catch(e){await refreshDiagnostics();setError(String(e?.message||'Nie udało się zatrzymać GPS.'));}
    finally{setBusy(false);}
  };

  const logout=async()=>{
    if(historyLogoutPendingRef.current)return;
    // Retire export admission before awaiting GPS stop or session logout.
    // A render during that wait must not recreate the old panel context.
    historyLogoutPendingRef.current=true;historyPanelRef.current=null;
    setBusy(true);
    setError('');
    try{
      if(user?.role==='locator'||config.enabled===true)await stopVehicleLocationTracking();
    }catch(e){
      setError('Nie udało się bezpiecznie zatrzymać GPS. Sesja i przypisanie urządzenia pozostają aktywne. Spróbuj ponownie.');
      historyLogoutPendingRef.current=false;
      setBusy(false);
      return;
    }
    try{await apiLogout();}catch{}
    try{await AsyncStorage.removeItem(USER_CACHE_KEY);}catch{}
    setUser(null);setVehicles([]);setSelectedVehicleId('');setConfig({});setDiagnostics({});setBusy(false);
  };

  const pinSetupFieldErrors=getPinFieldErrors(pinMessage,'setup');
  const pinVerifyFieldErrors=getPinFieldErrors(pinMessage,'verify');
  const pinRecoveryFieldErrors=getPinFieldErrors(pinRecoveryMessage,'recovery');
  const pinChangeFieldErrors=getPinFieldErrors(pinChangeMessage,'change');

  if(booting)return <SafeAreaView style={[styles.root,{justifyContent:'center',alignItems:'center'}]}><ActivityIndicator size="large" color="#4b8cff"/><Text style={styles.muted}>Uruchamianie 3gf…</Text></SafeAreaView>;

  if(!user)return <AuthScreen>
    <AuthHeader
      eyebrow="TELEMATYKA POJAZDÓW"
      description="Zaloguj się kontem z systemu Grafik Pracy, aby zobaczyć przypisany pojazd i jego historię."
    />
    <AuthCard title="Logowanie">
      <AuthField
        label="Adres e-mail"
        value={email}
        onChangeText={setEmail}
        placeholder="Adres e-mail"
        autoCapitalize="none"
        keyboardType="email-address"
        textContentType="emailAddress"
      />
      <AuthField
        label="Hasło"
        error={error}
        value={password}
        onChangeText={setPassword}
        placeholder="Hasło"
        secureTextEntry
        textContentType="password"
      />
      <AuthButton busy={busy} disabled={busy} onPress={login}>
        {busy?'LOGOWANIE…':'ZALOGUJ SIĘ'}
      </AuthButton>
      {sessionRetry&&<AuthButton variant="secondary" onPress={()=>setRetrySessionKey(x=>x+1)}>PONÓW POŁĄCZENIE</AuthButton>}
    </AuthCard>
    <AuthCaption>3gf korzysta z tego samego konta co Grafik Pracy. Nie tworzy osobnej bazy użytkowników.</AuthCaption>
  </AuthScreen>;


  if(!pinPreferenceLoaded)return <AuthScreen><ActivityIndicator accessibilityLabel="Wczytywanie ustawień blokady PIN" color="#9fc5ff" size="large" /></AuthScreen>;

  if(!pinUnlocked&&!pinDisabled)return <AuthScreen>
    <AuthHeader
      eyebrow="OCHRONA APLIKACJI"
      description="Lokalizacja może działać w tle. Dostęp do panelu 3gf wymaga PIN-u administratora."
    >
      <AuthMessage tone="info">
        {config.enabled===true?'GPS działa w tle':'Usługa GPS nie jest obecnie potwierdzona jako aktywna'}
      </AuthMessage>
    </AuthHeader>
    <AuthCard title={pinStatusLoading?'Sprawdzanie zabezpieczeń…':!pinConfigured?'Konfiguracja PIN administratora':'Wymagany PIN administratora'}>
      {pinStatusLoading ? <ActivityIndicator accessibilityLabel="Sprawdzanie zabezpieczeń" color="#9fc5ff" size="small" /> : !pinConfigured ? <>
        {user.role==='admin' ? <>
          <Text style={styles.text}>Ustaw wspólny, czterocyfrowy PIN. Będzie wymagany na urządzeniach korzystających z 3gf.</Text>
          <AuthField label="Nowy PIN" error={pinSetupFieldErrors.pin} value={pinValue} onChangeText={v=>setPinValue(v.replace(/\D/g,'').slice(0,4))} placeholder="Nowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
          <AuthField label="Powtórz PIN" error={pinSetupFieldErrors.confirmation} value={pinConfirm} onChangeText={setPinConfirm} placeholder="Powtórz PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
          <AuthButton busy={pinBusy} disabled={pinBusy} onPress={saveAdminPin}>{pinBusy?'ZAPISYWANIE…':'USTAW PIN ADMINISTRATORA'}</AuthButton>
        </> : <Text style={styles.text}>PIN nie został jeszcze ustawiony. Zaloguj się na konto administratora na urządzeniu administracyjnym, ustaw PIN i spróbuj ponownie.</Text>}
      </> : <>
        <Text style={styles.text}>Wpisz PIN, aby otworzyć panel 3gf. Usługa lokalizacji może nadal pracować w tle.</Text>
        <AuthField label="4-cyfrowy PIN" error={pinVerifyFieldErrors.pin} value={pinValue} onChangeText={v=>setPinValue(v.replace(/\D/g,'').slice(0,4))} placeholder="4-cyfrowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
        <AuthButton busy={pinBusy} disabled={pinBusy} onPress={unlockWithPin}>{pinBusy?'SPRAWDZANIE…':'ODBLOKUJ 3gf'}</AuthButton>
        {user.role==='admin'&&<View style={{marginTop:18,paddingTop:14,borderTopWidth:1,borderTopColor:'#34445c'}}>
          <Text style={styles.title}>Nie pamiętasz PIN-u?</Text>
          <Text style={styles.muted}>Możesz ustawić nowy PIN po potwierdzeniu hasłem do konta administratora.</Text>
          <AuthField label="Hasło administratora" error={pinRecoveryFieldErrors.password} value={pinRecoveryPassword} onChangeText={setPinRecoveryPassword} placeholder="Hasło administratora" secureTextEntry autoCapitalize="none"/>
          <AuthField label="Nowy 4-cyfrowy PIN" error={pinRecoveryFieldErrors.pin} value={pinRecoveryValue} onChangeText={v=>{setPinRecoveryValue(v.replace(/[^0-9]/g,'').slice(0,4));setPinRecoveryMessage('');}} placeholder="Nowy 4-cyfrowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
          <AuthField label="Powtórz nowy PIN" error={pinRecoveryFieldErrors.confirmation} value={pinRecoveryConfirm} onChangeText={v=>{setPinRecoveryConfirm(v.replace(/[^0-9]/g,'').slice(0,4));setPinRecoveryMessage('');}} placeholder="Powtórz nowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
          <AuthButton variant="secondary" busy={pinRecoveryBusy} disabled={pinRecoveryBusy} onPress={recoverAdminPin}>{pinRecoveryBusy?'WERYFIKACJA I RESET…':'POTWIERDŹ HASŁEM I ZRESETUJ PIN'}</AuthButton>
          {!!pinRecoveryMessage&&!Object.values(pinRecoveryFieldErrors).includes(pinRecoveryMessage)&&<AuthMessage tone={pinRecoveryMessage.startsWith('PIN został zresetowany')?'success':'error'}>{pinRecoveryMessage}</AuthMessage>}
        </View>}
      </>}
      {!!pinMessage&&!Object.values(pinSetupFieldErrors).includes(pinMessage)&&!Object.values(pinVerifyFieldErrors).includes(pinMessage)&&<AuthMessage tone={pinMessage==='Administrator musi najpierw ustawić wspólny PIN 3gf.'?'info':'error'}>{pinMessage}</AuthMessage>}
      <AuthButton variant="secondary" disabled={pinStatusLoading} onPress={refreshPinStatus}>ODŚWIEŻ STATUS PIN-U</AuthButton>
    </AuthCard>
    <AuthCaption>Blokada dotyczy interfejsu 3gf. Nie zatrzymuje usługi GPS przy przejściu do innych aplikacji.</AuthCaption>
  </AuthScreen>;

  return <SafeAreaView style={styles.root}><ScrollView contentContainerStyle={styles.page}>
    <View style={styles.header}>
      <View style={styles.row}><View style={{flex:1}}><Text style={styles.brand}>3gf</Text><Text style={styles.subtitle}>TELEMATYKA POJAZDÓW</Text></View><TouchableOpacity style={[styles.button,styles.secondary,{marginTop:0}]} onPress={logout} disabled={busy}><Text style={styles.buttonText}>WYLOGUJ</Text></TouchableOpacity></View>
      <Text style={styles.muted}>{user.displayName||user.email} · {user.role}</Text>
    </View>
    {!!error&&<Text style={styles.error}>{error}</Text>}

    {sessionRetry&&<View style={styles.card}><Text style={styles.warning}>TRYB OGRANICZONY · BRAK POŁĄCZENIA</Text><Text style={styles.muted}>Zapisany profil pozostaje dostępny. Po odzyskaniu internetu pobierz aktualną lokalizację i historię.</Text><TouchableOpacity style={[styles.button,styles.secondary]} onPress={()=>setRetrySessionKey(x=>x+1)}><Text style={styles.buttonText}>PONÓW POŁĄCZENIE</Text></TouchableOpacity></View>}

    {tab==='updates' ? <View style={styles.card}>
      <Text style={styles.title}>CENTRUM AKTUALIZACJI 3gf</Text>
      <Text style={styles.text}>Zainstalowana wersja: 3gf v{APP_VERSION}</Text>
      <Text style={styles.muted}>Sprawdź nowe wydanie, przeczytaj listę zmian i zainstaluj aktualizację bez odinstalowywania aplikacji.</Text>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:updateCheckBusy,busy:updateCheckBusy}} style={styles.button} disabled={updateCheckBusy} onPress={checkForUpdates}><Text style={styles.buttonText}>{updateCheckBusy?'SPRAWDZANIE…':'🔄 SPRAWDŹ AKTUALIZACJE'}</Text></TouchableOpacity>
      {!!updateMessage&&<Text accessibilityLiveRegion="polite" style={styles.muted}>{updateMessage}</Text>}
      {appUpdate&&<>
        <View style={[styles.card,{marginTop:12,marginBottom:0,borderColor:'#4b8cff'}]}>
          <Text style={styles.title}>DOSTĘPNA WERSJA v{appUpdate.version}</Text>
          {!!appUpdate.notes&&<Text style={styles.text}>{appUpdate.notes}</Text>}
          <TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:updateDownloadBusy||updateDownloaded,busy:updateDownloadBusy}} style={styles.button} disabled={updateDownloadBusy||updateDownloaded} onPress={downloadUpdate}><Text style={styles.buttonText}>{updateDownloadBusy?'POBIERANIE…':updateDownloaded?'APK POBRANY':'⬇️ POBIERZ AKTUALIZACJĘ'}</Text></TouchableOpacity>
          {updateDownloaded&&<TouchableOpacity style={[styles.button,styles.secondary]} onPress={installUpdate}><Text style={styles.buttonText}>ZAINSTALUJ AKTUALIZACJĘ</Text></TouchableOpacity>}
          {!!updateInstallStatus&&<Text style={styles.muted}>{updateInstallStatus}</Text>}
        </View>
      </>}
    </View> : <>
    {user.role==='admin'&&<AuthCard title="Bezpieczeństwo 3gf">
      <Text style={styles.text}>Zmień wspólny PIN administratora. Nowy kod będzie obowiązywał na wszystkich urządzeniach po ponownym odblokowaniu aplikacji.</Text>
      <AuthField label="Nowy 4-cyfrowy PIN" error={pinChangeFieldErrors.pin} value={pinChangeValue} onChangeText={v=>{setPinChangeValue(v.replace(/\D/g,'').slice(0,4));setPinChangeMessage('');}} placeholder="Nowy 4-cyfrowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
      <AuthField label="Powtórz nowy PIN" error={pinChangeFieldErrors.confirmation} value={pinChangeConfirm} onChangeText={v=>{setPinChangeConfirm(v.replace(/\D/g,'').slice(0,4));setPinChangeMessage('');}} placeholder="Powtórz nowy PIN" keyboardType="number-pad" secureTextEntry maxLength={4}/>
      <AuthButton busy={pinChangeBusy} disabled={pinChangeBusy} onPress={saveChangedAdminPin}>{pinChangeBusy?'ZAPISYWANIE…':'ZMIEŃ PIN ADMINISTRATORA'}</AuthButton>
      {!!pinChangeMessage&&!Object.values(pinChangeFieldErrors).includes(pinChangeMessage)&&<AuthMessage tone={pinChangeMessage.startsWith('PIN administratora został')?'success':'error'}>{pinChangeMessage}</AuthMessage>}
    </AuthCard>}

    <View style={styles.card}>
      <Text style={styles.title}>Blokada PIN aplikacji</Text>
      <Text style={styles.text}>{pinDisabled?'Blokada PIN jest wyłączona na tym urządzeniu.':'Blokada PIN jest aktywna na tym urządzeniu.'}</Text>
      <TouchableOpacity style={[styles.button,pinDisabled?styles.secondary:styles.danger]} onPress={async()=>{
        try{
          if(pinDisabled){
            await AsyncStorage.removeItem(PIN_DISABLED_KEY);
            setPinDisabled(false);setPinUnlocked(false);setPinValue('');
          }else{
            await AsyncStorage.setItem(PIN_DISABLED_KEY,'true');
            setPinDisabled(true);setPinUnlocked(true);
          }
        }catch(e){Alert.alert('Blokada PIN',String(e?.message||'Nie udało się zmienić ustawienia.'));}
      }}>
        <Text style={styles.buttonText}>{pinDisabled?'WŁĄCZ BLOKADĘ PIN':'WYŁĄCZ BLOKADĘ PIN NA TYM URZĄDZENIU'}</Text>
      </TouchableOpacity>
      <Text style={styles.muted}>Ustawienie dotyczy tylko tego telefonu. Wspólny PIN administratora pozostaje aktywny na pozostałych urządzeniach.</Text>
    </View>

    {user.role==='locator'&&<View style={styles.card}>
      <Text style={styles.title}>Urządzenie GPS</Text>
      <Text style={styles.text}>Wklej token urządzenia przypisany przez administratora do tego telefonu i pojazdu. Token urządzenia jest oddzielny od hasła konta.</Text>
      <TextInput value={deviceToken} onChangeText={v=>{setDeviceToken(v);setTokenSaved(false);}} placeholder="Token urządzenia" placeholderTextColor="#738197" secureTextEntry style={styles.input} autoCapitalize="none"/>
      <TouchableOpacity style={[styles.button,styles.secondary]} disabled={busy} onPress={saveToken}><Text style={styles.buttonText}>{tokenSaved?'TOKEN ZAPISANY':'ZAPISZ TOKEN URZĄDZENIA'}</Text></TouchableOpacity>
      <View style={styles.row}>
        <TouchableOpacity style={[styles.button,{flex:1}]} disabled={busy||config.enabled===true} onPress={startTracking}><Text style={styles.buttonText}>{busy?'…':'URUCHOM GPS'}</Text></TouchableOpacity>
        <TouchableOpacity style={[styles.button,styles.danger,{flex:1}]} disabled={busy||(config.enabled!==true&&!config.stopUnconfirmed&&!config.consentUnconfirmed)} onPress={stopTracking}><Text style={styles.buttonText}>ZATRZYMAJ</Text></TouchableOpacity>
      </View>
      <Text style={[styles.muted,config.enabled===true?styles.good:styles.warning]}>{config.stopUnconfirmed?'STOP_NOT_PERSISTED — ponów STOP':config.consentUnconfirmed?'Śledzenie wyłączone. Po pełnym restarcie lub utracie potwierdzenia naciśnij START.':config.enabled===true?'Śledzenie włączone':'Śledzenie wyłączone'}</Text>
      {Platform.OS==='android'&&permissionQuality==='coarse'&&<View>
        <Text accessibilityRole="alert" style={styles.warning}>Tylko przybliżona lokalizacja. Historia tras może być niepełna. W ustawieniach 3GF → Uprawnienia → Lokalizacja włącz „Używaj dokładnej lokalizacji”.</Text>
        <TouchableOpacity accessibilityRole="button" style={[styles.button,styles.secondary]} onPress={()=>Linking.openSettings().catch(()=>setError('Otwórz ustawienia 3GF ręcznie.'))}><Text style={styles.buttonText}>USTAWIENIA APLIKACJI</Text></TouchableOpacity>
      </View>}
    </View>}

    <View style={styles.card}>
      <View style={[styles.row,{flexWrap:'wrap'}]}><Text style={[styles.title,{marginBottom:0,flexGrow:1,flexShrink:1}]}>Lokalizacja na żywo</Text><TouchableOpacity accessibilityRole="button" accessibilityState={{disabled:loading,busy:loading}} onPress={refreshAll} disabled={loading} style={{minHeight:44,justifyContent:'center',paddingHorizontal:8,opacity:loading?0.65:1}}><Text style={{color:'#75a8ff',fontWeight:'800'}}>{vehicleRefreshLabel}</Text></TouchableOpacity></View>
      {vehicleReadStatus!=='ready'&&<Text accessibilityLiveRegion="polite" style={[styles.muted,{marginTop:8},vehicleReadStatus==='error'&&styles.warning]}>{vehicleReadMessage}</Text>}
      {vehicles.length>0&&<View style={{flexDirection:'row',flexWrap:'wrap',marginTop:10}}>{vehicles.map(v=><TouchableOpacity key={v.id} accessibilityRole="button" accessibilityState={{selected:String(selectedVehicle?.id)===String(v.id)}} onPress={()=>setSelectedVehicleId(String(v.id))} style={[styles.pill,{minHeight:44,maxWidth:'100%',justifyContent:'center'},String(selectedVehicle?.id)===String(v.id)&&styles.selected]}><Text style={styles.buttonText}>{v.registration||v.name||v.id}</Text></TouchableOpacity>)}</View>}
      {selectedVehicle?<><Text style={styles.text}>{selectedVehicle.registration||selectedVehicle.name||'Pojazd'} · {selectedVehicle.speed==null?'brak prędkości':Math.round(Number(selectedVehicle.speed)*3.6)+' km/h'}</Text>
        <Text style={styles.muted}>{hasPosition?latitude.toFixed(5)+', '+longitude.toFixed(5):'Brak odebranej pozycji GPS'}{' · '+ageLabel}</Text>
        <View style={styles.map}>{Platform.OS==='web'?<WebLiveVehicleMap key={'web-vehicle-map-'+String(selectedVehicle.id)} html={MAP_HTML} latitude={selectedVehicle.latitude} longitude={selectedVehicle.longitude}/>:<WebView key={'vehicle-map-'+String(selectedVehicle.id)} ref={mapRef} originWhitelist={['*']} source={{html:MAP_HTML}} javaScriptEnabled domStorageEnabled onLoadEnd={()=>setMapReady(true)} onError={()=>setMapReady(false)} style={{flex:1,width:'100%',alignSelf:'stretch',backgroundColor:'#0d131d'}}/>}</View>
      </>:null}
    </View>

    <View style={styles.card}>
      <TouchableOpacity accessibilityRole="button" accessibilityState={{expanded:warehousesExpanded}} onPress={()=>setWarehousesExpanded(value=>!value)} style={styles.row}>
        <Text style={[styles.title,{marginBottom:0,flex:1}]}>Magazyny i strefy GPS</Text>
        <Text style={{color:'#80aaff',fontWeight:'900'}}>{warehousesExpanded?'ZWIŃ ▲':'POKAŻ ▼'}</Text>
      </TouchableOpacity>
      {warehousesExpanded ? getWarehouseLocations({}).map((warehouse,index)=><View key={warehouse.name+'-'+index} style={{flexDirection:'row',alignItems:'center',paddingVertical:8,borderBottomWidth:index===getWarehouseLocations({}).length-1?0:1,borderBottomColor:'#293446'}}><View style={{width:9,height:9,borderRadius:5,backgroundColor:'#f59e0b',marginRight:9}}/><View style={{flex:1}}><Text style={styles.text}>{warehouse.name}</Text><Text style={styles.muted}>{warehouse.latitude.toFixed(5)}, {warehouse.longitude.toFixed(5)} · promień {warehouse.radius} m</Text></View><TouchableOpacity onPress={()=>Linking.openURL(warehouse.mapUrl)}><Text style={{color:'#80aaff',fontWeight:'800'}}>MAPA</Text></TouchableOpacity></View>) : null}
    </View>

    <View style={styles.card}>
      <Text style={styles.title}>Diagnostyka GPS</Text>
      {user.role==='locator'&&Platform.OS==='android'&&<Text style={styles.text}>Uprawnienie do lokalizacji: {permissionQuality==='fine'?'dokładna':permissionQuality==='coarse'?'przybliżona':permissionQuality==='denied'?'odmowa':'nie ustalono'} (nie jest to pomiar jakości sygnału).</Text>}
      {user.role==='locator'&&Platform.OS!=='web'&&<View>
        {gpsHealth?.readAtMs&&<Text style={styles.muted}>Stan lokalny z odczytu: {new Date(gpsHealth.readAtMs).toLocaleString('pl-PL')}</Text>}
        <Text style={styles.text}>Zadanie GPS zarejestrowane w systemie: {taskRegistration===true?'tak':taskRegistration===false?'nie':'nie ustalono'} (nie potwierdza pomiarów).</Text>
        <Text style={styles.text}>Ostatnie wywołanie zadania w tle: {healthAge(gpsHealth?.ages?.callback,config.enabled===true)}</Text>
        <Text style={styles.text}>Najnowszy rzeczywisty czas obserwacji w tle: {healthAge(gpsHealth?.ages?.observation,config.enabled===true)}</Text>
        <Text style={styles.text}>Ostatni trwały zapis nowych punktów do kolejki: {healthAge(gpsHealth?.ages?.queueCommit,config.enabled===true)}</Text>
        <Text style={styles.text}>Ostatnie jednoznaczne potwierdzenie punktu przez serwer: {healthAge(gpsHealth?.ages?.serverAck,config.enabled===true)}</Text>
        <Text style={styles.text}>Ostatnie zdarzenie lokalne: {healthCategoryLabels[gpsHealth?.lastCategory]||'brak danych'}</Text>
        {gpsHealth?.availability!=='ready'&&<Text style={styles.muted}>{gpsHealth?.pending?'Zapis diagnostyki oczekuje; bieżące potwierdzenia nieznane.':gpsHealth?.unknownReason==='oversized'||gpsHealth?.unknownReason==='backlog'?'Pominięto nadmiar danych diagnostycznych; bieżące potwierdzenia nieznane.':'Bieżące potwierdzenia nieznane.'}</Text>}
        {gpsHealth?.callbackOmission&&<Text style={styles.muted}>Pominięto paczkę w lokalnej diagnostyce; czas obserwacji w tle nieznany do kolejnego potwierdzonego odczytu. Wysyłka punktów ma osobny status.</Text>}
        {gpsHealth?.availability!=='ready'&&gpsHealth?.historical&&<Text style={styles.muted}>Ostatni utrwalony stan historyczny: {new Date(gpsHealth.historical.lastPersistedAtMs).toLocaleString('pl-PL')} · {healthCategoryLabels[gpsHealth.historical.lastCategory]||'brak danych'} (nie potwierdza bieżącego działania GPS).</Text>}
        <Text style={styles.muted}>Dane lokalne nadajnika, nie całej floty. {config.enabled===true?'Dłuższy odstęp nie dowodzi utraty GPS.':'Śledzenie wyłączone; powyżej jedynie wcześniejsze informacje.'} Jednorazowe odczyty nie odświeżają czasu obserwacji w tle.</Text>
      </View>}
      <Text style={styles.text}>Ostatnie dostarczenie niepustej paczki (starszy wskaźnik): {diagnostics.lastTaskAt?new Date(diagnostics.lastTaskAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ostatnie wywołanie zadania GPS: {diagnostics.lastTaskInvocationAt?new Date(diagnostics.lastTaskInvocationAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Liczba pomiarów w ostatniej paczce: {Number(diagnostics.lastTaskBatchSize)||0}</Text>
      <Text style={styles.text}>Ostatnie ręczne pobranie GPS: {diagnostics.lastFreshFixRequestAt?new Date(diagnostics.lastFreshFixRequestAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ostatnie udane ręczne pobranie: {diagnostics.lastFreshFixSuccessAt?new Date(diagnostics.lastFreshFixSuccessAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ostatnia wysyłka (starszy wskaźnik): {diagnostics.lastLiveUploadAt?new Date(diagnostics.lastLiveUploadAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ostatnie rozliczenie elementu kolejki: {diagnostics.lastQueueUploadAt?new Date(diagnostics.lastQueueUploadAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Kolejka offline (diagnostyka): {queueCountLabel(diagnostics)}</Text>
      <Text style={styles.text}>Ostatnia próba opróżnienia kolejki: {diagnostics.lastQueueFlushAttemptAt?new Date(diagnostics.lastQueueFlushAttemptAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ostatnie udane opróżnienie kolejki: {diagnostics.lastSuccessfulQueueFlushAt?new Date(diagnostics.lastSuccessfulQueueFlushAt).toLocaleString('pl-PL'):'brak danych'}</Text>
      <Text style={styles.text}>Ponowienia wysyłki kolejki: {Number(diagnostics.pendingGpsQueueRetries)||0} • Odrzucone: {(Number(diagnostics.pendingGpsQueueExpired)||0)+(Number(diagnostics.pendingGpsQueueDropped)||0)+(Number(diagnostics.pendingGpsQueueAssignmentDiscarded)||0)}</Text>
      {!!diagnostics.lastQueueUploadError&&<Text style={styles.error}>Błąd kolejki GPS: {diagnostics.lastQueueUploadError}</Text>}
      <Text style={styles.text}>Automatyczne wznowienia usługi: {Number(diagnostics.recoveryCount)||0}</Text>
      <Text style={styles.text}>Ostatni powód wznowienia: {diagnostics.lastRecoveryReason||'brak'}</Text>
      {!!diagnostics.lastFreshFixError&&<Text style={styles.error}>Błąd pobierania GPS: {diagnostics.lastFreshFixError}</Text>}
      {!!diagnostics.lastUploadError&&<Text style={styles.error}>Ostatni błąd wysyłki: {diagnostics.lastUploadError}</Text>}
      {!!diagnostics.lastTaskError&&<Text style={styles.error}>Ostatni błąd GPS: {diagnostics.lastTaskError}</Text>}
      <Text style={styles.muted}>GPS działa jako usługa pierwszoplanowa. W Xiaomi ustaw dla 3GF: Autostart włączony, oszczędzanie baterii „Bez ograniczeń” i dozwoloną aktywność w tle. Ręczne wymuszenie zatrzymania nadal zatrzymuje aplikację.</Text>
    </View>

    {!historyLogoutPendingRef.current&&!historyPinBlockedRef.current&&selectedVehicle?.id?<TripHistoryPanel key={'trip-history-'+String(selectedVehicle.id)+'-'+(historyPanelContext?.generation??'unconfirmed')} vehicleId={String(selectedVehicle.id)} vehicleRegistration={String(selectedVehicle.registration||selectedVehicle.name||'')} initialTripId={initialTripVehicleId===String(selectedVehicle.id)?initialTripId:''} isAdmin={user.role==='admin'} driverSelection={historyDriverSelection} isDriverSelectionCurrent={isHistoryPanelCurrent}/>:null}
    {!!error&&<Text style={styles.error}>{error}</Text>}
    </>}
  </ScrollView>
  <View style={{flexDirection:'row',backgroundColor:'#151c27',borderTopWidth:1,borderColor:'#293446',paddingHorizontal:10,paddingTop:7,paddingBottom:Platform.OS==='android'?36:6}}>
    <TouchableOpacity accessibilityRole="tab" accessibilityState={{selected:tab==='live'}} onPress={()=>setTab('live')} style={{flex:1,alignItems:'center',paddingVertical:8,borderRadius:10,backgroundColor:tab==='live'?'#293f63':'transparent'}}><Text style={{color:'#fff',fontWeight:'900',fontSize:12}}>📍 GPS</Text></TouchableOpacity>
    <TouchableOpacity accessibilityRole="tab" accessibilityState={{selected:tab==='updates'}} onPress={()=>{historyPanelRef.current=null;setTab('updates');}} style={{flex:1,alignItems:'center',paddingVertical:8,borderRadius:10,backgroundColor:tab==='updates'?'#293f63':'transparent'}}><Text style={{color:'#fff',fontWeight:'900',fontSize:12}}>⬇️ Aktualizacje</Text></TouchableOpacity>
  </View>
  </SafeAreaView>;
}
