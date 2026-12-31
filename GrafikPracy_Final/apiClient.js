import AsyncStorage from '@react-native-async-storage/async-storage';
import {createRouteExpectedTokenAuthority} from './routeExpectedTokenAuthority.mjs';

const API_URL_CONFIG=String(process.env.EXPO_PUBLIC_API_URL||'').trim().replace(/\/+$/,'');
const API_ORIGIN=API_URL_CONFIG.replace(/\/api$/i,'').replace(/\/+$/,'');
const API_URL_VALID=(()=>{if(!API_ORIGIN)return false;try{const u=new URL(API_ORIGIN);return (u.protocol==='https:'||u.protocol==='http:')&&!!u.host&&u.pathname==='/'&&!u.search&&!u.hash;}catch{return false;}})();
// EXPO_PUBLIC_API_URL is an origin only, for example https://example.com. Never append /api twice.
export const API_BASE_URL=API_URL_VALID ? API_ORIGIN+'/api' : '';
export const API_TOKEN_KEY='3gf-api-token-v1';
const routeExpectedToken=createRouteExpectedTokenAuthority(()=>AsyncStorage.getItem(API_TOKEN_KEY));
export const apiRouteExpectedToken=routeExpectedToken.read;
export const apiRouteCurrentToken=routeExpectedToken.current;
export const apiRouteTokenGeneration=routeExpectedToken.version;
export const subscribeRouteExpectedToken=routeExpectedToken.subscribe;

async function token(){return AsyncStorage.getItem(API_TOKEN_KEY);}
export async function api(path,{method='GET',body,headers={}}={}){
  if(!API_BASE_URL)throw new Error('Nieprawidłowe EXPO_PUBLIC_API_URL. Ustaw adres serwera jako origin, np. https://example.com lub http://192.168.1.10:8787, bez ścieżki /api.');

  const controller=new AbortController();
  let timeoutId;
  let timedOut=false;
  let timeoutError;

  try{
    const timeout=new Promise((_,reject)=>{
      timeoutId=setTimeout(()=>{
        timedOut=true;
        timeoutError=new Error('API_TIMEOUT');
        timeoutError.code='API_TIMEOUT';
        timeoutError.status=408;
        reject(timeoutError);
        controller.abort();
      },15000);
    });

    const operation=(async()=>{
      try{
        const t=await token();
        const h={'Content-Type':'application/json',...headers};
        if(t)h.Authorization='Bearer '+t;
        const r=await fetch(API_BASE_URL+path,{
          method,
          headers:h,
          body:body===undefined?undefined:JSON.stringify(body),
          signal:controller.signal
        });
        let data=null;
        try{data=await r.json();}catch{}
        if(!r.ok){
          const e=new Error(data?.error||'API_ERROR');
          e.status=r.status;
          if(data?.error!==undefined)e.code=data.error;
          throw e;
        }
        return data;
      }catch(error){
        if(timedOut)throw timeoutError;
        throw error;
      }
    })();

    return await Promise.race([operation,timeout]);
  }finally{
    if(timeoutId!==undefined)clearTimeout(timeoutId);
  }
}
export async function apiLogin(email,password){const end=routeExpectedToken.beginChange();try{const data=await api('/auth/login',{method:'POST',body:{email,password}});await AsyncStorage.setItem(API_TOKEN_KEY,data.token);return data.user;}finally{end();}}
export async function apiLogout(){const end=routeExpectedToken.beginChange();try{try{await api('/auth/logout',{method:'POST'});}finally{await AsyncStorage.removeItem(API_TOKEN_KEY);}}finally{end();}}
export async function apiMe(){return (await api('/me')).user;}
export async function apiGetGps(){return (await api('/gps/vehicles')).vehicles;}
export async function apiGetMyGps(){return (await api('/gps/mine')).vehicle;}
export async function apiPostGps(payload,deviceToken){
  if(!API_BASE_URL)throw new Error('Nieprawidłowe EXPO_PUBLIC_API_URL. Podaj adres serwera bez końcowego /api.');
  const controller=new AbortController();
  let timeoutId;
  let timeoutError;
  const makeError=(message,code,status,serverCode)=>{
    const error=new Error(message);
    error.code=code;
    if(Number.isInteger(status))error.status=status;
    if(typeof serverCode==='string'&&/^[A-Z][A-Z0-9_]{0,79}$/.test(serverCode))error.serverCode=serverCode;
    return error;
  };
  try{
    const timeout=new Promise((_,reject)=>{
      timeoutId=setTimeout(()=>{
        timeoutError=makeError('GPS_API_TIMEOUT','GPS_API_TIMEOUT',408);
        reject(timeoutError);
        controller.abort();
      },12000);
    });
    const request=(async()=>{
      try{
        const r=await fetch(API_BASE_URL+'/gps',{
          method:'POST',
          headers:{'Content-Type':'application/json','X-Device-Token':deviceToken},
          body:JSON.stringify(payload),
          signal:controller.signal
        });
        let data;
        try{data=await r.json();}catch(error){
          if(timeoutError)throw timeoutError;
          if(error?.name==='AbortError')throw error;
          throw makeError('GPS_API_INVALID_RESPONSE',r.ok?'GPS_API_INVALID_RESPONSE':'GPS_API_HTTP_'+r.status,r.status);
        }
        if(!r.ok){
          const serverCode=data?.error;
          // Only the documented assignment response is a device-assignment failure.
          const code=r.status===401&&serverCode==='DEVICE_NOT_ASSIGNED'?'DEVICE_NOT_ASSIGNED':'GPS_API_HTTP_'+r.status;
          throw makeError(serverCode||'GPS_API_ERROR',code,r.status,serverCode);
        }
        return data;
      }catch(error){
        if(timeoutError)throw timeoutError;
        if(error?.name==='AbortError')throw makeError('GPS_API_TIMEOUT','GPS_API_TIMEOUT',408);
        throw error;
      }
    })();
    return await Promise.race([request,timeout]);
  }finally{
    if(timeoutId!==undefined)clearTimeout(timeoutId);
  }
}

