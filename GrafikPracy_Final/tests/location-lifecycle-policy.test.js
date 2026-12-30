import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGpsHealthDiagnostics,confirmedGpsAckKind} from '../gpsHealthDiagnostics.mjs';
import {
  androidLocationPermissionQuality,
  evaluateTrackingStart,
  evaluateTrackingPermissions,
  evaluateTrackingTaskTransition,
  shouldStopTrackingTask
} from '../locationLifecyclePolicy.js';

test('tracking start preserves the existing ordered precondition failures', () => {
  assert.equal(evaluateTrackingStart({platform:'web'}).reason, 'web');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:false}).reason, 'app-not-active');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:false}).reason, 'api-not-configured');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:false}).reason, 'device-token-missing');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:''}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:'V1'}).ok, true);
});

test('tracking permissions preserve foreground, services, then background validation order', () => {
  assert.equal(evaluateTrackingPermissions({foreground:'denied',background:'granted',servicesEnabled:true}).reason, 'foreground-permission');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'denied',servicesEnabled:true}).reason, 'background-permission');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'granted',servicesEnabled:false}).reason, 'location-services-disabled');
  assert.equal(evaluateTrackingPermissions({foreground:'granted',background:'granted',servicesEnabled:true}).ok, true);
});

test('tracking task transition restarts only for changed options or an allowed stale recovery', () => {
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:false,restartForStale:false}), {stop:false,start:false,reason:'healthy'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:true,restartForStale:false}), {stop:true,start:true,reason:'options-outdated'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:true,optionsChanged:false,restartForStale:true}), {stop:true,start:true,reason:'stale-recovery'});
  assert.deepEqual(evaluateTrackingTaskTransition({running:false,optionsChanged:false,restartForStale:false}), {stop:false,start:true,reason:'task-missing'});
});

test('stop task is requested only on native platforms when a task is running', () => {
  assert.equal(shouldStopTrackingTask({platform:'web',running:true}), false);
  assert.equal(shouldStopTrackingTask({platform:'android',running:false}), false);
  assert.equal(shouldStopTrackingTask({platform:'android',running:true}), true);
});

test('tracking start rejects a missing or empty central vehicle assignment', () => {
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:null}).reason, 'device-not-assigned');
  assert.equal(evaluateTrackingStart({platform:'android',appActive:true,apiConfigured:true,tokenPresent:true,assignmentVehicleId:''}).reason, 'device-not-assigned');
});

test('manual Android permission check rejects explicit coarse but preserves other platforms and missing detail',()=> {
  const valid={foreground:'granted',background:'granted',servicesEnabled:true};
  const permission=accuracy=>({status:'granted',android:{accuracy}});
  const check=(platform,foregroundPermission)=>evaluateTrackingPermissions({...valid,platform,foregroundPermission});
  assert.equal(check('android',permission('coarse')).reason,'precise-location-required');
  assert.equal(check('android',permission('fine')).ok,true);
  assert.equal(check('android',{status:'granted'}).ok,true);
  assert.equal(check('ios',permission('coarse')).ok,true);
  assert.equal(check('web',permission('coarse')).ok,true);
  assert.equal(evaluateTrackingPermissions({...valid,foreground:'denied',platform:'android',foregroundPermission:permission('coarse')}).reason,'foreground-permission');
});

test('permission diagnosis distinguishes coarse and fine from denied, unknown and non-Android',()=>{
  assert.equal(androidLocationPermissionQuality('android',{status:'granted',android:{accuracy:'coarse'}}),'coarse');
  assert.equal(androidLocationPermissionQuality('android',{status:'granted',android:{accuracy:'fine'}}),'fine');
  assert.equal(androidLocationPermissionQuality('android',{status:'denied',android:{accuracy:'none'}}),'denied');
  assert.equal(androidLocationPermissionQuality('android',{status:'granted'}),'unknown');
  assert.equal(androidLocationPermissionQuality('android',{status:'granted',android:{accuracy:'none'}}),'unknown');
  assert.equal(androidLocationPermissionQuality('ios',{status:'granted',android:{accuracy:'coarse'}}),'not-applicable');
  assert.equal(androidLocationPermissionQuality('web',null),'not-applicable');
});

