import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  SafeAreaView,
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Alert,
  TextInput,
  Modal,
  ImageBackground,
  Share,
  Platform,
  Dimensions,
  Linking,
  AppState,
  Vibration
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import appConfig from './app.json';
import * as Sharing from 'expo-sharing';
import * as Print from 'expo-print';
import * as Notifications from 'expo-notifications';
import * as Clipboard from 'expo-clipboard';
import {captureRef} from 'react-native-view-shot';
import * as Location from 'expo-location';
import LiveLocationDashboard from './LiveLocationDashboard';
import {WAREHOUSE_MAP_LINKS} from './warehouseLocations';
import {getVehicleLocationConfig, saveVehicleLocationAssignment, startVehicleLocationTracking, stopVehicleLocationTracking, ensureVehicleLocationTracking, forceRestartVehicleLocationTracking, normalizeVehicleId, getLocationDeviceToken, setLocationDeviceToken, getLocationDiagnostics, LOCATION_CONFIG_KEY} from './LocationService';
import {CENTRAL_API_ENABLED, db} from './firebaseConfig';
import {apiLogin,apiLogout,apiMe,api,collection,doc,setDoc,getDoc,onSnapshot,serverTimestamp,addDoc,query,where,updateDoc,deleteField,orderBy,limit,runTransaction} from './apiClient';
import NowDashboard from './NowDashboard';
import AdminUsersPanel from './AdminUsersPanel';
import {canAssignPersonToDay, isValidScheduleConditions, isValidScheduleWeekMap, isValidWeekIdMap, maxAdditionalAssignments} from './scheduleEngine';

const KEY = 'grafik-pracy-v5';
const LEGACY_KEY = 'grafik-pracy-v4';
const REPORT_PREFS_KEY = 'grafik-pracy-reports-v1';
const REPORT_NOTIFICATION_IDS_KEY = 'grafik-pracy-report-notification-ids-v1';
const REPORT_LAST_HANDLED_NOTIFICATION_KEY = 'grafik-pracy-report-last-handled-notification-v1';
const REPORT_NOTIFICATION_CHANNEL_ID = 'work-report-alarm';
const REMEMBER_LOGIN_KEY = 'grafik-pracy-remember-login-v1';
const CHAT_LOCAL_KEY = 'grafik-pracy-chat-v1';
const APP_VERSION = appConfig.expo.version;
const APP_UPDATE_CHECK_KEY = '3gf-app-update-check-v2';
const APP_UPDATE_CHECK_INTERVAL = 60 * 60 * 1000;

function isNewerAppVersion(remote, current) {
  const parse = value => String(value || '').replace(/^v/i, '').split('.').map(part => Number.parseInt(part, 10) || 0);
  const a = parse(remote), b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const av = a[i] || 0, bv = b[i] || 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}

function AppUpdateBanner({update, onDismiss}) {
  if (!update) return null;
  return (
    <View style={{marginHorizontal:12,marginTop:8,marginBottom:8,padding:12,borderRadius:12,backgroundColor:'#24364b',borderWidth:1,borderColor:'#4f8cff'}}>
      <Text style={{color:'#fff',fontWeight:'800',fontSize:14}}>Dostępna aktualizacja v{update.version}</Text>
      <Text style={{color:'#d5e2f2',fontSize:12,marginTop:4}}>Pobierz APK. Po pobraniu otwórz plik i zatwierdź instalację w Androidzie.</Text>
      <View style={{flexDirection:'row',alignItems:'center',marginTop:10}}>
        <TouchableOpacity accessibilityRole="button" style={{backgroundColor:'#4f8cff',paddingVertical:9,paddingHorizontal:14,borderRadius:8,marginRight:8}} onPress={() => Linking.openURL(update.url).catch(() => Alert.alert('Aktualizacja','Nie udało się otworzyć pobierania APK.'))}>
          <Text style={{color:'#fff',fontWeight:'800'}}>POBIERZ APK</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" style={{padding:9}} onPress={onDismiss}>
          <Text style={{color:'#cbd5e1',fontWeight:'700'}}>Później</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}
const REPORT_HISTORY_KEY = 'grafik-pracy-whatsapp-reports-v1';

const PEOPLE = {
  P: {name: 'Paweł', color: '#4f8cff'},
  M: {name: 'Mateusz', color: '#8f6cff'},
  L: {name: 'Łukasz', color: '#35c98a'}
};
const COLOR_PALETTE = [
  '#ef4444','#f97316','#f59e0b','#eab308','#84cc16','#22c55e','#10b981','#14b8a6',
  '#06b6d4','#0ea5e9','#3b82f6','#6366f1','#8b5cf6','#a855f7','#d946ef','#ec4899',
  '#f43f5e','#fb7185','#a16207','#65a30d','#15803d','#0f766e','#0369a1','#1d4ed8',
  '#4338ca','#7e22ce','#be185d','#78716c','#64748b','#334155'
];
const PERSON_KEYS = Object.keys(PEOPLE);
const WAREHOUSES = ['PNT B','PNT C','UNICO','SP3','DC2','DC1','DC3','ECE','PNT A','GLP B','GLP C'];
const DAYS = ['Poniedziałek','Wtorek','Środa','Czwartek','Piątek','Sobota','Niedziela'];
const RATES = {10: 300, 12: 360};
const DEFAULT_TIMES = {
  10: {s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},
  12: {s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}
};

const monday = d => {
  const x = new Date(d);
  const n = x.getDay();
  x.setDate(x.getDate() + (n === 0 ? -6 : 1 - n));
  x.setHours(0,0,0,0);
  return x;
};
const addDays = (d,n) => {
  const x = new Date(d);
  x.setDate(x.getDate()+n);
  return x;
};
const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
const shortDate = d => `${String(d.getDate()).padStart(2,'0')}.${String(d.getMonth()+1).padStart(2,'0')}`;
const fullDate = d => `${shortDate(d)}.${d.getFullYear()}`;

function emptyWeek(warehouse='PNT B') {
  return DAYS.map((_,i) => ({
    dayIndex:i,
    warehouse,
    shifts:[
      {id:`${i}-1`,shift:1,person:null,warehouse,locked:false,manual:false},
      {id:`${i}-2`,shift:2,person:null,warehouse,locked:false,manual:false}
    ]
  }));
}

function generateWeek(rotation='P', warehouse='PNT B') {
  const first = rotation === 'P' ? 'P' : 'M';
  const second = first === 'P' ? 'M' : 'P';
  const w = emptyWeek(warehouse);

  const pairs = [
    [0, first, second],
    [1, second, first],
    [2, first, second],
    [3, second, first],
    [4, first, second],
    [5, second, first]
  ];

  pairs.forEach(([day,a,b]) => {
    w[day].shifts[0].person = a;
    w[day].shifts[1].person = b;
  });

  return w;
}

function ChatComposer({busy,onSend}) {
  const [text,setText]=useState('');
  const submit=async()=>{
    const body=text.trim();
    if(!body || busy) return;
    const ok=await onSend(body);
    if(ok) setText('');
  };
  return <View style={S.chatComposer}>
    <TextInput value={text} onChangeText={setText} multiline maxLength={500} placeholder="Napisz wiadomość…" placeholderTextColor="#777" style={S.chatInput}/>
    <TouchableOpacity disabled={busy || !text.trim()} style={[S.generate,S.chatSend]} onPress={submit}><Text style={S.btnText}>{busy?'…':'WYŚLIJ'}</Text></TouchableOpacity>
  </View>;
}

function normalizeWeek(w, warehouse='PNT B') {
  const source = Array.isArray(w) ? w : [];
  return DAYS.map((_, dayIndex) => {
    const day = source[dayIndex] && typeof source[dayIndex] === 'object'
      ? source[dayIndex]
      : {};
    const sourceShifts = Array.isArray(day.shifts) ? day.shifts : [];
    const fallback = emptyWeek(warehouse)[dayIndex];
    return {
      ...fallback,
      ...day,
      dayIndex,
      warehouse: day.warehouse || warehouse,
      shifts: [0,1].map(shiftIndex => {
        const shift = sourceShifts[shiftIndex] && typeof sourceShifts[shiftIndex] === 'object'
          ? sourceShifts[shiftIndex]
          : fallback.shifts[shiftIndex];
        return {
          ...fallback.shifts[shiftIndex],
          ...shift,
          id: shift.id || fallback.shifts[shiftIndex].id,
          shift: shift.shift || shiftIndex + 1,
          warehouse: shift.warehouse || day.warehouse || warehouse
        };
      })
    };
  });
}

function cloneWeek(w) {
  return normalizeWeek(w).map(d => ({
    ...d,
    shifts: (Array.isArray(d?.shifts) ? d.shifts : []).map(s => ({...s}))
  }));
}

function normalizeWeeksMap(value) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = {};
  Object.entries(source).forEach(([key, week]) => {
    result[key] = normalizeWeek(week);
  });
  return result;
}

function shiftTime(times, slot) {
  return slot === 1
    ? `${times.s1}–${times.e1}`
    : `${times.s2}–${times.e2}`;
}

function hexToRgb(hex) {
  const h = hex.replace('#','');
  const n = parseInt(h,16);
  return {r:(n>>16)&255,g:(n>>8)&255,b:n&255};
}

function contrastText(hex) {
  const {r,g,b} = hexToRgb(hex);
  const lum = (0.299*r + 0.587*g + 0.114*b) / 255;
  return lum > 0.62 ? '#11151c' : '#ffffff';
}

