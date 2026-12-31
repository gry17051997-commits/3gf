import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_WAREHOUSE_GEO, WAREHOUSE_MAP_LINKS, getWarehouseLocations, findNearestWarehouse, getTripWarehouseRoute} from '../warehouseLocations.js';
import {tripMapHtml} from '../tripMapHtml.js';
import {validateWarehouseBoundary,validateWarehouseGeoPayload} from '../../backend/warehouseZoneValidation.js';
import {normalizeGpsCoordinates} from '../../backend/gpsCoordinateValidation.js';
import {
  canAssignPersonToDay,
  maxAdditionalAssignments,
  buildWeekDocument,
  isValidWeekId,
  isValidWeekIdMap,
  isValidScheduleWeekMap,
  isValidScheduleConditions,
  serverTimestampMillis,
  addHourEpoch
} from '../scheduleEngine.js';

test('24h disabled blocks a second shift for the same person', () => {
  const day = [{person:'P'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',false), false);
  assert.equal(canAssignPersonToDay(day,'M',false), true);
});

test('24h enabled allows the same person on both shifts', () => {
  const day = [{person:'P'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',true), true);
});

test('24h mode does not bypass an unrelated empty-slot restriction', () => {
  const day = [{person:'M'}, {person:null}];
  assert.equal(canAssignPersonToDay(day,'P',true), true);
});

test('24h capacity counts both shifts per day only when explicitly enabled', () => {
  const slots = Array.from({length:7},(_,dayIndex)=>[
    {dayIndex,shiftIndex:0},
    {dayIndex,shiftIndex:1}
  ]).flat();
  const isAvailable = () => true;

  assert.equal(maxAdditionalAssignments(slots,false,isAvailable),7);
  assert.equal(maxAdditionalAssignments(slots,true,isAvailable),14);
});

test('week documents are isolated by weekId', () => {
  const weekA = buildWeekDocument('2026-09-28', [{dayIndex:0,shifts:[{person:'P'}]}], {hours:10});
  const weekB = buildWeekDocument('2026-10-05', [{dayIndex:0,shifts:[{person:'M'}]}], {hours:12});

  assert.equal(weekA.weekId, '2026-09-28');
  assert.equal(weekB.weekId, '2026-10-05');
  assert.notDeepEqual(weekA.week, weekB.week);
  assert.equal(Object.hasOwn(weekA, 'weeks'), false);
  assert.equal(Object.hasOwn(weekB, 'weeks'), false);
});

test('backup schedule validation rejects malformed week shapes and unknown assignees', () => {
  const emptyWeek = Array.from({length:7},(_,dayIndex)=>({
    dayIndex,
    shifts:[{person:null},{person:null}]
  }));
  assert.equal(isValidScheduleWeekMap({}), true);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':emptyWeek}), true);
  assert.equal(isValidScheduleWeekMap({'bad-week':emptyWeek}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':emptyWeek.slice(1)}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],shifts:[{person:'admin'},{person:null}]},
    ...emptyWeek.slice(1)
  ]}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],dayIndex:1},
    ...emptyWeek.slice(1)
  ]}), false);
  assert.equal(isValidScheduleWeekMap({'2026-09-28':[
    {...emptyWeek[0],shifts:[{person:null,shift:2},{person:null,shift:1}]},
    ...emptyWeek.slice(1)
  ]}), false);
});

test('backup validation rejects unsafe or contradictory generator condition shapes', () => {
  assert.equal(isValidScheduleConditions([
    {type:'must',person:'L',dayIndex:6,shift:2},
    {type:'count',person:'P',value:'8'},
    {type:'off',person:null}
  ]), true);
  assert.equal(isValidScheduleConditions([{type:'must',person:'admin',dayIndex:0,shift:1}]), false);
  assert.equal(isValidScheduleConditions([{type:'must',person:'P',dayIndex:7,shift:1}]), false);
  assert.equal(isValidScheduleConditions([{type:'forbid',person:'P',dayIndex:0}]), false);
  assert.equal(isValidScheduleConditions([{type:'count',person:'P',value:15}]), false);
  assert.equal(isValidScheduleConditions([{type:'unknown',person:'P'}]), false);
});

test('invalid week identifiers are rejected before persistence', () => {
  assert.throws(
    () => buildWeekDocument('main', [], {}),
    /Invalid weekId/
  );
});

test('week identifiers and backup week maps reject impossible calendar dates', () => {
  assert.equal(isValidWeekId('2026-09-28'), true);
  assert.equal(isValidWeekId('2026-02-30'), false);
  assert.equal(isValidWeekId('2026-13-01'), false);
  assert.equal(isValidWeekIdMap({'2026-09-28':{hours:10}}), true);
  assert.equal(isValidWeekIdMap({'2026-02-30':{hours:10}}), false);
});

test('Central API timestamps use server time', () => {
  const timestamp = {toMillis: () => 1234567890};
  assert.equal(serverTimestampMillis(timestamp),1234567890);
  assert.equal(serverTimestampMillis(123),123);
  assert.equal(serverTimestampMillis(undefined),0);
});

test('hourly notification stepping uses absolute epoch time', () => {
  const start = Date.UTC(2026, 9, 25, 0, 30);
  assert.equal(addHourEpoch(start) - start, 3600000);
  assert.equal(addHourEpoch(addHourEpoch(start)) - start, 7200000);
});

test('hourly stepping is independent of local DST transitions', () => {
  const before = Date.UTC(2026, 9, 25, 0, 30);
  const after = addHourEpoch(before);
  assert.equal(after - before, 3600000);
});

test('week payload cannot accidentally carry the complete multi-week state', () => {
  const payload = buildWeekDocument(
    '2026-09-28',
    [{dayIndex:0,shifts:[{person:'P'}]}],
    {hours:12,rotation:'P'}
  );
  assert.deepEqual(Object.keys(payload).sort(), ['config','week','weekId']);
});