// Execute the actual service paths with local in-memory native adapters.
function serviceWithPermission({accuracy,enabled}){
  const source=readFileSync(new URL('../LocationService.js',import.meta.url),'utf8')
    .replace(/^(import .*|export \{.*)$/gm,'').replace(/^export /gm,'');
  const state=new Map([
    ['3gf-location-config-v2',JSON.stringify({trackingGeneration:'g1',enabled,optionsVersion:5,vehicleId:'SYNTH'})],
    ['3gf-location-device-token-v1','synthetic'],
    ['3gf-location-diagnostics-v1',JSON.stringify({lastTrackingStartedAt:Date.now()-10000,lastTaskAt:Date.now()-1000})]
  ]);
  const calls=[];
  const permission={status:'granted',android:{accuracy}};
  const scope={consent:{active:()=> 'g1',fence:()=> 'v1',invalidate:()=> 'stop',stop:()=>true,finishStop:()=>{}},
    AsyncStorage:{getItem:async k=>state.get(k)??null,setItem:async(k,v)=>{state.set(k,v);},removeItem:async k=>state.delete(k)},
    Platform:{OS:'android'},AppState:{currentState:'active'},TaskManager:{isTaskDefined:()=>true},
    Location:{
      Accuracy:{High:4},
      requestForegroundPermissionsAsync:async()=>{calls.push('request-foreground');return permission;},
      requestBackgroundPermissionsAsync:async()=>{calls.push('request-background');return permission;},
      getForegroundPermissionsAsync:async()=>{calls.push('get-foreground');return permission;},
      getBackgroundPermissionsAsync:async()=>{calls.push('get-background');return permission;},
      hasServicesEnabledAsync:async()=>true,
      hasStartedLocationUpdatesAsync:async()=>enabled,
      startLocationUpdatesAsync:async()=>{calls.push('start');},
      stopLocationUpdatesAsync:async()=>{calls.push('stop');}
    },
    fetch:async()=>({ok:true,json:async()=>({vehicleId:'SYNTH'})}),API_BASE_URL:'https://synthetic.invalid',
    createLocationOptions:()=>({}),normalizeVehicleId:String,evaluateTrackingStart,evaluateTrackingPermissions,
    evaluateTrackingTaskTransition,shouldStopTrackingTask,androidLocationPermissionQuality,
    evaluateTrackingHealth:()=>({taskAgeMs:1000,uploadAgeMs:1000,taskStale:false,uploadStale:false,isStale:false,restartForStale:false}),
    setTimeout,clearTimeout,AbortController,createGpsHealthDiagnostics,confirmedGpsAckKind
  };
  const service=new Function(...Object.keys(scope),source+'\nreturn {stopVehicleLocationTracking,startVehicleLocationTracking,ensureVehicleLocationTracking,getLocationPermissionQuality};')(...Object.values(scope));
  return {service,calls,state,scope};
}

test('actual manual start refuses approximate grant before requesting background or writing consent',async()=>{
  const {service,calls,state}=serviceWithPermission({accuracy:'coarse',enabled:false});
  const before=state.get('3gf-location-config-v2');
  assert.deepEqual(await service.startVehicleLocationTracking(),{ok:false,reason:'precise-location-required'});
  assert.deepEqual(calls,['request-foreground']);
  assert.equal(state.get('3gf-location-config-v2'),before);
});

test('current permission read and healthy recovery report coarse without prompting, stopping or starting',async()=>{
  const {service,calls,state}=serviceWithPermission({accuracy:'coarse',enabled:true});
  assert.equal(await service.getLocationPermissionQuality(),'coarse');
  assert.equal((await service.ensureVehicleLocationTracking()).ok,true);
  assert.deepEqual(calls,['get-foreground','get-foreground','get-background']);
  assert.equal(JSON.parse(state.get('3gf-location-config-v2')).enabled,true);
  assert.equal(JSON.parse(state.get('3gf-location-diagnostics-v1')).lastAndroidPermissionQuality,'coarse');
});

test('tracker panel wires the manual start result and exposes a deliberate settings action',()=>{
  const source=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
  assert.match(source,/const result=await startVehicleLocationTracking\(/);
  assert.match(source,/if\(result\.reason==='precise-location-required'\)setPermissionQuality\('coarse'\)/);
  assert.match(source,/Platform\.OS==='android'&&permissionQuality==='coarse'/);
  assert.match(source,/accessibilityRole="alert"[^>]*>Tylko przybliżona lokalizacja/);
  assert.match(source,/onPress=\{\(\)=>Linking\.openSettings\(\)/);
  assert.match(source,/permissionQuality==='fine'\?'dokładna'/);
});

for(const operation of ['ensureVehicleLocationTracking','startVehicleLocationTracking']){
  test('STOP wins during '+operation+' permission check',async()=>{
    const {scope,service,calls,state}=serviceWithPermission({accuracy:'fine',enabled:true});
    let epoch='first',release,signal;
    const entered=new Promise(resolve=>{signal=resolve;});
    scope.consent.fence=()=>epoch;
    scope.consent.generation=()=> 'new';
    scope.consent.invalidate=()=>{epoch='stop';calls.push('invalidate');return epoch;};
    scope.Location[operation.startsWith('ensure')?'getForegroundPermissionsAsync':'requestForegroundPermissionsAsync']=()=>{
      signal();
      return new Promise(resolve=>{release=resolve;});
    };
    const pending=service[operation]();
    await entered;
    const stopping=service.stopVehicleLocationTracking();
    assert.deepEqual(calls,['invalidate']);
    await stopping;
    release({status:'granted',android:{accuracy:'fine'}});
    assert.equal((await pending).ok,false);
    assert.deepEqual(calls.filter(c=>c==='start'||c==='stop'),['stop']);
    assert.equal(JSON.parse(state.get('3gf-location-config-v2')).enabled,false);
  });
}

test('fresh process with matching durable consent recovers missing task automatically',async()=>{
  const {scope,service,calls}=serviceWithPermission({accuracy:'fine',enabled:true});
  scope.Location.hasStartedLocationUpdatesAsync=async()=>false;
  scope.Location.getCurrentPositionAsync=async()=>null;
  assert.equal((await service.ensureVehicleLocationTracking()).ok,true);
  assert.equal(calls.filter(c=>c==='start').length,1);
});