export const serverTimestamp=()=>new Date().toISOString();
export const deleteField=()=>({__apiDeleteField:true});
export const Timestamp={fromMillis(ms){return {toMillis:()=>Number(ms),toDate:()=>new Date(Number(ms))};}};
const ref=(kind,name,id=null)=>({kind,name,id});
export const collection=(_db,name)=>ref('collection',name);
export const doc=(_db,name,id)=>ref('doc',name,id);
export const where=(field,op,value)=>({type:'where',field,op,value});
export const orderBy=(field,direction='asc')=>({type:'orderBy',field,direction});
export const limit=n=>({type:'limit',value:n});
export const query=(base,...constraints)=>({...base,constraints});
const cleanDeletes=(obj)=>{if(!obj||typeof obj!=='object')return obj;const out={};for(const [k,v] of Object.entries(obj)){if(v&&v.__apiDeleteField)continue;out[k]=v&&typeof v==='object'&&!Array.isArray(v)?cleanDeletes(v):v;}return out;};
const pathFor=r=>r.kind==='doc'?'/store/'+encodeURIComponent(r.name)+'/'+encodeURIComponent(r.id):'/store/'+encodeURIComponent(r.name);
export async function getDoc(r){const raw=await api(pathFor(r));if(r.kind==='doc'){if(!raw.exists)return {exists:()=>false,data:()=>({}),id:r.id,metadata:{hasPendingWrites:false}};return {exists:()=>true,data:()=>raw.data||{},id:raw.id||r.id,metadata:{hasPendingWrites:false},updatedAt:raw.updatedAt,revision:raw.revision};}return raw;}
export async function setDoc(r,data,options={}){const body={payload:cleanDeletes(data)};if(Number.isInteger(options.expectedRevision)&&options.expectedRevision>0)body.expectedRevision=options.expectedRevision;return api(pathFor(r)+'?merge='+(options.merge!==false?'true':'false'),{method:'PUT',body});}
const updateQueues=new Map();