test('runtime dashboards do not use interval-driven React tickers', async () => {
  const fs = await import('node:fs/promises');
  const paths = [
    '../Dashboard.js',
    '../NowDashboard.js',
    '../LiveLocationDashboard.js'
  ];
  for (const relative of paths) {
    const source = await fs.readFile(new URL(relative, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /setInterval\s*\(/);
    assert.match(source, /useSecondTicker\(/);
  }
});

test('shared ticker uses requestAnimationFrame and cancels on unmount', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../hooks/useSecondTicker.js', import.meta.url), 'utf8');
  assert.match(source, /requestAnimationFrame\(/);
  assert.match(source, /cancelAnimationFrame\(/);
});

test('schedule cloud persistence uses a fresh transaction snapshot and updates only dirty shift fields', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  const blockStart = source.indexOf("const scheduleRef=doc(db,'schedules',weekKeyAtSave);");
  const blockEnd = source.indexOf("    },250);", blockStart);
  assert.ok(blockStart >= 0 && blockEnd > blockStart);
  const block = source.slice(blockStart, blockEnd);
  assert.match(block, /const localMap=weekToShiftMap\(localWeek,weekKeyAtSave\)/);
  assert.ok(block.includes('transactionUpdate[`shifts.${key}`]'));
  assert.ok(block.includes('runTransaction(db, async tx =>'));
  assert.ok(block.includes('tx.get(scheduleRef)'));
  assert.ok(block.includes('tx.update(scheduleRef,transactionUpdate)'));
  assert.doesNotMatch(block, /tx\.set\(settingsRef/);
});

test('schedule listener ignores optimistic local snapshots and hydrates flat shift maps', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(source, /includeMetadataChanges:true/);
  assert.match(source, /hasPendingWrites/);
  assert.match(source, /shiftMapToWeek/);
  assert.match(source, /weekToShiftMap/);
});

test('GPS stop failures prevent the active 3GF logout from clearing session or assignment', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  const stopStart = service.indexOf('export async function stopVehicleLocationTracking()');
  const stopEnd = service.indexOf('async function ensureVehicleLocationTrackingInternal()', stopStart);
  const stopBlock = service.slice(stopStart, stopEnd);
  assert.match(stopBlock, /await Location\.stopLocationUpdatesAsync\(LOCATION_TASK_NAME\)/);
  assert.doesNotMatch(stopBlock, /catch\s*\(/);
  const logoutStart = app.indexOf('const logout=async()=>{');
  const logoutEnd = app.indexOf('\n  if(booting)', logoutStart);
  assert.ok(logoutStart >= 0 && logoutEnd > logoutStart);
  const logoutBlock = app.slice(logoutStart, logoutEnd);
  const stopIndex = logoutBlock.indexOf('await stopVehicleLocationTracking()');
  const failureIndex = logoutBlock.indexOf('catch(e)');
  const apiLogoutIndex = logoutBlock.indexOf('await apiLogout()');
  const clearCacheIndex = logoutBlock.indexOf('AsyncStorage.removeItem(USER_CACHE_KEY)');
  assert.ok(stopIndex >= 0 && failureIndex > stopIndex);
  assert.ok(apiLogoutIndex > failureIndex && clearCacheIndex > apiLogoutIndex);
  assert.match(logoutBlock, /setError\('Nie udało się bezpiecznie zatrzymać GPS/);
  assert.match(logoutBlock, /setBusy\(false\);\s*return;/);
});

test('local schedule persistence is serialized and surfaces storage failures', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(source, /const localSaveQueueRef = useRef\(Promise\.resolve\(\)\)/);
  assert.match(source, /localSaveQueueRef\.current = localSaveQueueRef\.current\s*\.then\(\(\) => AsyncStorage\.setItem\(KEY,JSON\.stringify\(data\)\)\)/);
  assert.match(source, /console\.error\('Nie udało się zapisać lokalnego grafiku:', error\)/);
  assert.match(source, /setLocalStorageError\('Nie udało się zapisać grafiku na tym urządzeniu\.'\)/);
  assert.match(source, /⚠️ \{localStorageError\}/);
});

test('shared generator settings and recovery ledger persist through the central API store', () => {
  const app = fs.readFileSync(new URL('../AppRuntime.js', import.meta.url), 'utf8');
  assert.match(app,/from '\.\/apiClient'/);
  assert.ok(app.includes("setDoc(doc(db,'settings','main')"));
  assert.doesNotMatch(app,/from ['"]firebase\/firestore/);
});

test('GPS dashboards use the central API instead of Firestore', () => {
  const dashboard = fs.readFileSync(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  const now = fs.readFileSync(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard,/from '\.\/apiClient'/);
  assert.match(now,/from '\.\/apiClient'/);
  assert.doesNotMatch(dashboard,/firebase\/firestore/);
  assert.doesNotMatch(now,/firebase\/firestore/);
});

test('GPS tracking requires a central device assignment and sends positions through the central API', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const getDeviceAssignment=async token=>/);
  assert.ok(service.includes("fetch(API_BASE_URL+'/gps/device'"));
assert.ok(service.includes("if(!assignment?.vehicleId)return null;"));
  assert.match(service, /apiPostGps\(item\.payload,token\)/);
  assert.match(service, /normalizeVehicleId\(assignment\.vehicleId\)/);
});

test('fleet assignment UI uses locator uid consistently', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../AdminFleetPanel.js', import.meta.url), 'utf8');
  assert.match(panel, /if\(!v\?\.id\|\|!p\?\.id\|\|!u\?\.uid\)/);
  assert.match(panel, /userId:u\.uid/);
  assert.match(panel, /a\.user_id===u\.uid/);
assert.ok(panel.includes('users.filter(u=>u.role===\'locator\').map(u=><TouchableOpacity key={u.id}'));
});
test('App.js stays a thin wrapper and cannot substitute static runtime fixtures', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../App.js', import.meta.url), 'utf8');
  assert.match(app, /import TelematicsApp from '\.\/TelematicsApp'/);
assert.ok(app.includes('return <CrashBoundary><TelematicsApp /></CrashBoundary>;'));
  assert.doesNotMatch(app, /export const/);
});

test('admin account controls use the central API and never Firebase Auth or Functions', () => {
  const service = fs.readFileSync(new URL('../AdminUserService.js', import.meta.url), 'utf8');
  assert.match(service, /api\('\/users'/);
  assert.match(service, /api\('\/users\/'\+encodeURIComponent\(uid\)/);
  assert.doesNotMatch(service,/firebase\/auth/);
  assert.doesNotMatch(service,/httpsCallable|callable\(/);
});

test('admin role switching clears incompatible employee assignment in the UI', async () => {
  const panel = fs.readFileSync(new URL('../AdminUsersPanel.js', import.meta.url), 'utf8');
  assert.match(panel, /role==='employee'\?f\.personKey:''/);
  assert.ok(panel.includes("personKey:u.role==='employee'?(u.personKey||''):''"));
  assert.match(panel, /DEZAKTYWUJ/);
});



test('central API configuration is enabled and Firebase packages are absent', () => {
  const config = fs.readFileSync(new URL('../firebaseConfig.js', import.meta.url), 'utf8');
  const lock = fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8');
  assert.match(config, /CENTRAL_API_ENABLED\s*=\s*true/);
  assert.doesNotMatch(config, /firebase\/firestore|firebase\/auth/);
  assert.doesNotMatch(lock, /"node_modules\/firebase"/);
});

test('central backend protects document writes with revision checks', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /expectedRevision/);
  assert.match(server, /REVISION_CONFLICT/);
  assert.match(server, /AND revision=\$5 RETURNING \*/);
});

test('central backend supports administrator removal of GPS phones', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /app\.delete\('\/api\/phones\/:id',auth,admin/);
  assert.match(server, /PHONE_NOT_FOUND/);
});

test('central document store rejects arbitrary collection names', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /STORE_COLLECTIONS=new Set/);
  assert.match(server, /!STORE_COLLECTIONS\.has\(name\)/);
});

test('dashboard GPS mini map keeps a stable WebView and updates the OSM embed without remounting', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /const miniMapHtml=/);
  assert.match(dashboard, /key="gps-mini-map"/);
  assert.match(dashboard, /window\.setGpsPoint=function\(lat,lon\)/);
  assert.match(dashboard, /injectJavaScript\('window\.setGpsPoint\('/);
  assert.doesNotMatch(dashboard, /key=\{Math\.round\(Number\(location\.latitude\)\*10000\)/);
});

test('live GPS map keeps its WebView mounted and updates map data without reloading HTML', async () => {
  const fs = await import('node:fs/promises');
  const dashboard = await fs.readFile(new URL('../LiveLocationDashboard.js', import.meta.url), 'utf8');
  assert.match(dashboard, /key="gps-live-map"/);
  assert.match(dashboard, /source=\{\{html:buildLiveMapHtml\(null,\[\],true,warehouseGeo\)/);
  assert.match(dashboard, /injectJavaScript\('window\.updateMapData\('/);
  assert.match(dashboard, /window\.updateMapData=function\(json\)/);
  assert.doesNotMatch(dashboard, /key=\{String\(location\.id\|\|location\.registration\)\+'_ '\+/);
});

test('GPS uploads have a finite timeout and always release the timeout timer', () => {
  const source = fs.readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8');
  const start = source.indexOf('export async function apiPostGps(');
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start);
  const block = source.slice(start, end);
  assert.match(block, /new AbortController\(\)/);
  assert.match(block, /setTimeout\(/);
  assert.match(block, /12000/);
  assert.match(block, /controller\.abort\(\)/);
  assert.match(block, /Promise\.race\(\[request,timeout\]\)/);
  assert.match(block, /clearTimeout\(timeoutId\)/);
  assert.match(block, /GPS_API_TIMEOUT/);
});


test('web startup does not call native-only notification or background-task setup', async () => {
  const fs = await import('node:fs/promises');
  const indexSource = await fs.readFile(new URL('../index.js', import.meta.url), 'utf8');
  const locationSource = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(indexSource, /Platform\.OS\s*!==\s*['"]web['"][\s\S]*?Notifications\.setNotificationHandler/);
  assert.match(locationSource, /Platform\.OS\s*!==\s*['"]web['"][\s\S]*?TaskManager\.isTaskDefined/);
});


test('central API client prefixes every endpoint with the backend /api mount', () => {
  const client = fs.readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.ok(client.includes("API_BASE_URL=API_URL_VALID ? API_ORIGIN+'/api' : ''"));
  assert.ok(client.includes("api('/auth/login'"));
  assert.ok(server.includes("app.post('/api/auth/login'"));
});

test('central API requests have a 15-second timeout covering token, fetch, and response parsing', () => {
  const source = fs.readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8');
  const start = source.indexOf('export async function api(path,');
  const end = source.indexOf('export async function apiLogin(', start);
  assert.ok(start >= 0 && end > start);
  const block = source.slice(start, end);

  assert.match(block, /new AbortController\(\)/);
  assert.match(block, /setTimeout\([\s\S]*?15000/);
  assert.match(block, /signal:controller\.signal/);
  assert.match(block, /Promise\.race\(\[operation,timeout\]\)/);
  assert.match(block, /controller\.abort\(\)/);
  assert.match(block, /timeoutError\.code='API_TIMEOUT'/);
  assert.match(block, /timeoutError\.status=408/);
  assert.match(block, /if\(timedOut\)throw timeoutError/);
  assert.match(block, /finally\s*\{[\s\S]*?clearTimeout\(timeoutId\)/);
  assert.match(block, /const t=await token\(\)/);
  assert.match(block, /data=await r\.json\(\)/);
  assert.match(block, /e\.status=r\.status/);
  assert.match(block, /if\(data\?\.error!==undefined\)e\.code=data\.error/);
});



test('Now dashboard ignores malformed week days and shifts instead of dereferencing undefined.shifts', async () => {
  const fs = await import('node:fs/promises');
  const source = await fs.readFile(new URL('../NowDashboard.js', import.meta.url), 'utf8');
  assert.match(source, /rawWeek=weeks\?\.\[key\],w=Array\.isArray\(rawWeek\)\?rawWeek:\[\]/);
  assert.match(source, /if\(!rawDay \|\| typeof rawDay!=='object' \|\| Array\.isArray\(rawDay\)\)return/);
  assert.match(source, /dayShifts=Array\.isArray\(d\.shifts\)\?d\.shifts:\[\]/);
  assert.match(source, /if\(!rawShift \|\| typeof rawShift!=='object' \|\| Array\.isArray\(rawShift\) \|\| !rawShift\.person\)return/);
  assert.doesNotMatch(source, /\(w\|\|\[\]\)\.forEach\(\(d,di\)=>\(d\.shifts\|\|\[\]\)\.forEach/);
});

test('warehouse map locations include configured coordinates and Google Maps links only', () => {
  const locations=getWarehouseLocations({
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:250},
    'UNKNOWN':{latitude:51.02,longitude:16.02}
  });
  assert.equal(locations.length,11);
  assert.equal(locations.find(x=>x.name==='PNT A').latitude,51);
  assert.equal(locations.find(x=>x.name==='PNT A').longitude,16);
  assert.equal(locations.find(x=>x.name==='PNT A').mapUrl,'https://maps.app.goo.gl/7AE6U1L3m8qJDAiWA');
  assert.equal(locations.find(x=>x.name==='ECE').radius,250);
  assert.equal(locations.some(x=>x.name==='UNKNOWN'),false);
});

test('warehouse detection uses the configured radius and nearest matching warehouse', () => {
  const geo={
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:220}
  };
  assert.equal(findNearestWarehouse({latitude:51.0003,longitude:16.0003},geo)?.name,'PNT A');
  assert.equal(findNearestWarehouse({latitude:51.05,longitude:16.05},geo),null);
});

test('GPS trip is labelled with its detected warehouse origin and destination', () => {
  const geo={
    'PNT A':{latitude:51,longitude:16,radius:220},
    'ECE':{latitude:51.01,longitude:16.01,radius:220}
  };
  const route=getTripWarehouseRoute({
    start:{latitude:51.0002,longitude:16.0002},
    end:{latitude:51.0102,longitude:16.0102}
  },geo);
  assert.equal(route.origin.name,'PNT A');
  assert.equal(route.destination.name,'ECE');
  assert.equal(route.label,'PNT A → ECE');
});

test('live and trip maps render configured warehouse pins and map links', () => {
  const live=fs.readFileSync(new URL('../LiveLocationDashboard.js',import.meta.url),'utf8');
  const trips=fs.readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
  assert.match(live,/getWarehouseLocations\(warehouseGeo\)/);
  assert.match(live,/bindTooltip\(w\.name/);
  const tripHtml=tripMapHtml([
    {latitude:51,longitude:16.8,observedAt:'2026-12-18T10:00:00Z'},
    {latitude:51.001,longitude:16.801,observedAt:'2026-12-18T10:00:10Z'}
  ],'warehouse-pins',[], '#2d7cff', DEFAULT_WAREHOUSE_GEO);
  assert.match(tripHtml,/PNT A/);
  assert.match(tripHtml,/DC1/);
  assert.match(trips,/Otwórz w Google Maps/);
  assert.match(trips,/getTripWarehouseRoute/);
});


test('all eleven warehouse locations and KML polygon boundaries are available by default', () => {
  const locations = getWarehouseLocations({});
  assert.equal(locations.length, 11);
  const expectedPolygonWarehouses = ['PNT A','PNT B','PNT C','GLP B','GLP C','SP3','UNICO','ECE','DC1','DC2','DC3'];
  assert.deepEqual(Object.keys(DEFAULT_WAREHOUSE_GEO).sort(), expectedPolygonWarehouses.slice().sort());
  for (const name of expectedPolygonWarehouses) {
    const actual = locations.find(location => location.name === name);
    assert.ok(Array.isArray(actual?.boundary) && actual.boundary.length >= 3, name + ' should use its KML polygon');
  }
  for (const name of ['DC1','DC2','DC3']) {
    const point = DEFAULT_WAREHOUSE_GEO[name];
    assert.equal(findNearestWarehouse(point)?.name, name);
  }
  for (const [name, point] of Object.entries(DEFAULT_WAREHOUSE_GEO)) {
    const actual = locations.find(location => location.name === name);
    assert.ok(actual, name + ' should be rendered on maps');
    assert.equal(actual.latitude, point.latitude);
    assert.equal(actual.longitude, point.longitude);
    assert.equal(actual.mapUrl, WAREHOUSE_MAP_LINKS[name]);
  }
});

test('manual warehouse calibration overrides defaults without removing other warehouses', () => {
  const locations = getWarehouseLocations({
    'PNT A': {latitude:51.1, longitude:16.1, radius:90}
  });
  assert.equal(locations.length, 11);
  const pntA = locations.find(location => location.name === 'PNT A');
  assert.equal(pntA.latitude, 51.1);
  assert.equal(pntA.longitude, 16.1);
  assert.equal(pntA.radius, 90);
  assert.equal(locations.find(location => location.name === 'ECE').latitude, DEFAULT_WAREHOUSE_GEO.ECE.latitude);
});



test('GPS recovery is based on missing local fixes, never on an offline upload alone', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const STALE_THRESHOLD_MS = 4 \* 60 \* 1000/);
  const optionsModule = await fs.readFile(new URL('../locationOptions.js', import.meta.url), 'utf8');
  assert.match(service, /createLocationOptions\(Location\.Accuracy\.High\)/);
  assert.match(optionsModule, /distanceInterval:0/);
  assert.match(optionsModule, /pausesUpdatesAutomatically:false/);
  const recoveryPolicy = await fs.readFile(new URL('../locationRecoveryPolicy.js', import.meta.url), 'utf8');
  assert.match(service, /evaluateTrackingHealth\(/);
  assert.match(recoveryPolicy, /const isStale = taskStale/);
  assert.match(recoveryPolicy, /const restartForStale = taskStale && !recoveryCooldown/);
  assert.match(service, /uploadStale,\s*vehicleId: assignment\.vehicleId/);
  assert.doesNotMatch(recoveryPolicy, /taskStale\s*\|\|\s*uploadStale/);
});

test('GPS recovery calls are serialized to prevent overlapping stop/start operations', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /let ensureTrackingPromise = null/);
  assert.match(service, /if \(ensureTrackingPromise\) return ensureTrackingPromise/);
  assert.match(service, /ensureVehicleLocationTrackingInternal\(\)/);
  assert.match(service, /ensureTrackingPromise = null/);
});

test('GPS diagnostics record queue uploads, recovery count and task invocations', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const ui = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  assert.match(service, /lastSuccessfulUploadAt:Date\.now\(\)/);
  assert.match(service, /lastTaskInvocationAt:Date\.now\(\)/);
  assert.match(service, /recoveryCount:/);
  assert.match(ui, /Automatyczne wznowienia usługi/);
  assert.match(ui, /Ostatni powód wznowienia/);
});


test('GPS recovery does not start a duplicate native task when stopping the old task fails', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /Never attempt a second start if Android did not confirm the stop/);
  assert.match(service, /GPS_RESTART_STOP_FAILED/);
});

test('3GF foreground watchdog checks GPS at a slower cadence and is cleaned up', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  assert.match(app, /const gpsWatchdog=setInterval\(/);
  assert.match(app, /ensureVehicleLocationTracking\(\)/);
  assert.match(app, /user\.role==='locator'&&AppState\.currentState==='active'/);
  assert.match(app, /\},60000\)/);
  assert.match(app, /clearInterval\(gpsWatchdog\)/);
  assert.match(app, /native foreground location service/);
});


test('3GF location option version increments so existing installed tasks receive new settings', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.match(service, /const LOCATION_OPTIONS_VERSION=5/);
});


test('3GF runtime diagnostics launch the actual installed Android package', () => {
  const app = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url), 'utf8'));
  const workflow = fs.readFileSync(new URL('../../.github/workflows/android-apk.yml', import.meta.url), 'utf8');
  assert.equal(app.expo.android.package, 'pl.grafikpracy.threegf');
  assert.match(workflow, /monkey -p pl\.grafikpracy\.threegf 1/);
  assert.doesNotMatch(workflow, /monkey -p pl\.grafikpracy\.app 1/);
});

