import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Exercise the panel handlers with deterministic hook storage and deferred API calls.
const src=readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
const body=src.slice(src.indexOf('  const detailMapRef'),src.indexOf('  const filteredHistory'));
const compile=new Function('hooks',`
 const {useRef,useState,useMemo,useEffect,Alert,Platform,window,apiGetGpsTrips,apiGetGpsTrip,apiClearGpsTripHistory,setInterval}=hooks;
 const clearInterval=()=>{},buildDriverStats=()=>[],validTripStops=()=>[];
 return (vehicleId,isAdmin=true,initialTripId='')=>{
 ${body}
 return {refreshTrips,clearHistory,openTrip,trips,selected,loading,error,historyError,setHistoryRange};
 }`);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const list={vehicleId:'A',trips:[{id:'one',vehicleId:'A'}]};
const detail={vehicleId:'A',trip:{vehicleId:'A',id:'one'}};
async function setup({platform='android',answer=false}={}){
 const cells=[],get=[],read=[],del=[];
 let i,confirm,timer,webPrompts=0;
 const pending=q=>()=>new Promise((resolve,reject)=>q.push({resolve,reject}));
 const panel=compile({
  useState(x){const k=i++;if(!(k in cells))cells[k]=x;return [cells[k],v=>cells[k]=v]},
  useRef(x){return cells[i++]??={current:x}},
  useMemo:f=>f(),
  useEffect(f,deps){const k=i++,prev=cells[k];if(JSON.stringify(prev?.deps)!==JSON.stringify(deps)){prev?.cleanup?.();cells[k]={deps,cleanup:f()}}},
  Platform:{OS:platform},window:{confirm(){webPrompts++;return answer}},
  Alert:{alert:(a,b,actions)=>confirm=actions[1].onPress},
  setInterval(fn){timer=fn;return 0},
  apiGetGpsTrips:pending(get),apiGetGpsTrip:pending(read),apiClearGpsTripHistory:pending(del)
 });
 const render=(vehicleId='A',isAdmin=true)=>{i=0;return panel(vehicleId,isAdmin)};
 render();get.shift().resolve(list);await tick();
 return {render,get,read,del,webPrompts:()=>webPrompts,confirm:()=>confirm(),timer:()=>timer()};
}
for(const status of [401,403])test('denial invalidates pending detail '+status,async()=>{
 const {render,get,read}=await setup();
 render().openTrip('one');render().refreshTrips();
 get.shift().reject({status});await tick();read.shift().resolve(detail);await tick();
 assert.deepEqual(render().trips,[]);assert.equal(render().selected,null);assert.ok(render().historyError);
});
test('detail denial clears cached list',async()=>{
 const {render,read}=await setup();render().openTrip('one');read.shift().reject({status:403});await tick();
 assert.deepEqual(render().trips,[]);assert.equal(render().loading,false);
});
test('clear discards both late responses and reloads',async()=>{
 const {render,get,read,del,confirm}=await setup();
 render().refreshTrips();render().openTrip('one');render().clearHistory();confirm();
 del.shift().resolve();await tick();assert.equal(get.length,2);
 get.pop().resolve({...list,trips:[]});await tick();get.shift().resolve(list);read.shift().resolve(detail);await tick();
 assert.deepEqual(render().trips,[]);assert.equal(render().selected,null);
});
test('range switch releases loading and ignores stale result',async()=>{
 const {render,read}=await setup();render().openTrip('one');assert.ok(render().loading);
 render().setHistoryRange('older');render();assert.equal(render().loading,false);
 read.shift().resolve(detail);await tick();assert.equal(render().selected,null);
});
test('temporary failure preserves same-context list',async()=>{
 const {render,get}=await setup();render().refreshTrips();get.shift().reject({status:503});await tick();
 assert.deepEqual(render().trips,list.trips);
});