export function updateDoc(r,data){
  const queueKey=pathFor(r);
  const previous=updateQueues.get(queueKey)||Promise.resolve();
  const task=previous.catch(()=>{}).then(async()=>{
    const patch=Object.entries(data||{});
    let lastError=null;
    for(let attempt=0;attempt<4;attempt++){
      try{
        const current=await getDoc(r);
        const base=current.exists()?current.data():{};
        const next={...base};
        for(const [key,value] of patch){
          const parts=key.split('.');
          let target=next;
          for(let i=0;i<parts.length-1;i++){
            const p=parts[i];
            if(!target[p]||typeof target[p]!=='object'||Array.isArray(target[p]))target[p]={};
            target=target[p];
          }
          const leaf=parts[parts.length-1];
          if(value&&value.__apiDeleteField)delete target[leaf];
          else target[leaf]=cleanDeletes(value);
        }
        return await setDoc(r,next,{merge:false,expectedRevision:Number(current.revision)||undefined});
      }catch(e){
        lastError=e;
        if(e?.code!=='REVISION_CONFLICT' || attempt===3) throw e;
        await new Promise(resolve=>setTimeout(resolve,150*(attempt+1)));
      }
    }
    throw lastError||new Error('UPDATE_FAILED');
  });
  updateQueues.set(queueKey,task);
  task.finally(()=>{
    if(updateQueues.get(queueKey)===task)updateQueues.delete(queueKey);
  }).catch(()=>{});
  return task;
}
export async function addDoc(r,data){return api(pathFor(r),{method:'POST',body:{payload:cleanDeletes(data)}});}
export async function deleteDoc(r){return api(pathFor(r),{method:'DELETE'});}
export async function getDocs(qr){const constraints=qr.constraints||[],params=new URLSearchParams();const w=constraints.find(x=>x.type==='where');if(w&&w.op==='=='){params.set('whereField',w.field);params.set('whereValue',w.value);}const o=constraints.find(x=>x.type==='orderBy');if(o){params.set('orderField',o.field);params.set('orderDirection',o.direction);}const l=constraints.find(x=>x.type==='limit');if(l)params.set('limit',String(l.value));const suffix=params.toString()?'?'+params.toString():'';const d=await api(pathFor(qr)+suffix);return {docs:(d.docs||[]).map(x=>({id:x.id,data:()=>{const y={...x};delete y.id;delete y._revision;delete y._updatedAt;delete y._updatedBy;return y;},metadata:{hasPendingWrites:false},exists:()=>true}))};}
export function onSnapshot(target,options,callback,errorCallback){
  if(typeof options==='function'){errorCallback=callback;callback=options;options={};}
  let stopped=false,last='';
  const poll=async()=>{if(stopped)return;try{const snap=target.kind==='doc'?await getDoc(target):await getDocs(target);const key=target.kind==='doc'?JSON.stringify({exists:snap.exists(),data:snap.exists()?snap.data():null,revision:snap.revision||0,updatedAt:snap.updatedAt||null}):JSON.stringify({docs:(snap.docs||[]).map(d=>({id:d.id,data:d.data(),metadata:d.metadata||{}}))});if(key!==last){last=key;callback(snap);}}catch(e){errorCallback?.(e);}};
  poll();const timer=setInterval(poll,4000);return()=>{stopped=true;clearInterval(timer);};
}
export async function runTransaction(_db,fn){const pending=[];const tx={get:getDoc,update:(r,d)=>{const p=updateDoc(r,d);pending.push(p);return p;},set:(r,d)=>{const p=setDoc(r,d);pending.push(p);return p;}};const result=await fn(tx);await Promise.all(pending);return result;}

export async function apiGetGpsTrips(vehicleId,{range='recent'}={}){const params=new URLSearchParams({v:String(Date.now())});if(range==='older')params.set('range','older');const data=await api('/gps/'+encodeURIComponent(vehicleId)+'/trips?'+params.toString(),{headers:{'Cache-Control':'no-cache','Pragma':'no-cache'}});return {vehicleId:String(data.vehicleId||''),registration:String(data.registration||''),trips:data.trips||[],warehouseStops:data.warehouseStops||[]};}
export async function apiGetGpsTrip(vehicleId,tripId,{matched=false,range='recent'}={}){const params=new URLSearchParams({v:String(Date.now())});if(matched)params.set('matched','1');if(range==='older')params.set('range','older');const data=await api('/gps/'+encodeURIComponent(vehicleId)+'/trips/'+encodeURIComponent(tripId)+'?'+params.toString(),{headers:{'Cache-Control':'no-cache','Pragma':'no-cache'}});return matched?data:{vehicleId:String(data.vehicleId||''),trip:data.trip};}
export async function apiClearGpsTripHistory(vehicleId){return api('/gps/'+encodeURIComponent(vehicleId)+'/trips',{method:'DELETE'});}


export async function apiGetAdminPinStatus(){
  return api('/security/pin');
}
export async function apiSetAdminPin(pin){
  return api('/security/pin/setup',{method:'POST',body:{pin:String(pin||'')}});
}
export async function apiVerifyAdminPin(pin){
  return api('/security/pin/verify',{method:'POST',body:{pin:String(pin||'')}});
}

export async function apiGetGpsStats(vehicleId,{from='',to='',driverKey=''}={}){const params=new URLSearchParams();if(from)params.set('from',from);if(to)params.set('to',to);if(driverKey)params.set('driverKey',driverKey);const suffix=params.toString()?'?'+params.toString():'';return api('/gps/'+encodeURIComponent(vehicleId)+'/stats'+suffix);}