test('GLP B and GLP C use separate exact KML polygon boundaries and generic GLP is removed', () => {
  const locations=getWarehouseLocations({});
  const glpB=locations.find(location=>location.name==='GLP B');
  const glpC=locations.find(location=>location.name==='GLP C');
  assert.ok(glpB?.boundary?.length===5);
  assert.ok(glpC?.boundary?.length===5);
  assert.equal(locations.some(location=>location.name==='GLP'),false);
  assert.equal(findNearestWarehouse({latitude:50.994642057813245,longitude:16.94825338255272})?.name,'GLP B');
  assert.equal(findNearestWarehouse({latitude:50.995952345633995,longitude:16.94560910214745})?.name,'GLP C');
});


test('Android trip detail map uses the responsive tile-and-SVG renderer instead of Leaflet', () => {
  const panel=fs.readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
  const map=fs.readFileSync(new URL('../tripMapHtml.js',import.meta.url),'utf8');
  assert.match(map,/tile\.openstreetmap\.org/);
  assert.match(map,/tile\.openstreetmap\.fr\/osmfr/);
  assert.match(map,/document\.createElementNS/);
  assert.match(map,/stroke-width/);
  assert.match(map,/rawSegments/);
  assert.match(map,/matched\.length\?matched:rawSegments/);
  assert.doesNotMatch(map,/L\.map\(|L\.tileLayer|leaflet\.js|unpkg\.com\/leaflet/);
  const viewStart=panel.indexOf('<WebView ref={detailMapRef}');
  const viewEnd=panel.indexOf('/>',viewStart);
  const webview=panel.slice(viewStart,viewEnd);
  assert.match(webview,/androidLayerType="hardware"/);
  assert.match(webview,/scrollEnabled=\{false\}/);
  assert.match(webview,/alignSelf:'stretch'/);
  assert.match(webview,/setTripMapSize/);
});

test('trip history is isolated by vehicle ID and clears stale routes before fetching the next vehicle', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  assert.match(app, /key=\{\s*'trip-history-'\+String\(selectedVehicle\.id\)\+'-'\+\(historyPanelContext\?\.generation\?\?'unconfirmed'\)\}/);
  assert.match(app, /driverSelection=\{historyDriverSelection\} isDriverSelectionCurrent=\{isHistoryPanelCurrent\}/);
  assert.match(app, /vehicleId=\{String\(selectedVehicle\.id\)\}/);
  assert.match(panel, /setTrips\(\[\]\);\s*setWarehouseStops\(\[\]\);\s*setSelected\(null\)/);
  assert.match(panel, /apiGetGpsTrips\(vehicleId,\{range:historyRange\}\)/);
});

