import {requireOptionalNativeModule} from 'expo-modules-core';
import {Platform} from 'react-native';

const native=Platform.OS==='android'?requireOptionalNativeModule('GpsStopStore'):null;
const moduleOrThrow=()=>{
  if(!native)throw new Error('GPS_CONSENT_STORE_UNAVAILABLE');
  return native;
};
export const createTrackingGeneration=()=>moduleOrThrow().newGeneration();
export async function readTrackingConsent(){
  const raw=await moduleOrThrow().read();
  if(raw==null)return null;
  const record=JSON.parse(raw);
  if(record?.version!==1||typeof record.generation!=='string'||!record.generation||typeof record.enabled!=='boolean')throw new Error('GPS_CONSENT_INVALID');
  return record;
}
export async function writeTrackingConsent(record){
  if(record?.version!==1||typeof record.generation!=='string'||!record.generation||typeof record.enabled!=='boolean')throw new Error('GPS_CONSENT_INVALID');
  await moduleOrThrow().write(record.generation,record.enabled);
}
export async function revokeTrackingConsent(){
  await moduleOrThrow().revoke();
}