test('clear confirmation survives a successful background refresh of the same context',async()=>{
 const {render,get,del,confirm,timer}=await setup();
 render().clearHistory();timer();get.shift().resolve(list);await tick();
 const operation=confirm();
 assert.equal(del.length,1);
 del.shift().resolve();await tick();get.shift().resolve({...list,trips:[]});await operation;
 assert.deepEqual(render().trips,[]);
});
test('clear confirmation becomes invalid after access denial',async()=>{
 const {render,get,del,confirm,timer}=await setup();
 render().clearHistory();timer();get.shift().reject({status:403});await tick();await confirm();
 assert.equal(del.length,0);assert.ok(render().error);assert.deepEqual(render().trips,[]);
});
test('clear confirmation cannot affect a different vehicle',async()=>{
 const {render,get,del,confirm}=await setup();
 render().clearHistory();render('B');get.shift().resolve({vehicleId:'B',trips:[]});await tick();await confirm();
 assert.equal(del.length,0);assert.ok(render('B').error);
});
test('clear confirmation cannot survive a range change',async()=>{
 const {render,get,del,confirm}=await setup();
 render().clearHistory();render().setHistoryRange('older');render();get.shift().resolve(list);await tick();await confirm();
 assert.equal(del.length,0);assert.ok(render().error);
});
test('clear confirmation cannot survive loss of admin role',async()=>{
 const {render,del,confirm}=await setup();
 render().clearHistory();render('A',false);const operation=confirm();
 assert.equal(del.length,0);await operation;assert.ok(render('A',false).error);
});
const clientSource=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8');
const clientFunction=clientSource.slice(clientSource.indexOf('export async function apiGetGpsTrips('),clientSource.indexOf('export async function apiGetGpsTrip(')).replace('export ','');
const readTrips=payload=>new Function('api',clientFunction+'; return apiGetGpsTrips;')(async()=>payload)('A');
for(const [name,payload] of [['missing trips',{vehicleId:'A'}],['null trips',{vehicleId:'A',trips:null}],['non-array trips',{vehicleId:'A',trips:{}}],['null body',null]])test('client rejects '+name,async()=>{
 await assert.rejects(readTrips(payload),/HISTORY_INVALID_RESPONSE/);
});
test('valid empty trips remain a successful empty result, also without optional fields',async()=>{
 assert.deepEqual(await readTrips({vehicleId:'A',trips:[]}),{vehicleId:'A',registration:'',trips:[],warehouseStops:[]});
});
test('invalid trip response retains only the previous same-context list as stale',async()=>{
 const {render,get}=await setup();render().refreshTrips();get.shift().reject(new Error('HISTORY_INVALID_RESPONSE'));await tick();
 assert.deepEqual(render().trips,list.trips);assert.equal(render().historyError,'HISTORY_INVALID_RESPONSE');
});


for(const [name,payload] of [
 ['foreign trip',{...list,trips:[{id:'foreign',vehicleId:'B'}]}],
 ['missing trip identity',{...list,trips:[{id:'foreign'}]}],
 ['foreign warehouse stop',{...list,warehouseStops:[{id:'foreign',vehicleId:'B'}]}],
 ['missing warehouse stop identity',{...list,warehouseStops:[{id:'foreign'}]}],
 ['malformed stops',{...list,warehouseStops:{}}]
])test('list rejects '+name+' without replacing previous valid rows',async()=>{
 const {render,get}=await setup();
 render().refreshTrips();get.shift().resolve(payload);await tick();
 assert.deepEqual(render().trips,list.trips);
 assert.ok(render().historyError);
});
test('web cancellation never deletes any history',async()=>{
 const {render,del,webPrompts}=await setup({platform:'web'});
 await render().clearHistory();
 assert.equal(webPrompts(),1);assert.equal(del.length,0);
 assert.deepEqual(render().trips,list.trips);
});
test('web confirmation clears and reloads the same vehicle',async()=>{
 const {render,get,del,webPrompts}=await setup({platform:'web',answer:true});
 const operation=render().clearHistory();
 assert.equal(webPrompts(),1);assert.equal(del.length,1);
 del.shift().resolve();await tick();get.shift().resolve({...list,trips:[]});await operation;
 assert.deepEqual(render().trips,[]);
});