test('GPS trip history response is explicitly bound to the selected vehicle and cannot be served from cache', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  const api = await fs.readFile(new URL('../apiClient.js', import.meta.url), 'utf8');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(app, /vehicleRegistration=\{String\(selectedVehicle\.registration\|\|selectedVehicle\.name\|\|'\'\)\}/);
  assert.match(panel, /HISTORIA TRAS · \{vehicleRegistration \|\| vehicleId\}/);
  assert.match(panel, /String\(data\.vehicleId\|\|'\'\)!==String\(vehicleId\)/);
  assert.match(panel, /requestSequenceRef\.current\+\+/);
  assert.match(panel, /const requestId=\+\+requestSequenceRef\.current/);
  assert.match(api, /new URLSearchParams\(\{v:String\(Date\.now\(\)\)\}\)/);
  assert.match(server, /Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate/);
  assert.match(server, /res\.json\(\{vehicleId:vehicle\.id,registration:vehicle\.registration,name:vehicle\.name,trips:/);
  assert.match(server, /WHERE vehicle_id=\$1 AND observed_at>=NOW\(\)-INTERVAL '400 days'/);
});
 
test('shared trip deep links open the requested trip without cancelling history loading', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  assert.match(app, /initialTripId=\{initialTripVehicleId===String\(selectedVehicle\.id\)\?initialTripId:''\}/);
  assert.match(panel, /initialTripId=''/);
  assert.match(panel, /initialTripHandledRef/);
  assert.match(panel, /openTrip\(target\)/);
  assert.match(panel, /typeof trip==='string'\?trip:trip\?\.id/);
  assert.match(panel, /apiGetGpsTrip\(requestedVehicle, tripId/);
  assert.match(panel, /detailRequestSequenceRef\.current/);
  assert.match(panel, /const requestId=\+\+requestSequenceRef\.current/);
});

test('trip history filters are connected to the active list and warehouse stop timeline', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  const filters = await fs.readFile(new URL('../tripHistoryFilters.js', import.meta.url), 'utf8');
  assert.ok(panel.includes("import {filterTripHistory} from './tripHistoryFilters';"));
  assert.ok(panel.includes("historyFilterPeriod"));
  assert.ok(panel.includes("historyFilterDriver"));
  assert.ok(panel.includes("historyFilterShift"));
  assert.ok(panel.includes("const visibleTrips=filteredHistory.trips"));
  assert.ok(panel.includes("filteredHistory.warehouseStops"));
  assert.ok(filters.includes("timeZone: 'Europe/Warsaw'"));
});

test('3GF vehicle map is remounted and refreshed for the selected vehicle', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  assert.match(app, /key=\{\s*'vehicle-map-'/);
  assert.match(app, /\},\[mapReady,latitude,longitude,hasPosition,selectedVehicleId\]\)/);
  assert.match(app, /setMapReady\(false\);\},\[selectedVehicleId\]\)/);
});

test('3GF PIN can be disabled locally without deleting the shared administrator PIN', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  assert.match(app, /const PIN_DISABLED_KEY='3gf-local-access-mode-v1'/);
  assert.match(app, /AsyncStorage\.setItem\(PIN_DISABLED_KEY,'true'\)/);
  assert.match(app, /AsyncStorage\.removeItem\(PIN_DISABLED_KEY\)/);
  assert.match(app, /WYŁĄCZ BLOKADĘ PIN NA TYM URZĄDZENIU/);
  assert.match(app, /WŁĄCZ BLOKADĘ PIN/);
  assert.match(app, /if\(!pinUnlocked&&!pinDisabled\)/);
});

