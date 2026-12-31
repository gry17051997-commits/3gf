import {requireOptionalNativeModule} from 'expo-modules-core';

const native=requireOptionalNativeModule('GpsStopStore');
export const consent={
  active:()=>native?.active()??null,
  observationFloor:id=>native?.observationFloor(id)??null,
  fence:()=>native?.fence()??null,
  invalidate:()=>native?.invalidate(),
  disarmIfCurrent:id=>native?.disarmIfCurrent(id),
  beginOrphanCleanup:()=>native?.beginOrphanCleanup()??null,
  finishOrphanCleanup:ticket=>native?.finishOrphanCleanup(ticket),
  stop:ticket=>native?.stop(ticket),
  finishStop:ticket=>native?.finishStop(ticket),
  generation:()=>native.generation(),
  activate:(ticket,id)=>native.activate(ticket,id),
  transport:id=>async(url,{headers,body})=>{
    const {status,text}=await native.post(id,url,headers['X-Device-Token'],body,Date.now()+12000);
    return {status,ok:status>=200&&status<300,json:async()=>JSON.parse(text)};
  }
};
