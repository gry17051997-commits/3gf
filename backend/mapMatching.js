const CACHE_LIMIT=100,resultCache=new Map();
const asMillis=value=>{const time=value instanceof Date?value.getTime():Date.parse(value??'');return Number.isFinite(time)?time:null;};
const numeric=value=>value==null||value===''||!Number.isFinite(Number(value))?null:Number(value);
const distanceMeters=(a,b)=>{const rad=value=>value*Math.PI/180,dLat=rad(b.latitude-a.latitude),dLon=rad(b.longitude-a.longitude),h=Math.sin(dLat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(dLon/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};
const coordinatesOf=point=>({latitude:Number(point.latitude),longitude:Number(point.longitude),accuracy:numeric(point.accuracy),time:asMillis(point.observed_at??point.observedAt??point.updatedAt)});
const toRawSegments=points=>{const segments=[];let segment=[],previous=null;const flush=()=>{if(segment.length>1)segments.push(segment);segment=[];};for(const point of points){if(!previous){segment.push([point.latitude,point.longitude]);previous=point;continue;}const gap=point.time-previous.time;if(gap<=0||gap>900000){flush();segment.push([point.latitude,point.longitude]);previous=point;continue;}const speed=distanceMeters(previous,point)/(gap/1000)*3.6;if(speed>200){flush();previous=null;continue;}segment.push([point.latitude,point.longitude]);previous=point;}flush();return segments;};
const cacheResult=(key,value)=>{resultCache.set(key,value);if(resultCache.size>CACHE_LIMIT)resultCache.delete(resultCache.keys().next().value);};
const cacheKey=(vehicleId,tripId,points)=>{
 let hash=2166136261;
 for(const p of points){const value=[p.latitude.toFixed(6),p.longitude.toFixed(6),p.accuracy??'',p.time].join(',');
  for(let i=0;i<value.length;i++)hash=Math.imul(hash^value.charCodeAt(i),16777619);
 }
 return [vehicleId,tripId,points.length,points[points.length-1]?.time??'',(hash>>>0).toString(36)].join('|');
};
export async function matchGpsPoints(inputPoints,{vehicleId='',tripId='',osrmUrl=process.env.OSRM_URL||'https://router.project-osrm.org',fetchImpl=globalThis.fetch,timeoutMs=8000}={}){
 const sorted=(Array.isArray(inputPoints)?inputPoints:[]).map(coordinatesOf).filter(p=>Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&p.time!=null&&Math.abs(p.latitude)<=90&&Math.abs(p.longitude)<=180&&(p.accuracy==null||p.accuracy<=100)).sort((a,b)=>a.time-b.time);
 const points=[];let previous=null;for(const point of sorted){if(previous){const gap=point.time-previous.time,speed=gap>0?distanceMeters(previous,point)/(gap/1000)*3.6:Infinity;if(speed>200)continue;}points.push(point);previous=point;}
 const key=cacheKey(vehicleId,tripId,points);if(resultCache.has(key)){const cached=resultCache.get(key);return {...cached,matchedSegments:cached.matchedSegments.map(segment=>segment.map(point=>[...point]))};}
 const matchedSegments=[];if(points.length<2){const result={matchedSegments:toRawSegments(points),matched:false};cacheResult(key,result);return result;}
 let matchedAny=false,base=String(osrmUrl||'https://router.project-osrm.org');while(base.endsWith('/'))base=base.slice(0,-1);
 for(let start=0;start<points.length-1;start+=99){const chunk=points.slice(start,start+100);if(chunk.length<2)break;const coords=chunk.map(p=>p.longitude+','+p.latitude).join(';');const params=new URLSearchParams({geometries:'geojson',overview:'full',timestamps:chunk.map(p=>String(Math.floor(p.time/1000))).join(';'),radiuses:chunk.map(p=>String(Math.max(10,Math.min(50,Math.round(p.accuracy??25))))).join(';'),gaps:'split',tidy:'true'});
  try{const controller=new AbortController();let timer,response;try{response=await Promise.race([fetchImpl(base+'/match/v1/driving/'+coords+'?'+params.toString(),{signal:controller.signal}),new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('OSRM_TIMEOUT'));},timeoutMs);})]);}finally{if(timer)clearTimeout(timer);}if(!response?.ok)throw new Error('OSRM_HTTP_ERROR');const payload=await response.json(),matchings=Array.isArray(payload?.matchings)?payload.matchings:[];if(payload?.code!=='Ok'||!matchings.length||matchings.some(m=>Number(m.confidence)<0.3)||matchings.some(m=>!Array.isArray(m.geometry?.coordinates)))throw new Error('OSRM_LOW_CONFIDENCE');const before=matchedSegments.length;for(const match of matchings){const segment=match.geometry.coordinates.filter(pair=>Array.isArray(pair)&&Number.isFinite(Number(pair[0]))&&Number.isFinite(Number(pair[1]))).map(([lon,lat])=>[Number(lat),Number(lon)]);if(segment.length>1)matchedSegments.push(segment);}if(matchedSegments.length>before)matchedAny=true;else matchedSegments.push(...toRawSegments(chunk));}
  catch{matchedSegments.push(...toRawSegments(chunk));}
 }
 const result={matchedSegments,matched:matchedAny};cacheResult(key,result);return result;
}
export function clearMapMatchingCache(){resultCache.clear();}