test('GPS trip attribution uses the schedule with SP3-only handover and long retention', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const schema = await fs.readFile(new URL('../../backend/schema.sql', import.meta.url), 'utf8');
  const helper = await fs.readFile(new URL('../../backend/driverAssignment.js', import.meta.url), 'utf8');
  assert.match(server, /resolveDriverForGps/);
  assert.match(server, /driver_key,shift_date,shift_number/);
  assert.match(schema, /ADD COLUMN IF NOT EXISTS driver_key TEXT/);
  assert.match(helper, /findNearestWarehouse\(point,warehouseGeo\)\?\.name==='SP3'/);
  assert.match(helper, /30\*60\*1000/);
  assert.match(helper, /currentAtSp3&&previousAtSp3&&slowEnough\(point\.speed\)&&slowEnough\(previous\.speed\)/);
  assert.match(helper, /scheduled\?\.driverKey===previousDriver\?scheduled/);
  assert.match(server, /INTERVAL '400 days'/);
});

test('driver statistics expose daily, weekly, monthly and per-driver filters in the app', async () => {
  const fs = await import('node:fs/promises');
  const panel = await fs.readFile(new URL('../TripHistoryPanel.js', import.meta.url), 'utf8');
  const api = await fs.readFile(new URL('../apiClient.js', import.meta.url), 'utf8');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  for (const period of ['day','week','month','year','all']) assert.ok(panel.includes("['"+period+"'"));
  assert.match(panel, /STATYSTYKI KIEROWCÓW/);
  assert.match(api, /apiGetGpsStats/);
  assert.match(server, /averageDurationSeconds/);
  assert.match(server, /averageSpeedKmh/);
  assert.match(server, /DISTINCT ON \(driver_key,shift_date,shift_number,floor\(extract\(epoch from observed_at\)\/30\)\)/);
});


