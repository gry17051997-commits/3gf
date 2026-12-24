import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// Exercise the panel handlers with deterministic hook storage and deferred API calls.
const src=readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
const body=src.slice(src.indexOf('  const detailMapRef'),src.indexOf('  const filteredHistory'));
const compile=new Function('hooks',`
 const {useRef,useState,useMemo,useEffect,Alert,apiGetGpsTrips,apiGetGpsTrip,apiClearGpsTripHistory}=hooks;
 const setInterval=()=>0,clearInterval=()=>{},buildDriverStats=()=>[],validTripStops=()=>[];
 return (vehicleId,isAdmin=true,initialTripId='')=>{
 ${body}
 return {refreshTrips,clearHistory,openTrip,trips,selected,loading,historyError,setHistoryRange};
 }`);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const list={vehicleId:'A',trips:[{id:'one'}]};
const detail={vehicleId:'A',trip:{vehicleId:'A',id:'one'}};
async function setup(){
 const cells=[],get=[],read=[],del=[];
 let i,confirm;
 const pending=q=>()=>new Promise((resolve,reject)=>q.push({resolve,reject}));
 const panel=compile({
  useState(x){const k=i++;if(!(k in cells))cells[k]=x;return [cells[k],v=>cells[k]=v]},
  useRef(x){return cells[i++]??={current:x}},
  useMemo:f=>f(),
  useEffect(f,deps){const k=i++,prev=cells[k];if(JSON.stringify(prev?.deps)!==JSON.stringify(deps)){prev?.cleanup?.();cells[k]={deps,cleanup:f()}}},
  Alert:{alert:(a,b,actions)=>confirm=actions[1].onPress},
  apiGetGpsTrips:pending(get),apiGetGpsTrip:pending(read),apiClearGpsTripHistory:pending(del)
 });
 const render=()=>{i=0;return panel('A')};
 render();get.shift().resolve(list);await tick();
 return {render,get,read,del,confirm:()=>confirm()};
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
