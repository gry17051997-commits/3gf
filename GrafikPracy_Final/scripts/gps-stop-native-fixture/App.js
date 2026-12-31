import React,{useEffect,useRef,useState} from 'react';
import {SafeAreaView,Text} from 'react-native';
import {requireNativeModule} from 'expo-modules-core';

const native=requireNativeModule('GpsStopStore');
const probe=requireNativeModule('StopFixtureProbe');
const nullish=value=>value===null||value===undefined;
let checks=[];
function requireCheck(name,condition){
 if(!condition)throw Error('FAILED '+name);
 checks.push(name);
}
async function start(prefix){
 const ticket=native.fence(),id=native.generation();
 requireCheck(prefix+' fence valid',typeof ticket==='string'&&ticket.length>0);
 requireCheck(prefix+' explicit activation',await native.activate(ticket,id)===true);
 requireCheck(prefix+' native active',native.active()===id);
 const floor=native.observationFloor(id);
 requireCheck(prefix+' finite floor',Number.isSafeInteger(floor)&&floor>0);
 requireCheck(prefix+' same-process floor stable',native.active()===id&&native.observationFloor(id)===floor);
 requireCheck(prefix+' durable id',probe.nativeBytes()===id);
 return {id,ticket,floor};
}
async function stop(prefix,expectPersist=true){
 const ticket=native.invalidate();
 requireCheck(prefix+' immediate off',nullish(native.active()));
 const persisted=await native.stop(ticket);
 requireCheck(prefix+' native stop proof',persisted===expectPersist);
 native.finishStop(ticket);
 requireCheck(prefix+' still off',nullish(native.active()));
 if(expectPersist)requireCheck(prefix+' durable STOP',probe.nativeBytes()==='STOP');
 return ticket;
}
async function phase1(){
 const stale=native.generation();
 requireCheck('seed isolated stale ACTIVE',probe.seed(stale)===true&&probe.nativeBytes()===stale);
 requireCheck('cold ignores durable ACTIVE',nullish(native.active())&&nullish(native.observationFloor(stale)));
 const a=await start('manual1');
 requireCheck('old fence cannot supersede active',await native.activate(a.ticket,native.generation())===false&&native.active()===a.id);
 requireCheck('active cannot orphan-clean',nullish(native.beginOrphanCleanup()));
 await stop('normal STOP');
 const b=await start('manual2');
 requireCheck('fixture durable mismatch',probe.replaceNative(native.generation())===true);
 requireCheck('mismatch disarms',nullish(native.active()));
 requireCheck('restore old bytes',probe.replaceNative(b.id)===true);
 requireCheck('restored bytes cannot revive',nullish(native.active()));
 await start('manual3');
 requireCheck('simulated drift',probe.simulateClock('drift')===true);
 requireCheck('drift latches off',nullish(native.active()));
 requireCheck('restore simulated clock fields',probe.restoreClockState()===true);
 requireCheck('drift restore no revival',nullish(native.active()));
 await start('manual4');
 requireCheck('simulated rollback',probe.simulateClock('rollback')===true);
 requireCheck('rollback latches off',nullish(native.active()));
 requireCheck('restore rollback fields',probe.restoreClockState()===true);
 requireCheck('rollback restore no revival',nullish(native.active()));
 await start('manual5');
 await stop('before orphan');
 const cleanup=native.beginOrphanCleanup();
 requireCheck('orphan cleanup has ticket',typeof cleanup==='string');
 requireCheck('cleanup fences START',nullish(native.fence()));
 const t=native.invalidate();
 requireCheck('superseding STOP persisted',await native.stop(t)===true);
 native.finishStop(t);
 requireCheck('STOP cannot release cleanup fence',nullish(native.fence()));
 native.finishOrphanCleanup(cleanup);
 requireCheck('cleanup release permits next explicit request',typeof native.fence()==='string');
 const before=await start('manual6');
 const cfg=JSON.stringify({enabled:true,trackingGeneration:before.id});
 requireCheck('seed synthetic config',probe.seedConfig(cfg)===true&&probe.configBytes()===cfg);
 requireCheck('fixture-only durable faults present',probe.faultBoth()===true&&probe.faultPresent()===true);
 await stop('fault STOP',false);
 requireCheck('synthetic config write fails',probe.tryDisableFixtureConfig()===false);
 requireCheck('both old durable proofs remain',probe.nativeBytes()===before.id&&probe.configBytes()===cfg);
 requireCheck('both faults leave current process off',nullish(native.active())&&nullish(native.observationFloor(before.id)));
 return {phase:1,pid:probe.pid(),checks,staleId:before.id,fixtureConfig:cfg,simulatedClock:true,realNativeModule:true};
}
async function phase2(){
 const old=probe.nativeBytes(),cfg=JSON.parse(probe.configBytes());
 requireCheck('relaunch sees prior ACTIVE bytes',typeof old==='string'&&cfg.enabled===true&&cfg.trackingGeneration===old);
 requireCheck('relaunch fault obstacles intact',probe.faultPresent()===true);
 requireCheck('killed process new authority empty',nullish(native.active())&&nullish(native.observationFloor(old)));
 const ticket=native.fence(),blockedId=native.generation();
 requireCheck('fresh START still fails without durable proof',await native.activate(ticket,blockedId)===false);
 requireCheck('failed proof remains disabled with old bytes',nullish(native.active())&&probe.nativeBytes()===old);
 requireCheck('remove only owned fixture fault nodes',probe.clearFault()===true&&probe.faultPresent()===false);
 const next=await start('new manual after actual process death');
 requireCheck('new generation differs from old',next.id!==old);
 await stop('final STOP');
 return {phase:2,pid:probe.pid(),checks,priorId:old,newId:next.id,realNativeModule:true};
}
export default function App(){
 const [status,setStatus]=useState('Fixture running');const once=useRef(false);
 useEffect(()=>{
  if(once.current)return;once.current=true;
  const phase=probe.phase();checks=[];
  (async()=>{
   try{
    const report=await (phase===1?phase1():phase2());
    probe.record('phase'+phase,JSON.stringify(report));setStatus('PHASE '+phase+' PASS '+report.checks.length);
   }catch(error){
    const reason=String(error?.message||error);
    try{probe.record('failure',JSON.stringify({phase,pid:probe.pid(),checks,reason}));}catch{}
    setStatus('FAIL '+reason);
   }
  })();
 },[]);
 return <SafeAreaView><Text accessibilityRole="header">{status}</Text></SafeAreaView>;
}