test('offline GPS queue retains samples across assignment changes and age boundaries', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const policy = await fs.readFile(new URL('../locationQueuePolicy.js', import.meta.url), 'utf8');
  assert.match(service, /LOCATION_PENDING_QUEUE_KEY = '3gf-location-pending-queue-v1'/);
  assert.match(policy, /MAX_PENDING_GPS_POINTS = 5000/);
  assert.match(service, /LOCATION_PENDING_QUEUE_INDEX_KEY = '3gf-location-pending-queue-index-v2'/);
  assert.match(service, /LOCATION_PENDING_QUEUE_SEGMENT_PREFIX = '3gf-location-pending-queue-segment-v2-'/);
  assert.match(service, /GPS_QUEUE_RETRY_BASE_MS=15000/);
  assert.match(service, /GPS_QUEUE_RETRY_MAX_MS=30\*60\*1000/);
  assert.match(service, /pendingGpsQueueSegmentLimitReached/);
  assert.match(service, /GPS_QUEUE_SEGMENT_LIMIT_REACHED/);
  assert.match(service, /pendingGpsQueueCorrupt:true/);
  assert.match(service, /GPS_QUEUE_LEGACY_RECOVERY_REQUIRED/);
  assert.match(service, /preservePendingGpsQueueRaw/);
  assert.doesNotMatch(service, /pendingGpsQueueExpired/);
  assert.doesNotMatch(service, /pendingGpsQueueAssignmentDiscarded/);
  assert.match(service, /lastSuccessfulQueueFlushAt/);
});

test('queued GPS samples replay in observedAt order with stable idempotency IDs', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const queuePolicy = await fs.readFile(new URL('../locationQueuePolicy.js', import.meta.url), 'utf8');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const schema = await fs.readFile(new URL('../../backend/schema.sql', import.meta.url), 'utf8');
  assert.match(service, /appendPendingGpsQueueSegment\(state\.segments,item\)/);
  assert.match(service, /for\(const segment of state\.segments\)/);
  assert.match(service, /removePendingGpsQueueSegmentItem\(state\.segments,normalizedVehicleId,item\.payload\.pointId\)/);
  assert.match(queuePolicy, /export function buildGpsPointId/);
  assert.match(queuePolicy, /export function appendPendingGpsQueueSegment/);
  assert.match(queuePolicy, /\.sort\(compare\)/);
  assert.match(service, /lastQueueFlushAttemptAt/);
  assert.match(server, /GPS_POINT_ID_REQUIRED/);
  assert.match(server, /ON CONFLICT\(vehicle_id,client_point_id\) DO NOTHING/);
  assert.match(schema, /gps_history_vehicle_point_id_idx/);
});

test('older replayed GPS points cannot move the live vehicle position backwards', async () => {
  const fs = await import('node:fs/promises');
  const server = await fs.readFile(new URL('../../backend/server.js', import.meta.url), 'utf8');
  assert.match(server, /WHERE EXCLUDED\.observed_at>=gps_current\.observed_at/);
});

test('GPS diagnostics do not write raw coordinates into the diagnostics store', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  assert.doesNotMatch(service, /lastLocalLatitude:Number\(coords\.latitude\)/);
  assert.doesNotMatch(service, /lastLocalLongitude:Number\(coords\.longitude\)/);
});