export default function App() {
  const [ready,setReady] = useState(false);
  const [tab,setTab] = useState('grafik');
  const [appUpdate,setAppUpdate] = useState(null);
  const [updateCheckBusy,setUpdateCheckBusy] = useState(false);
  const [updateCheckMessage,setUpdateCheckMessage] = useState('');
  const checkForAppUpdateNow = async () => {
    if (Platform.OS !== 'android') return;
    setUpdateCheckBusy(true);
    setUpdateCheckMessage('');
    try {
      const response = await fetch('https://api.github.com/repos/gry17051997-commits/3gf/releases/latest', {
        headers:{Accept:'application/vnd.github+json'}
      });
      if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
      const release = await response.json();
      const version = String(release.tag_name || '').replace(/^v/i, '');
      const apk = (release.assets || []).find(asset => /\.apk$/i.test(asset.name || ''));
      if (!version || !apk?.browser_download_url) throw new Error('Najnowsze wydanie nie zawiera pliku APK.');
      await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY, String(Date.now()));
      if (isNewerAppVersion(version, APP_VERSION)) {
        setAppUpdate({version,url:apk.browser_download_url});
        setUpdateCheckMessage('Znaleziono aktualizację v' + version + '.');
      } else {
        setAppUpdate(null);
        setUpdateCheckMessage('Masz najnowszą wersję aplikacji (' + APP_VERSION + ').');
      }
    } catch (error) {
      setUpdateCheckMessage('Nie udało się sprawdzić aktualizacji: ' + String(error?.message || error));
    } finally {
      setUpdateCheckBusy(false);
    }
  };

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    let cancelled = false;
    const checkForAppUpdate = async (force = false) => {
      try {
        const lastCheck = Number(await AsyncStorage.getItem(APP_UPDATE_CHECK_KEY) || 0);
        if (!force && lastCheck && Date.now() - lastCheck < APP_UPDATE_CHECK_INTERVAL) return;
        const response = await fetch('https://api.github.com/repos/gry17051997-commits/3gf/releases/latest', {
          headers:{Accept:'application/vnd.github+json'}
        });
        if (!response.ok) return;
        const release = await response.json();
        const version = String(release.tag_name || '').replace(/^v/i, '');
        const apk = (release.assets || []).find(asset => /\.apk$/i.test(asset.name || ''));
        if (!version || !apk?.browser_download_url) return;
        await AsyncStorage.setItem(APP_UPDATE_CHECK_KEY, String(Date.now()));
        if (!cancelled && isNewerAppVersion(version, APP_VERSION)) setAppUpdate({version,url:apk.browser_download_url});
      } catch (error) {
        // Brak internetu lub chwilowa niedostępność GitHub nie blokuje aplikacji.
      }
    };
    checkForAppUpdate();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') checkForAppUpdate(true);
    });
    return () => {
      cancelled = true;
      subscription?.remove?.();
    };
  }, []);
  const [hours,setHours] = useState(10);
  const [rotation,setRotation] = useState('P');
  const [warehouse,setWarehouse] = useState('PNT B');
  const [weekStart,setWeekStart] = useState(monday(new Date()));
  const [weekConfigs,setWeekConfigs] = useState({});
  const [autoGenerateWeeks,setAutoGenerateWeeks] = useState(false);
  const [allow24h,setAllow24h] = useState(false);
  const [weekSetup,setWeekSetup] = useState(null);
  const [dismissedWeekSetupKey,setDismissedWeekSetupKey] = useState('');
  const [weekSetupHours,setWeekSetupHours] = useState(10);
  const [weekSetupRotation,setWeekSetupRotation] = useState('P');
  const [weekSetupWarehouse,setWeekSetupWarehouse] = useState('PNT B');
  const [weeks,setWeeks] = useState({});
  const [times,setTimes] = useState(DEFAULT_TIMES[10]);
  const [edit,setEdit] = useState(null);
  const [help,setHelp] = useState(false);
  const [pinModal,setPinModal] = useState(false);
  const [pin,setPin] = useState('');
  const [pinEntry,setPinEntry] = useState('');
  const [pinEnabled,setPinEnabled] = useState(false);
  const [backupModal,setBackupModal] = useState(false);
  const [backupText,setBackupText] = useState('');
  const [dark,setDark] = useState(true);
  const [personColors,setPersonColors] = useState({P:PEOPLE.P.color,M:PEOPLE.M.color,L:PEOPLE.L.color});
  const [colorPerson,setColorPerson] = useState(null);
  const [summaryPerson,setSummaryPerson] = useState('all');
  const [viewMode,setViewMode] = useState('cards');
  const [exportModal,setExportModal] = useState(false);
  const exportRef = useRef(null);
  const cloudApplying = useRef(false);
  const cloudUpdatedAtRef = useRef(null);
  const cloudSaveTimerRef = useRef(null);
  const cloudSaveRetryAttemptRef = useRef(0);
  const cloudDirtyRef = useRef(false);
  const scheduleHydratedRef = useRef(false);
  const scheduleDirtyTrackingStartedRef = useRef(false);
  const legacyMigrationRef = useRef(false);
  const cloudUpdatedAtByWeekRef = useRef({});
  const remoteShiftMapByWeekRef = useRef({});
  const remoteWeekConfigByWeekRef = useRef({});
  const localDirtyShiftKeysRef = useRef({});
  const localDirtyWeekConfigRef = useRef({});
  const weeksRef = useRef({});
  const localSaveQueueRef = useRef(Promise.resolve());
  const cloudSettingsApplyingRef = useRef(false);
  const cloudSettingsDirtyRef = useRef(false);
  const cloudSettingsDirtyTrackingStartedRef = useRef(false);
  const settingsHydratedRef = useRef(false);
  const cloudSettingsRevisionRef = useRef(0);
  const cloudSettingsSaveTimerRef = useRef(null);
  const cloudSettingsRetryAttemptRef = useRef(0);
  weeksRef.current = weeks;
  const [cloudRetryTick,setCloudRetryTick] = useState(0);
  const [cloudUser,setCloudUser] = useState(null);
  const [cloudRole,setCloudRole] = useState('employee');
  const [cloudReady,setCloudReady] = useState(!CENTRAL_API_ENABLED);
  const [authEmail,setAuthEmail] = useState('');
  const [authPassword,setAuthPassword] = useState('');
  const [authBusy,setAuthBusy] = useState(false);
  const [cloudError,setCloudError] = useState('');
  const [localStorageError,setLocalStorageError] = useState('');
  const [cloudSettingsReady,setCloudSettingsReady] = useState(false);
  const [cloudSettingsSnapshotTick,setCloudSettingsSnapshotTick] = useState(0);
  const [cloudSettingsRetryTick,setCloudSettingsRetryTick] = useState(0);
  const [rememberLogin,setRememberLogin] = useState(true);
  const [reportsEnabled,setReportsEnabled] = useState(true);
  const [vehicleRegistration,setVehicleRegistration] = useState('');
  const [reportGroupLink,setReportGroupLink] = useState('');
  const [reportModal,setReportModal] = useState(false);
  const [reportAlarm,setReportAlarm] = useState(false);
  const [reportStatus,setReportStatus] = useState('Czekam na załadunek');
  const [reportWarehouse,setReportWarehouse] = useState('PNT B');
  const [reportFromWarehouse,setReportFromWarehouse] = useState('PNT B');
  const [reportToWarehouse,setReportToWarehouse] = useState('ECE');
  const [reportRamp,setReportRamp] = useState('');
  const [reportDuration,setReportDuration] = useState('10 min');
  const [reportLoaded,setReportLoaded] = useState('załadowany');
  const [reportBusy,setReportBusy] = useState(false);
  const [reportHistory,setReportHistory] = useState([]);
  const reportStatusRef = useRef(reportStatus);
  const handledReportNotificationRef = useRef(null);
  const [warehouseGeo,setWarehouseGeo] = useState({});
  const warehouseGeoCloudReadyRef = useRef(false);
  const warehouseGeoCloudApplyingRef = useRef(false);
  const warehouseGeoCloudSaveTimerRef = useRef(null);
  const [locationTracking,setLocationTracking] = useState(false);
  const [locationDiagnostics,setLocationDiagnostics] = useState({});
  const [locationBusy,setLocationBusy] = useState(false);
  const [locationDeviceToken,setLocationDeviceTokenState] = useState('');
  const locationConfigLoaded = useRef(false);
  const [chatMessages,setChatMessages] = useState([]);
  const [chatBusy,setChatBusy] = useState(false);
  const [cloudUpdated,setCloudUpdated] = useState(false);
  const [sharePerson,setSharePerson] = useState('all');
  const [shareFormat,setShareFormat] = useState('table');
  const [shareTemplate,setShareTemplate] = useState('business');
  const [sharePalette,setSharePalette] = useState('classic');
  const [shareOrientation,setShareOrientation] = useState('landscape');
  const [summaryTemplate,setSummaryTemplate] = useState('dashboard');
  const [conditionModal,setConditionModal] = useState(false);
  const [conditions,setConditions] = useState([]);
  const [recoveryBalances,setRecoveryBalances] = useState({P:0,M:0,L:0});
  const [recoveryLedger,setRecoveryLedger] = useState([]);
  const recoveryConfirmLockRef = useRef({});
  const [conditionPerson,setConditionPerson] = useState('P');
  const [conditionType,setConditionType] = useState('must');
  const [conditionDay,setConditionDay] = useState(0);
  const [conditionShift,setConditionShift] = useState(1);
  const [conditionValue,setConditionValue] = useState('');
  const [offModal,setOffModal] = useState(null);
  const [offMode,setOffMode] = useState('plain');
  const [offReplacement,setOffReplacement] = useState('');
  const [recoveryCorrection,setRecoveryCorrection] = useState(null);
  const [recoveryCorrectionValue,setRecoveryCorrectionValue] = useState('1');
  const [recoveryCorrectionReason,setRecoveryCorrectionReason] = useState('');
  const [swapModal,setSwapModal] = useState(null);
  const [swapTarget,setSwapTarget] = useState('');
  const [swapTargetDay,setSwapTargetDay] = useState(0);
  const [swapTargetShift,setSwapTargetShift] = useState(1);
  const [proposals,setProposals] = useState([]);
  const [myPerson,setMyPerson] = useState('P');
  const [guestMode,setGuestMode] = useState(false);
  const normalizeRecoveryBalances = value => {
    const source = value && typeof value === 'object' ? value : {};
    return Object.fromEntries(PERSON_KEYS.map(key => {
      const n = Number(source[key] ?? 0);
      return [key, Number.isFinite(n) && n >= 0 ? n : 0];
    }));
  };

  const normalizeRecoveryLedger = value => {
    if (!Array.isArray(value)) return [];
    return value.filter(entry =>
      entry && typeof entry === 'object'
      && PERSON_KEYS.includes(entry.person)
      && Number.isFinite(Number(entry.delta))
      && Number(entry.delta) !== 0
      && typeof entry.reason === 'string'
      && String(entry.id || '').length > 0
    ).slice(0,500);
  };

  const readOnly = guestMode || (CENTRAL_API_ENABLED && !!cloudUser && cloudRole !== 'admin');

  const wkKey = iso(weekStart);
  const DEFAULT_BUSINESS_CONDITIONS = [
    {id:'default-sunday-l-1',type:'must',person:'L',dayIndex:6,shift:1,source:'business-default'},
    {id:'default-sunday-l-2',type:'must',person:'L',dayIndex:6,shift:2,source:'business-default'}
  ];
  const emptyWeek = wh => generateWeek(rotation,wh).map(d=>({...d,shifts:d.shifts.map(s=>({...s,person:null,manual:false,locked:false}))}));
  useEffect(()=>{
    if(!ready || !autoGenerateWeeks || cloudRole!=='admin' || readOnly) return;
    const base=monday(weekStart);
    const baseKey=iso(base);
    const baseCfg=weekConfigs[baseKey]||{hours,rotation,warehouse,times};
    const additions={};
    for(let i=1;i<=4;i++){
      const d=addDays(base,i*7),key=iso(d);
      if(!weeks[key]){
        additions[key]=generateWeek(baseCfg.rotation||rotation,baseCfg.warehouse||warehouse).map(day=>({...day,shifts:day.shifts.map(s=>({...s,warehouse:s.warehouse||baseCfg.warehouse||warehouse}))}));
      }
    }
    if(Object.keys(additions).length){
      setWeeks(prev=>{const next={...prev};Object.keys(additions).forEach(k=>{if(!next[k])next[k]=additions[k];});return next;});
      setWeekConfigs(prev=>{const next={...prev};Object.keys(additions).forEach(k=>{if(!next[k])next[k]={hours:baseCfg.hours||hours,rotation:baseCfg.rotation||rotation,warehouse:baseCfg.warehouse||warehouse,times:DEFAULT_TIMES[baseCfg.hours||hours]};});return next;});
    }
  },[ready,autoGenerateWeeks,cloudRole,readOnly,weekStart,weeks,weekConfigs,hours,rotation,warehouse,times]);

  const clearCurrentWeek = () => {
    if (readOnly) return;
    Alert.alert('Wyczyść tydzień','Usunąć wszystkich pracowników z całego aktualnie wyświetlanego tygodnia?', [
      {text:'Anuluj',style:'cancel'},
      {text:'Wyczyść cały tydzień',style:'destructive',onPress:()=>{
        const wh=weekConfigs[wkKey]?.warehouse || warehouse;
        setWeeks(prev=>({...prev,[wkKey]:emptyWeek(wh)}));
      }}
    ]);
  };

  const clearWholeWeekShift = shiftNumber => {
    if (readOnly) return;
    const label = shiftNumber === 1 ? 'pierwszej' : 'drugiej';
    Alert.alert(
      'Wyczyść zmianę',
      'Usunąć wszystkich pracowników z ' + label + ' zmiany we wszystkich dniach aktualnego tygodnia?',
      [
        {text:'Anuluj',style:'cancel'},
        {text:'Wyczyść zmianę',style:'destructive',onPress:()=>{
          setWeeks(prev=>{
            const source = prev[wkKey] || emptyWeek(weekConfigs[wkKey]?.warehouse || warehouse);
            const next = cloneWeek(source);
            next.forEach(day=>{
              const index = shiftNumber - 1;
              if (day.shifts?.[index]) {
                day.shifts[index] = {
                  ...day.shifts[index],
                  person:null,
                  manual:false,
                  locked:false
                };
              }
            });
            return {...prev,[wkKey]:next};
          });
        }}
      ]
    );
  };
  const currentWeekConfig = weekConfigs[wkKey] || {};
  const currentWeekHours = currentWeekConfig.hours || hours;
  const currentWeekTimes = currentWeekConfig.times || DEFAULT_TIMES[currentWeekHours] || times;
  const currentWeekWarehouse = currentWeekConfig.warehouse || warehouse;
  const currentWeek = useMemo(() => normalizeWeek(weeks[wkKey] || emptyWeek(currentWeekWarehouse), currentWeekWarehouse), [weeks,wkKey,currentWeekWarehouse]);
  const personColor = k => personColors[k] || PEOPLE[k]?.color || '#64748b';
  const isTodayDay = di => iso(addDays(weekStart,di)) === iso(new Date());
  const occupiedShifts = currentWeek.reduce((sum,d)=>sum + (d.shifts || []).filter(s=>s.person).length,0);
  const freeShifts = Math.max(0,14 - occupiedShifts);

  useEffect(() => {
    (async() => {
      try {
        const raw = (await AsyncStorage.getItem(KEY)) || (await AsyncStorage.getItem(LEGACY_KEY));
        if (raw) {
          const data = JSON.parse(raw);
          setHours(data.hours || 10);
          setRotation(data.rotation || 'P');
          setWarehouse(data.warehouse || 'PNT B');
          setWeeks(normalizeWeeksMap(data.weeks));
          setWeekConfigs(data.weekConfigs || {});
          setAutoGenerateWeeks(!!data.autoGenerateWeeks);
          setAllow24h(!!data.allow24h);
          setPin(data.pin || '');
          setPinEnabled(!!data.pinEnabled);
          setDark(data.dark !== false);
          setPersonColors({...{P:PEOPLE.P.color,M:PEOPLE.M.color,L:PEOPLE.L.color},...(data.personColors || {})});
          const savedConditions = Array.isArray(data.conditions) ? data.conditions : [];
          const hasSundayL1 = savedConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===1);
          const hasSundayL2 = savedConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===2);
          setConditions([
            ...(hasSundayL1 ? [] : [DEFAULT_BUSINESS_CONDITIONS[0]]),
            ...(hasSundayL2 ? [] : [DEFAULT_BUSINESS_CONDITIONS[1]]),
            ...savedConditions
          ]);
          setRecoveryBalances(normalizeRecoveryBalances(data.recoveryBalances));
          setRecoveryLedger(normalizeRecoveryLedger(data.recoveryLedger));
          setProposals(data.proposals || []);
          setMyPerson(data.myPerson || 'P');
          setVehicleRegistration(data.vehicleRegistration || '');
          setReportGroupLink(data.reportGroupLink || '');
          setReportsEnabled(data.reportsEnabled !== false);
          setReportHistory(data.reportHistory || []);
          setWarehouseGeo(data.warehouseGeo || {});
          setChatMessages(data.chatMessages || []);
          const h = data.hours || 10;
          setTimes(data.times?.[h] || DEFAULT_TIMES[h]);
          cloudDirtyRef.current = data.cloudPending === true;
          cloudUpdatedAtRef.current = data.cloudBaseUpdatedAt ?? null;
        }
      } catch(e) {
        console.log(e);
      } finally {
        scheduleHydratedRef.current = true;
        setReady(true);
      }
    })();
  },[]);


  useEffect(() => {
    if (!ready) return;
    const data = {hours,rotation,warehouse,weeks,weekConfigs,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,vehicleRegistration,reportGroupLink,reportsEnabled,warehouseGeo,reportHistory,recoveryBalances,recoveryLedger,cloudPending:cloudDirtyRef.current,cloudBaseUpdatedAt:cloudUpdatedAtRef.current,times:{
      10: DEFAULT_TIMES[10],
      12: DEFAULT_TIMES[12],
      [hours]: times
    },personColors,conditions,proposals,myPerson};
    localSaveQueueRef.current = localSaveQueueRef.current
      .then(() => AsyncStorage.setItem(KEY,JSON.stringify(data)))
      .then(() => setLocalStorageError(''))
      .catch(error => {
        console.error('Nie udało się zapisać lokalnego grafiku:', error);
        setLocalStorageError('Nie udało się zapisać grafiku na tym urządzeniu.');
      });
  },[ready,hours,rotation,warehouse,weeks,weekConfigs,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,times,personColors,vehicleRegistration,reportGroupLink,reportsEnabled,reportHistory,myPerson,conditions,proposals,warehouseGeo,recoveryBalances,recoveryLedger]);

  const normalizeVehicleAssignment = value => String(value || '').trim().toUpperCase();

  const syncLocatorGpsFromCentralAssignment = async assigned => {
    const normalizedAssigned = normalizeVehicleAssignment(assigned);
    const local = await getVehicleLocationConfig();
    const localAssigned = normalizeVehicleAssignment(local.registration || local.vehicleId);
    if (!normalizedAssigned) {
      if (local.enabled === true) await stopVehicleLocationTracking();
      setVehicleRegistration('');
      setLocationTracking(false);
      return {ok:false,reason:'device-not-assigned'};
    }
    setVehicleRegistration(normalizedAssigned);
    if (localAssigned !== normalizedAssigned && local.enabled === true) {
      await stopVehicleLocationTracking();
      setLocationTracking(false);
      const restarted = await startVehicleLocationTracking({vehicleId:normalizedAssigned,registration:normalizedAssigned});
      setLocationTracking(restarted.ok===true);
      if (!restarted.ok && restarted.reason!=='app-not-active') setCloudError('Nie udało się przełączyć nadajnika GPS. Kod: '+(restarted.reason||'unknown'));
      return restarted;
    }
    if (local.enabled === true) {
      const result=await ensureVehicleLocationTracking();
      setLocationTracking(result.ok===true);
      return result;
    }
    return {ok:false,reason:'disabled'};
  };

  useEffect(() => {
    if (!ready || Platform.OS === 'web' || cloudRole !== 'locator') return;
    let mounted=true;
    let refreshing=false;
    let resumeRequested=false;
    const refresh=async(onResume=false)=>{
      if(onResume)resumeRequested=true;
      if(refreshing)return;
      refreshing=true;
      const handlingResume=resumeRequested;
      resumeRequested=false;
      try{
        const c=await getVehicleLocationConfig();
        if(!mounted)return;
        const result=await syncLocatorGpsFromCentralAssignment(c.registration||c.vehicleId||'');
        if(!mounted)return;
        // ensureVehicleLocationTracking already restarts a stale running task.
        // Do not immediately stop/start it a second time on the same resume.
        // Force restart only if ensure failed, or stale state remained without recovery.
        if(handlingResume && (!result?.ok || (result?.wasStale && !result?.restarted))){
          const hard=await forceRestartVehicleLocationTracking();
          if(mounted)setLocationTracking(hard.ok===true);
        }else if(handlingResume){
          setLocationTracking(result.ok===true);
        }
        const diagnostics=await getLocationDiagnostics();
        if(mounted)setLocationDiagnostics(diagnostics);
      }catch(e){
        if(mounted)console.log('APPSTATE_GPS_RECOVERY_ERROR',e);
      }finally{
        refreshing=false;
        if(mounted && resumeRequested)refresh(true);
      }
    };
    refresh();
    const timer=setInterval(()=>refresh(false),5000);
    const sub=AppState.addEventListener('change',state=>{if(state==='active')refresh(true);});
    return()=>{mounted=false;clearInterval(timer);sub?.remove?.();};
  },[ready,cloudRole]);
  useEffect(() => {
    let mounted=true;
    (async()=>{
      try{
        const user=await apiMe();
        if(!mounted)return;
        setCloudUser(user||null);
        setCloudRole(user?.role==='admin'?'admin':user?.role==='locator'?'locator':'employee');
        setGuestMode(false);
        setCloudError('');
      }catch{
        if(!mounted)return;
        setCloudUser(null);
        setCloudRole('employee');
      }finally{
        if(mounted)setCloudReady(true);
      }
    })();
    return()=>{mounted=false;};
  },[]);
  useEffect(() => {
    if (!ready) return;
    getLocationDeviceToken().then(v=>setLocationDeviceTokenState(v||'')).catch(()=>{});
    AsyncStorage.getItem(REPORT_HISTORY_KEY).then(raw => { if (raw) setReportHistory(JSON.parse(raw)); }).catch(()=>{});
    AsyncStorage.getItem(CHAT_LOCAL_KEY).then(raw => { if (raw && !CENTRAL_API_ENABLED) setChatMessages(JSON.parse(raw)); }).catch(()=>{});
  },[ready]);

  useEffect(() => {
    if (!ready) return;
    AsyncStorage.setItem(REPORT_HISTORY_KEY,JSON.stringify(reportHistory.slice(0,100))).catch(()=>{});
    if (!CENTRAL_API_ENABLED) AsyncStorage.setItem(CHAT_LOCAL_KEY,JSON.stringify(chatMessages.slice(-100))).catch(()=>{});
  },[ready,reportHistory,chatMessages]);

  const timestampMillis = value => {
    if (!value) return 0;
    if (typeof value === 'number') return value;
    if (typeof value === 'string') return Date.parse(value) || 0;
    if (typeof value?.toMillis === 'function') return value.toMillis();
    if (Number.isFinite(Number(value?.seconds))) return Number(value.seconds) * 1000;
    return 0;
  };

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser) return;
    const q = query(collection(db,'chatMessages'), orderBy('createdAt','desc'), limit(100));
    const unsub = onSnapshot(q, snap => {
      const rows = snap.docs.map(d => ({id:d.id,...d.data()})).sort((a,b)=>String(a.createdAt||'').localeCompare(String(b.createdAt||'')));
      setChatMessages(rows);
    }, err => setCloudError('Brak dostępu do czatu. Kod: ' + (err?.code || 'unknown')));
    return unsub;
  },[cloudUser,guestMode]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser) return;
    const q = cloudRole === 'admin'
      ? query(collection(db,'whatsappReports'), orderBy('createdAt','desc'), limit(100))
      : query(collection(db,'whatsappReports'), where('uid','==',cloudUser.uid), limit(50));
    const unsub = onSnapshot(q, snap => {
      const rows=snap.docs.map(d=>({id:d.id,...d.data()}));
      rows.sort((a,b)=>timestampMillis(b.createdAt)-timestampMillis(a.createdAt));
      setReportHistory(rows);
    }, err => setCloudError('Brak dostępu do raportów WhatsApp. Kod: ' + (err?.code || 'unknown')));
    return unsub;
  },[cloudUser,cloudRole]);

  const weekDateKey = (weekKey, dayOffset) => {
    const match = String(weekKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) throw new Error('Invalid week key: ' + weekKey);
    const d = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + dayOffset));
    return d.getUTCFullYear() + '-' + String(d.getUTCMonth()+1).padStart(2,'0') + '-' + String(d.getUTCDate()).padStart(2,'0');
  };

  const shiftMapToWeek = (shiftMap, fallbackWeek, weekKey) => {
    const base = cloneWeek(fallbackWeek || []);
    if (!shiftMap || typeof shiftMap !== 'object') return base;
    base.forEach((day, di) => {
      day.shifts = (day.shifts || []).map((fallbackShift, si) => {
        const date = weekDateKey(weekKey, di);
        const key = `shift_${date}_${si + 1}`;
        return shiftMap[key] ? {...fallbackShift, ...shiftMap[key], id:fallbackShift.id || `${di}-${si+1}`, shift:si+1} : fallbackShift;
      });
    });
    return base;
  };

  const weekToShiftMap = (week, weekKey) => {
    const map = {};
    (Array.isArray(week) ? week : []).forEach((rawDay, di) => {
      const day = rawDay && typeof rawDay === 'object' ? rawDay : {};
      (Array.isArray(day.shifts) ? day.shifts : []).forEach((shift, si) => {
        if (!shift || typeof shift !== 'object') return;
        const date = weekDateKey(weekKey, di);
        map[`shift_${date}_${si + 1}`] = {
          ...shift,
          id: shift.id || `${di}-${si+1}`,
          shift: si + 1,
          person: shift.person || null,
          warehouse: shift.warehouse || day.warehouse || warehouse
        };
      });
    });
    return map;
  };

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode)) return;

    const unsub = onSnapshot(
      collection(db,'schedules'),
      {includeMetadataChanges:true},
      async snap => {
        const weekDocs = snap.docs.filter(d => d.id !== 'main');

        // Never use a local optimistic snapshot as authoritative remote state.
        if (cloudRole === 'admin' && !legacyMigrationRef.current && weekDocs.length === 0) {
          legacyMigrationRef.current = true;
          try {
            const legacy = await getDoc(doc(db,'schedules','main'));
            if (legacy.exists()) {
              const data = legacy.data() || {};
              const entries = Object.entries(data.weeks || {});
              await Promise.all(entries.map(([weekId, week]) =>
                setDoc(doc(db,'schedules',weekId), {
                  weekId,
                  shifts: weekToShiftMap(week, weekId),
                  config: data.weekConfigs?.[weekId] || null,
                  updatedAt: serverTimestamp(),
                  updatedBy: cloudUser.uid
                }, {merge:true})
              ));
              await setDoc(doc(db,'settings','main'), {
                hours:data.hours || 10,
                rotation:data.rotation || 'P',
                warehouse:data.warehouse || 'PNT B',
                autoGenerateWeeks:!!data.autoGenerateWeeks,
                allow24h:!!data.allow24h,
                times:data.times || DEFAULT_TIMES,
                personColors:data.personColors || {P:PEOPLE.P.color,M:PEOPLE.M.color,L:PEOPLE.L.color},
                conditions:data.conditions || [],
                recoveryBalances:normalizeRecoveryBalances(data.recoveryBalances),
                recoveryLedger:normalizeRecoveryLedger(data.recoveryLedger),
                migratedFromLegacyAt:serverTimestamp(),
                migratedBy:cloudUser.uid
              }, {merge:true});
            }
          } catch (e) {
            setCloudError('Nie udało się zmigrować starego grafiku. Kod: ' + (e?.code || e?.message || 'unknown'));
          }
        }

        const remoteWeeks = {};
        const remoteConfigs = {};
        remoteShiftMapByWeekRef.current = {};
        remoteWeekConfigByWeekRef.current = {};

        weekDocs.forEach(d => {
          if (d.metadata.hasPendingWrites) return;
          const data = d.data() || {};
          const shiftMap = data.shifts && typeof data.shifts === 'object'
            ? data.shifts
            : weekToShiftMap(data.week || [], d.id);
          remoteShiftMapByWeekRef.current[d.id] = shiftMap;
          if (data.config) {
            remoteConfigs[d.id] = data.config;
            remoteWeekConfigByWeekRef.current[d.id] = data.config;
          }
          cloudUpdatedAtByWeekRef.current[d.id] = data.updatedAt?.toMillis?.() ?? null;
        });

        cloudApplying.current = true;
        Object.entries(remoteShiftMapByWeekRef.current).forEach(([key, shiftMap]) => {
          const fallback = weeks[key] || generateWeek(
            remoteWeekConfigByWeekRef.current[key]?.rotation || rotation,
            remoteWeekConfigByWeekRef.current[key]?.warehouse || warehouse
          );
          const remoteWeek = shiftMapToWeek(shiftMap, fallback, key);
          const dirtyKeys = new Set(localDirtyShiftKeysRef.current[key] || []);
          if (dirtyKeys.size > 0 && weeksRef.current[key]) {
            const preserved = cloneWeek(remoteWeek);
            weeksRef.current[key].forEach((day, di) => {
              (day.shifts || []).forEach((shift, si) => {
                const slotKey = `shift_${weekDateKey(key, di)}_${si + 1}`;
                if (dirtyKeys.has(slotKey) && preserved[di]?.shifts?.[si]) {
                  preserved[di].shifts[si] = {...shift};
                }
              });
            });
            remoteWeeks[key] = preserved;
          } else {
            remoteWeeks[key] = remoteWeek;
          }
        });

        if (Object.keys(remoteWeeks).length) setWeeks(prev => ({...prev,...remoteWeeks}));
        if (Object.keys(remoteConfigs).length) setWeekConfigs(prev => {
          const next = {...prev};
          Object.entries(remoteConfigs).forEach(([key, remoteConfig]) => {
            if (!localDirtyWeekConfigRef.current[key]) next[key] = remoteConfig;
          });
          return next;
        });
        setCloudUpdated(true);
        if (Object.keys(remoteWeeks).length === 0 && Object.keys(remoteConfigs).length === 0) {
          cloudApplying.current = false;
        }
        setTimeout(() => setCloudUpdated(false), 2500);
      },
      err => setCloudError('Brak dostępu do wspólnego grafiku. Kod: ' + (err?.code || 'nieznany'))
    );
    return unsub;
  },[cloudUser,guestMode,cloudRole]);
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode)) return;
    const unsub = onSnapshot(doc(db,'settings','main'), snap => {
      if (snap.metadata.hasPendingWrites || cloudSettingsDirtyRef.current) return;
      if (!snap.exists()) {
        settingsHydratedRef.current = true;
        setCloudSettingsReady(true);
        setCloudSettingsSnapshotTick(value => value + 1);
        return;
      }
      const data = snap.data() || {};
      cloudSettingsApplyingRef.current = true;
      if (data.hours) setHours(data.hours);
      if (data.rotation) setRotation(data.rotation);
      if (data.warehouse) setWarehouse(data.warehouse);
      if (typeof data.autoGenerateWeeks === 'boolean') setAutoGenerateWeeks(data.autoGenerateWeeks);
      if (typeof data.allow24h === 'boolean') setAllow24h(data.allow24h);
      if (data.personColors) setPersonColors(data.personColors);
      if (data.conditions) setConditions(data.conditions);
      if (data.recoveryBalances) setRecoveryBalances(normalizeRecoveryBalances(data.recoveryBalances));
      if (data.recoveryLedger) setRecoveryLedger(normalizeRecoveryLedger(data.recoveryLedger));
      if (data.times) setTimes(data.times[data.hours || hours] || DEFAULT_TIMES[data.hours || hours]);
      settingsHydratedRef.current = true;
      setCloudSettingsReady(true);
      setCloudSettingsSnapshotTick(value => value + 1);
    }, err => setCloudError('Brak dostępu do ustawień grafiku. Kod: ' + (err?.code || 'nieznany')));
    return unsub;
  },[cloudUser,guestMode]);

  // Wspólne strefy GPS są przechowywane niezależnie od ustawień grafiku,
  // aby lokalizator mógł je kalibrować, a wszystkie konta odczytywać tę samą konfigurację.
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || (!cloudUser && !guestMode)) return;
    warehouseGeoCloudReadyRef.current = false;
    const unsub = onSnapshot(doc(db,'warehouseZones','main'), snap => {
      if (snap.exists()) {
        const data = snap.data() || {};
        warehouseGeoCloudApplyingRef.current = true;
        setWarehouseGeo(data.warehouseGeo && typeof data.warehouseGeo === 'object' ? data.warehouseGeo : {});
      } else {
        // Brak centralnego dokumentu: zachowaj istniejące strefy z urządzenia,
        // aby można je było przenieść do wspólnej konfiguracji zamiast skasować.
        setWarehouseGeo(previous => ({...previous}));
      }
      warehouseGeoCloudReadyRef.current = true;
    }, err => {
      warehouseGeoCloudReadyRef.current = false;
      setCloudError('Nie udało się pobrać wspólnych stref GPS. Kod: ' + (err?.code || 'unknown'));
    });
    return () => unsub();
  },[cloudUser?.uid,cloudUser?.role,guestMode]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !ready || !warehouseGeoCloudReadyRef.current
      || !cloudUser || !['admin','locator'].includes(cloudRole)) return;
    if (warehouseGeoCloudApplyingRef.current) {
      warehouseGeoCloudApplyingRef.current = false;
      return;
    }
    if (warehouseGeoCloudSaveTimerRef.current) clearTimeout(warehouseGeoCloudSaveTimerRef.current);
    const snapshot = JSON.stringify(warehouseGeo || {});
    warehouseGeoCloudSaveTimerRef.current = setTimeout(async () => {
      try {
        await setDoc(doc(db,'warehouseZones','main'), {
          warehouseGeo: JSON.parse(snapshot),
          updatedAt: serverTimestamp(),
          updatedBy: cloudUser.uid
        }, {merge:true});
      } catch (error) {
        console.error('Nie udało się zapisać wspólnych stref GPS:', error);
        setCloudError('Nie udało się zsynchronizować stref GPS. Kod: ' + (error?.code || 'unknown'));
      }
    }, 350);
    return () => {
      if (warehouseGeoCloudSaveTimerRef.current) clearTimeout(warehouseGeoCloudSaveTimerRef.current);
    };
  },[warehouseGeo,ready,cloudUser?.uid,cloudRole]);

  useEffect(() => {
    if (!ready || !cloudSettingsReady || !settingsHydratedRef.current) return;
    if (cloudSettingsApplyingRef.current) {
      cloudSettingsApplyingRef.current = false;
      cloudSettingsDirtyTrackingStartedRef.current = true;
      return;
    }
    if (!cloudSettingsDirtyTrackingStartedRef.current) {
      cloudSettingsDirtyTrackingStartedRef.current = true;
      return;
    }
    cloudSettingsDirtyRef.current = true;
    cloudSettingsRevisionRef.current += 1;
  },[ready,cloudSettingsReady,cloudSettingsSnapshotTick,hours,rotation,warehouse,autoGenerateWeeks,allow24h,times,personColors,conditions,recoveryBalances,recoveryLedger]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser || cloudRole !== 'admin' || !ready
      || !cloudSettingsReady || !cloudSettingsDirtyRef.current) return;

    if (cloudSettingsSaveTimerRef.current) clearTimeout(cloudSettingsSaveTimerRef.current);
    cloudSettingsSaveTimerRef.current = setTimeout(async () => {
      const revision = cloudSettingsRevisionRef.current;
      const settings = {
        hours,rotation,warehouse,autoGenerateWeeks,allow24h,
        times:{10:DEFAULT_TIMES[10],12:DEFAULT_TIMES[12],[hours]:times},
        personColors,
        conditions,recoveryBalances,recoveryLedger,
        updatedAt:serverTimestamp(),
        updatedBy:cloudUser.uid
      };
      try {
        await setDoc(doc(db,'settings','main'),settings,{merge:true});
        cloudSettingsRetryAttemptRef.current = 0;
        if (revision === cloudSettingsRevisionRef.current) {
          cloudSettingsDirtyRef.current = false;
        } else {
          setCloudSettingsRetryTick(value => value + 1);
        }
      } catch (error) {
        console.error('Nie udało się zapisać wspólnych ustawień grafiku:', error);
        setCloudError('Nie udało się zapisać wspólnych ustawień. Kod: ' + (error?.code || 'unknown'));
        const delay = Math.min(30000,1000 * (2 ** Math.min(cloudSettingsRetryAttemptRef.current,5)));
        cloudSettingsRetryAttemptRef.current += 1;
        cloudSettingsSaveTimerRef.current = setTimeout(
          () => setCloudSettingsRetryTick(value => value + 1),
          delay
        );
      }
    },250);

    return () => {
      if (cloudSettingsSaveTimerRef.current) {
        clearTimeout(cloudSettingsSaveTimerRef.current);
        cloudSettingsSaveTimerRef.current = null;
      }
    };
  },[ready,cloudSettingsReady,cloudSettingsRetryTick,cloudUser,cloudRole,hours,rotation,warehouse,autoGenerateWeeks,allow24h,times,personColors,conditions,recoveryBalances,recoveryLedger]);
  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser) return;
    const q = cloudRole === 'admin'
      ? collection(db,'proposals')
      : query(collection(db,'proposals'),where('fromUid','==',cloudUser.uid));
    const unsub = onSnapshot(q, snap => {
      setProposals(snap.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))));
    }, err => setCloudError('Brak dostępu do propozycji zamian. Kod: ' + (err?.code || 'unknown')));
    return unsub;
  },[cloudUser,cloudRole]);

  useEffect(() => {
    const key=cloudUser?.personKey;
    if(key && PERSON_KEYS.includes(key)) setMyPerson(key);
  },[cloudUser?.personKey]);

  useEffect(() => {
    if (!ready || !scheduleHydratedRef.current) return;
    if (!scheduleDirtyTrackingStartedRef.current) {
      scheduleDirtyTrackingStartedRef.current = true;
      return;
    }
    if (cloudApplying.current) {
      cloudApplying.current = false;
      return;
    }

    Object.keys(weeks || {}).forEach(key => {
      const localMap = weekToShiftMap(weeks[key], key);
      const remoteMap = remoteShiftMapByWeekRef.current[key] || {};
      const dirty = new Set();
      Object.keys(localMap).forEach(shiftKey => {
        if (JSON.stringify(localMap[shiftKey]) !== JSON.stringify(remoteMap[shiftKey])) dirty.add(shiftKey);
      });
      Object.keys(remoteMap).forEach(shiftKey => {
        if (!Object.prototype.hasOwnProperty.call(localMap, shiftKey)) dirty.add(shiftKey);
      });
      localDirtyShiftKeysRef.current[key] = Array.from(dirty);

      const localConfig = weekConfigs[key] || null;
      const remoteConfig = remoteWeekConfigByWeekRef.current[key] || null;
      if (JSON.stringify(localConfig) !== JSON.stringify(remoteConfig)) localDirtyWeekConfigRef.current[key] = true;
      else delete localDirtyWeekConfigRef.current[key];
    });

    cloudDirtyRef.current =
      Object.values(localDirtyShiftKeysRef.current).some(keys => keys.length > 0)
      || Object.keys(localDirtyWeekConfigRef.current).length > 0;
  },[ready,weeks,weekConfigs]);

  useEffect(() => {
    if (!CENTRAL_API_ENABLED || !db || !cloudUser || cloudRole !== 'admin' || !ready) return;
    if (!cloudDirtyRef.current) return;

    if (cloudSaveTimerRef.current) clearTimeout(cloudSaveTimerRef.current);
    cloudSaveTimerRef.current=setTimeout(async()=> {
      const weekKeyAtSave=wkKey;
      const weeksAtSave=weeks;
      const configsAtSave=weekConfigs;
      const scheduleRef=doc(db,'schedules',weekKeyAtSave);
      const localWeek=weeksAtSave[weekKeyAtSave] || currentWeek;
      const localMap=weekToShiftMap(localWeek,weekKeyAtSave);
      const dirtyAtSave=new Set(localDirtyShiftKeysRef.current[weekKeyAtSave] || []);

      const config=configsAtSave[weekKeyAtSave] || {hours,rotation,warehouse,times};
      const configDirtyAtSave = localDirtyWeekConfigRef.current[weekKeyAtSave] === true;
      try {
        if (dirtyAtSave.size === 0 && !configDirtyAtSave) {
          cloudDirtyRef.current=false;
          return;
        }

        await runTransaction(db, async tx => {
          const snap=await tx.get(scheduleRef);
          if (!snap.exists()) {
            tx.set(scheduleRef,{
              weekId:weekKeyAtSave,
              shifts:localMap,
              config,
              updatedAt:serverTimestamp(),
              updatedBy:cloudUser.uid
            });
            return;
          }

          const current=snap.data() || {};
          const currentMap=current.shifts && typeof current.shifts === 'object'
            ? current.shifts
            : weekToShiftMap(current.week || [],weekKeyAtSave);

          // Rebase only the locally dirty slots onto the transaction's fresh
          // server snapshot. Changes made by another device are preserved.
          const transactionUpdate={
            updatedAt:serverTimestamp(),
            updatedBy:cloudUser.uid
          };
          dirtyAtSave.forEach(key => {
            if (Object.prototype.hasOwnProperty.call(localMap,key)) {
              transactionUpdate[`shifts.${key}`]=localMap[key];
            } else if (Object.prototype.hasOwnProperty.call(currentMap,key)) {
              transactionUpdate[`shifts.${key}`]=deleteField();
            }
          });
          if (configDirtyAtSave) transactionUpdate.config=config;

          if (Object.keys(transactionUpdate).length > 2) {
            tx.update(scheduleRef,transactionUpdate);
          }
        });

        const latest=await getDoc(scheduleRef);
        const latestData=latest.exists()?latest.data():{};
        remoteShiftMapByWeekRef.current[weekKeyAtSave]=latestData.shifts && typeof latestData.shifts === 'object'
          ? latestData.shifts
          : localMap;
        cloudUpdatedAtByWeekRef.current[weekKeyAtSave]=latestData.updatedAt?.toMillis?.() ?? null;

        const currentMap=weekToShiftMap(
          weeksRef.current[weekKeyAtSave] || currentWeek,
          weekKeyAtSave
        );
        const remaining=new Set(localDirtyShiftKeysRef.current[weekKeyAtSave] || []);
        dirtyAtSave.forEach(key => {
          if (JSON.stringify(currentMap[key]) === JSON.stringify(localMap[key])) {
            remaining.delete(key);
          }
        });
        localDirtyShiftKeysRef.current[weekKeyAtSave]=Array.from(remaining);
        if (configDirtyAtSave && JSON.stringify(weekConfigs[weekKeyAtSave] || null) === JSON.stringify(config)) delete localDirtyWeekConfigRef.current[weekKeyAtSave];
        cloudDirtyRef.current=
          Object.values(localDirtyShiftKeysRef.current).some(keys => keys.length > 0)
          || Object.keys(localDirtyWeekConfigRef.current).length > 0;
        cloudSaveRetryAttemptRef.current = 0;
        setCloudError('');
      } catch(e) {
        setCloudError('Nie udało się zapisać zmiany grafiku online. Kod: ' + (e?.code || e?.message || 'unknown'));
        const delay = Math.min(30000,1000 * (2 ** Math.min(cloudSaveRetryAttemptRef.current,5)));
        cloudSaveRetryAttemptRef.current += 1;
        cloudSaveTimerRef.current = setTimeout(() => setCloudRetryTick(value => value + 1),delay);
      }
    },250);

    return () => {
      if (cloudSaveTimerRef.current) {
        clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current=null;
      }
    };
  },[ready,wkKey,weeks,weekConfigs,hours,rotation,warehouse,times,cloudUser,cloudRole,cloudRetryTick]);
  const parseHM = value => {
    const m = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  };

  const compactWarehouse = value => String(value || '').replace(/\s+/g,'').toUpperCase();

  const parseReportDurationMinutes = value => {
    const text = String(value || '').toLowerCase().replace(',', '.');
    const hm = text.match(/(\d+(?:\.\d+)?)\s*h(?:\s*(\d+)\s*min)?/);
    if (hm) return Math.round(Number(hm[1]) * 60 + Number(hm[2] || 0));
    const mm = text.match(/(\d+)\s*min/);
    return mm ? Number(mm[1]) : 0;
  };

  const formatReportDuration = minutes => {
    const m = Math.max(0, Math.round(Number(minutes) || 0));
    const h = Math.floor(m / 60);
    const min = m % 60;
    if (h && min) return h + ' h ' + min + ' min';
    if (h) return h + ' h';
    return min + ' min';
  };

  const getLastReportForStatus = status => {
    return (reportHistory || [])
      .filter(r => r && r.status === status && (!r.person || r.person === myPerson))
      .sort((a,b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime())[0] || null;
  };

  const applyReportContinuity = status => {
    const last = getLastReportForStatus(status);
    if (!last) return;

    if (status !== 'W drodze') {
      if (last.warehouse) setReportWarehouse(String(last.warehouse).split('->')[0] || reportWarehouse);
      if (last.ramp) setReportRamp(last.ramp);
    } else if (last.warehouse && String(last.warehouse).includes('->')) {
      const parts = String(last.warehouse).split('->');
      if (parts[0]) setReportFromWarehouse(parts[0]);
      if (parts[1]) setReportToWarehouse(parts[1]);
      if (last.loaded) setReportLoaded(last.loaded);
    }

    const baseMinutes = Number(last.durationMinutes) || parseReportDurationMinutes(last.text);
    if (baseMinutes > 0) {
      const elapsed = Math.max(0, Math.floor((Date.now() - new Date(last.createdAt || Date.now()).getTime()) / 60000));
      setReportDuration(formatReportDuration(baseMinutes + elapsed));
    }
  };

  const applyLocationSuggestion = suggestion => {
    if (!suggestion) return;
    setReportStatus(suggestion.status || 'W drodze');
    if (suggestion.status === 'W drodze') {
      setReportFromWarehouse(suggestion.from || reportFromWarehouse);
      setReportToWarehouse(suggestion.to || reportToWarehouse);
    } else if (suggestion.warehouse) {
      setReportWarehouse(suggestion.warehouse);
    }
    setTab('ustawienia');
    setTimeout(() => setReportModal(true), 80);
  };

  const toggleVehicleTracking = async () => {
    if (locationBusy) return;
    setLocationBusy(true);
    try {
      if (locationTracking) {
        await stopVehicleLocationTracking();
        setLocationTracking(false);
        Alert.alert('Lokalizacja','Nadajnik GPS został wyłączony.');
      } else {
        const result = await startVehicleLocationTracking({vehicleId:vehicleRegistration,registration:vehicleRegistration});
        if (result.ok) {
          setLocationTracking(true);
          Alert.alert('Lokalizacja aktywna','Służbowy telefon będzie wysyłał pozycję w tle.');
        } else if (result.reason === 'background-permission') {
          Alert.alert('Lokalizacja','Android nie przyznał dostępu do lokalizacji w tle. Włącz „Zawsze zezwalaj” w ustawieniach aplikacji.');
        } else if (result.reason === 'foreground-permission') {
          Alert.alert('Lokalizacja','Brak zgody na lokalizację.');
        } else if (result.reason === 'vehicle-assignment-mismatch') {
          Alert.alert('Lokalizacja','Ten telefon ma przypisany inny pojazd niż ustawiony centralnie przez administratora. Odśwież przypisanie pojazdu i spróbuj ponownie.');
        } else if (result.reason === 'central-config') {
          Alert.alert('Lokalizacja','Nie udało się odczytać centralnego przypisania pojazdu z Firebase. Sprawdź połączenie z internetem i uprawnienia konta.');
        } else if (result.reason === 'vehicle-assignment') {
          Alert.alert('Lokalizacja','Brak centralnego przypisania pojazdu. Administrator musi najpierw przypisać numer rejestracyjny.');
        } else {
          Alert.alert('Lokalizacja','Do działania potrzebne jest połączenie z Firebase.');
        }
      }
    } catch(e) {
      Alert.alert('Lokalizacja','Nie udało się uruchomić nadajnika: '+(e?.message||'nieznany błąd'));
    } finally { setLocationBusy(false); }
  };

  const calibrateWarehouse = async name => {
    if (Platform.OS === 'web') {
      Alert.alert('GPS','Kalibrację wykonaj na służbowym telefonie z Androidem.');
      return;
    }
    try {
      const fg=await Location.requestForegroundPermissionsAsync();
      if (fg.status!=='granted') { Alert.alert('GPS','Brak zgody na lokalizację.'); return; }
      const pos=await Location.getCurrentPositionAsync({accuracy:Location.Accuracy.High});
      const accuracy=Number(pos.coords.accuracy||0);
      setWarehouseGeo(prev=>({...prev,[name]:{latitude:pos.coords.latitude,longitude:pos.coords.longitude,radius:220,accuracy,updatedAt:Date.now()}}));
      Alert.alert('Strefa ustawiona',name+' zapisany w bieżącej pozycji GPS.');
    } catch(e) { Alert.alert('GPS','Nie udało się pobrać pozycji.'); }
  };

  const openReportModal = () => {
    applyReportContinuity(reportStatus);
    setReportModal(true);
  };

  const reportText = () => {
    const reg = vehicleRegistration.trim().toUpperCase();
    if (!reg) return '';
    if (reportStatus === 'W drodze') {
      return `${reg} w drodze ${compactWarehouse(reportFromWarehouse)}->${compactWarehouse(reportToWarehouse)} ${reportLoaded}`;
    }
    if (reportStatus === 'Zaczynam pracę, jestem na miejscu') {
      return `${reg} ${compactWarehouse(reportWarehouse)} zaczynam pracę, jestem na miejscu`;
    }
    if (reportStatus === 'Koniec zmiany') {
      return `${reg} ${compactWarehouse(reportWarehouse)} koniec zmiany`;
    }
    const ramp = reportRamp.trim();
    const duration = reportDuration.trim();
    return `${reg} ${compactWarehouse(reportWarehouse)}${ramp ? ` ${ramp}` : ''} ${reportStatus.toLowerCase()}${duration ? ` ${duration}` : ''}`;
  };

  const openWhatsAppReport = async () => {
    const text = reportText();
    if (!text) {
      Alert.alert('Raport','Uzupełnij numer rejestracyjny w ustawieniach.');
      return;
    }
    setReportBusy(true);
    try {
      await Clipboard.setStringAsync(text);
      const reportEntry = {text,status:reportStatus,warehouse:reportStatus === 'W drodze' ? reportFromWarehouse + '->' + reportToWarehouse : reportWarehouse,ramp:reportRamp.trim(),loaded:reportLoaded,durationMinutes:parseReportDurationMinutes(reportDuration),createdAt:new Date().toISOString(),uid:cloudUser?.uid || null,email:cloudUser?.email || null,person:myPerson};
      if (CENTRAL_API_ENABLED && db && cloudUser) await addDoc(collection(db,'whatsappReports'),reportEntry);
      else setReportHistory(prev => [reportEntry,...prev].slice(0,100));
      if (reportGroupLink.trim()) await Linking.openURL(reportGroupLink.trim());
      else { try { await Linking.openURL('whatsapp://send?text=' + encodeURIComponent(text)); } catch(e) { await Linking.openURL('whatsapp://'); } }
      setReportModal(false);
      Alert.alert('Raport gotowy','Tekst raportu został skopiowany. W WhatsApp wklej go do grupy i naciśnij WYŚLIJ.');
    } catch (e) {
      Alert.alert('WhatsApp','Nie udało się otworzyć WhatsApp. Tekst raportu został skopiowany do schowka.');
    } finally {
      setReportBusy(false);
    }
  };

  const sendChatMessage = async body => {
    const normalized=String(body||'').trim();
    if (!normalized || chatBusy) return false;
    setChatBusy(true);
    const message = {text:normalized,uid:cloudUser?.uid || null,email:cloudUser?.email || 'Gość',person:PEOPLE[myPerson]?.name || myPerson,createdAt:new Date().toISOString()};
    try {
      if (CENTRAL_API_ENABLED && db && cloudUser) await addDoc(collection(db,'chatMessages'),message);
      else setChatMessages(prev => [...prev,{...message,id:String(Date.now())}].slice(-100));
      return true;
    } catch(e) { setCloudError('Nie udało się wysłać wiadomości. Kod: ' + (e?.code || 'unknown')); return false; }
    finally { setChatBusy(false); }
  };

  const resendReport = async text => {
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      const waUrl = reportGroupLink.trim() ? reportGroupLink.trim() : 'whatsapp://send?text=' + encodeURIComponent(text);
      await Linking.openURL(waUrl);
    } catch(e) { Alert.alert('WhatsApp','Raport skopiowano do schowka, ale nie udało się otworzyć WhatsApp.'); }
  };

  useEffect(() => {
    reportStatusRef.current = reportStatus;
  },[reportStatus]);

  useEffect(() => {
    if (!reportAlarm) {
      Vibration.cancel();
      return;
    }
    if (Platform.OS !== 'web') {
      Vibration.vibrate([0,700,250,700,500], true);
    }
    return () => Vibration.cancel();
  },[reportAlarm]);

  const ensureReportNotificationChannel = async () => {
    if (Platform.OS !== 'android') return;
    await Notifications.setNotificationChannelAsync(REPORT_NOTIFICATION_CHANNEL_ID, {
      name: 'Raport godzinowy',
      description: 'Alarmy przypominające o raporcie WhatsApp 20 minut przed pełną godziną.',
      importance: Notifications.AndroidImportance.MAX,
      vibrationPattern: [0,700,250,700,500],
      enableVibrate: true,
      enableLights: true,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      bypassDnd: true,
      sound: 'default',
      showBadge: true
    });
  };

  const requestReportNotifications = async () => {
    if (Platform.OS === 'web') return false;
    const current = await Notifications.getPermissionsAsync();
    if (current.granted) return true;
    const requested = await Notifications.requestPermissionsAsync();
    return requested.granted;
  };

  const cancelReportNotifications = async () => {
    if (Platform.OS !== 'web') {
      const scheduled = await Notifications.getAllScheduledNotificationsAsync();
      const reportNotifications = scheduled.filter(
        item => item.content?.data?.type === 'work-report'
      );
      await Promise.all(reportNotifications.map(
        item => Notifications.cancelScheduledNotificationAsync(item.identifier)
      ));
    }
    await AsyncStorage.removeItem(REPORT_NOTIFICATION_IDS_KEY);
  };

  const scheduleReportNotifications = async () => {
    if (Platform.OS === 'web' || !ready) return;
    if (!reportsEnabled || !vehicleRegistration.trim()) {
      await cancelReportNotifications();
      return;
    }
    const granted = await requestReportNotifications();
    if (!granted) return;
    await ensureReportNotificationChannel();

    await cancelReportNotifications();
    const ids = [];
    const today = new Date();
    const startDay = monday(today);

    for (let weekOffset = 0; weekOffset < 2; weekOffset++) {
      const weekStart = addDays(startDay,weekOffset * 7);
      const key = iso(weekStart);
      const week = Array.isArray(weeks[key]) ? normalizeWeek(weeks[key], warehouse) : null;
      if (!week) continue;

      for (let di = 0; di < week.length; di++) {
        const day = week[di] && typeof week[di] === 'object' ? week[di] : null;
        if (!day || !Array.isArray(day.shifts)) continue;
        const shiftDate = addDays(weekStart,di);
        for (let si = 0; si < day.shifts.length; si++) {
          const shift = day.shifts[si];
          if (!shift || typeof shift !== 'object') continue;
          if (shift.person !== myPerson) continue;
          const weekTimes = weekConfigs[key]?.times
            || DEFAULT_TIMES[weekConfigs[key]?.hours || hours]
            || times;
          const shiftTimes = weekTimes;
          const startMin = parseHM(si === 0 ? shiftTimes.s1 : shiftTimes.s2);
          let endMin = parseHM(si === 0 ? shiftTimes.e1 : shiftTimes.e2);
          if (endMin <= startMin) endMin += 24 * 60;
          const shiftStart = new Date(shiftDate);
          shiftStart.setHours(Math.floor(startMin/60),startMin%60,0,0);
          const shiftEnd = new Date(shiftStart);
          shiftEnd.setMinutes(endMin);
          const first = new Date(shiftStart);
          first.setMinutes(40,0,0);
          if (first <= shiftStart) first.setHours(first.getHours()+1);

          for (let t = new Date(first); t < shiftEnd; t = new Date(t.getTime() + 3600000)) {
            if (t <= new Date()) continue;
            const notification = await Notifications.scheduleNotificationAsync({
              content: {
                title: '🚨 RAPORT GODZINOWY',
                body: `Za 20 min pełna godzina. ${PEOPLE[myPerson]?.name || ''}, przygotuj raport.`,
                sound: 'default',
                priority: Notifications.AndroidNotificationPriority.MAX,
                sticky: true,
                vibrate: [0,700,250,700,500],
                data: {type:'work-report', alarm:true}
              },
              trigger: {
                type: Notifications.SchedulableTriggerInputTypes.DATE,
                date: new Date(t),
                channelId: REPORT_NOTIFICATION_CHANNEL_ID
              }
            });
            ids.push(notification);
            await AsyncStorage.setItem(REPORT_NOTIFICATION_IDS_KEY,JSON.stringify(ids));
          }
        }
      }
    }
    await AsyncStorage.setItem(REPORT_NOTIFICATION_IDS_KEY,JSON.stringify(ids));
  };

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    let mounted = true;
    const openReportAlarm = async response => {
      const notification = response?.notification?.request;
      const type = notification?.content?.data?.type;
      const id = notification?.identifier;
      if (type !== 'work-report' || !mounted) return;
      if (id && handledReportNotificationRef.current === id) return;
      if (id) {
        try {
          const raw = await AsyncStorage.getItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY);
          const handled = raw ? JSON.parse(raw) : [];
          const handledIds = Array.isArray(handled) ? handled : (raw ? [raw] : []);
          if (handledIds.includes(id) || handledReportNotificationRef.current === id) return;
          const nextHandled = [id,...handledIds].filter(Boolean).slice(0,50);
          handledReportNotificationRef.current = id;
          await AsyncStorage.setItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY,JSON.stringify(nextHandled));
        } catch(e) {
          if (handledReportNotificationRef.current === id) return;
          handledReportNotificationRef.current = id;
        }
      }
      applyReportContinuity(reportStatusRef.current);
      setReportModal(false);
      setReportAlarm(true);
    };
    const sub = Notifications.addNotificationResponseReceivedListener(openReportAlarm);
    Notifications.getLastNotificationResponseAsync?.().then(openReportAlarm).catch(()=>{});
    return () => {
      mounted = false;
      sub.remove();
    };
  },[ready]);

  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    const timer = setTimeout(() => {
      scheduleReportNotifications().catch(error => {
        console.error('Nie udało się zaplanować alarmów raportu:', error);
      });
    }, 800);
    return () => clearTimeout(timer);
  },[ready,reportsEnabled,myPerson,weeks,weekConfigs,times,vehicleRegistration]);

  const cloudLogin = async () => {
    setAuthBusy(true); setCloudError('');
    try{
      await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'1');
      setRememberLogin(true);
      const user=await apiLogin(authEmail.trim(),authPassword);
      setCloudUser(user);
      setCloudRole(user?.role==='admin'?'admin':user?.role==='locator'?'locator':'employee');
      setGuestMode(false);
      setAuthPassword('');
      setCloudReady(true);
    }catch(e){
      setCloudError(e?.code==='INVALID_CREDENTIALS'?'Nieprawidłowy e-mail lub hasło.':'Nie udało się zalogować do centralnego serwera.');
    }finally{setAuthBusy(false);}
  };

  const cloudRegister = async () => {
    setAuthBusy(true); setCloudError('');
    try{
      const email=authEmail.trim();
      if(!email){setCloudError('Wpisz adres e-mail.');return;}
      if(authPassword.length<6){setCloudError('Hasło musi mieć co najmniej 6 znaków.');return;}
      const data=await api('/auth/register',{method:'POST',body:{email,password:authPassword,displayName:email.split('@')[0]}});
      await AsyncStorage.setItem('grafik-pracy-api-token-v1',data.token);
      setCloudUser(data.user);
      setCloudRole(data.user?.role==='admin'?'admin':data.user?.role==='locator'?'locator':'employee');
      setGuestMode(false);
      setAuthPassword('');
      setCloudReady(true);
    }catch(e){
      setCloudError(e?.code==='USER_ALREADY_EXISTS'?'Ten e-mail jest już zarejestrowany. Zamiast tworzyć konto, użyj ZALOGUJ SIĘ.':'Nie udało się utworzyć konta.');
    }finally{setAuthBusy(false);}
  };

  const cloudLogout = async () => {
    try{
      await stopVehicleLocationTracking();
      await AsyncStorage.setItem(REMEMBER_LOGIN_KEY,'0');
      setRememberLogin(false);
      await apiLogout();
      setCloudUser(null);
      setCloudRole('employee');
      setCloudReady(true);
    }catch(e){setCloudError('Nie udało się bezpiecznie wylogować. Spróbuj ponownie.');}
  };

  useEffect(() => {
    if (!ready || cloudRole !== 'admin' || readOnly) return;
    if (!weeks[wkKey] && !weekConfigs[wkKey] && !weekSetup && dismissedWeekSetupKey !== wkKey) {
      setWeekSetup(weekStart);
      setWeekSetupHours(hours);
      setWeekSetupRotation(rotation);
      setWeekSetupWarehouse(warehouse);
    }
  },[ready,cloudRole,readOnly,wkKey,weeks,weekConfigs,weekSetup,dismissedWeekSetupKey,hours,rotation,warehouse]);

  const setWeek = updater => {
    setWeeks(prev => ({
      ...prev,
      [wkKey]: typeof updater === 'function' ? updater(cloneWeek(prev[wkKey] || currentWeek)) : updater
    }));
  };

  const changeHours = h => {
    if (readOnly) return;
    setWeekConfigs(prev=>({...prev,[wkKey]:{
      ...(prev[wkKey]||{}),
      hours:h,
      times:DEFAULT_TIMES[h],
      rotation:prev[wkKey]?.rotation||rotation,
      warehouse:prev[wkKey]?.warehouse||warehouse
    }}));
  };

  const dayHasPassed = dayIndex => {
    const date = addDays(weekStart, dayIndex);
    const now = new Date();
    const today = new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const d = new Date(date.getFullYear(),date.getMonth(),date.getDate());
    return d < today;
  };

  const conditionApplies = (c, person, dayIndex, shiftIndex) => {
    if (c.person && c.person !== person) return false;
    if (c.dayIndex !== undefined && c.dayIndex !== null && Number(c.dayIndex) !== dayIndex) return false;
    if (c.shift && Number(c.shift) !== shiftIndex+1) return false;
    return true;
  };

  const generateAdvancedWeek = () => {
    const result = cloneWeek(currentWeek);
    // Preserve completed days, manual assignments and explicit locked assignments.
    // These are facts, not generator suggestions. The generator may only report
    // rule conflicts against them - it must never silently overwrite them.
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{
      if (dayHasPassed(di) || s.locked || s.manual) return;
      s.person = null;
    }));

    const slots=[];
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{
      if (dayHasPassed(di) || s.locked) return;
      // A manually marked OFF vacancy is intentionally reopenable for the
      // generator. A manual replacement remains immutable.
      const autoFillOff = s.off === true && s.person === null && s.manual === true;
      if (s.manual && !autoFillOff) return;
      const forcedOff = conditions.some(c=>c.type==='off' && !c.person && conditionApplies(c,'',di,si));
      if (!forcedOff) slots.push({di,si,offOriginalPerson:s.offOriginalPerson || s.recoverPerson || null});
    }));

    const counts={P:0,M:0,L:0};
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{ if(s?.person) counts[s.person]++; }));

    // Targets must describe the intended clean week, not the current mutable state.
    // Otherwise a locked/historical recovery shift becomes part of the next target
    // and the same recover debt gets added again on every regeneration.
    const baseWeek=generateWeek(currentWeekConfig.rotation || rotation,currentWeekWarehouse);
    const baseTargetCounts={P:0,M:0,L:0};
    baseWeek.forEach(d=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach(s=>{if(s?.person) baseTargetCounts[s.person]++;}));

    const targets={P:null,M:null,L:null};
    conditions.filter(c=>c.type==='count').forEach(c=>{if(c.person) targets[c.person]=Number(c.value)||0;});
    // Recovery debt is an independent business ledger. The generator is strictly
    // read-only: it may consume the balance when calculating targets, but never
    // creates, settles, clears or edits ledger entries.
    const recoveryBalancesSnapshot={P:0,M:0,L:0,...recoveryBalances};
    PERSON_KEYS.forEach(p=>{
      const baseTarget=targets[p]===null?baseTargetCounts[p]:targets[p];
      const recoveryTarget=Math.max(0,Number(recoveryBalancesSnapshot[p])||0);
      targets[p]=baseTarget+recoveryTarget;
    });

    // Apply hard MUST assignments first. Conflicting MUST/OFF/FORBID rules are reported.
    const mustErrors=[];
    const mustSlots=new Map();
    conditions.filter(c=>c.type==='must').forEach(c=>{
      if(!c.person || c.dayIndex===undefined || !c.shift) return;
      const si=Number(c.shift)-1, di=Number(c.dayIndex), s=result[di]?.shifts?.[si];
      if(!s) return;
      const slotKey=di + '-' + si;
      const previous=mustSlots.get(slotKey);
      if(previous && previous !== c.person){
        mustErrors.push(`${DAYS[di]} ${si+1}: sprzeczne MUST (${PEOPLE[previous].name} / ${PEOPLE[c.person].name})`);
        return;
      }

      // A manual/locked assignment is immutable. If a MUST disagrees with it,
      // surface the contradiction instead of overwriting the user's decision.
      if(s.locked || s.manual || dayHasPassed(di)){
        if(s.person !== c.person){
          mustErrors.push(`${DAYS[di]} ${si+1}: MUST dla ${PEOPLE[c.person].name} koliduje z istniejącą blokadą (${s.person ? PEOPLE[s.person].name : 'wolna zmiana'})`);
        }
        return;
      }

      if(conditions.some(x=>x.type==='off' && conditionApplies(x,c.person,di,si))){
        mustErrors.push(`${PEOPLE[c.person].name}: ${DAYS[di]} ${si+1} ma jednocześnie OFF i MUST`);
        return;
      }
      if(conditions.some(x=>x.type==='forbid' && conditionApplies(x,c.person,di,si))){
        mustErrors.push(`${PEOPLE[c.person].name}: ${DAYS[di]} ${si+1} ma jednocześnie FORBID i MUST`);
        return;
      }
      mustSlots.set(slotKey,c.person);
      s.person=c.person;
    });
    // Validate immutable/manual facts against all hard OFF/FORBID rules.
    // This is intentionally done after MUST processing so partially filled weeks
    // cannot hide a contradiction behind a skipped slot.
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{
      if(!s.person) return;
      const globalOff = conditions.some(c=>c.type==='off' && !c.person && conditionApplies(c,'',di,si));
      if(globalOff){
        mustErrors.push(`${DAYS[di]} ${si+1}: ${PEOPLE[s.person].name} jest obsadzony mimo globalnego OFF`);
      }
      if(conditions.some(c=>c.type==='off' && conditionApplies(c,s.person,di,si))){
        mustErrors.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1} ma OFF przy istniejącej obsadzie`);
      }
      if(conditions.some(c=>c.type==='forbid' && conditionApplies(c,s.person,di,si))){
        mustErrors.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1} łamie NIE MOŻE`);
      }
    }));

    // Rebuild counts after MUST assignments.
    PERSON_KEYS.forEach(p=>{counts[p]=0;});
    result.forEach(d=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach(s=>{if(s?.person) counts[s.person]++;}));

    // Determine the physical capacity for each person before filling.
    // One employee can receive at most one automatically generated shift per day
    // unless the explicit 24h option allows both shifts.
    // Existing manual/locked/past assignments count toward the target, while only
    // legal, still-open days contribute additional automatic capacity.
    const capacityWarnings=[];
    const effectiveTargets={...targets};
    PERSON_KEYS.forEach(p=>{
      const availableSlots=slots.filter(slot=>{
        const {di,si}=slot;
        const slotState=result[di].shifts[si];
        if (slotState.person) return false;
        if (!canAssignPersonToDay(result[di].shifts,p,allow24h)) return false;
        if (conditions.some(c=>c.type==='off' && conditionApplies(c,p,di,si))) return false;
        if (conditions.some(c=>c.type==='forbid' && conditionApplies(c,p,di,si))) return false;
        if (slot.offOriginalPerson && p===slot.offOriginalPerson) return false;
        return true;
      });
      const maxAvailable=counts[p]+maxAdditionalAssignments(
        availableSlots.map(slot=>({dayIndex:slot.di,shiftIndex:slot.si})),
        allow24h
      );
      const requestedTarget=targets[p];
      if(requestedTarget!==null && requestedTarget>maxAvailable){
        effectiveTargets[p]=Math.max(counts[p],Math.min(requestedTarget,maxAvailable));
        capacityWarnings.push(
          `${PEOPLE[p].name}: wymagane ${requestedTarget} zmian, możliwe maksymalnie ${maxAvailable}. Zaplanowano ${effectiveTargets[p]}.`
        );
      } else if(requestedTarget!==null){
        effectiveTargets[p]=Math.max(counts[p],requestedTarget);
      }
    });

    // Fill remaining slots using the effective targets, respecting soft capacity
    // limits and hard prohibitions. The clipped value is the real plan target; the
    // raw target is only an upper bound for the weekly demand model.
    for (const slot of slots) {
      const s=result[slot.di].shifts[slot.si];
      if (s.person) continue;
      const candidates=PERSON_KEYS.filter(person=>{
        if(conditions.some(c=>c.type==='off' && conditionApplies(c,person,slot.di,slot.si))) return false;
        if(conditions.some(c=>c.type==='forbid' && conditionApplies(c,person,slot.di,slot.si))) return false;
        // Never send the employee back onto the exact OFF vacancy they created.
        if(slot.offOriginalPerson && person === slot.offOriginalPerson) return false;
        const effectiveTarget = effectiveTargets[person] ?? targets[person];
        if(effectiveTarget !== null && counts[person] >= effectiveTarget) return false;
        // Don't put the same person twice in a day unless explicitly forced.
        if(!canAssignPersonToDay(result[slot.di].shifts,person,allow24h)) return false;
        return true;
      });
      candidates.sort((a,b)=>{
        const ta=targets[a]===null?999:targets[a], tb=targets[b]===null?999:targets[b];
        const pa=conditions.some(c=>c.type==='prefer' && conditionApplies(c,a,slot.di,slot.si))?1:0;
        const pb=conditions.some(c=>c.type==='prefer' && conditionApplies(c,b,slot.di,slot.si))?1:0;
        return (pb-pa) || ((counts[a]/Math.max(1,ta))-(counts[b]/Math.max(1,tb)));
      });
      if(candidates.length){
        s.person=candidates[0];
        s.manual=false;
        // Keep the OFF metadata so the administrator can see why this slot
        // was reopened, but the assigned replacement becomes the active person.
        counts[candidates[0]]++;
      }
    }
    const unmet=[];
    Object.entries(effectiveTargets).forEach(([p,target])=>{if(target!==null && counts[p]!==target) unmet.push(`${PEOPLE[p].name}: ${counts[p]}/${target} zmian`);});
    const forbiddenBroken=[];
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{
      if(s.person && conditions.some(c=>c.type==='forbid' && conditionApplies(c,s.person,di,si))) forbiddenBroken.push(`${PEOPLE[s.person].name}: ${DAYS[di]} ${si+1}`);
    }));
    if(mustErrors.length || unmet.length || forbiddenBroken.length){
      Alert.alert('Nie udało się spełnić wszystkich warunków', [...mustErrors,...unmet,...forbiddenBroken].join('\n') || 'Spróbuj zmienić warunki.');
      return null;
    }
    if(capacityWarnings.length){
      Alert.alert(
        'Grafik wygenerowany z ostrzeżeniem',
        ['Nie udało się zaplanować wszystkich wymaganych zmian.',...capacityWarnings].join('\n')
      );
    }
    // Apply requested replacement for days off.
    result.forEach((d,di)=>(Array.isArray(d?.shifts)?d.shifts:[]).forEach((s,si)=>{
      if(s.person===null) s.manual=false;
    }));
    return result;
  };

  const validateGeneratedWeek = (result, sourceWeek) => {
    const errors=[];
    if (!Array.isArray(result)) return ['Generator zwrócił nieprawidłowy grafik.'];
    result.forEach((day,di)=>{
      (day?.shifts || []).forEach((shift,si)=>{
        const original=sourceWeek?.[di]?.shifts?.[si];
        if (original && (original.locked || original.manual) && original.person !== shift.person) errors.push(`Niedozwolone nadpisanie ręcznej/blokowanej zmiany: ${DAYS[di]} / zmiana ${si+1}`);
        if (!shift.person) return;
        if (conditions.some(c=>c.type==='off' && conditionApplies(c,shift.person,di,si))) errors.push(`OFF konflikt: ${PEOPLE[shift.person]?.name || shift.person} w ${DAYS[di]} / zmiana ${si+1}`);
        if (conditions.some(c=>c.type==='forbid' && conditionApplies(c,shift.person,di,si))) errors.push(`FORBID konflikt: ${PEOPLE[shift.person]?.name || shift.person} w ${DAYS[di]} / zmiana ${si+1}`);
      });
    });
    conditions.filter(c=>c.type==='must' && c.person && c.dayIndex!==undefined && c.shift!==undefined).forEach(c=>{
      const di=Number(c.dayIndex), si=Number(c.shift)-1, target=result?.[di]?.shifts?.[si];
      if (target && target.person !== c.person) errors.push(`MUST konflikt: ${DAYS[di]} / zmiana ${si+1}`);
    });
    return [...new Set(errors)];
  };

  const regenerate = () => {
    if (readOnly) return;
    Alert.alert('Wygenerować grafik?', 'Generator uwzględni blokady, dni wolne oraz ustawione warunki.', [
      {text:'Anuluj',style:'cancel'},
      {text:'Generuj',onPress:()=>{
        const generated=generateAdvancedWeek();
        if(!generated) return;
        const errors=validateGeneratedWeek(generated,currentWeek);
        if(errors.length){
          Alert.alert('Nieprawidłowy grafik',errors.join('\n'));
          return;
        }
        setWeek(generated);
      }}
    ]);
  };

  const updateShift = (dayIndex,shiftIndex,patch) => {
    if (readOnly) return;
    setWeek(w => w.map((day,di) => di !== dayIndex ? day : ({
      ...day,
      shifts:(day.shifts || []).map((shift,si) => si !== shiftIndex ? shift : ({
        ...shift,
        ...patch,
        manual:true
      }))
    })));
  };

  const removeShift = (dayIndex,shiftIndex) => {
    if (readOnly) return;
    updateShift(dayIndex,shiftIndex,{person:null});
  };

  const toggleLock = (dayIndex,shiftIndex) => {
    if (readOnly) return;
    setWeek(w => w.map((day,di) => di !== dayIndex ? day : ({
      ...day,
      shifts:(day.shifts || []).map((shift,si) => si !== shiftIndex ? shift : ({
        ...shift,
        locked:!shift.locked
      }))
    })));
  };

  const openOff = (dayIndex,shiftIndex) => {
    if(readOnly || dayHasPassed(dayIndex)) return;
    const sh=currentWeek[dayIndex]?.shifts?.[shiftIndex];
    setOffMode('plain'); setOffReplacement(''); setOffModal({dayIndex,shiftIndex,person:sh?.person||null});
  };

  const appendRecoveryLedger = (person, delta, reason, meta={}) => {
    if (!person || !PERSON_KEYS.includes(person) || !Number.isFinite(Number(delta)) || Number(delta) === 0) return;
    setRecoveryLedger(prev => [{id:`${Date.now()}-${Math.random().toString(36).slice(2,10)}`,person,delta:Number(delta),reason,...meta,createdAt:new Date().toISOString()},...prev].slice(0,500));
  };

  const confirmRecovery = person => {
    if (readOnly || !PERSON_KEYS.includes(person)) return;
    if (recoveryConfirmLockRef.current[person]) return;
    const current = Number(recoveryBalances[person]) || 0;
    if (current <= 0) return;
    recoveryConfirmLockRef.current[person] = true;
    setRecoveryBalances(prev => ({...prev,[person]:Math.max(0,(Number(prev[person])||0)-1)}));
    appendRecoveryLedger(person,-1,'recovery-confirmed');
    setTimeout(() => {
      recoveryConfirmLockRef.current[person] = false;
    }, 0);
  };

  const adjustRecoveryBalance = (person, delta, reasonText='') => {
    if (readOnly || !PERSON_KEYS.includes(person)) return;
    const change = Number(delta);
    if (!Number.isFinite(change) || change === 0) return;
    const current = Number(recoveryBalances[person]) || 0;
    const next = Math.max(0,current + change);
    const applied = next - current;
    if (applied === 0) return;
    setRecoveryBalances(prev => ({...prev,[person]:next}));
    appendRecoveryLedger(person,applied,'manual-correction',{metaReason:reasonText});
  };

  const saveOff = () => {
    if(!offModal) return;
    const {dayIndex,shiftIndex}=offModal;
    const previousShift=currentWeek[dayIndex]?.shifts?.[shiftIndex] || null;
    const previousRecoveryPerson = previousShift?.off === true && previousShift?.offMode === 'recover'
      ? (previousShift.offOriginalPerson || previousShift.recoverPerson || null)
      : null;
    // When editing an existing recovery OFF, the debt belongs to the original
    // employee, not to a replacement currently displayed in the shift.
    const recoveryPerson = offMode === 'recover'
      ? (previousRecoveryPerson || previousShift?.person || null)
      : null;
    setWeek(w=>{
      const sh=w[dayIndex].shifts[shiftIndex];
      sh.person=offReplacement || null;
      sh.off=true;
      sh.offMode=offMode;
      sh.replacement=offReplacement||null;
      sh.offOriginalPerson=recoveryPerson || null;
      sh.recoverPerson=recoveryPerson || null;
      sh.manual=true;
      return w;
    });
    if (previousRecoveryPerson && previousRecoveryPerson !== recoveryPerson) {
      const currentDebt=Number(recoveryBalances[previousRecoveryPerson])||0;
      if (currentDebt > 0) {
        setRecoveryBalances(prev => ({...prev,[previousRecoveryPerson]:Math.max(0,(Number(prev[previousRecoveryPerson])||0)-1)}));
        appendRecoveryLedger(previousRecoveryPerson,-1,'off-recover-reverted',{dayIndex,shiftIndex});
      }
    }
    if (offMode === 'recover' && recoveryPerson && previousRecoveryPerson !== recoveryPerson) {
      setRecoveryBalances(prev => ({...prev,[recoveryPerson]:(Number(prev[recoveryPerson])||0)+1}));
      appendRecoveryLedger(recoveryPerson,1,'off-recover',{dayIndex,shiftIndex});
    }
    if(offReplacement){
      Alert.alert('Zastępstwo zapisane', `${PEOPLE[offReplacement].name} zastępuje na tej zmianie.`);
    }
    setOffModal(null);
  };

  const submitSwap = async () => {
    if(!swapModal || !swapTarget || !cloudUser) return;
    const sourceDay=Number(swapModal.dayIndex);
    const sourceShift=Number(swapModal.shiftIndex)+1;
    if(sourceDay === Number(swapTargetDay) && sourceShift === Number(swapTargetShift)){
      Alert.alert('Nieprawidłowa zamiana','Nie można zaproponować zamiany zmiany z nią samą.');
      return;
    }
    const sourceShiftData=currentWeek[sourceDay]?.shifts?.[sourceShift-1];
    if(!sourceShiftData || !sourceShiftData.person){
      Alert.alert('Nieprawidłowa zamiana','Zmiana, z której tworzysz propozycję, nie ma przypisanego pracownika.');
      return;
    }
    if(cloudRole !== 'admin' && (sourceShiftData.person !== myPerson || swapModal.person !== myPerson)){
      Alert.alert('Nieprawidłowa zamiana','Pracownik może proponować zamianę tylko ze swojej zmiany.');
      return;
    }
    const targetShift=currentWeek[swapTargetDay]?.shifts?.[swapTargetShift-1];
    if(!targetShift || targetShift.person!==swapTarget){
      Alert.alert('Nieprawidłowa zamiana','Wybierz zmianę, na której wybrany pracownik faktycznie pracuje.');
      return;
    }
    if(dayHasPassed(swapModal.dayIndex) || dayHasPassed(swapTargetDay)){
      Alert.alert('Nie można','Nie można proponować zamiany z dniem, który już minął.');
      return;
    }
    const proposal={
      fromUid:cloudUser.uid,
      fromEmail:cloudUser.email || '',
      weekKey:wkKey,
      fromPerson:swapModal.person || null,
      fromDay:swapModal.dayIndex,
      fromShift:swapModal.shiftIndex+1,
      fromExpectedPerson:swapModal.person || null,
      toPerson:swapTarget,
      toDay:swapTargetDay,
      toShift:swapTargetShift,
      toExpectedPerson:swapTarget,
      status:'pending',
      createdAt:new Date().toISOString()
    };
    try {
      if(CENTRAL_API_ENABLED && db) await addDoc(collection(db,'proposals'),proposal);
      else setProposals(p=>[{id:`${Date.now()}`,...proposal},...p]);
      setSwapModal(null); setSwapTarget('');
      Alert.alert('Wysłano','Propozycja zamiany czeka na zatwierdzenie administratora.');
    } catch(e){ setCloudError('Nie udało się wysłać propozycji. Kod: ' + (e?.code || 'unknown')); }
  };

  const approveProposal = async proposal => {
    if(readOnly || proposal.status !== 'pending') return;
    const proposalWeekKey=proposal.weekKey || wkKey;
    const proposalWeek=weeks[proposalWeekKey];
    if(!proposalWeek){
      Alert.alert('Nie można','Tydzień z propozycji zamiany nie jest już dostępny.');
      return;
    }
    const fromDay=Number(proposal.fromDay), toDay=Number(proposal.toDay);
    const fromShift=Number(proposal.fromShift), toShift=Number(proposal.toShift);
    const parts=String(proposalWeekKey).split('-').map(Number);
    const proposalWeekStart=new Date(parts[0],parts[1]-1,parts[2]);
    const now=new Date();
    const today=new Date(now.getFullYear(),now.getMonth(),now.getDate());
    const a=proposalWeek[fromDay]?.shifts?.[fromShift-1];
    const b=proposalWeek[toDay]?.shifts?.[toShift-1];
    const expectedA=proposal.fromExpectedPerson ?? proposal.fromPerson ?? null;
    const expectedB=proposal.toExpectedPerson ?? proposal.toPerson ?? null;
    const aMatches=a && a.person===expectedA;
    const bMatches=b && b.person===expectedB;
    const fromDate=new Date(proposalWeekStart); fromDate.setDate(fromDate.getDate()+fromDay);
    const toDate=new Date(proposalWeekStart); toDate.setDate(toDate.getDate()+toDay);
    if(!a || !b || !aMatches || !bMatches || fromDate < today || toDate < today){
      Alert.alert('Propozycja nieaktualna','Grafik zmienił się od czasu wysłania propozycji. Zamiana nie została wykonana.');
      return;
    }
    if(a.locked || b.locked){
      Alert.alert('Nie można','Jedna ze zmian jest zablokowana.');
      return;
    }
    try {
      if(CENTRAL_API_ENABLED && db) {
        const proposalRef=doc(db,'proposals',proposal.id);
        const scheduleRef=doc(db,'schedules',proposalWeekKey);
        const committedWeek=await runTransaction(db,async tx=>{
          const proposalSnap=await tx.get(proposalRef);
          if(!proposalSnap.exists() || proposalSnap.data()?.status !== 'pending') {
            throw new Error('proposal-not-pending');
          }
          const scheduleSnap=await tx.get(scheduleRef);
          if(!scheduleSnap.exists()) throw new Error('schedule-missing');
          const scheduleData=scheduleSnap.data() || {};
          const currentMap=scheduleData.shifts && typeof scheduleData.shifts === 'object'
            ? scheduleData.shifts
            : weekToShiftMap(scheduleData.week || [],proposalWeekKey);
          const source=shiftMapToWeek(currentMap,proposalWeek,proposalWeekKey);
          const x=source?.[fromDay]?.shifts?.[fromShift-1];
          const y=source?.[toDay]?.shifts?.[toShift-1];
          if(!x || !y || x.person!==expectedA || y.person!==expectedB || x.locked || y.locked) {
            throw new Error('proposal-stale');
          }
          const next=cloneWeek(source);
          const nx=next[fromDay].shifts[fromShift-1], ny=next[toDay].shifts[toShift-1];
          const xp=nx.person; nx.person=ny.person; ny.person=xp; nx.manual=true; ny.manual=true;
          const nextMap=weekToShiftMap(next,proposalWeekKey);
          tx.update(scheduleRef,{shifts:nextMap,updatedAt:serverTimestamp(),updatedBy:cloudUser?.uid||null});
          tx.update(proposalRef,{status:'approved',approvedAt:new Date().toISOString(),approvedBy:cloudUser?.uid||null});
          return next;
        });
        setWeeks(prev=>({...prev,[proposalWeekKey]:committedWeek}));
      } else {
        const source=weeks[proposalWeekKey];
        if(!source) throw new Error('schedule-missing');
        const next=cloneWeek(source);
        const x=next[fromDay]?.shifts?.[fromShift-1], y=next[toDay]?.shifts?.[toShift-1];
        if(!x || !y || x.person!==expectedA || y.person!==expectedB || x.locked || y.locked) {
          Alert.alert('Propozycja nieaktualna','Grafik zmienił się od czasu wysłania propozycji. Zamiana nie została wykonana.');
          return;
        }
        const xp=x.person; x.person=y.person; y.person=xp; x.manual=true; y.manual=true;
        setWeeks(prev=>({...prev,[proposalWeekKey]:next}));
        setProposals(p=>p.map(item=>item.id===proposal.id?{...item,status:'approved'}:item));
      }
    } catch(e){setCloudError('Nie udało się zatwierdzić zamiany. Kod: ' + (e?.code || 'unknown'));}
  };

  const rejectProposal = async id => {
    if (readOnly) return;
    try {
      if(CENTRAL_API_ENABLED && db) {
        const proposalRef=doc(db,'proposals',id);
        await runTransaction(db,async tx=>{
          const snap=await tx.get(proposalRef);
          if(!snap.exists() || snap.data()?.status !== 'pending') throw new Error('proposal-not-pending');
          tx.update(proposalRef,{status:'rejected',rejectedAt:new Date().toISOString(),rejectedBy:cloudUser?.uid||null});
        });
      } else {
        setProposals(p=>p.map(x=>x.id===id && x.status==='pending'?{...x,status:'rejected'}:x));
      }
    } catch(e){setCloudError('Nie udało się odrzucić propozycji. Kod: ' + (e?.code || e?.message || 'unknown'));}
  };

  const changeRotation = k => {
    if (readOnly) return;
    const currentRotation = weekConfigs[wkKey]?.rotation || rotation;
    if (k === currentRotation) return;
    setRotation(k);
    setWeekConfigs(prev=>({...prev,[wkKey]:{...(prev[wkKey]||{}),hours:prev[wkKey]?.hours||hours,times:prev[wkKey]?.times||times,rotation:k,warehouse:prev[wkKey]?.warehouse||warehouse}}));
    setWeeks(prev => {
      const existing = prev[wkKey];
      if (!existing) return {...prev,[wkKey]:generateWeek(k,warehouse)};
      const next = cloneWeek(existing);
      next.forEach(d => d.shifts.forEach(s => {
        if (s.manual || s.locked || s.person === 'L') return;
        if (s.person === 'P') s.person = 'M';
        else if (s.person === 'M') s.person = 'P';
      }));
      return {...prev,[wkKey]:next};
    });
  };

  const openWeekSetup = next => {
    setWeekSetup(next);
    const key=iso(next), cfg=weekConfigs[key];
    setWeekSetupHours(cfg?.hours || 10);
    setWeekSetupRotation(cfg?.rotation || rotation);
    setWeekSetupWarehouse(cfg?.warehouse || warehouse);
  };
  const confirmWeekSetup = () => {
    if(!weekSetup || readOnly) return;
    const setupDate = weekSetup instanceof Date ? weekSetup : new Date(weekSetup?.weekStart || weekSetup);
    if (Number.isNaN(setupDate.getTime())) return;
    const key=iso(setupDate);
    const cfg={hours:weekSetupHours,rotation:weekSetupRotation,warehouse:weekSetupWarehouse,times:DEFAULT_TIMES[weekSetupHours]};
    setWeekConfigs(prev=>({...prev,[key]:cfg}));
    setHours(weekSetupHours);
    setRotation(weekSetupRotation);
    setWarehouse(weekSetupWarehouse);
    setTimes(DEFAULT_TIMES[weekSetupHours]);
    setWeeks(prev=>({...prev,[key]:prev[key]||generateWeek(weekSetupRotation,weekSetupWarehouse)}));
    setWeekStart(weekSetup);
    setDismissedWeekSetupKey(key);
    setWeekSetup(null);
  };
  const moveWeek = n => { const next=addDays(weekStart,n*7); const key=iso(next); if(weeks[key]||weekConfigs[key]) { setWeekStart(next); return; } const currentKey=iso(monday(new Date())); const nextKey=iso(addDays(monday(new Date()),7)); if(cloudRole==='admin' && !readOnly && (key===currentKey || key===nextKey)) openWeekSetup(next); else setWeekStart(next); };
  const todayWeek = () => { const next=monday(new Date()); const key=iso(next); if(weeks[key]||weekConfigs[key]) setWeekStart(next); else if(cloudRole==='admin' && !readOnly) openWeekSetup(next); else setWeekStart(next); };

  const totals = useMemo(() => {
    const result = {
      all:{shifts:0,hours:0,money:0},
      P:{shifts:0,hours:0,money:0},
      M:{shifts:0,hours:0,money:0},
      L:{shifts:0,hours:0,money:0}
    };
    currentWeek.forEach(d => (Array.isArray(d?.shifts)?d.shifts:[]).forEach(s => {
      if (!s.person) return;
      result.all.shifts++;
      result.all.hours += currentWeekHours;
      const rate = RATES[currentWeekHours] ?? RATES[10];
      result.all.money += rate;
      // Legacy/cloud schedules may contain a person key that is not one of
      // the built-in P/M/L summary buckets. Count the shift globally, but
      // never dereference a missing per-person bucket during render.
      const personTotals = result[s.person];
      if (personTotals) {
        personTotals.shifts++;
        personTotals.hours += currentWeekHours;
        personTotals.money += rate;
      }
    }));
    return result;
  },[currentWeek,currentWeekHours]);

  const newWeek = () => moveWeek(1);

  const resetAll = () => {
    if (readOnly) return;
    Alert.alert('Wyczyścić dane?','Usunie zapisane grafiki i ustawienia tej aplikacji.',[
      {text:'Anuluj',style:'cancel'},
      {text:'Wyczyść',style:'destructive',onPress:async()=>{
        try {
          if (locationTracking || cloudRole === 'locator') {
            await stopVehicleLocationTracking();
          }
          await cancelReportNotifications();
        } catch (error) {
          console.error('Nie udało się zatrzymać usług przed resetem danych:', error);
          Alert.alert('Nie wyczyszczono danych','Nie udało się bezpiecznie zatrzymać GPS lub powiadomień. Spróbuj ponownie.');
          return;
        }
        await Promise.all([
          AsyncStorage.removeItem(KEY),
          AsyncStorage.removeItem(LEGACY_KEY),
          AsyncStorage.removeItem(REPORT_PREFS_KEY),
          AsyncStorage.removeItem(REPORT_NOTIFICATION_IDS_KEY),
          AsyncStorage.removeItem(REPORT_LAST_HANDLED_NOTIFICATION_KEY),
          AsyncStorage.removeItem(CHAT_LOCAL_KEY),
          AsyncStorage.removeItem(REPORT_HISTORY_KEY),
          AsyncStorage.removeItem(REMEMBER_LOGIN_KEY),
          AsyncStorage.removeItem(LOCATION_CONFIG_KEY)
        ]);
        setWeeks({});
        setWeekConfigs({});
        setAutoGenerateWeeks(false);
        setPin('');
        setPinEnabled(false);
        setHours(10);
        setRotation('P');
        setWarehouse('PNT B');
        setTimes(DEFAULT_TIMES[10]);
        setDark(true);
        setPersonColors({P:PEOPLE.P.color,M:PEOPLE.M.color,L:PEOPLE.L.color});
        setConditions([...DEFAULT_BUSINESS_CONDITIONS]);
        setProposals([]);
        setMyPerson('P');
        setVehicleRegistration('');
        setReportGroupLink('');
        setReportsEnabled(true);
        setReportHistory([]);
        setWarehouseGeo({});
        setRecoveryBalances({P:0,M:0,L:0});
        setRecoveryLedger([]);
        setChatMessages([]);
        setRememberLogin(true);
        setLocationTracking(false);
        setLocationBusy(false);
      }}
    ]);
  };

  const buildBackupPayload = () => ({
    app:'Grafik Pracy',
    version:5,
    exportedAt:new Date().toISOString(),
    hours,rotation,warehouse,weeks,weekConfigs,autoGenerateWeeks,allow24h,pin,pinEnabled,dark,
    times,personColors,conditions,proposals,myPerson,
    vehicleRegistration,reportGroupLink,reportsEnabled,reportHistory,warehouseGeo,
    recoveryBalances,recoveryLedger,chatMessages
  });

  const createBackup = () => {
    setBackupText(JSON.stringify(buildBackupPayload(),null,2));
    setBackupModal(true);
  };

  const shareBackup = async () => {
    try {
      await Share.share({message:JSON.stringify(buildBackupPayload())});
    } catch(e) {
      Alert.alert('Błąd','Nie udało się udostępnić kopii.');
    }
  };

  const restoreBackup = () => {
    try {
      const data = JSON.parse(backupText);
      const validHours = value => value === 10 || value === 12;
      const validRotation = value => value === 'P' || value === 'M';
      const validWeekConfigs = value => isValidWeekIdMap(value) && Object.entries(value).every(([key,config]) => (
        config && typeof config === 'object' && !Array.isArray(config)
        && (config.hours === undefined || validHours(config.hours))
        && (config.rotation === undefined || validRotation(config.rotation))
        && (config.warehouse === undefined || typeof config.warehouse === 'string')
        && (config.times === undefined || (
          config.times && typeof config.times === 'object' && !Array.isArray(config.times)
          && ['s1','e1','s2','e2'].every(field => typeof config.times[field] === 'string' && /^\d{2}:\d{2}$/.test(config.times[field]))
        ))
      ));
      const validBalances = value => value && typeof value === 'object'
        && PERSON_KEYS.every(key => Number.isFinite(Number(value[key] ?? 0)) && Number(value[key] ?? 0) >= 0);
      const validLedger = value => Array.isArray(value) && value.length <= 500
        && value.every(entry => entry && typeof entry === 'object'
          && PERSON_KEYS.includes(entry.person)
          && Number.isFinite(Number(entry.delta))
          && Number(entry.delta) !== 0
          && typeof entry.reason === 'string'
          && String(entry.id || '').length > 0);
      if (!data || data.app !== 'Grafik Pracy' || Number(data.version) !== 5) throw new Error('bad-version');
      if (!validHours(data.hours) || !validRotation(data.rotation) || !isValidScheduleWeekMap(data.weeks) || !validWeekConfigs(data.weekConfigs || {}) || !isValidScheduleConditions(data.conditions || []) || !validBalances(data.recoveryBalances || {}) || !validLedger(data.recoveryLedger || [])) {
        throw new Error('bad-schema');
      }
      setHours(data.hours);
      setRotation(data.rotation || 'P');
      setWarehouse(data.warehouse || 'PNT B');
      setWeeks(normalizeWeeksMap(data.weeks));
      setWeekConfigs(data.weekConfigs || {});
      setAutoGenerateWeeks(!!data.autoGenerateWeeks);
      setAllow24h(data.allow24h === true);
      setPin(data.pin || '');
      setPinEnabled(!!data.pinEnabled);
      setDark(data.dark !== false);
      setPersonColors({...{P:PEOPLE.P.color,M:PEOPLE.M.color,L:PEOPLE.L.color},...(data.personColors || {})});
      const restoredConditions = Array.isArray(data.conditions) ? data.conditions : [];
      const hasSundayL1 = restoredConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===1);
      const hasSundayL2 = restoredConditions.some(c=>c.type==='must' && c.person==='L' && Number(c.dayIndex)===6 && Number(c.shift)===2);
      setConditions([
        ...(hasSundayL1 ? [] : [DEFAULT_BUSINESS_CONDITIONS[0]]),
        ...(hasSundayL2 ? [] : [DEFAULT_BUSINESS_CONDITIONS[1]]),
        ...restoredConditions
      ]);
      setProposals(Array.isArray(data.proposals) ? data.proposals : []);
      setMyPerson(PERSON_KEYS.includes(data.myPerson) ? data.myPerson : 'P');
      setVehicleRegistration(data.vehicleRegistration || '');
      setReportGroupLink(data.reportGroupLink || '');
      setReportsEnabled(data.reportsEnabled !== false);
      setReportHistory(Array.isArray(data.reportHistory) ? data.reportHistory : []);
      setWarehouseGeo(data.warehouseGeo || {});
      setRecoveryBalances({...{P:0,M:0,L:0},...(data.recoveryBalances || {})});
      setRecoveryLedger(Array.isArray(data.recoveryLedger) ? data.recoveryLedger : []);
      setChatMessages(Array.isArray(data.chatMessages) ? data.chatMessages : []);
      setTimes(data.times?.[data.hours || 10] || DEFAULT_TIMES[data.hours || 10]);
      setBackupModal(false);
      Alert.alert('Gotowe','Kopia została przywrócona.');
    } catch(e) {
      Alert.alert('Nieprawidłowa kopia','Wklej pełny plik JSON wyeksportowany z aplikacji.');
    }
  };

  const shareFile = async (uri, mimeType, title) => {
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert('Udostępnianie niedostępne','Na tym urządzeniu nie można otworzyć menu udostępniania.');
        return;
      }
      await Sharing.shareAsync(uri, {mimeType, dialogTitle:title});
    } catch(e) {
      Alert.alert('Błąd','Nie udało się udostępnić pliku.');
    }
  };

  const exportJpg = async () => {
    try {
      if (!exportRef.current) return;
      const targetWidth = shareOrientation==='landscape' ? 1440 : 1000;
      const uri = await captureRef(exportRef, {format:'jpg',quality:0.96,result:'tmpfile',width:targetWidth});
      await shareFile(uri, 'image/jpeg', 'Udostępnij grafik JPG');
    } catch(e) { console.log(e); Alert.alert('Błąd','Nie udało się przygotować grafiku JPG.'); }
  };

  const escapeHtml = value => String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;');

  const exportPdf = async () => {
    try {
      const selectedKeys=sharePerson==='all'?PERSON_KEYS:[sharePerson];
      const personLabel=sharePerson==='all'?'CAŁY GRAFIK':selectedKeys.map(k=>PEOPLE[k].name).join(', ');
      const rows=currentWeek.map((d,i)=>{
        const date=addDays(weekStart,i);
        const cells=d.shifts.map((s,si)=>{
          const visible=s.person && (sharePerson==='all'||s.person===sharePerson);
          const name=visible?PEOPLE[s.person].name:'WOLNA';
          const wh=visible?(s.warehouse||d.warehouse||currentWeekWarehouse):'';
          return `<td><b>${escapeHtml(name)}</b><br><span>${escapeHtml(wh)}</span><br><span>${visible?escapeHtml(shiftTime(currentWeekTimes,si+1)):''}</span></td>`;
        }).join('');
        return `<tr><td><b>${DAYS[i]}</b><br><span>${shortDate(date)}</span></td>${cells}</tr>`;
      }).join('');
      let body;
      if(shareFormat==='list'){
        body=currentWeek.map((d,i)=>{
          const date=addDays(weekStart,i);
          const items=d.shifts.filter(s=>s.person && (sharePerson==='all'||s.person===sharePerson)).map(s=>`${PEOPLE[s.person].name} · ${shiftTime(currentWeekTimes,s.shift)} · ${s.warehouse||d.warehouse||warehouse}`);
          return `<div style="border-bottom:1px solid #ccc;padding:7px 0"><b>${DAYS[i]} ${shortDate(date)}</b><br>${items.length?items.map(escapeHtml).join('<br>'):'WOLNE'}</div>`;
        }).join('');
        body=`<div style="font-size:12px">${body}</div>`;
      } else {
        body=`<table><thead><tr><th>Dzień</th><th>I · ${escapeHtml(currentWeekTimes.s1)}–${escapeHtml(currentWeekTimes.e1)}</th><th>II · ${escapeHtml(currentWeekTimes.s2)}–${escapeHtml(currentWeekTimes.e2)}</th></tr></thead><tbody>${rows}</tbody></table>`;
      }
      const html=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>@page{size:A4 ${shareOrientation};margin:18px}body{font-family:Arial,sans-serif;color:${exportPalette.ink};background:${exportPalette.bg};margin:0;padding:12px}h1{font-size:${shareTemplate==='minimal'?18:24}px;margin:0 0 4px;color:${exportPalette.head}}p{margin:0 0 14px;color:${exportPalette.muted};font-size:12px}table{width:100%;border-collapse:collapse;table-layout:fixed}th,td{border:1px solid ${exportPalette.head};padding:${shareTemplate==='minimal'?5:9}px;text-align:center;font-size:11px;vertical-align:middle}th{background:${exportPalette.head};color:#fff}td:first-child{width:14%;text-align:left}td{height:${shareTemplate==='tiles'?70:55}px;background:#fff}span{color:${exportPalette.muted}}</style></head><body><h1>GRAFIK PRACY · ${exportTemplateNames[shareTemplate]}</h1><p>${fullDate(weekStart)} – ${fullDate(addDays(weekStart,6))} · ${currentWeekHours} h · ${escapeHtml(personLabel)}</p>${body}</body></html>`;
      const landscape=shareOrientation==='landscape';
      const {uri}=await Print.printToFileAsync({html,width:landscape?842:595,height:landscape?595:842});
      await shareFile(uri,'application/pdf','Udostępnij grafik PDF');
    } catch(e){console.log(e);Alert.alert('Błąd','Nie udało się przygotować grafiku PDF.');}
  };

  const exportPalettes = {classic:{bg:'#f3f5f7',ink:'#172033',muted:'#64748b',head:'#26364a'},pastel:{bg:'#f7f1f8',ink:'#30263a',muted:'#74667c',head:'#80658f'},vivid:{bg:'#fff8dc',ink:'#171717',muted:'#4b5563',head:'#f59e0b'},mono:{bg:'#ffffff',ink:'#111827',muted:'#4b5563',head:'#111827'}};
  const exportPalette = exportPalettes[sharePalette] || exportPalettes.classic;
  const exportTemplateNames = {business:'Biznesowy',minimal:'Minimalistyczny',tiles:'Kafelkowy',dark:'Ciemny',planner:'Planer'};
  const exportFrameStyle = {backgroundColor:shareTemplate==='dark'?'#111827':exportPalette.bg,padding:shareTemplate==='minimal'?10:16,borderRadius:shareTemplate==='tiles'?22:10,borderWidth:shareTemplate==='planner'?2:0,borderColor:exportPalette.head,alignSelf:'center'};

  const listExport = (forExport=false) => (
    <View ref={forExport ? exportRef : undefined} collapsable={false} style={[S.tableCard,forExport&&S.exportCard,forExport&&exportFrameStyle]}>
      <Text style={S.tableTitle}>GRAFIK — {sharePerson==='all'?'WSZYSCY':PEOPLE[sharePerson]?.name}</Text>
      <Text style={S.tableSubtitle}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))} · {currentWeekHours} h</Text>
      {currentWeek.map((d,i)=>{
        const date=addDays(weekStart,i);
        const items=d.shifts.filter(s=>s.person && (sharePerson==='all'||s.person===sharePerson));
        return <View key={d.dayIndex} style={S.listExportRow}><Text style={S.listExportDay}>{DAYS[i]} · {shortDate(date)}</Text>{items.length?items.map(s=><Text key={s.id} style={S.listExportItem}>{PEOPLE[s.person].name} · {shiftTime(times,s.shift)} · {s.warehouse||d.warehouse||warehouse}</Text>):<Text style={S.listExportItem}>WOLNE</Text>}</View>;
      })}
    </View>
  );

  const compactTable = (forExport=false, personFilter='all') => (
    <View ref={forExport ? exportRef : undefined} collapsable={false} style={[S.tableCard,forExport&&S.exportCard,forExport&&exportFrameStyle]}>
      <View style={S.tableTitleRow}>
        <View style={{flex:1}}><Text style={[S.tableTitle,forExport&&{color:exportPalette.ink,fontSize:shareTemplate==='minimal'?19:24,textAlign:shareTemplate==='planner'?'center':'left'}]}>GRAFIK PRACY · {exportTemplateNames[shareTemplate]}</Text><Text style={[S.tableSubtitle,forExport&&{color:exportPalette.muted}]}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))} · {currentWeekHours} h</Text></View>
        <Text style={[S.tableWarehouse,forExport&&{backgroundColor:exportPalette.head,color:'#fff'}]}>{currentWeekWarehouse}</Text>
      </View>
      <View style={S.tableHeader}>
        <Text style={[S.tableCell,S.tableDayCell,S.tableHead]}>Dzień</Text>
        <Text style={[S.tableCell,S.tableShiftCell,S.tableHead]}>I</Text>
        <Text style={[S.tableCell,S.tableShiftCell,S.tableHead]}>II</Text>
      </View>
      {currentWeek.map((d,i) => {
        const date = addDays(weekStart,i);
        return <View key={d.dayIndex} style={S.tableRow}>
          <Text style={[S.tableCell,S.tableDayCell,S.tableDay]}>{DAYS[i]}\n{shortDate(date)}</Text>
          {[0,1].map(si => { const sh=d.shifts[si]; const p=sh.person ? PEOPLE[sh.person] : null; return <TouchableOpacity key={si} disabled={forExport || dayHasPassed(i)} onPress={()=>!readOnly && !dayHasPassed(i) && setEdit({dayIndex:i,shiftIndex:si})} style={[S.tableCell,S.tableShiftCell,S.tableShift,sh.person===personFilter||personFilter==='all'?{backgroundColor:personColor(sh.person)}:{}]}>
            <Text style={[S.tablePerson,p&&{color:contrastText(personColor(sh.person))}]}>{p ? p.name : 'WOLNA'}</Text>
            <Text style={[S.tableMeta,p&&{color:contrastText(personColor(sh.person)),opacity:0.78}]}>{p ? (sh.warehouse || d.warehouse || warehouse) : ''}</Text>
            <Text style={[S.tableMeta,p&&{color:contrastText(personColor(sh.person)),opacity:0.78}]}>{p ? shiftTime(currentWeekTimes,si+1) : ''}</Text>
          </TouchableOpacity>; })}
        </View>;
      })}
    </View>
  );

  const savePin = () => {
    if (pinEnabled && pinEntry.length !== 4) {
      Alert.alert('PIN','PIN musi mieć dokładnie 4 cyfry.');
      return;
    }
    if (!pinEnabled) {
      setPin('');
      setPinEnabled(false);
      setPinEntry('');
      setPinModal(false);
      return;
    }
    setPin(pinEntry);
    setPinEntry('');
    setPinModal(false);
  };

  const header = (
    <View style={S.header}>
      <View style={{flex:1}}>
        <Text style={S.title}>GRAFIK PRACY</Text>
        <Text style={S.muted}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))}</Text>
      </View>
      <TouchableOpacity style={S.help} onPress={()=>setHelp(true)}>
        <Text style={S.helpText}>?</Text>
      </TouchableOpacity>
    </View>
  );

  const schedule = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:130}}>
      {header}
      <View style={S.row}>
        {[10,12].map(h=>
          <TouchableOpacity key={h} style={[S.btn,hours===h&&S.active]} onPress={()=>changeHours(h)}>
            <Text style={S.btnText}>{h} H</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity style={S.generate} onPress={regenerate}>
          <Text style={S.btnText}>⚡ GENERUJ</Text>
        </TouchableOpacity>
      </View>

      <View style={S.row}>
        <TouchableOpacity style={[S.btn,viewMode==='table'&&S.active]} onPress={()=>setViewMode('table')}><Text style={S.btnText}>▦ TABELA</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,viewMode==='cards'&&S.active]} onPress={()=>setViewMode('cards')}><Text style={S.btnText}>☰ KARTY</Text></TouchableOpacity>
        <TouchableOpacity style={S.generate} onPress={()=>setExportModal(true)}><Text style={S.btnText}>📤 UDOSTĘPNIJ GRAFIK</Text></TouchableOpacity>
      </View>

      <View style={S.weekSummary}>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{occupiedShifts}/14</Text><Text style={S.weekSummaryLabel}>obsadzone</Text></View>
        <View style={S.weekSummaryDivider}/>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{freeShifts}</Text><Text style={S.weekSummaryLabel}>wolne</Text></View>
        <View style={S.weekSummaryDivider}/>
        <View style={S.weekSummaryItem}><Text style={S.weekSummaryValue}>{currentWeekHours} h</Text><Text style={S.weekSummaryLabel}>system</Text></View>
        <TouchableOpacity style={S.todayMini} onPress={todayWeek}><Text style={S.todayMiniText}>📍 DZIŚ</Text></TouchableOpacity>
      </View>

      <View style={S.row}>
        <TouchableOpacity style={S.weekBtn} onPress={()=>moveWeek(-1)}><Text style={S.btnText}>‹ Poprzedni</Text></TouchableOpacity>
        <TouchableOpacity style={S.weekBtn} onPress={()=>moveWeek(1)}><Text style={S.btnText}>Następny ›</Text></TouchableOpacity>
      </View>

      <TouchableOpacity style={S.swapBtn} onPress={()=>setTab('ustawienia')}>
        <Text style={S.btnText}>🔄 Zamiana i edycja zmian</Text>
      </TouchableOpacity>

      {viewMode==='table' ? compactTable(false) : currentWeek.map((d,di) => {
        const dateObj = addDays(weekStart,di);
        return (
          <View style={[S.day,isTodayDay(di)&&S.dayToday]} key={d.dayIndex}>
            <View style={S.between}>
              <View>
                <View style={S.dayTitleRow}><Text style={S.dayTitle}>{DAYS[di]} {dayHasPassed(di)?'🔒':'🔓'}</Text>{isTodayDay(di)&&<Text style={S.todayBadge}>DZISIAJ</Text>}</View>
                <Text style={S.muted}>{shortDate(dateObj)} · {d.warehouse || warehouse}</Text>
              </View>
              <Text style={S.dayBadge}>{d.shifts.filter(s=>s.person).length}/2</Text>
            </View>

            {d.shifts.map((s,si) => {
              const p = s.person ? PEOPLE[s.person] : null;
              return (
                <View key={s.id} style={[S.shift,s.locked&&S.locked]}>
                  <View style={S.between}>
                    <View>
                      <Text style={S.shiftTitle}>Zmiana {s.shift}</Text>
                      <Text style={S.time}>{shiftTime(times,s.shift)}</Text>
                    </View>
                    <Text style={S.lockText}>{s.locked?'🔒':' '}</Text>
                  </View>

                  <TouchableOpacity
                    style={[S.person,p&&{backgroundColor:personColor(s.person),borderLeftColor:personColor(s.person),borderLeftWidth:4}]}
                    onPress={()=>!readOnly && !dayHasPassed(di) && setEdit({dayIndex:di,shiftIndex:si})}
                  >
                    <Text style={[S.personText,p&&{color:contrastText(personColor(s.person))}]}>{p ? p.name : 'WOLNA ZMIANA'}</Text>
                    <Text style={[S.personSub,p&&{color:contrastText(personColor(s.person)),opacity:0.82}]}>{s.warehouse || warehouse}</Text>
                  </TouchableOpacity>

                  <View style={S.actions}>
                    <TouchableOpacity onPress={()=>!readOnly && !dayHasPassed(di) && toggleLock(di,si)}>
                      <Text style={S.actionText}>{s.locked?'Odblokuj':'Zablokuj'}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={()=>!readOnly && !dayHasPassed(di) && setEdit({dayIndex:di,shiftIndex:si})}>
                      <Text style={S.actionText}>Edytuj</Text>
                    </TouchableOpacity>
                    <TouchableOpacity onPress={()=>!readOnly && !dayHasPassed(di) && removeShift(di,si)}>
                      <Text style={S.delete}>Usuń</Text>
                    </TouchableOpacity>
                  </View>
                  {!dayHasPassed(di) && s.person && cloudUser && <TouchableOpacity style={S.swapMini} onPress={()=>setSwapModal({dayIndex:di,shiftIndex:si,person:s.person})}><Text style={S.actionText}>🔄 Zaproponuj zamianę</Text></TouchableOpacity>}
                  {!dayHasPassed(di) && !readOnly && <TouchableOpacity style={S.swapMini} onPress={()=>openOff(di,si)}><Text style={S.actionText}>🏖️ Ustaw wolne</Text></TouchableOpacity>}
                </View>
              );
            })}
          </View>
        );
      })}
    </ScrollView>
  );

  const baseTargetCountsForSummary = person => {
    const base = generateWeek(currentWeekConfig.rotation || rotation,currentWeekWarehouse);
    return base.reduce((count,day)=>count + (day.shifts || []).filter(s=>s.person===person).length,0);
  };

  const summaryViewPerson = cloudRole === 'admin' ? summaryPerson : myPerson;
  const selectedSummaryKeys = summaryViewPerson === 'all' ? PERSON_KEYS : [summaryViewPerson];
  const selectedWorkDays = summaryViewPerson === 'all' ? [] : currentWeek.map((d,i) => {
    const shifts = d.shifts.filter(s => s.person === summaryViewPerson);
    return shifts.length ? {day:DAYS[i],date:shortDate(addDays(weekStart,i)),shifts} : null;
  }).filter(Boolean);

  const chat = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:130}}>
      {header}
      <View style={S.chatHero}>
        <View style={{flex:1}}>
          <Text style={S.chatHeroTitle}>💬 Czat pracowników</Text>
          <Text style={S.chatHeroSub}>{cloudUser ? 'Wspólny czat zespołu' : 'Podgląd wiadomości zespołu'}</Text>
        </View>
        <View style={S.chatCount}><Text style={S.chatCountValue}>{chatMessages.length}</Text><Text style={S.chatCountLabel}>wiad.</Text></View>
      </View>
      <View style={S.chatBox}>
        {chatMessages.length ? chatMessages.slice(-80).map(m => {
          const mine = !!cloudUser && m.uid === cloudUser.uid;
          return (
            <View key={m.id || (m.createdAt + '-' + m.uid)} style={[S.chatMessage,mine&&S.chatMine]}>
              <View style={S.between}>
                <Text style={S.chatAuthor}>{m.person || m.email || 'Użytkownik'}</Text>
                <Text style={S.chatTime}>{m.createdAt ? new Date(m.createdAt).toLocaleString('pl-PL',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}) : ''}</Text>
              </View>
              <Text style={S.chatText}>{m.text}</Text>
            </View>
          );
        }) : <Text style={S.helpLine}>Brak wiadomości. Napisz pierwszą wiadomość 👋</Text>}
      </View>
      {CENTRAL_API_ENABLED && !cloudUser ? <View style={S.option}><Text style={S.optionText}>Zaloguj się, aby pisać na wspólnym czacie.</Text></View> : (
        <ChatComposer busy={chatBusy} onSend={sendChatMessage}/>
      )}
      <Text style={S.section}>📱 Ostatnie raporty WhatsApp</Text>
      <Text style={S.helpLine}>Każdy raport jest zapisywany w historii. Ponowne wysłanie kopiuje tekst i otwiera WhatsApp lub ustawioną grupę.</Text>
      {reportHistory.slice(0,30).map((r,i) => (
        <View key={r.id || (r.createdAt + '-' + i)} style={S.reportCard}>
          <Text style={S.optionText}>{r.text}</Text>
          <Text style={S.muted}>{r.createdAt ? new Date(r.createdAt).toLocaleString('pl-PL') : ''} · {r.person || ''}</Text>
          <TouchableOpacity style={S.swapMini} onPress={()=>resendReport(r.text)}><Text style={S.actionText}>📱 KOPIUJ I OTWÓRZ WHATSAPP</Text></TouchableOpacity>
        </View>
      ))}
    </ScrollView>
  );

  const summary = (
    <ScrollView ref={exportRef} collapsable={false} style={S.content} contentContainerStyle={{paddingBottom:110}}>
      {header}
      <View style={S.row}><TouchableOpacity style={S.generate} onPress={exportJpg}><Text style={S.btnText}>🖼️ ZAPISZ / UDOSTĘPNIJ PODSUMOWANIE JPG</Text></TouchableOpacity></View>
      <Text style={S.section}>Wygląd podsumowania</Text>
      <View style={S.row}>{[['dashboard','Dashboard'],['compact','Kompaktowy'],['cards','Karty'],['calendar','Kalendarz']].map(([v,l])=><TouchableOpacity key={v} style={[S.chip,summaryTemplate===v&&S.active]} onPress={()=>setSummaryTemplate(v)}><Text style={S.btnText}>{l}</Text></TouchableOpacity>)}</View>
      <View style={[S.summaryHero,summaryTemplate==='compact'&&{padding:9,borderRadius:8},summaryTemplate==='cards'&&{borderRadius:28,borderWidth:2,borderColor:'#64748b'},summaryTemplate==='calendar'&&{borderRadius:4,borderStyle:'dashed'}]}>
        <Text style={S.summaryEyebrow}>TYDZIEŃ</Text>
        <Text style={S.summaryTitle}>{fullDate(weekStart)} – {fullDate(addDays(weekStart,6))}</Text>
        <View style={[S.summaryStats,summaryTemplate==='compact'&&{paddingVertical:2},summaryTemplate==='cards'&&{gap:14}]}>
          <View style={S.summaryStat}><Text style={S.summaryValue}>{totals.all.shifts}</Text><Text style={S.summaryLabel}>zmian</Text></View>
          <View style={S.summaryDivider}/>
          <View style={S.summaryStat}><Text style={S.summaryValue}>{totals.all.hours} h</Text><Text style={S.summaryLabel}>godzin</Text></View>
          <View style={S.summaryDivider}/>
          <View style={S.summaryStat}><Text style={S.summaryValue}>{totals.all.money} zł</Text><Text style={S.summaryLabel}>łącznie</Text></View>
        </View>
      </View>
      <Text style={S.section}>Podsumowanie dla</Text>
      {cloudRole==='admin' ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
          <TouchableOpacity style={[S.chip,summaryViewPerson==='all'&&S.active]} onPress={()=>setSummaryPerson('all')}>
            <Text style={S.btnText}>Wszyscy</Text>
          </TouchableOpacity>
          {PERSON_KEYS.map(k => (
            <TouchableOpacity key={k} style={[S.chip,summaryViewPerson===k&&{backgroundColor:personColor(k)}]} onPress={()=>setSummaryPerson(k)}>
              <Text style={[S.btnText,{color:summaryViewPerson===k?contrastText(personColor(k)):'#fff'}]}>{PEOPLE[k].name}</Text>
            </TouchableOpacity>
          ))}
        </ScrollView>
      ) : null}

      {summaryViewPerson === 'all' ? (
        <>
          <View style={S.total}>
            <Text style={S.totalSmall}>PODSUMOWANIE TYGODNIA</Text>
            <Text style={S.totalBig}>{totals.all.shifts} zmian</Text>
            <Text style={S.totalInfo}>{totals.all.hours} godzin</Text>
            <Text style={S.totalMoney}>{totals.all.money} zł</Text>
          </View>
          {selectedSummaryKeys.map(k => (
            <View style={[S.employee,{borderLeftColor:personColor(k),borderLeftWidth:5}]} key={k}>
              <View style={S.between}>
                <Text style={S.employeeName}>{PEOPLE[k].name}</Text>
                <Text style={[S.dot,{color:personColor(k)}]}>●</Text>
              </View>
              <Text style={S.stat}>Zmiany wykonane: <Text style={S.white}>{totals[k].shifts}</Text></Text>
              <Text style={S.stat}>Target bazowy: <Text style={S.white}>{baseTargetCountsForSummary(k)}</Text></Text>
              <Text style={S.stat}>Dług z poprzednich okresów: <Text style={recoveryBalances[k]>0?S.debtPositive:S.white}>+{Number(recoveryBalances[k])||0}</Text></Text>
              <Text style={S.stat}>Łączny target: <Text style={S.white}>{baseTargetCountsForSummary(k)+(Number(recoveryBalances[k])||0)}</Text></Text>
              <Text style={S.stat}>Godziny: <Text style={S.white}>{totals[k].hours} h</Text></Text>
              <Text style={S.stat}>Zarobek: <Text style={S.money}>{totals[k].money} zł</Text></Text>
              {cloudRole==='admin' && (Number(recoveryBalances[k])||0)>0 ? (
                <TouchableOpacity style={S.recoveryApprove} onPress={()=>confirmRecovery(k)}>
                  <Text style={S.recoveryApproveText}>✅ ZATWIERDŹ SPŁATĘ {Number(recoveryBalances[k])} {Number(recoveryBalances[k])===1?'ZMIANY':'ZMIAN'}</Text>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </>
      ) : (
        <>
          <View style={[S.total,{backgroundColor:personColor(summaryViewPerson)}]}>
            <Text style={[S.totalSmall,{color:contrastText(personColor(summaryViewPerson))}]}>PODSUMOWANIE: {PEOPLE[summaryViewPerson].name.toUpperCase()}</Text>
            <Text style={[S.totalBig,{color:contrastText(personColor(summaryViewPerson))}]}>{totals[summaryViewPerson].shifts} zmian</Text>
            <Text style={[S.totalInfo,{color:contrastText(personColor(summaryViewPerson))}]}>{totals[summaryViewPerson].hours} godzin</Text>
            <Text style={[S.totalMoney,{color:contrastText(personColor(summaryViewPerson))}]}>{totals[summaryViewPerson].money} zł</Text>
          </View>
          <View style={S.debtCard}>
            <Text style={S.debtTitle}>📒 Rozliczenie długu</Text>
            <Text style={S.stat}>Zmiany wykonane: <Text style={S.white}>{totals[summaryViewPerson].shifts}</Text></Text>
            <Text style={S.stat}>Target bazowy: <Text style={S.white}>{baseTargetCountsForSummary(summaryViewPerson)}</Text></Text>
            <Text style={S.stat}>Dług z poprzednich okresów: <Text style={recoveryBalances[summaryViewPerson]>0?S.debtPositive:S.white}>+{Number(recoveryBalances[summaryViewPerson])||0}</Text></Text>
            <Text style={S.stat}>Łączny target: <Text style={S.white}>{baseTargetCountsForSummary(summaryViewPerson)+(Number(recoveryBalances[summaryViewPerson])||0)}</Text></Text>
            {cloudRole==='admin' && (Number(recoveryBalances[summaryViewPerson])||0)>0 ? (
              <TouchableOpacity style={S.recoveryApprove} onPress={()=>confirmRecovery(summaryViewPerson)}>
                <Text style={S.recoveryApproveText}>✅ ZATWIERDŹ SPŁATĘ {Number(recoveryBalances[summaryViewPerson])} {Number(recoveryBalances[summaryViewPerson])===1?'ZMIANY':'ZMIAN'}</Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <Text style={S.section}>Dni pracujące</Text>
          {selectedWorkDays.length ? selectedWorkDays.map(item => (
            <View style={[S.employee,{borderLeftColor:personColor(summaryViewPerson),borderLeftWidth:5}]} key={item.date}>
              <View style={S.between}>
                <Text style={S.employeeName}>{item.day}</Text>
                <Text style={[S.dot,{color:personColor(summaryViewPerson)}]}>●</Text>
              </View>
              <Text style={S.stat}>{item.date} · {item.shifts.length} {item.shifts.length === 1 ? 'zmiana' : 'zmiany'}</Text>
              {item.shifts.map(s => <Text key={s.id} style={S.stat}>Zmiana {s.shift}: <Text style={S.white}>{shiftTime(times,s.shift)}</Text> · {s.warehouse || warehouse}</Text>)}
            </View>
          )) : (
            <View style={S.employee}><Text style={S.stat}>Brak dni pracujących w tym tygodniu.</Text></View>
          )}
        </>
      )}

      <Text style={S.section}>Stawka tygodnia</Text>
      <View style={S.option}>
        <Text style={S.optionText}>{hours} h</Text>
        <Text style={S.money}>{RATES[hours]} zł / zmiana</Text>
      </View>
    </ScrollView>
  );

  const recoveryLedgerDialog = (
    <Modal visible={!!recoveryCorrection} transparent animationType="fade" onRequestClose={()=>setRecoveryCorrection(null)}>
      <View style={S.overlay}><View style={S.modal}>
        <Text style={S.modalTitle}>✏️ Ręczna korekta salda</Text>
        <Text style={S.helpLine}>{recoveryCorrection ? PEOPLE[recoveryCorrection].name : ''}</Text>
        <Text style={S.section}>Zmiana salda</Text>
        <View style={S.row}>
          {['1','-1','2','-2'].map(v=><TouchableOpacity key={v} style={[S.btn,recoveryCorrectionValue===v&&S.active]} onPress={()=>setRecoveryCorrectionValue(v)}><Text style={S.btnText}>{Number(v)>0?'+':''}{v}</Text></TouchableOpacity>)}
        </View>
        <Text style={S.section}>Powód</Text>
        <TextInput value={recoveryCorrectionReason} onChangeText={setRecoveryCorrectionReason} placeholder="Np. korekta administracyjna" placeholderTextColor="#777" style={S.input} />
        <TouchableOpacity style={S.generateFull} onPress={()=>{
          const delta=Number(recoveryCorrectionValue);
          if(!Number.isFinite(delta) || delta===0) return;
          if(delta<0 && (Number(recoveryBalances[recoveryCorrection])||0)+delta<0) {
            Alert.alert('Korekta','Saldo nie może spaść poniżej zera.');
            return;
          }
          if(!recoveryCorrectionReason.trim()) {
            Alert.alert('Korekta','Podaj powód korekty.');
            return;
          }
          adjustRecoveryBalance(recoveryCorrection,delta,recoveryCorrectionReason.trim());
          setRecoveryCorrection(null); setRecoveryCorrectionReason(''); setRecoveryCorrectionValue('1');
        }}><Text style={S.btnText}>ZAPISZ KOREKTĘ</Text></TouchableOpacity>
        <TouchableOpacity style={[S.btn,{marginTop:8}]} onPress={()=>setRecoveryCorrection(null)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const weekSetupDialog = (
    <Modal visible={!!weekSetup && cloudRole==='admin'} transparent animationType='fade' onRequestClose={()=>{if(weekSetup){setDismissedWeekSetupKey(iso(weekSetup));setWeekSetup(null);}}}><View style={S.overlay}><View style={S.modal}>
      <Text style={S.modalTitle}>⚙️ Ustawienia nowego tygodnia</Text>
      <Text style={S.helpLine}>Przed rozpoczęciem tygodnia określ jego parametry. Nie będą one automatycznie przenoszone na następne tygodnie.</Text>
      <Text style={S.section}>Godziny pracy</Text><View style={S.row}>{[10,12].map(h=><TouchableOpacity key={h} style={[S.btn,weekSetupHours===h&&S.active]} onPress={()=>setWeekSetupHours(h)}><Text style={S.btnText}>{h} H</Text></TouchableOpacity>)}</View>
      <Text style={S.section}>Start rotacji</Text><View style={S.row}>{['P','M'].map(k=><TouchableOpacity key={k} style={[S.btn,weekSetupRotation===k&&S.active]} onPress={()=>setWeekSetupRotation(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</View>
      <Text style={S.section}>Magazyn</Text><ScrollView horizontal showsHorizontalScrollIndicator={false}>{WAREHOUSES.map(w=><TouchableOpacity key={w} style={[S.chip,weekSetupWarehouse===w&&S.active]} onPress={()=>setWeekSetupWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
      <TouchableOpacity style={S.generateFull} onPress={confirmWeekSetup}><Text style={S.btnText}>▶️ UTWÓRZ TEN TYDZIEŃ</Text></TouchableOpacity>
      <TouchableOpacity style={[S.btn,{marginTop:8}]} onPress={()=>{if(weekSetup){setDismissedWeekSetupKey(iso(weekSetup));setWeekSetup(null);}}}><Text style={S.btnText}>ZAMKNIJ BEZ TWORZENIA</Text></TouchableOpacity>
    </View></View></Modal>
  );

const settings = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:110}}>
      {header}

      <View style={S.settingsHero}>
        <Text style={S.settingsEyebrow}>USTAWIENIA</Text>
        <Text style={S.settingsTitle}>Centrum sterowania</Text>
        <Text style={S.settingsSub}>GPS, raporty, grafik i dane aplikacji w jednym miejscu.</Text>
      </View>
      <Text style={S.section}>Aktualizacje aplikacji</Text>
      <TouchableOpacity disabled={updateCheckBusy} style={[S.option,updateCheckBusy&&{opacity:0.55}]} onPress={checkForAppUpdateNow}>
        <Text style={S.optionText}>🔄 Sprawdź aktualizacje teraz</Text>
        <Text style={S.muted}>{updateCheckBusy?'Sprawdzanie…':'v'+APP_VERSION}</Text>
      </TouchableOpacity>
      {!!updateCheckMessage && <Text style={S.helpLine}>{updateCheckMessage}</Text>}
      {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' && <AdminUsersPanel cloudUser={cloudUser}/>} 
      {CENTRAL_API_ENABLED && cloudUser && cloudRole==='admin' ? (
        <>
          <Text style={S.section}>📒 Zarządzanie długiem (Ledger)</Text>
          <Text style={S.helpLine}>Saldo jest niezależne od tygodnia. Generator tylko je odczytuje. Każda zmiana salda trafia do historii audytowej.</Text>
          {PERSON_KEYS.map(k=>(
            <View key={k} style={[S.option,{borderLeftWidth:4,borderLeftColor:personColor(k)}]}>
              <View style={{flex:1}}>
                <Text style={S.optionText}>{PEOPLE[k].name}</Text>
                <Text style={S.muted}>Saldo: <Text style={S.white}>+{Number(recoveryBalances[k])||0}</Text></Text>
              </View>
              <TouchableOpacity style={S.btn} onPress={()=>{setRecoveryCorrection(k);setRecoveryCorrectionValue('1');setRecoveryCorrectionReason('');}}>
                <Text style={S.btnText}>KOREKTA</Text>
              </TouchableOpacity>
            </View>
          ))}
          <Text style={S.section}>Ostatnie operacje</Text>
          {recoveryLedger.slice(0,15).length ? recoveryLedger.slice(0,15).map((entry,i)=>(
            <View key={entry.id || i} style={S.option}>
              <View style={{flex:1}}>
                <Text style={S.optionText}>{PEOPLE[entry.person]?.name || entry.person} · {Number(entry.delta)>0?'+':''}{entry.delta}</Text>
                <Text style={S.muted}>{entry.reason === 'off-recover' ? 'OFF - odrobienie zmiany' : entry.reason === 'recovery-confirmed' ? 'Spłata zatwierdzona' : entry.reason === 'manual-correction' ? 'Korekta administracyjna' : entry.reason || 'Operacja'}</Text>
                <Text style={S.muted}>{entry.createdAt ? new Date(entry.createdAt).toLocaleString('pl-PL') : ''}{entry.reason === 'manual-correction' && entry.metaReason ? ' · '+entry.metaReason : ''}</Text>
              </View>
            </View>
          )) : <View style={S.option}><Text style={S.muted}>Brak operacji w historii.</Text></View>}
        </>
      ) : null}
            <Text style={S.section}>📋 Raporty godzinowe</Text>
      <Text style={S.helpLine}>Powiadomienie przychodzi 20 minut przed pełną godziną, ale tylko podczas Twojej zaplanowanej zmiany.</Text>
      <View style={S.option}>
        <Text style={S.optionText}>Raporty automatyczne</Text>
        <TouchableOpacity style={[S.btn,reportsEnabled&&S.active]} onPress={()=>setReportsEnabled(v=>!v)}>
          <Text style={S.btnText}>{reportsEnabled?'WŁĄCZONE':'WYŁĄCZONE'}</Text>
        </TouchableOpacity>
      </View>
      <TextInput value={reportGroupLink} onChangeText={setReportGroupLink} autoCapitalize="none" placeholder="Link do grupy WhatsApp (opcjonalnie)" placeholderTextColor="#777" style={S.input}/>
      <TouchableOpacity style={S.generateFull} onPress={()=>setReportModal(true)}>
        <Text style={S.btnText}>📝 TEST / UTWÓRZ RAPORT</Text>
      </TouchableOpacity>

      <Text style={S.section}>🧹 Szybkie czyszczenie grafiku</Text>
      <Text style={S.helpLine}>Możesz usunąć obsadę tylko jednej zmiany w całym tygodniu albo wyczyścić cały tydzień. Godziny i magazyny pozostają bez zmian.</Text>
      <TouchableOpacity style={[S.danger,{marginTop:0}]} onPress={()=>clearWholeWeekShift(1)}><Text style={S.btnText}>WYCZYŚĆ I ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={()=>clearWholeWeekShift(2)}><Text style={S.btnText}>WYCZYŚĆ II ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={clearCurrentWeek}><Text style={S.btnText}>WYCZYŚĆ CAŁY TYDZIEŃ</Text></TouchableOpacity>

      <Text style={S.section}>Rotacja</Text>
      <View style={S.row}>
        {['P','M'].map(k=>
          <TouchableOpacity key={k} style={[S.btn,rotation===k&&S.active]} onPress={()=>changeRotation(k)}>
            <Text style={S.btnText}>Start: {PEOPLE[k].name}</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={S.section}>Domyślny magazyn</Text>
      {WAREHOUSES.map(w=>
        <TouchableOpacity key={w} style={[S.option,warehouse===w&&S.optionActive]} onPress={()=>{if(readOnly)return; const wh=w; setWarehouse(wh); setWeekConfigs(prev=>({...prev,[wkKey]:{...(prev[wkKey]||{}),hours,rotation:prev[wkKey]?.rotation||rotation,warehouse:wh,times}})); setWeek(prev=>prev.map(d=>({...d,warehouse:wh,shifts:d.shifts.map(s=>s.locked?s:{...s,warehouse:wh})})));}}>
          <Text style={S.optionText}>{w}</Text>
          {warehouse===w&&<Text style={S.check}>✓</Text>}
        </TouchableOpacity>
      )}

      <Text style={S.section}>Godziny zmian: {hours} h</Text>
      <View style={S.timeBox}>
        <View style={S.timeRow}>
          <Text style={S.white}>I</Text>
          <TextInput value={times.s1} onChangeText={v=>setTimes(t=>({...t,s1:v}))} style={S.input} placeholder="06:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={times.e1} onChangeText={v=>setTimes(t=>({...t,e1:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
        </View>
        <View style={S.timeRow}>
          <Text style={S.white}>II</Text>
          <TextInput value={times.s2} onChangeText={v=>setTimes(t=>({...t,s2:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={times.e2} onChangeText={v=>setTimes(t=>({...t,e2:v}))} style={S.input} placeholder="02:00" placeholderTextColor="#777"/>
        </View>
      </View>

      <TouchableOpacity style={S.generateFull} onPress={regenerate}>
        <Text style={S.btnText}>⚡ ZASTOSUJ I PRZELICZ GRAFIK</Text>
      </TouchableOpacity>

      <Text style={S.section}>Mój profil</Text>
      <Text style={S.helpLine}>Przypisanie P/M/L jest kontrolowane przez administratora i nie może być zmieniane przez pracownika.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
        {PERSON_KEYS.map(k=><TouchableOpacity key={k} disabled={CENTRAL_API_ENABLED} style={[S.chip,myPerson===k&&{backgroundColor:personColor(k)},CENTRAL_API_ENABLED&&{opacity:myPerson===k?1:0.45}]} onPress={()=>!CENTRAL_API_ENABLED&&setMyPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}
      </ScrollView>

      <Text style={S.section}>⚡ Warunki generatora</Text>
      <Text style={S.helpLine}>Ustaw reguły MUSI, NIE MOŻE, PREFERUJE oraz liczbę zmian dla pracownika.</Text>
      <TouchableOpacity disabled={readOnly} style={[S.generateFull,readOnly&&{opacity:0.45}]} onPress={()=>setConditionModal(true)}><Text style={S.btnText}>⚙️ ZARZĄDZAJ WARUNKAMI ({conditions.length})</Text></TouchableOpacity>

      {CENTRAL_API_ENABLED && cloudRole==='admin' && <>
        <Text style={S.section}>⚙️ Automatyczne generowanie tygodni</Text>
        <Text style={S.helpLine}>Opcja administratora. Po włączeniu aplikacja przygotowuje kolejne 4 tygodnie na podstawie ustawień bieżącego tygodnia. Pracownicy mają tylko podgląd.</Text>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Generuj kolejne tygodnie automatycznie</Text><Text style={S.muted}>{autoGenerateWeeks?'🟢 WŁĄCZONE':'🔴 WYŁĄCZONE'}</Text></View>
          <TouchableOpacity style={[S.btn,autoGenerateWeeks&&S.active]} onPress={()=>setAutoGenerateWeeks(v=>!v)}><Text style={S.btnText}>{autoGenerateWeeks?'WŁĄCZONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Zezwalaj na 24h / dwie zmiany tej samej osoby</Text><Text style={S.muted}>{allow24h?'🟢 DOZWOLONE':'🔴 ZABLOKOWANE'}</Text></View>
          <TouchableOpacity style={[S.btn,allow24h&&S.active]} onPress={()=>setAllow24h(v=>!v)}><Text style={S.btnText}>{allow24h?'DOZWOLONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <Text style={S.section}>🔔 Propozycje zamian {proposals.filter(p=>p.status==='pending').length ? `(${proposals.filter(p=>p.status==='pending').length})` : ''}</Text>
        {proposals.filter(p=>p.status==='pending').slice(0,10).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{PEOPLE[p.fromPerson]?.name || p.fromEmail} ↔ {PEOPLE[p.toPerson]?.name || 'pracownik'}</Text>
          <Text style={S.helpLine}>{DAYS[p.fromDay]} · zm. {p.fromShift} → {DAYS[p.toDay]} · zm. {p.toShift}</Text>
          <View style={S.row}><TouchableOpacity style={S.generate} onPress={()=>approveProposal(p)}><Text style={S.btnText}>✅ ZATWIERDŹ</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>rejectProposal(p.id)}><Text style={S.btnText}>❌ ODRZUĆ</Text></TouchableOpacity></View>
        </View>)}
      </>}

      {CENTRAL_API_ENABLED && cloudRole!=='admin' && <>
        <Text style={S.section}>🔄 Moje propozycje zamian</Text>
        {proposals.slice(0,8).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{p.status==='pending'?'🟡 Oczekuje':p.status==='approved'?'🟢 Zatwierdzona':'🔴 Odrzucona'}</Text>
          <Text style={S.helpLine}>{DAYS[p.fromDay]} · zm. {p.fromShift} ↔ {DAYS[p.toDay]} · zm. {p.toShift} · {PEOPLE[p.toPerson]?.name || ''}</Text>
        </View>)}
      </>}

      <Text style={S.section}>Kolory pracowników</Text>
      <Text style={S.helpLine}>Wybierz kolor, którym pracownik będzie oznaczany w grafiku, tabeli oraz udostępnianym JPG/PDF.</Text>
      {PERSON_KEYS.map(k => (
        <TouchableOpacity key={k} style={[S.option,{borderLeftColor:personColor(k),borderLeftWidth:6}]} onPress={()=>!readOnly && setColorPerson(k)}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={[S.colorPreview,{backgroundColor:personColor(k)}]} />
            <Text style={S.optionText}>{PEOPLE[k].name}</Text>
          </View>
          <Text style={S.muted}>{personColor(k)}</Text>
        </TouchableOpacity>
      ))}

      {CENTRAL_API_ENABLED && cloudUser && <>
        <Text style={S.section}>Wspólny grafik online</Text>
        <View style={S.option}><Text style={S.optionText}>☁️ Status</Text><Text style={S.muted}>{cloudRole==='admin'?'Administrator':'Tylko odczyt'}</Text></View>
        <TouchableOpacity style={S.option} onPress={cloudLogout}><Text style={S.optionText}>🚪 Wyloguj</Text><Text style={S.muted}>{cloudUser.email}</Text></TouchableOpacity>
      </>}

      <Text style={S.section}>Bezpieczeństwo i dane</Text>
      <TouchableOpacity style={S.option} onPress={()=>{setPinEntry('');setPinModal(true)}}>
        <Text style={S.optionText}>🔐 PIN aplikacji</Text>
        <Text style={S.muted}>{pinEnabled?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={createBackup}>
        <Text style={S.optionText}>💾 Kopia zapasowa JSON</Text>
        <Text style={S.muted}>podgląd / eksport</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={shareBackup}>
        <Text style={S.optionText}>📤 Udostępnij backup</Text>
        <Text style={S.muted}>telefon / plik / komunikator</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={()=>!readOnly && setDark(v=>!v)}>
        <Text style={S.optionText}>🌙 Tryb ciemny</Text>
        <Text style={S.muted}>{dark?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.danger} onPress={resetAll}>
        <Text style={S.btnText}>WYCZYŚĆ DANE APLIKACJI</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const locatorSettings = (
    <ScrollView style={S.content} contentContainerStyle={{paddingBottom:110}}>
      {header}
      <View style={[S.settingsHero,{borderColor:'#315f9e'}]}>
        <Text style={S.settingsEyebrow}>LOKALIZATOR</Text>
        <Text style={S.settingsTitle}>📍 Nadajnik GPS</Text>
        <Text style={S.settingsSub}>Ten profil służy wyłącznie do udostępniania lokalizacji telefonu służbowego.</Text>
      </View>
      <Text style={S.section}>📍 Nadajnik GPS telefonu służbowego</Text>
      {cloudRole==='admin' ? (
        <View style={S.option}><View style={{flex:1}}><Text style={S.optionText}>🚗 Samochody, telefony i przypisania</Text><Text style={S.muted}>Zarządzaj nimi w panelu „Flota i telefony GPS” powyżej.</Text></View><Text style={{color:'#75a1ff',fontWeight:'900'}}>API</Text></View>
      ) : <>
        <Text style={S.helpLine}>Telefon lokalizatora nie wybiera już auta lokalnie. Administrator przypisuje samochód do telefonu w centralnym panelu.</Text>
        <Text style={S.helpLine}>Wklej jednorazowy token urządzenia wygenerowany przy dodawaniu telefonu.</Text>
        <TextInput value={locationDeviceToken} onChangeText={setLocationDeviceTokenState} secureTextEntry autoCapitalize="none" placeholder="TOKEN URZĄDZENIA" placeholderTextColor="#777" style={[S.input,{marginBottom:8}]}/>
        <TouchableOpacity style={[S.generateFull,{marginTop:0,opacity:locationDeviceToken.trim()?1:0.45}]} disabled={!locationDeviceToken.trim()} onPress={async()=>{await setLocationDeviceToken(locationDeviceToken.trim());Alert.alert('GPS','Token urządzenia zapisany. Teraz można uruchomić nadajnik GPS.');}}>
          <Text style={S.btnText}>💾 ZAPISZ TOKEN URZĄDZENIA</Text>
        </TouchableOpacity>
      </>}
      <View style={S.option}>
        <View style={{flex:1}}>
          <Text style={S.optionText}>🚚 Auto przypisane przez administratora</Text>
          <Text style={S.muted}>{vehicleRegistration.trim()?'🚗 '+vehicleRegistration.trim():'⚠️ brak przypisanego auta'}</Text>
          <Text style={S.muted}>{locationTracking?'🟢 nadajnik aktywny w tle':'🔴 nadajnik wyłączony'}</Text>
        </View>
        <TouchableOpacity disabled={locationBusy || !vehicleRegistration.trim()} style={[S.btn,locationTracking&&S.active,(!vehicleRegistration.trim()||locationBusy)&&{opacity:0.45}]} onPress={toggleVehicleTracking}>
          <Text style={S.btnText}>{locationBusy?'…':locationTracking?'WYŁĄCZ':'AKTYWUJ GPS'}</Text>
        </TouchableOpacity>
      </View>
      <Text style={S.helpLine}>Po aktywacji Android poprosi o dokładną lokalizację oraz lokalizację w tle. Wybierz „Zawsze zezwalaj”, jeśli system pokaże taką opcję.</Text>
      <View style={S.option}><View style={{flex:1}}>
        <Text style={S.optionText}>🛠️ Diagnostyka GPS w tle</Text>
        <Text style={S.muted}>Ostatni pomiar lokalny: {locationDiagnostics.lastTaskAt?new Date(locationDiagnostics.lastTaskAt).toLocaleString('pl-PL'):'brak pomiaru zadania w tle'}</Text>
        <Text style={S.muted}>Ostatni zapis do serwera: {locationDiagnostics.lastUploadAt?new Date(locationDiagnostics.lastUploadAt).toLocaleString('pl-PL'):'brak potwierdzonego zapisu'}</Text>
        {locationDiagnostics.lastTaskError&&<Text style={S.muted}>Błąd zadania: {locationDiagnostics.lastTaskError}</Text>}
        {locationDiagnostics.lastUploadError&&<Text style={S.muted}>Błąd wysyłania: {locationDiagnostics.lastUploadError}</Text>}
      </View></View>
      <Text style={S.section}>🏭 Kalibracja stref magazynów</Text>
      <Text style={S.helpLine}>Otwórz pinezkę przyciskiem MAPA. Gdy telefon znajduje się na terenie danego magazynu, wybierz USTAW GPS. Zapisane strefy pojawią się na mapach i posłużą do rozpoznawania początku oraz końca tras.</Text>
      {WAREHOUSES.map(w=><View key={w} style={S.option}>
        <View style={{flex:1}}><Text style={S.optionText}>{w}</Text><Text style={S.muted}>{warehouseGeo[w]?'📍 '+Number(warehouseGeo[w].latitude).toFixed(5)+', '+Number(warehouseGeo[w].longitude).toFixed(5):'brak punktu GPS'}</Text></View>
        <View style={{flexDirection:'row',gap:6}}><TouchableOpacity style={S.btn} onPress={()=>Linking.openURL(WAREHOUSE_MAP_LINKS[w]||'https://maps.google.com')}><Text style={S.btnText}>MAPA</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>calibrateWarehouse(w)}><Text style={S.btnText}>USTAW GPS</Text></TouchableOpacity></View>
      </View>)}

      <Text style={S.section}>📋 Raporty godzinowe</Text>
      <Text style={S.helpLine}>Powiadomienie przychodzi 20 minut przed pełną godziną, ale tylko podczas Twojej zaplanowanej zmiany.</Text>
      <View style={S.option}>
        <Text style={S.optionText}>Raporty automatyczne</Text>
        <TouchableOpacity style={[S.btn,reportsEnabled&&S.active]} onPress={()=>setReportsEnabled(v=>!v)}>
          <Text style={S.btnText}>{reportsEnabled?'WŁĄCZONE':'WYŁĄCZONE'}</Text>
        </TouchableOpacity>
      </View>
      <TextInput value={reportGroupLink} onChangeText={setReportGroupLink} autoCapitalize="none" placeholder="Link do grupy WhatsApp (opcjonalnie)" placeholderTextColor="#777" style={S.input}/>
      <TouchableOpacity style={S.generateFull} onPress={()=>setReportModal(true)}>
        <Text style={S.btnText}>📝 TEST / UTWÓRZ RAPORT</Text>
      </TouchableOpacity>

      <Text style={S.section}>🧹 Szybkie czyszczenie grafiku</Text>
      <Text style={S.helpLine}>Możesz usunąć obsadę tylko jednej zmiany w całym tygodniu albo wyczyścić cały tydzień. Godziny i magazyny pozostają bez zmian.</Text>
      <TouchableOpacity style={[S.danger,{marginTop:0}]} onPress={()=>clearWholeWeekShift(1)}><Text style={S.btnText}>WYCZYŚĆ I ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={()=>clearWholeWeekShift(2)}><Text style={S.btnText}>WYCZYŚĆ II ZMIANĘ W TYGODNIU</Text></TouchableOpacity>
      <TouchableOpacity style={[S.danger,{marginTop:8}]} onPress={clearCurrentWeek}><Text style={S.btnText}>WYCZYŚĆ CAŁY TYDZIEŃ</Text></TouchableOpacity>

      <Text style={S.section}>Rotacja</Text>
      <View style={S.row}>
        {['P','M'].map(k=>
          <TouchableOpacity key={k} style={[S.btn,rotation===k&&S.active]} onPress={()=>changeRotation(k)}>
            <Text style={S.btnText}>Start: {PEOPLE[k].name}</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={S.section}>Domyślny magazyn</Text>
      {WAREHOUSES.map(w=>
        <TouchableOpacity key={w} style={[S.option,warehouse===w&&S.optionActive]} onPress={()=>{if(readOnly)return; const wh=w; setWarehouse(wh); setWeekConfigs(prev=>({...prev,[wkKey]:{...(prev[wkKey]||{}),hours,rotation:prev[wkKey]?.rotation||rotation,warehouse:wh,times}})); setWeek(prev=>prev.map(d=>({...d,warehouse:wh,shifts:d.shifts.map(s=>s.locked?s:{...s,warehouse:wh})})));}}>
          <Text style={S.optionText}>{w}</Text>
          {warehouse===w&&<Text style={S.check}>✓</Text>}
        </TouchableOpacity>
      )}

      <Text style={S.section}>Godziny zmian: {hours} h</Text>
      <View style={S.timeBox}>
        <View style={S.timeRow}>
          <Text style={S.white}>I</Text>
          <TextInput value={times.s1} onChangeText={v=>setTimes(t=>({...t,s1:v}))} style={S.input} placeholder="06:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={times.e1} onChangeText={v=>setTimes(t=>({...t,e1:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
        </View>
        <View style={S.timeRow}>
          <Text style={S.white}>II</Text>
          <TextInput value={times.s2} onChangeText={v=>setTimes(t=>({...t,s2:v}))} style={S.input} placeholder="16:00" placeholderTextColor="#777"/>
          <Text style={S.sep}>→</Text>
          <TextInput value={times.e2} onChangeText={v=>setTimes(t=>({...t,e2:v}))} style={S.input} placeholder="02:00" placeholderTextColor="#777"/>
        </View>
      </View>

      <TouchableOpacity style={S.generateFull} onPress={regenerate}>
        <Text style={S.btnText}>⚡ ZASTOSUJ I PRZELICZ GRAFIK</Text>
      </TouchableOpacity>

      <Text style={S.section}>Mój profil</Text>
      <Text style={S.helpLine}>Przypisanie P/M/L jest kontrolowane przez administratora i nie może być zmieniane przez pracownika.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
        {PERSON_KEYS.map(k=><TouchableOpacity key={k} disabled={CENTRAL_API_ENABLED} style={[S.chip,myPerson===k&&{backgroundColor:personColor(k)},CENTRAL_API_ENABLED&&{opacity:myPerson===k?1:0.45}]} onPress={()=>!CENTRAL_API_ENABLED&&setMyPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}
      </ScrollView>

      <Text style={S.section}>⚡ Warunki generatora</Text>
      <Text style={S.helpLine}>Ustaw reguły MUSI, NIE MOŻE, PREFERUJE oraz liczbę zmian dla pracownika.</Text>
      <TouchableOpacity disabled={readOnly} style={[S.generateFull,readOnly&&{opacity:0.45}]} onPress={()=>setConditionModal(true)}><Text style={S.btnText}>⚙️ ZARZĄDZAJ WARUNKAMI ({conditions.length})</Text></TouchableOpacity>

      {CENTRAL_API_ENABLED && cloudRole==='admin' && <>
        <Text style={S.section}>⚙️ Automatyczne generowanie tygodni</Text>
        <Text style={S.helpLine}>Opcja administratora. Po włączeniu aplikacja przygotowuje kolejne 4 tygodnie na podstawie ustawień bieżącego tygodnia. Pracownicy mają tylko podgląd.</Text>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Generuj kolejne tygodnie automatycznie</Text><Text style={S.muted}>{autoGenerateWeeks?'🟢 WŁĄCZONE':'🔴 WYŁĄCZONE'}</Text></View>
          <TouchableOpacity style={[S.btn,autoGenerateWeeks&&S.active]} onPress={()=>setAutoGenerateWeeks(v=>!v)}><Text style={S.btnText}>{autoGenerateWeeks?'WŁĄCZONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <View style={S.option}>
          <View style={{flex:1}}><Text style={S.optionText}>Zezwalaj na 24h / dwie zmiany tej samej osoby</Text><Text style={S.muted}>{allow24h?'🟢 DOZWOLONE':'🔴 ZABLOKOWANE'}</Text></View>
          <TouchableOpacity style={[S.btn,allow24h&&S.active]} onPress={()=>setAllow24h(v=>!v)}><Text style={S.btnText}>{allow24h?'DOZWOLONE':'WŁĄCZ'}</Text></TouchableOpacity>
        </View>
        <Text style={S.section}>🔔 Propozycje zamian {proposals.filter(p=>p.status==='pending').length ? `(${proposals.filter(p=>p.status==='pending').length})` : ''}</Text>
        {proposals.filter(p=>p.status==='pending').slice(0,10).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{PEOPLE[p.fromPerson]?.name || p.fromEmail} ↔ {PEOPLE[p.toPerson]?.name || 'pracownik'}</Text>
          <Text style={S.helpLine}>{DAYS[p.fromDay]} · zm. {p.fromShift} → {DAYS[p.toDay]} · zm. {p.toShift}</Text>
          <View style={S.row}><TouchableOpacity style={S.generate} onPress={()=>approveProposal(p)}><Text style={S.btnText}>✅ ZATWIERDŹ</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={()=>rejectProposal(p.id)}><Text style={S.btnText}>❌ ODRZUĆ</Text></TouchableOpacity></View>
        </View>)}
      </>}

      {CENTRAL_API_ENABLED && cloudRole!=='admin' && <>
        <Text style={S.section}>🔄 Moje propozycje zamian</Text>
        {proposals.slice(0,8).map(p=><View key={p.id} style={S.proposalCard}>
          <Text style={S.optionText}>{p.status==='pending'?'🟡 Oczekuje':p.status==='approved'?'🟢 Zatwierdzona':'🔴 Odrzucona'}</Text>
          <Text style={S.helpLine}>{DAYS[p.fromDay]} · zm. {p.fromShift} ↔ {DAYS[p.toDay]} · zm. {p.toShift} · {PEOPLE[p.toPerson]?.name || ''}</Text>
        </View>)}
      </>}

      <Text style={S.section}>Kolory pracowników</Text>
      <Text style={S.helpLine}>Wybierz kolor, którym pracownik będzie oznaczany w grafiku, tabeli oraz udostępnianym JPG/PDF.</Text>
      {PERSON_KEYS.map(k => (
        <TouchableOpacity key={k} style={[S.option,{borderLeftColor:personColor(k),borderLeftWidth:6}]} onPress={()=>!readOnly && setColorPerson(k)}>
          <View style={{flexDirection:'row',alignItems:'center',gap:10}}>
            <View style={[S.colorPreview,{backgroundColor:personColor(k)}]} />
            <Text style={S.optionText}>{PEOPLE[k].name}</Text>
          </View>
          <Text style={S.muted}>{personColor(k)}</Text>
        </TouchableOpacity>
      ))}

      {CENTRAL_API_ENABLED && cloudUser && <>
        <Text style={S.section}>Wspólny grafik online</Text>
        <View style={S.option}><Text style={S.optionText}>☁️ Status</Text><Text style={S.muted}>{cloudRole==='admin'?'Administrator':'Tylko odczyt'}</Text></View>
        <TouchableOpacity style={S.option} onPress={cloudLogout}><Text style={S.optionText}>🚪 Wyloguj</Text><Text style={S.muted}>{cloudUser.email}</Text></TouchableOpacity>
      </>}

      <Text style={S.section}>Bezpieczeństwo i dane</Text>
      <TouchableOpacity style={S.option} onPress={()=>{setPinEntry('');setPinModal(true)}}>
        <Text style={S.optionText}>🔐 PIN aplikacji</Text>
        <Text style={S.muted}>{pinEnabled?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={createBackup}>
        <Text style={S.optionText}>💾 Kopia zapasowa JSON</Text>
        <Text style={S.muted}>podgląd / eksport</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={shareBackup}>
        <Text style={S.optionText}>📤 Udostępnij backup</Text>
        <Text style={S.muted}>telefon / plik / komunikator</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.option} onPress={()=>!readOnly && setDark(v=>!v)}>
        <Text style={S.optionText}>🌙 Tryb ciemny</Text>
        <Text style={S.muted}>{dark?'włączony':'wyłączony'}</Text>
      </TouchableOpacity>

      <TouchableOpacity style={S.danger} onPress={resetAll}>
        <Text style={S.btnText}>WYCZYŚĆ DANE APLIKACJI</Text>
      </TouchableOpacity>
    </ScrollView>
  );

  const conditionModalDialog = (
    <Modal visible={conditionModal} transparent animationType="slide" onRequestClose={()=>setConditionModal(false)}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'94%'}]}>
        <Text style={S.modalTitle}>Warunki generatora</Text>
        <ScrollView style={{maxHeight:430}}>
          {conditions.map((c,i)=><View key={i} style={S.proposalCard}>
            <Text style={S.optionText}>{c.type==='count'?'🔢 LICZBA':c.type==='must'?'🔴 MUSI':c.type==='forbid'?'⛔ NIE MOŻE':'🟡 PREFERUJE'} · {PEOPLE[c.person]?.name}</Text>
            <Text style={S.helpLine}>{c.type==='count'?`${c.value} zmian`: `${DAYS[c.dayIndex]} · zmiana ${c.shift}`}</Text>
            <TouchableOpacity onPress={()=>setConditions(x=>x.filter((_,j)=>j!==i))}><Text style={S.delete}>Usuń warunek</Text></TouchableOpacity>
          </View>)}
          <Text style={S.section}>Dodaj warunek</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,conditionPerson===k&&{backgroundColor:personColor(k)}]} onPress={()=>setConditionPerson(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
          <View style={S.row}>{['count','must','forbid','prefer'].map(t=><TouchableOpacity key={t} style={[S.chip,conditionType===t&&S.active]} onPress={()=>setConditionType(t)}><Text style={S.btnText}>{t==='count'?'Liczba':t==='must'?'Musi':t==='forbid'?'Nie może':'Preferuje'}</Text></TouchableOpacity>)}</View>
          {conditionType==='count' ? <TextInput value={conditionValue} onChangeText={setConditionValue} keyboardType="number-pad" placeholder="Liczba zmian, np. 6" placeholderTextColor="#777" style={S.input}/> : <>
            <Text style={S.section}>Dzień</Text><ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{DAYS.map((d,i)=><TouchableOpacity key={d} style={[S.chip,conditionDay===i&&S.active]} onPress={()=>setConditionDay(i)}><Text style={S.btnText}>{d.slice(0,3)}</Text></TouchableOpacity>)}</ScrollView>
            <Text style={S.section}>Zmiana</Text><View style={S.row}>{[1,2].map(x=><TouchableOpacity key={x} style={[S.btn,conditionShift===x&&S.active]} onPress={()=>setConditionShift(x)}><Text style={S.btnText}>{x}</Text></TouchableOpacity>)}</View>
          </>}
          <TouchableOpacity style={S.generateFull} onPress={()=>{if(conditionType==='count'&&!conditionValue)return; setConditions(x=>[...x,{type:conditionType,person:conditionPerson,dayIndex:conditionDay,shift:conditionShift,value:conditionValue}]);setConditionValue('')}}><Text style={S.btnText}>➕ DODAJ WARUNEK</Text></TouchableOpacity>
        </ScrollView>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setConditionModal(false)}><Text style={S.btnText}>GOTOWE</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const offModalDialog = (
    <Modal visible={!!offModal} transparent animationType="slide" onRequestClose={()=>setOffModal(null)}>
      <View style={S.overlay}><View style={S.modal}>
        <Text style={S.modalTitle}>🏖️ Ustaw wolne</Text>
        <Text style={S.helpLine}>{offModal ? `${DAYS[offModal.dayIndex]} · zmiana ${offModal.shiftIndex+1} · ${offModal.person ? PEOPLE[offModal.person].name : 'wolna'}` : ''}</Text>
        <Text style={S.section}>Co zrobić z tą zmianą?</Text>
        <TouchableOpacity style={[S.option,offMode==='plain'&&S.optionActive]} onPress={()=>setOffMode('plain')}><Text style={S.optionText}>Wolne — bez odrabiania</Text></TouchableOpacity>
        <TouchableOpacity style={[S.option,offMode==='recover'&&S.optionActive]} onPress={()=>setOffMode('recover')}><Text style={S.optionText}>Wolne — generator ma uzupełnić inną zmianą</Text></TouchableOpacity>
        <Text style={S.section}>Zastępstwo</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>{PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,offReplacement===k&&{backgroundColor:personColor(k)}]} onPress={()=>setOffReplacement(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
        <TouchableOpacity style={S.generateFull} onPress={saveOff}><Text style={S.btnText}>ZAPISZ WOLNE</Text></TouchableOpacity>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setOffModal(null)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const swapModalDialog = (
    <Modal visible={!!swapModal} transparent animationType="slide" onRequestClose={()=>setSwapModal(null)}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'90%'}]}>
        <Text style={S.modalTitle}>🔄 Zaproponuj zamianę</Text>
        <Text style={S.helpLine}>{swapModal ? `${DAYS[swapModal.dayIndex]} · zmiana ${swapModal.shiftIndex+1}` : ''}</Text>
        <Text style={S.section}>Z kim?</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>{PERSON_KEYS.filter(k=>k!==swapModal?.person).map(k=><TouchableOpacity key={k} style={[S.chip,swapTarget===k&&{backgroundColor:personColor(k)}]} onPress={()=>setSwapTarget(k)}><Text style={S.btnText}>{PEOPLE[k].name}</Text></TouchableOpacity>)}</ScrollView>
        <Text style={S.section}>Na którą zmianę tej osoby?</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>{DAYS.map((d,i)=><TouchableOpacity key={d} style={[S.chip,swapTargetDay===i&&S.active]} onPress={()=>setSwapTargetDay(i)}><Text style={S.btnText}>{d.slice(0,3)}</Text></TouchableOpacity>)}</ScrollView>
        <View style={S.row}>{[1,2].map(x=><TouchableOpacity key={x} style={[S.btn,swapTargetShift===x&&S.active]} onPress={()=>setSwapTargetShift(x)}><Text style={S.btnText}>Zmiana {x}</Text></TouchableOpacity>)}</View>
        <TouchableOpacity style={S.generateFull} onPress={submitSwap}><Text style={S.btnText}>📨 WYŚLIJ PROPOZYCJĘ</Text></TouchableOpacity>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setSwapModal(null)}><Text style={S.btnText}>ANULUJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const colorModal = (
    <Modal visible={!!colorPerson} transparent animationType="slide" onRequestClose={()=>setColorPerson(null)}>
      <View style={S.overlay}>
        <View style={[S.modal,{maxHeight:'86%'}]}>
          <Text style={S.modalTitle}>Kolor: {colorPerson ? PEOPLE[colorPerson].name : ''}</Text>
          <Text style={S.helpLine}>Wybierz jeden z kolorów. Zmiana zostanie zapisana automatycznie.</Text>
          <ScrollView contentContainerStyle={S.palette}>
            {COLOR_PALETTE.map(c => (
              <TouchableOpacity key={c} onPress={()=>{if(readOnly)return;setPersonColors(prev=>({...prev,[colorPerson]:c}));setColorPerson(null)}} style={[S.colorSwatch,{backgroundColor:c},colorPerson && personColor(colorPerson)===c&&S.colorSelected]}>
                {colorPerson && personColor(colorPerson)===c ? <Text style={[S.colorCheck,{color:contrastText(c)}]}>✓</Text> : null}
              </TouchableOpacity>
            ))}
          </ScrollView>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setColorPerson(null)}><Text style={S.btnText}>ZAMKNIJ</Text></TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const editModal = (
    <Modal visible={!!edit} transparent animationType="fade" onRequestClose={()=>setEdit(null)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>Edycja zmiany</Text>
          <Text style={S.muted}>{edit ? `${DAYS[edit.dayIndex]} · Zmiana ${edit.shiftIndex+1}` : ''}</Text>

          <Text style={S.section}>Pracownik</Text>
          {PERSON_KEYS.map(k=>
            <TouchableOpacity
              key={k}
              style={[S.modalOpt,currentWeek[edit?.dayIndex]?.shifts[edit?.shiftIndex]?.person===k&&S.optionActive]}
              onPress={()=>{
                updateShift(edit.dayIndex,edit.shiftIndex,{person:k});
                setEdit(null);
              }}
            >
              <Text style={S.optionText}>{PEOPLE[k].name}</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={S.modalOpt} onPress={()=>{removeShift(edit.dayIndex,edit.shiftIndex);setEdit(null)}}>
            <Text style={S.delete}>WOLNA ZMIANA</Text>
          </TouchableOpacity>

          <Text style={S.section}>Magazyn</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:10}}>
            {WAREHOUSES.map(w=>
              <TouchableOpacity key={w} style={S.chip} onPress={()=>updateShift(edit.dayIndex,edit.shiftIndex,{warehouse:w})}>
                <Text style={S.btnText}>{w}</Text>
              </TouchableOpacity>
            )}
          </ScrollView>

          <TouchableOpacity style={S.closeBtn} onPress={()=>setEdit(null)}>
            <Text style={S.btnText}>ZAMKNIJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const helpModal = (
    <Modal visible={help} transparent animationType="fade" onRequestClose={()=>setHelp(false)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>Jak działa Grafik Pracy?</Text>
          <Text style={S.helpLine}>• Grafik ma 7 dni i 2 zmiany dziennie.</Text>
          <Text style={S.helpLine}>• System tygodnia: 10 h albo 12 h.</Text>
          <Text style={S.helpLine}>• Stawka: 300 zł przy 10 h i 360 zł przy 12 h.</Text>
          <Text style={S.helpLine}>• Edycja zmiany pozwala zmienić osobę i magazyn.</Text>
          <Text style={S.helpLine}>• Minione dni są automatycznie blokowane przed edycją.</Text>
          <Text style={S.helpLine}>• Pracownik może zaproponować zamianę, ale zmianę zatwierdza administrator.</Text>
          <Text style={S.helpLine}>• Generator może uwzględniać warunki MUSI / NIE MOŻE / PREFERUJE.</Text>
          <Text style={S.helpLine}>• Zablokowane i ręcznie zmienione zmiany są zachowywane przy ponownym generowaniu.</Text>
          <Text style={S.helpLine}>• Dane są zapisywane lokalnie na telefonie.</Text>
          <Text style={S.helpLine}>• Backup JSON służy do przenoszenia grafiku między telefonami.</Text>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setHelp(false)}>
            <Text style={S.btnText}>ROZUMIEM</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const exportModalDialog = (
    <Modal visible={exportModal} transparent animationType="slide" onRequestClose={()=>setExportModal(false)}>
      <View style={S.overlay}><View style={[S.modal,{maxHeight:'94%'}]}>
        <Text style={S.modalTitle}>Udostępnij gotowy grafik</Text>
        <Text style={S.helpLine}>Cały grafik jest domyślną opcją. Możesz też udostępnić tylko jedną osobę.</Text>
        <Text style={S.section}>Zakres</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{marginBottom:8}}>
          <TouchableOpacity style={[S.chip,sharePerson==='all'&&S.active]} onPress={()=>setSharePerson('all')}><Text style={S.btnText}>👥 Cały grafik</Text></TouchableOpacity>
          {PERSON_KEYS.map(k=><TouchableOpacity key={k} style={[S.chip,sharePerson===k&&{backgroundColor:personColor(k)}]} onPress={()=>setSharePerson(k)}><Text style={S.btnText}>👤 {PEOPLE[k].name}</Text></TouchableOpacity>)}
        </ScrollView>
        <Text style={S.section}>Szablon graficzny</Text>
        <View style={S.row}>{[['business','Biznesowy'],['minimal','Minimal'],['tiles','Kafelki'],['dark','Ciemny'],['planner','Planer']].map(([v,l])=><TouchableOpacity key={v} style={[S.chip,shareTemplate===v&&S.active]} onPress={()=>setShareTemplate(v)}><Text style={S.btnText}>{l}</Text></TouchableOpacity>)}</View>
        <Text style={S.section}>Kolorystyka</Text>
        <View style={S.row}>{[['classic','Klasyczna'],['pastel','Pastelowa'],['vivid','Żywa'],['mono','Monochrom']].map(([v,l])=><TouchableOpacity key={v} style={[S.chip,sharePalette===v&&S.active]} onPress={()=>setSharePalette(v)}><Text style={S.btnText}>{l}</Text></TouchableOpacity>)}</View>
        <Text style={S.section}>Orientacja JPG / PDF</Text>
        <View style={S.row}><TouchableOpacity style={[S.btn,shareOrientation==='landscape'&&S.active]} onPress={()=>setShareOrientation('landscape')}><Text style={S.btnText}>Pozioma</Text></TouchableOpacity><TouchableOpacity style={[S.btn,shareOrientation==='portrait'&&S.active]} onPress={()=>setShareOrientation('portrait')}><Text style={S.btnText}>Pionowa</Text></TouchableOpacity></View>
        <Text style={S.section}>Forma</Text>
        <View style={S.row}><TouchableOpacity style={[S.btn,shareFormat==='table'&&S.active]} onPress={()=>setShareFormat('table')}><Text style={S.btnText}>📊 Tabela</Text></TouchableOpacity><TouchableOpacity style={[S.btn,shareFormat==='list'&&S.active]} onPress={()=>setShareFormat('list')}><Text style={S.btnText}>📋 Lista</Text></TouchableOpacity></View>
        <ScrollView style={{maxHeight:400}} contentContainerStyle={{paddingBottom:4}}>
          {shareFormat==='table'?compactTable(true,sharePerson):listExport(true)}
        </ScrollView>
        <View style={S.row}><TouchableOpacity style={S.generate} onPress={exportJpg}><Text style={S.btnText}>🖼️ JPG</Text></TouchableOpacity><TouchableOpacity style={S.btn} onPress={exportPdf}><Text style={S.btnText}>📄 PDF</Text></TouchableOpacity></View>
        <TouchableOpacity style={S.closeBtn} onPress={()=>setExportModal(false)}><Text style={S.btnText}>ZAMKNIJ</Text></TouchableOpacity>
      </View></View>
    </Modal>
  );

  const reportAlarmDialog = (
    <Modal visible={reportAlarm} transparent={false} animationType="fade" onRequestClose={()=>{}}>
      <View style={{flex:1,backgroundColor:'#0b0f17',padding:28,justifyContent:'center',alignItems:'center'}}>
        <Text style={{fontSize:72,marginBottom:18}}>🚨</Text>
        <Text style={{color:'#fff',fontSize:30,fontWeight:'900',textAlign:'center'}}>RAPORT GODZINOWY</Text>
        <Text style={{color:'#cbd5e1',fontSize:18,textAlign:'center',marginTop:14}}>Za 20 minut pełna godzina.</Text>
        <Text style={{color:'#94a3b8',fontSize:15,textAlign:'center',marginTop:8}}>Przygotuj raport dla grupy WhatsApp.</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Wyłącz alarm i otwórz raport"
          style={{marginTop:42,width:'100%',maxWidth:420,minHeight:72,borderRadius:20,backgroundColor:'#ef4444',justifyContent:'center',alignItems:'center'}}
          onPress={()=>{
            setReportAlarm(false);
            applyReportContinuity(reportStatusRef.current);
            setReportModal(true);
          }}>
          <Text style={{color:'#fff',fontSize:21,fontWeight:'900'}}>🔕 WYŁĄCZ ALARM</Text>
        </TouchableOpacity>
      </View>
    </Modal>
  );

  const reportModalDialog = (
    <Modal visible={reportModal} transparent animationType="slide" onRequestClose={()=>setReportModal(false)}>
      <View style={S.reportOverlay}>
        <View style={S.reportSheet}>
          <View style={S.sheetHandle}/>
          <View style={S.sheetHeader}>
            <View style={{flex:1}}>
              <Text style={S.modalTitle}>📋 Raport godzinowy</Text>
              <Text style={S.sheetSub}>Szybki wybór → gotowy tekst → WhatsApp</Text>
            </View>
            <TouchableOpacity style={S.sheetClose} onPress={()=>setReportModal(false)}><Text style={S.sheetCloseText}>✕</Text></TouchableOpacity>
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{paddingBottom:18}}>
            <Text style={S.section}>1. Status</Text>
            <View style={S.statusGrid}>
              {['Zaczynam pracę, jestem na miejscu','Czekam na załadunek','Czekam na rozładunek','W drodze','Czekam na przydzielenie rampy','Koniec zmiany'].map(status => (
                <TouchableOpacity key={status} style={[S.statusTile,reportStatus===status&&S.statusTileActive]} onPress={()=>{setReportStatus(status);applyReportContinuity(status)}}>
                  <Text style={[S.statusTileText,reportStatus===status&&S.statusTileTextActive]}>{status}</Text>
                  {reportStatus===status&&<Text style={S.statusCheck}>✓</Text>}
                </TouchableOpacity>
              ))}
            </View>
            {reportStatus==='W drodze' ? <>
              <Text style={S.section}>2. Trasa</Text>
              <Text style={S.fieldLabel}>Z</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={'from'+w} style={[S.chip,reportFromWarehouse===w&&S.active]} onPress={()=>setReportFromWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              <Text style={S.fieldLabel}>Do</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={'to'+w} style={[S.chip,reportToWarehouse===w&&S.active]} onPress={()=>setReportToWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              <View style={S.row}><TouchableOpacity style={[S.chip,reportLoaded==='załadowany'&&S.active]} onPress={()=>setReportLoaded('załadowany')}><Text style={S.btnText}>Załadowany</Text></TouchableOpacity><TouchableOpacity style={[S.chip,reportLoaded==='na pusto'&&S.active]} onPress={()=>setReportLoaded('na pusto')}><Text style={S.btnText}>Na pusto</Text></TouchableOpacity></View>
            </> : <>
              <Text style={S.section}>2. Magazyn</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={S.chipRow}>{WAREHOUSES.map(w=><TouchableOpacity key={w} style={[S.chip,reportWarehouse===w&&S.active]} onPress={()=>setReportWarehouse(w)}><Text style={S.btnText}>{w}</Text></TouchableOpacity>)}</ScrollView>
              {reportStatus!=='Zaczynam pracę, jestem na miejscu' && reportStatus!=='Koniec zmiany' && <>
                <Text style={S.section}>3. Szczegóły</Text>
                <Text style={S.fieldLabel}>Rampa</Text>
                <TextInput value={reportRamp} onChangeText={setReportRamp} placeholder="np. R39" placeholderTextColor="#777" style={S.reportInput}/>
                <Text style={S.fieldLabel}>Czas trwania</Text>
                <View style={S.durationGrid}>{['5 min','10 min','15 min','20 min','30 min','45 min','1 h'].map(v=><TouchableOpacity key={v} style={[S.durationTile,reportDuration===v&&S.active]} onPress={()=>setReportDuration(v)}><Text style={S.btnText}>{v}</Text></TouchableOpacity>)}</View>
                {getLastReportForStatus(reportStatus) && parseReportDurationMinutes(reportDuration) > 0 && <Text style={S.continuityHint}>🔄 Kontynuacja poprzedniego raportu: czas jest automatycznie naliczany od ostatniego wysłania.</Text>}
              </>}
            </>}
            <Text style={S.section}>Gotowy tekst</Text>
            <View style={S.reportPreview}><Text style={S.reportPreviewText}>{reportText() || 'Ustaw numer rejestracyjny w Ustawieniach.'}</Text></View>
          </ScrollView>
          <View style={S.reportFooter}>
            <TouchableOpacity style={S.generateFull} disabled={reportBusy} onPress={openWhatsAppReport}><Text style={S.btnText}>{reportBusy?'OTWIERANIE…':'📱 KOPIUJ I OTWÓRZ WHATSAPP'}</Text></TouchableOpacity>
            <TouchableOpacity style={S.sheetCancel} onPress={()=>setReportModal(false)}><Text style={S.sheetCancelText}>ZAMKNIJ</Text></TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );

  const pinDialog = (
    <Modal visible={pinModal} transparent animationType="fade" onRequestClose={()=>setPinModal(false)}>
      <View style={S.overlay}>
        <View style={S.modal}>
          <Text style={S.modalTitle}>PIN aplikacji</Text>
          <Text style={S.helpLine}>Wpisz 4 cyfry. Zaznaczenie wyłączone wyłączy PIN.</Text>
          <TextInput
            value={pinEntry}
            onChangeText={v=>setPinEntry(v.replace(/\D/g,'').slice(0,4))}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            style={S.pinInput}
            placeholder="••••"
            placeholderTextColor="#666"
          />
          <View style={S.row}>
            <TouchableOpacity style={[S.btn,pinEnabled&&S.active]} onPress={()=>setPinEnabled(true)}>
              <Text style={S.btnText}>Włącz PIN</Text>
            </TouchableOpacity>
            <TouchableOpacity style={S.btn} onPress={()=>{setPinEnabled(false);setPinEntry('')}}>
              <Text style={S.btnText}>Wyłącz PIN</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={S.closeBtn} onPress={savePin}>
            <Text style={S.btnText}>ZAPISZ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  const backupDialog = (
    <Modal visible={backupModal} transparent animationType="slide" onRequestClose={()=>setBackupModal(false)}>
      <View style={S.overlay}>
        <View style={[S.modal,{maxHeight:'94%'}]}>
          <Text style={S.modalTitle}>Backup JSON</Text>
          <Text style={S.helpLine}>Możesz skopiować ten tekst i zachować go jako kopię grafiku.</Text>
          <TextInput
            value={backupText}
            onChangeText={setBackupText}
            multiline
            style={S.backupInput}
            textAlignVertical="top"
          />
          <View style={S.row}>
            <TouchableOpacity style={S.generate} onPress={shareBackup}>
              <Text style={S.btnText}>📤 UDOSTĘPNIJ</Text>
            </TouchableOpacity>
            <TouchableOpacity style={S.btn} onPress={restoreBackup}>
              <Text style={S.btnText}>PRZYWRÓĆ</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity style={S.closeBtn} onPress={()=>setBackupModal(false)}>
            <Text style={S.btnText}>ZAMKNIJ</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );

  if (CENTRAL_API_ENABLED && (!cloudUser || !cloudReady) && !guestMode) {
    return (
      <ImageBackground source={require('./icon-512.png')} resizeMode="cover" style={S.background}>
        <View style={S.scrim}><SafeAreaView style={S.container}><View style={S.loading}>
          <View style={S.modal}>
            <Text style={S.modalTitle}>GRAFIK PRACY ☁️</Text>
            <Text style={S.helpLine}>Zaloguj się, aby korzystać ze wspólnego grafiku.</Text>
            <TextInput value={authEmail} onChangeText={setAuthEmail} autoCapitalize="none" keyboardType="email-address" placeholder="E-mail" placeholderTextColor="#777" style={S.input}/>
            <TextInput value={authPassword} onChangeText={setAuthPassword} secureTextEntry placeholder="Hasło" placeholderTextColor="#777" style={[S.input,{marginTop:8}]}/>
            <TouchableOpacity style={S.rememberRow} onPress={()=>setRememberLogin(v=>!v)}>
              <View style={[S.rememberBox,rememberLogin&&S.rememberBoxActive]}>{rememberLogin&&<Text style={S.rememberCheck}>✓</Text>}</View>
              <Text style={S.optionText}>Zapamiętaj mnie na tym urządzeniu</Text>
            </TouchableOpacity>
            {!!cloudError && <Text style={[S.helpLine,{color:'#ff8a8a',marginTop:8}]}>{cloudError}</Text>}
            {!!localStorageError && <Text style={[S.helpLine,{color:'#ff8a8a',marginTop:8}]}>{localStorageError}</Text>}
            <TouchableOpacity style={S.closeBtn} disabled={authBusy} onPress={cloudLogin}><Text style={S.btnText}>{authBusy?'LOGOWANIE…':'ZALOGUJ SIĘ'}</Text></TouchableOpacity>
            <TouchableOpacity style={[S.btn,{marginTop:8}]} disabled={authBusy} onPress={cloudRegister}><Text style={S.btnText}>UTWÓRZ KONTO PRACOWNIKA</Text></TouchableOpacity><TouchableOpacity style={[S.btn,{marginTop:8}]} onPress={()=>{setGuestMode(true);setTab('teraz')}}><Text style={S.btnText}>👻 KONTYNUUJ JAKO GOŚĆ</Text></TouchableOpacity>
          </View>
        </View></SafeAreaView></View>
      </ImageBackground>
    );
  }

  if (!ready) {
    return (
      <SafeAreaView style={S.container}>
        <View style={S.loading}>
          <Text style={S.title}>GRAFIK PRACY</Text>
          <Text style={S.muted}>Ładowanie danych…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <ImageBackground source={require('./icon-512.png')} resizeMode="cover" style={S.background}>
      <View style={S.scrim}>
        <SafeAreaView style={S.container}>
          {cloudUpdated && <View style={S.cloudBanner}><Text style={S.cloudBannerText}>☁️ Grafik został zaktualizowany</Text></View>}
      <AppUpdateBanner update={appUpdate} onDismiss={()=>setAppUpdate(null)}/>
          {!!localStorageError && <View style={S.cloudBanner}><Text style={S.cloudBannerText}>⚠️ {localStorageError}</Text></View>}
          {CENTRAL_API_ENABLED && cloudUser && <View style={S.cloudStatus}>
            <Text style={S.cloudStatusText}>☁️ {cloudRole==='admin'?'Administrator':cloudRole==='locator'?'Lokalizator':'Pracownik'} · {cloudUser.email}</Text>
            {cloudError && (tab==='grafik' || !String(cloudError).includes('REVISION_CONFLICT')) ? <Text style={S.cloudStatusText}>⚠️ {cloudError}</Text> : null}
          </View>}
          {Platform.OS==='web' && <View style={S.webNav}>
            {[
              ['teraz','🟢','Teraz'],...(cloudRole==='locator' ? [] : [['grafik','📅','Grafik']]),['auto','📍','Auto / GPS'],
              ...(cloudRole==='locator' ? [] : [['summary','📊','Podsumowanie'],['chat','💬','Czat']]),['ustawienia','⚙️','Ustawienia']
            ].map(([key,icon,label])=>
              <TouchableOpacity key={key} accessibilityRole="button" accessibilityLabel={label} style={[S.webNavBtn,tab===key&&S.webNavActive]} onPress={()=>setTab(key)}>
                <Text style={S.webNavIcon}>{icon}</Text><Text style={S.webNavText}>{label}</Text>
              </TouchableOpacity>
            )}
          </View>}
          {tab==='grafik' ? schedule : tab==='teraz' ? <NowDashboard weeks={weeks} rotation={rotation} warehouse={warehouse} times={times} personColors={personColors} weekConfigs={weekConfigs} cloudUser={cloudUser} vehicleRegistration={vehicleRegistration}/> : tab==='auto' ? <LiveLocationDashboard vehicleRegistration={vehicleRegistration} warehouseGeo={warehouseGeo} reportHistory={reportHistory} onApplySuggestion={applyLocationSuggestion} cloudUser={cloudUser} isAdmin={cloudRole==='admin'}/> : tab==='summary' ? summary : tab==='chat' ? chat : cloudRole==='locator' ? locatorSettings : settings}
          {editModal}
          {colorModal}
          {helpModal}
          {exportModalDialog}
          {conditionModalDialog}
          {offModalDialog}
          {swapModalDialog}
          {pinDialog}
          {backupDialog}
          {reportModalDialog}
          {reportAlarmDialog}
          {recoveryLedgerDialog}
          {weekSetupDialog}

          {Platform.OS!=='web' && <View style={S.nav}>
            <View style={S.navDock}>
              {[
                ['teraz','🟢','Teraz'],
                ...(cloudRole==='locator' ? [] : [['grafik','📅','Grafik']]),
                ['auto','📍','Auto'],
                ...(cloudRole==='locator' ? [] : [['summary','📊','Suma'],['chat','💬','Czat']]),
                ['ustawienia','⚙️','Ustaw.']
              ].map(([key,icon,label])=>(
                <TouchableOpacity key={key} accessibilityRole="button" accessibilityLabel={label}
                  style={[S.navBtn,tab===key&&S.navActive]} onPress={()=>setTab(key)} activeOpacity={0.78}>
                  <Text style={S.navIcon}>{icon}</Text>
                  <Text numberOfLines={1} style={[S.navText,tab===key&&S.navTextActive]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>}
        </SafeAreaView>
      </View>
    </ImageBackground>
  );
}

const S = StyleSheet.create({
  background:{flex:1,backgroundColor:'#090c12'},
  scrim:{flex:1,backgroundColor:'rgba(6,9,14,0.88)'},
  container:{flex:1,backgroundColor:'transparent'},
  content:{flex:1,width:'100%',maxWidth:760,alignSelf:'center',paddingHorizontal:12,paddingTop:10,paddingBottom:12},
  loading:{flex:1,justifyContent:'center',alignItems:'center',padding:20},
  header:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:20,padding:18,marginBottom:12,flexDirection:'row',alignItems:'center',borderWidth:1,borderColor:'#344054',shadowColor:'#000',shadowOpacity:0.22,shadowRadius:10,shadowOffset:{width:0,height:4},elevation:4},
  title:{color:'#f8fafc',fontSize:28,fontWeight:'900',letterSpacing:0.6},
  muted:{color:'#9299a8',fontSize:14,marginTop:4},
  help:{width:42,height:42,borderRadius:21,backgroundColor:'#303744',alignItems:'center',justifyContent:'center'},
  helpText:{color:'#fff',fontSize:23,fontWeight:'900'},
  row:{flexDirection:'row',gap:8,flexWrap:'wrap',marginBottom:9},
  btn:{backgroundColor:'#202733',borderRadius:13,padding:13,minHeight:45,justifyContent:'center',borderWidth:1,borderColor:'#303a4a'},
  active:{backgroundColor:'#3f78ed',borderColor:'#5d8ff5'},
  btnText:{color:'#fff',fontWeight:'800',textAlign:'center'},
  generate:{flex:1,minWidth:125,backgroundColor:'#3f78ed',borderRadius:13,padding:13,alignItems:'center',justifyContent:'center',shadowColor:'#3f78ed',shadowOpacity:0.22,shadowRadius:8,elevation:3},
  weekBtn:{flex:1,minWidth:95,backgroundColor:'#2a303b',borderRadius:12,padding:12,alignItems:'center'},
  weekSummary:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:16,padding:10,marginBottom:9,borderWidth:1,borderColor:'#303a4a',flexDirection:'row',alignItems:'center'},
  weekSummaryItem:{flex:1,alignItems:'center'},
  weekSummaryValue:{color:'#fff',fontSize:17,fontWeight:'900'},
  weekSummaryLabel:{color:'#8f98a8',fontSize:10,fontWeight:'800',marginTop:2},
  weekSummaryDivider:{width:1,height:30,backgroundColor:'#303a4a'},
  todayMini:{backgroundColor:'#263858',borderRadius:11,paddingVertical:9,paddingHorizontal:10,marginLeft:7},
  todayMiniText:{color:'#dbe7ff',fontSize:11,fontWeight:'900'},
  swapBtn:{backgroundColor:'#2a303b',borderRadius:12,padding:13,alignItems:'center',marginBottom:12},
  summaryHero:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:20,padding:17,marginBottom:12,borderWidth:1,borderColor:'#303a4a'},
  summaryEyebrow:{color:'#8fa1bd',fontSize:11,fontWeight:'900',letterSpacing:1},
  summaryTitle:{color:'#fff',fontSize:18,fontWeight:'900',marginTop:5},
  summaryStats:{flexDirection:'row',alignItems:'center',marginTop:16},
  summaryStat:{flex:1,alignItems:'center'},
  summaryValue:{color:'#fff',fontSize:21,fontWeight:'900'},
  summaryLabel:{color:'#8f99aa',fontSize:11,fontWeight:'800',marginTop:2},
  summaryDivider:{width:1,height:34,backgroundColor:'#303a4a'},
  chatHero:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:20,padding:16,marginBottom:12,borderWidth:1,borderColor:'#303a4a',flexDirection:'row',alignItems:'center'},
  chatHeroTitle:{color:'#fff',fontSize:20,fontWeight:'900'},
  chatHeroSub:{color:'#8f99aa',fontSize:12,marginTop:4},
  chatCount:{minWidth:58,backgroundColor:'#263858',borderRadius:14,paddingVertical:8,alignItems:'center',marginLeft:10},
  chatCountValue:{color:'#fff',fontSize:18,fontWeight:'900'},
  chatCountLabel:{color:'#aebee0',fontSize:9,fontWeight:'800'},
  settingsHero:{backgroundColor:'#1a2537',borderRadius:20,padding:18,marginBottom:14,borderWidth:1,borderColor:'#334b72'},
  settingsEyebrow:{color:'#8fb0ff',fontSize:11,fontWeight:'900',letterSpacing:1},
  settingsTitle:{color:'#fff',fontSize:25,fontWeight:'900',marginTop:4},
  settingsSub:{color:'#aebbd0',fontSize:13,marginTop:5,lineHeight:19},
  day:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:18,padding:13,marginBottom:12,borderWidth:1,borderColor:'#303a4a'},
  dayToday:{borderColor:'#467ff1',shadowColor:'#467ff1',shadowOpacity:0.18,shadowRadius:10,elevation:4},
  dayTitleRow:{flexDirection:'row',alignItems:'center',gap:8},
  todayBadge:{color:'#fff',backgroundColor:'#467ff1',fontSize:10,fontWeight:'900',paddingHorizontal:8,paddingVertical:4,borderRadius:9},
  between:{flexDirection:'row',justifyContent:'space-between',alignItems:'center'},
  dayTitle:{color:'#fff',fontSize:21,fontWeight:'900'},
  dayBadge:{color:'#b9c9ff',fontWeight:'900',backgroundColor:'#26324d',paddingHorizontal:10,paddingVertical:6,borderRadius:12},
  shift:{backgroundColor:'#1b222d',borderRadius:15,padding:13,marginTop:9,borderWidth:1,borderColor:'#293343'},
  locked:{borderWidth:1,borderColor:'#667187'},
  shiftTitle:{color:'#fff',fontSize:17,fontWeight:'900'},
  time:{color:'#a1a8b6',fontSize:13,marginTop:3},
  lockText:{fontSize:16},
  person:{backgroundColor:'#273140',borderRadius:12,padding:12,marginTop:9,borderWidth:1,borderColor:'#354155'},
  personText:{color:'#fff',textAlign:'center',fontSize:17,fontWeight:'900'},
  personSub:{color:'#a7adba',textAlign:'center',fontSize:12,marginTop:3},
  actions:{flexDirection:'row',justifyContent:'space-between',marginTop:9},
  actionText:{color:'#9db9ff',fontWeight:'800'},
  delete:{color:'#ff7777',fontWeight:'800'},
  total:{backgroundColor:'#315fb8',borderRadius:20,padding:20,marginBottom:12,borderWidth:1,borderColor:'#5480d0',shadowColor:'#000',shadowOpacity:0.2,shadowRadius:10,elevation:4},
  totalSmall:{color:'#dbe6ff',fontWeight:'800'},
  totalBig:{color:'#fff',fontSize:29,fontWeight:'900',marginTop:4},
  totalInfo:{color:'#e6edff',fontSize:16,marginTop:4},
  totalMoney:{color:'#fff',fontSize:22,fontWeight:'900',marginTop:7},
  employee:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:17,padding:17,marginBottom:9,borderWidth:1,borderColor:'#303a4a'},
  employeeName:{color:'#fff',fontSize:19,fontWeight:'900'},
  dot:{fontSize:20},
  stat:{color:'#9299a7',fontSize:15,marginTop:5},
  white:{color:'#fff',fontWeight:'800'},
  money:{color:'#68d797',fontWeight:'900'},
  section:{color:'#f8fafc',fontSize:19,fontWeight:'900',marginTop:18,marginBottom:10,letterSpacing:0.2},
  option:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:13,padding:14,marginBottom:7,flexDirection:'row',justifyContent:'space-between',alignItems:'center',borderWidth:1,borderColor:'#303a4a'},
  optionActive:{backgroundColor:'#263858',borderColor:'#4e79bd'},
  optionText:{color:'#fff',fontSize:15,fontWeight:'700'},
  check:{color:'#75a1ff',fontSize:20,fontWeight:'900'},
  timeBox:{backgroundColor:'rgba(28,32,41,0.96)',borderRadius:15,padding:13},
  timeRow:{flexDirection:'row',alignItems:'center',gap:7,marginBottom:8},
  input:{flex:1,backgroundColor:'#111722',color:'#fff',borderRadius:11,padding:12,fontSize:16,borderWidth:1,borderColor:'#2e394b'},
  sep:{color:'#aaa',fontSize:18},
  generateFull:{backgroundColor:'#467ff1',padding:16,borderRadius:13,alignItems:'center',marginTop:14},
  danger:{backgroundColor:'#7b3039',padding:16,borderRadius:13,alignItems:'center',marginTop:10},
  nav:{height:70,width:'98%',maxWidth:960,alignSelf:'center',backgroundColor:'rgba(14,18,26,0.99)',borderWidth:1,borderColor:'#3b4659',borderRadius:22,paddingHorizontal:4,paddingTop:3,paddingBottom:Platform.OS==='android'?8:5,marginBottom:Platform.OS==='android'?14:8,shadowColor:'#000',shadowOpacity:0.35,shadowRadius:12,shadowOffset:{width:0,height:5},elevation:10},
  webNav:{width:'100%',maxWidth:1180,alignSelf:'center',flexDirection:'row',alignItems:'center',justifyContent:'center',flexWrap:'wrap',gap:8,padding:10,marginBottom:12,backgroundColor:'rgba(14,18,26,0.98)',borderWidth:1,borderColor:'#3b4659',borderRadius:18},
  webNavBtn:{minWidth:120,height:46,flexDirection:'row',alignItems:'center',justifyContent:'center',gap:7,paddingHorizontal:14,borderRadius:12,borderWidth:1,borderColor:'#303a4a',backgroundColor:'#171d27'},
  webNavActive:{backgroundColor:'#293c62',borderColor:'#5b82c4'},
  webNavIcon:{fontSize:18},
  webNavText:{color:'#d7dce6',fontSize:13,fontWeight:'900'},

  navDock:{flex:1,flexDirection:'row',alignItems:'stretch',justifyContent:'space-between',gap:5},
  navBtn:{flex:1,minWidth:0,alignItems:'center',justifyContent:'center',paddingVertical:4,paddingHorizontal:2,marginHorizontal:0,borderRadius:15,minHeight:58},
  navActive:{backgroundColor:'#293c62',borderWidth:1,borderColor:'#5b82c4',shadowColor:'#467ff1',shadowOpacity:0.12,shadowRadius:6,elevation:2},
  navIcon:{fontSize:19,lineHeight:22},
  navText:{color:'#8f99aa',marginTop:2,fontSize:10,fontWeight:'800',textAlign:'center',includeFontPadding:false},
  navTextActive:{color:'#ffffff'},
  chatHeader:{flexDirection:'row',alignItems:'center',backgroundColor:'rgba(20,25,34,0.97)',borderRadius:16,padding:12,marginBottom:8,borderWidth:1,borderColor:'#303a4a'},
  chatBadge:{color:'#fff',backgroundColor:'#467ff1',fontWeight:'900',paddingHorizontal:10,paddingVertical:6,borderRadius:12},
  chatBox:{backgroundColor:'rgba(13,18,27,0.98)',borderRadius:16,padding:10,borderWidth:1,borderColor:'#303a4a',minHeight:280,maxHeight:520},
  chatMessage:{backgroundColor:'#252b35',borderRadius:13,padding:10,marginBottom:8,maxWidth:'92%'},
  chatMine:{alignSelf:'flex-end',backgroundColor:'#30466f'},
  chatAuthor:{color:'#fff',fontWeight:'900',fontSize:12},
  chatTime:{color:'#8992a2',fontSize:10},
  chatText:{color:'#fff',fontSize:15,lineHeight:20,marginTop:4},
  chatComposer:{flexDirection:'row',gap:8,alignItems:'flex-end',marginTop:9,marginBottom:10},
  chatInput:{flex:1,backgroundColor:'#171b23',color:'#fff',borderRadius:12,padding:12,fontSize:15,minHeight:48,maxHeight:110},
  chatSend:{flex:0,minWidth:88},
  reportCard:{backgroundColor:'rgba(25,29,38,0.94)',borderRadius:14,padding:12,marginBottom:8,borderWidth:1,borderColor:'#2b3240'},
  reportOverlay:{flex:1,backgroundColor:'rgba(0,0,0,0.78)',justifyContent:'flex-end'},
  reportSheet:{backgroundColor:'#191d26',borderTopLeftRadius:26,borderTopRightRadius:26,maxHeight:'94%',paddingTop:8,borderWidth:1,borderColor:'#303745'},
  sheetHandle:{width:42,height:4,borderRadius:2,backgroundColor:'#596273',alignSelf:'center',marginBottom:8},
  sheetHeader:{flexDirection:'row',alignItems:'center',paddingHorizontal:18,paddingBottom:8},
  sheetSub:{color:'#8f98a8',fontSize:12,marginTop:-3},
  sheetClose:{width:38,height:38,borderRadius:19,backgroundColor:'#2a303b',alignItems:'center',justifyContent:'center'},
  sheetCloseText:{color:'#fff',fontSize:18,fontWeight:'900'},
  statusGrid:{flexDirection:'row',flexWrap:'wrap',gap:8,paddingHorizontal:18},
  statusTile:{width:'48%',minHeight:58,backgroundColor:'#222732',borderRadius:13,padding:11,justifyContent:'center',borderWidth:1,borderColor:'#2e3542'},
  statusTileActive:{backgroundColor:'#303b58',borderColor:'#467ff1'},
  statusTileText:{color:'#d4d9e2',fontSize:12,fontWeight:'800',paddingRight:16},
  statusTileTextActive:{color:'#fff'},
  statusCheck:{position:'absolute',right:9,top:8,color:'#79a3ff',fontSize:18,fontWeight:'900'},
  fieldLabel:{color:'#8f98a8',fontSize:12,fontWeight:'800',marginHorizontal:18,marginBottom:5},
  chipRow:{paddingHorizontal:18,paddingBottom:2},
  durationGrid:{flexDirection:'row',flexWrap:'wrap',gap:7,paddingHorizontal:18},
  durationTile:{backgroundColor:'#2a303b',borderRadius:10,paddingVertical:11,paddingHorizontal:12},
  continuityHint:{color:'#9db9ff',fontSize:12,lineHeight:17,marginHorizontal:18,marginTop:7,marginBottom:4,fontWeight:'700'},
  reportInput:{marginHorizontal:18,backgroundColor:'#11151c',color:'#fff',borderRadius:11,padding:12,fontSize:15,marginBottom:10},
  reportPreview:{marginHorizontal:18,backgroundColor:'#11151c',borderRadius:14,padding:14,borderWidth:1,borderColor:'#303745'},
  reportPreviewText:{color:'#fff',fontSize:15,lineHeight:21,fontWeight:'700'},
  reportFooter:{paddingHorizontal:18,paddingTop:8,paddingBottom:12,borderTopWidth:1,borderTopColor:'#2b313d',backgroundColor:'#191d26'},
  sheetCancel:{alignItems:'center',padding:10},
  sheetCancelText:{color:'#9ca5b5',fontWeight:'800'},
  overlay:{flex:1,backgroundColor:'rgba(0,0,0,0.82)',justifyContent:'center',padding:14},
  modal:{backgroundColor:'#171d27',borderRadius:22,padding:18,maxHeight:'88%',borderWidth:1,borderColor:'#374254',shadowColor:'#000',shadowOpacity:0.35,shadowRadius:18,elevation:12},
  modalTitle:{color:'#fff',fontSize:23,fontWeight:'900',marginBottom:8},
  modalOpt:{backgroundColor:'#2a303b',borderRadius:11,padding:13,marginTop:7},
  chip:{backgroundColor:'#2a303b',padding:11,borderRadius:11,marginRight:7},
  closeBtn:{backgroundColor:'#3f78ed',padding:15,borderRadius:13,alignItems:'center',marginTop:10,shadowColor:'#3f78ed',shadowOpacity:0.18,shadowRadius:7,elevation:3},
  helpLine:{color:'#c7ccd6',fontSize:15,lineHeight:22,marginBottom:7},
  pinInput:{backgroundColor:'#11151c',color:'#fff',borderRadius:12,padding:15,fontSize:25,textAlign:'center',letterSpacing:10,marginVertical:12},
  tableCard:{backgroundColor:'rgba(25,29,38,0.97)',borderRadius:16,borderWidth:1,borderColor:'#303745',overflow:'hidden',marginBottom:12},
  exportCard:{backgroundColor:'#151922',borderRadius:10,borderColor:'#394252',margin:0},
  tableTitleRow:{flexDirection:'row',alignItems:'center',padding:12,borderBottomWidth:1,borderBottomColor:'#303745'},
   legendRow:{flexDirection:'row',flexWrap:'wrap',gap:6,padding:8,borderBottomWidth:1,borderBottomColor:'#303745'},
   legendItem:{paddingHorizontal:9,paddingVertical:5,borderRadius:8},
   legendText:{fontSize:10,fontWeight:'900'},
  tableTitle:{color:'#fff',fontSize:18,fontWeight:'900'},
  tableSubtitle:{color:'#9da5b4',fontSize:11,marginTop:3},
  tableWarehouse:{color:'#b9c9ff',fontWeight:'900',fontSize:12},
  tableHeader:{flexDirection:'row',backgroundColor:'#303744'},
  tableRow:{flexDirection:'row',borderTopWidth:1,borderTopColor:'#303745'},
  tableCell:{padding:8,justifyContent:'center'},
  tableDayCell:{width:'24%'},
  tableShiftCell:{width:'38%'},
  tableHead:{color:'#fff',fontWeight:'900',fontSize:12,textAlign:'center'},
  tableDay:{color:'#fff',fontWeight:'800',fontSize:11},
  tableShift:{minHeight:68,borderLeftWidth:1,borderLeftColor:'#303745'},
  tablePerson:{color:'#fff',fontSize:12,fontWeight:'900',textAlign:'center'},
  tableMeta:{color:'#9da5b4',fontSize:9,textAlign:'center',marginTop:2},
  colorPreview:{width:22,height:22,borderRadius:11,borderWidth:1,borderColor:'rgba(255,255,255,0.35)'},
  palette:{flexDirection:'row',flexWrap:'wrap',justifyContent:'space-between',paddingVertical:8},
  colorSwatch:{width:44,height:44,borderRadius:22,margin:7,alignItems:'center',justifyContent:'center',borderWidth:2,borderColor:'transparent'},
  colorSelected:{borderColor:'#fff',transform:[{scale:1.12}]},
  colorCheck:{fontSize:24,fontWeight:'900'},
  cloudBanner:{backgroundColor:'#1d6b45',padding:9,marginHorizontal:14,borderRadius:10,marginBottom:7},
  cloudBannerText:{color:'#fff',fontWeight:'900',textAlign:'center'},
  cloudStatus:{backgroundColor:'rgba(25,29,38,0.94)',padding:7,marginHorizontal:14,borderRadius:9,marginBottom:7,borderWidth:1,borderColor:'#2b3240'},
  swapMini:{marginTop:6,paddingVertical:4},
  listExportRow:{paddingVertical:8,borderBottomWidth:1,borderBottomColor:'#2b3240'},
  listExportDay:{color:'#fff',fontWeight:'900',fontSize:13},
  listExportItem:{color:'#cbd5e1',fontSize:12,marginTop:3},
  proposalCard:{backgroundColor:'rgba(25,29,38,0.94)',borderRadius:14,padding:12,marginBottom:8,borderWidth:1,borderColor:'#2b3240'},
  cloudStatusText:{color:'#9fd5ff',fontSize:11,textAlign:'center',fontWeight:'800'},
  backupInput:{backgroundColor:'#11151c',color:'#fff',borderRadius:12,padding:12,fontSize:12,minHeight:260,maxHeight:420},
  rememberRow:{flexDirection:'row',alignItems:'center',gap:10,paddingVertical:12},
  rememberBox:{width:24,height:24,borderRadius:6,borderWidth:2,borderColor:'#667085',alignItems:'center',justifyContent:'center'},
  rememberBoxActive:{backgroundColor:'#467ff1',borderColor:'#467ff1'},
  rememberCheck:{color:'#fff',fontSize:18,fontWeight:'900'},
  debtCard:{backgroundColor:'rgba(20,25,34,0.97)',borderRadius:16,padding:14,marginBottom:12,borderWidth:1,borderColor:'#465674'},
  debtTitle:{color:'#fff',fontSize:16,fontWeight:'900',marginBottom:7},
  debtPositive:{color:'#ffbd66',fontWeight:'900'},
  recoveryApprove:{backgroundColor:'#2e7d5b',borderRadius:12,padding:13,marginTop:10,alignItems:'center',borderWidth:1,borderColor:'#49a878'},
  recoveryApproveText:{color:'#fff',fontWeight:'900',fontSize:12,textAlign:'center'},
});