test('3GF web validation has no Firebase Hosting deployment path', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /Validate Web Export \(No Hosting Deploy\)/);
  assert.match(workflow, /Upload web artifact/);
  assert.doesNotMatch(workflow, /FIREBASE_SERVICE_ACCOUNT|FIREBASE_HOSTING_SITE_ID|FIREBASE_HOSTING_DEPLOY_APPROVED|firebase deploy|firebase-tools/);
  await assert.rejects(fs.access(new URL('../../.github/workflows/deploy-web.yml', import.meta.url)));
});

test('APK upgrade validation derives the current version and versionCode from app.json', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8');
  assert.match(workflow, /CURRENT_VERSION=.*expo\.version/);
  assert.match(workflow, /CURRENT_VERSION_CODE=.*expo\.android\.versionCode/);
  assert.match(workflow, /\$CURRENT_VERSION:\$CURRENT_VERSION_CODE:\$NEW_APK/);
  assert.doesNotMatch(workflow, /1\.4\.6:47:\$NEW_APK/);
});


test('APK release workflow runs automatically only when app.json version changes', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  const pushBlock = workflow.slice(workflow.indexOf('  push:'), workflow.indexOf('permissions:'));
  assert.ok(workflow.includes('workflow_dispatch:'));
  assert.ok(pushBlock.includes('"GrafikPracy_Final/app.json"'));
  assert.ok(!pushBlock.includes('"GrafikPracy_Final/**"'));
  assert.ok(!pushBlock.includes('tests/'));
});


test('APK release gate requires a new versionName and strictly higher Android versionCode', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('fetch-depth: 0'));
  assert.ok(workflow.includes('Verify release version and Android versionCode increase'));
  assert.ok(workflow.includes('CURRENT_CODE'));
  assert.ok(workflow.includes('OLD_CODE'));
  assert.ok(workflow.includes('[ "$CURRENT_CODE" -le "$OLD_CODE" ]'));
  assert.ok(workflow.includes('Release must increase versionName and Android versionCode'));
});


test('3GF web validation keeps regression export without any Hosting deployment path', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/web.yml', import.meta.url), 'utf8');
  assert.match(workflow, /Validate Web Export \(No Hosting Deploy\)/);
  assert.match(workflow, /Upload web artifact/);
  assert.doesNotMatch(workflow, /FIREBASE_SERVICE_ACCOUNT|FIREBASE_HOSTING_SITE_ID|FIREBASE_HOSTING_DEPLOY_APPROVED|firebase deploy|firebase-tools/);
  await assert.rejects(fs.access(new URL('../../.github/workflows/deploy-web.yml', import.meta.url)));
});


test('APK release gate supports manual retries but refuses an existing release tag', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('git -C "$GITHUB_WORKSPACE" log -2 --format=%H -- GrafikPracy_Final/app.json'));
  assert.ok(workflow.includes('gh release view "$RELEASE_TAG"'));
  assert.ok(workflow.includes('Refusing to overwrite a published APK'));
});


test('APK release workflow is restricted to main', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes("if: github.ref == 'refs/heads/main'"));
});


test('APK release gate requires versionName to increase semantically', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('sort -V'));
  assert.ok(workflow.includes('CURRENT_VERSION" != "$HIGHEST_VERSION"'));
});


test('APK release verifies an in-place upgrade from the latest published release before publishing', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('gh api "repos/$GITHUB_REPOSITORY/releases/latest"'));
  assert.ok(workflow.includes('gh release download "$LATEST_TAG" --pattern app-release.apk'));
  assert.ok(workflow.includes('Install latest release and upgrade to current version on Android emulator'));
  assert.ok(workflow.includes('Latest-release upgrade verified'));
  assert.ok(workflow.indexOf('Install latest release and upgrade to current version on Android emulator') < workflow.indexOf('Publish APK as GitHub Release'));
  assert.ok(workflow.indexOf('Upload APK artifact') < workflow.indexOf('Publish APK as GitHub Release'));
  assert.ok(!workflow.includes('releases/download/v1.4.0'));
});


test('workflow-only and test-only changes have a lightweight regression-validation path', async () => {
  const fs = await import('node:fs/promises');
  const full = await fs.readFile(new URL('../../.github/workflows/pr-validation.yml', import.meta.url), 'utf8');
  const light = await fs.readFile(new URL('../../.github/workflows/workflow-validation.yml', import.meta.url), 'utf8');
  const paths = full.slice(full.indexOf('    paths:'), full.indexOf('permissions:'));
  assert.ok(paths.includes('!GrafikPracy_Final/tests/**'));
  assert.ok(paths.includes('!GrafikPracy_Final/**/*.test.js'));
  assert.ok(paths.includes('.github/workflows/**'));
  assert.ok(light.includes('.github/workflows/**'));
  assert.ok(light.includes('GrafikPracy_Final/tests/**'));
  assert.ok(light.includes('npm test'));
  assert.ok(!light.includes('Build release APK'));
});


test('lightweight workflow validation parses every GitHub Actions YAML file', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/workflow-validation.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('YAML.load_file(file, aliases: true)'));
});


test('APK release workflow runs regression suites before building or publishing', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Run production regression tests'));
  assert.ok(workflow.includes('run: npm test'));
  
});


test('all 3GF native and web workflows use the same Frankfurt central API', async () => {
  const fs = await import('node:fs/promises');
  for (const name of ['build-apk.yml','pr-validation.yml','web.yml']) {
    const workflow = await fs.readFile(new URL('../../.github/workflows/' + name, import.meta.url), 'utf8');
    assert.ok(workflow.includes('EXPO_PUBLIC_API_URL: https://grafik-pracy-api-fra.onrender.com'), name + ' must use Frankfurt API');
    assert.doesNotMatch(workflow, /secrets\.EXPO_PUBLIC_API_URL/);
    assert.doesNotMatch(workflow, /https:\/\/grafik-pracy-api\.onrender\.com/);
  }
});


test('APK release verifies central API health before building the release candidate', async () => {
  const fs = await import('node:fs/promises');
  const workflow = await fs.readFile(new URL('../../.github/workflows/build-apk.yml', import.meta.url), 'utf8');
  assert.ok(workflow.includes('name: Verify central API health'));
  assert.ok(workflow.includes('$EXPO_PUBLIC_API_URL/api/health'));
});


test('active LocationService delegates tracking lifecycle decisions to tested pure policies', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile(new URL('../LocationService.js', import.meta.url), 'utf8');
  const policy = await fs.readFile(new URL('../locationLifecyclePolicy.js', import.meta.url), 'utf8');
  assert.match(service, /evaluateTrackingStart/);
  assert.match(service, /evaluateTrackingPermissions/);
  assert.match(service, /evaluateTrackingTaskTransition/);
  assert.match(service, /shouldStopTrackingTask/);
  assert.match(policy, /export function evaluateTrackingStart/);
  assert.match(policy, /export function evaluateTrackingPermissions/);
  assert.match(policy, /export function evaluateTrackingTaskTransition/);
  assert.match(policy, /export function shouldStopTrackingTask/);
  assert.match(service, /GPS_RESTART_STOP_FAILED/);
  assert.match(service, /Never attempt a second start if Android did not confirm the stop/);
});


test('authenticated 3GF screen displays GPS errors so failed logout can be retried', async () => {
  const fs = await import('node:fs/promises');
  const app = await fs.readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  const header = app.indexOf('user.displayName||user.email');
  const error = app.indexOf('{!!error&&<Text style={styles.error}>{error}</Text>}', header);
  assert.ok(header >= 0 && error > header);
  assert.match(app, /Nie udało się bezpiecznie zatrzymać GPS/);
});


test('central API warehouse geofence validation rejects malformed and self-intersecting polygons',()=>{
  assert.deepEqual(validateWarehouseGeoPayload(null),{valid:false,reason:'INVALID_WAREHOUSE_PAYLOAD'});
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:[]}).reason,'INVALID_WAREHOUSE_GEO');
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[{latitude:null,longitude:17},{latitude:51,longitude:18},{latitude:52,longitude:19}]}}}).reason,'BOUNDARY_HAS_INVALID_COORDINATES');
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[{latitude:true,longitude:17},{latitude:51,longitude:18},{latitude:52,longitude:19}]}}}).reason,'BOUNDARY_HAS_INVALID_COORDINATES');
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[{latitude:51,longitude:17}]}}}).reason,'BOUNDARY_REQUIRES_THREE_POINTS');
  assert.deepEqual(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{latitude:51,longitude:17,radius:220}}}),{valid:true,reason:null});
  const bowTie=[
    {latitude:0,longitude:0},{latitude:1,longitude:1},
    {latitude:0,longitude:1},{latitude:1,longitude:0}
  ];
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:bowTie}}}).reason,'BOUNDARY_SELF_INTERSECTS');
  assert.equal(validateWarehouseGeoPayload({warehouseGeo:{'PNT A':{boundary:[
    {latitude:0,longitude:0},{latitude:0,longitude:1},
    {latitude:1,longitude:1},{latitude:1,longitude:0}
  ]}}}).valid,true);
});

test('warehouse boundary validator accepts ordinary separated and touching polygon shapes',()=>{
  const separated=[
    {latitude:0,longitude:0},{latitude:0,longitude:1},{latitude:1,longitude:1},{latitude:1,longitude:0}
  ];
  const touching=[
    {latitude:0,longitude:1},{latitude:0,longitude:2},{latitude:1,longitude:2},{latitude:1,longitude:1}
  ];
  assert.equal(validateWarehouseBoundary(separated).valid,true);
  assert.equal(validateWarehouseBoundary(touching).valid,true);
  assert.equal(validateWarehouseBoundary([
    {latitude:0,longitude:0},{latitude:0,longitude:1},{latitude:1,longitude:0},{latitude:1,longitude:1}
  ]).reason,'BOUNDARY_SELF_INTERSECTS');
});


test('warehouseZones main API writes validate the effective payload before persistence',async()=>{
  const server=await fs.promises.readFile(new URL('../../backend/server.js',import.meta.url),'utf8');
  assert.match(server,/import \{validateWarehouseGeoPayload\} from '\.\/warehouseZoneValidation\.js';/);
  const routeStart=server.indexOf("app.put('/api/store/:collection/:id'");
  const routeEnd=server.indexOf("app.post('/api/store/:collection'",routeStart);
  assert.ok(routeStart>=0&&routeEnd>routeStart);
  const route=server.slice(routeStart,routeEnd);
  const permission=route.indexOf("canStoreWrite(req.params.collection");
  const validation=route.indexOf("validateWarehouseGeoPayload(effective)");
  const revision=route.indexOf("if(hasExpectedRevision");
  assert.ok(permission>=0&&validation>permission&&revision>validation);
  assert.match(route,/req\.params\.collection==='warehouseZones'&&req\.params\.id==='main'/);
  assert.match(route,/res\.status\(400\)\.json\(\{error:validation\.reason,warehouse:validation\.warehouse\}\)/);
});

test('central GPS API rejects missing, empty and non-numeric coordinate inputs',()=>{
  for(const [latitude,longitude] of [
    [undefined,20],[null,20],['',20],['   ',20],[true,20],['north',20],[91,20],[10,181]
  ]){
    assert.deepEqual(normalizeGpsCoordinates(latitude,longitude),{valid:false,reason:'INVALID_COORDINATES'});
  }
  assert.deepEqual(normalizeGpsCoordinates('51.1','17.03'),{
    valid:true,latitude:51.1,longitude:17.03
  });
  assert.deepEqual(normalizeGpsCoordinates(0,0),{
    valid:true,latitude:0,longitude:0
  });
});


test('first administrator bootstrap is serialized inside a PostgreSQL transaction', () => {
  const server = fs.readFileSync(new URL('../../backend/server.js', import.meta.url), 'utf8');
  const start = server.indexOf("app.post('/api/auth/register'");
  const end = server.indexOf("app.post('/api/auth/login'", start);
  assert.ok(start >= 0 && end > start);
  const block = server.slice(start, end);
  const lock = block.indexOf('pg_advisory_xact_lock');
  const count = block.indexOf("SELECT COUNT(*)::int AS n FROM users");
  const insert = block.indexOf("INSERT INTO users(id,email,password_hash,display_name,role)");
  const commit = block.indexOf("client.query('COMMIT')");
  assert.ok(block.includes("client.query('BEGIN')"));
  assert.ok(lock > 0 && count > lock && insert > count && commit > insert);
  assert.match(block, /client\.query\('ROLLBACK'\)/);
  assert.match(block, /client\.release\(\)/);
});
