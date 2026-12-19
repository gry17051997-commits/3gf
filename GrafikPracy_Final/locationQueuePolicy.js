export const MAX_PENDING_GPS_POINTS = 5000;
export const MAX_PENDING_GPS_SEGMENTS = 10000;

export function buildGpsPointId(payload={}) {
  return String(payload.pointId||('gps-'+Number(payload.observedAt)+'-'+Number(payload.latitude).toFixed(6)+'-'+Number(payload.longitude).toFixed(6)));
}

export function normalizePendingGpsQueue(parsed) {
  if (!Array.isArray(parsed)) throw new Error('GPS_QUEUE_INVALID_STORAGE');
  return parsed.map((item,index) => {
    const rawObservedAt=item?.payload?.observedAt;
    const observedAt=Number(rawObservedAt);
    if (!item || typeof item !== 'object' || !item.payload || typeof item.payload !== 'object' ||
        rawObservedAt===null || rawObservedAt===undefined || rawObservedAt==='' ||
        typeof rawObservedAt==='boolean' || !Number.isFinite(observedAt) || observedAt<=0) {
      throw new Error('GPS_QUEUE_INVALID_ENTRY_' + index);
    }
    const rawLatitude=item.payload.latitude;
    const rawLongitude=item.payload.longitude;
    const latitude=Number(rawLatitude);
    const longitude=Number(rawLongitude);
    if(rawLatitude===null||rawLatitude===undefined||
       (typeof rawLatitude==='string'&&rawLatitude.trim()==='')||typeof rawLatitude==='boolean'||
       rawLongitude===null||rawLongitude===undefined||
       (typeof rawLongitude==='string'&&rawLongitude.trim()==='')||typeof rawLongitude==='boolean'||
       !Number.isFinite(latitude)||latitude < -90||latitude > 90||
       !Number.isFinite(longitude)||longitude < -180||longitude > 180) {
      throw new Error('GPS_QUEUE_INVALID_COORDINATES_' + index);
    }
    const queuedAtValue = Number(item.queuedAt);
    const attemptsValue = Number(item.attempts);
    const nextAttemptValue = Number(item.nextAttemptAt);
    return {
      ...item,
      queuedAt: Number.isFinite(queuedAtValue) && queuedAtValue > 0 ? queuedAtValue : observedAt,
      attempts: Number.isFinite(attemptsValue) && attemptsValue >= 0 ? Math.floor(attemptsValue) : 0,
      nextAttemptAt: Number.isFinite(nextAttemptValue) && nextAttemptValue >= 0 ? nextAttemptValue : 0,
      payload: {...item.payload,observedAt,latitude,longitude,pointId:buildGpsPointId({...item.payload,latitude,longitude})}
    };
  });
}

export function normalizePendingGpsQueueSegments(segments,maxItems=MAX_PENDING_GPS_POINTS) {
  if(!Array.isArray(segments))throw new Error('GPS_QUEUE_SEGMENTS_INVALID');
  const ids=new Set();
  const pointIds=new Set();
  return segments.map((segment,index)=>{
    if(!segment||typeof segment.id!=='string'||!segment.id||ids.has(segment.id)||!Array.isArray(segment.items)){
      throw new Error('GPS_QUEUE_SEGMENT_INVALID_'+index);
    }
    ids.add(segment.id);
    const items=normalizePendingGpsQueue(segment.items);
    if(items.length>maxItems)throw new Error('GPS_QUEUE_SEGMENT_OVER_LIMIT_'+index);
    for(const item of items){
      const identity=JSON.stringify([String(item.vehicleId),item.payload.pointId]);
      if(pointIds.has(identity))throw new Error('GPS_QUEUE_DUPLICATE_POINT_'+index);
      pointIds.add(identity);
    }
    return {id:segment.id,items};
  }).filter(segment=>segment.items.length>0);
}

export function appendPendingGpsQueueSegment(segments,item,maxItems=MAX_PENDING_GPS_POINTS) {
  const current=normalizePendingGpsQueueSegments(segments,maxItems);
  const normalized=normalizePendingGpsQueue([item])[0];
  const duplicate=current.some(segment=>segment.items.some(existing=>
    String(existing.vehicleId)===String(normalized.vehicleId)&&
    existing.payload.pointId===normalized.payload.pointId
  ));
  if(duplicate)return {segments:current,accepted:false,duplicate:true,createdSegment:false};
  const last=current[current.length-1];
  const compare=(a,b)=>Number(a.payload.observedAt)-Number(b.payload.observedAt)||Number(a.queuedAt||0)-Number(b.queuedAt||0);
  if(!last||compare(normalized,last.items[last.items.length-1])>=0){
    if(last&&last.items.length<maxItems){
      return {
        segments:[...current.slice(0,-1),{...last,items:[...last.items,normalized]}],
        accepted:true,duplicate:false,createdSegment:false
      };
    }
    if(current.length>=MAX_PENDING_GPS_SEGMENTS){
      return {segments:current,accepted:false,duplicate:false,createdSegment:false,segmentLimitReached:true};
    }
    const nextNumber=current.reduce((max,segment)=>{
      const match=/^(\d+)$/.exec(segment.id);
      return match?Math.max(max,Number(match[1])):max;
    },0)+1;
    return {
      segments:[...current,{id:String(nextNumber).padStart(8,'0'),items:[normalized]}],
      accepted:true,duplicate:false,createdSegment:true
    };
  }
  const ordered=current.flatMap(segment=>segment.items).concat(normalized).sort(compare);
  if(ordered.length>MAX_PENDING_GPS_SEGMENTS*maxItems){
    return {segments:current,accepted:false,duplicate:false,createdSegment:false,segmentLimitReached:true};
  }
  const next=[];
  for(let offset=0,index=0;offset<ordered.length;offset+=maxItems,index++){
    const existing=current[index];
    const id=existing?.id||String(current.reduce((max,segment)=>{
      const match=/^(\d+)$/.exec(segment.id);
      return match?Math.max(max,Number(match[1])):max;
    },0)+(index-current.length+1)).padStart(8,'0');
    next.push({id,items:ordered.slice(offset,offset+maxItems)});
  }
  return {segments:next,accepted:true,duplicate:false,createdSegment:next.length>current.length};
}

export function removePendingGpsQueueSegmentItem(segments,vehicleId,pointId,maxItems=MAX_PENDING_GPS_POINTS) {
  const current=normalizePendingGpsQueueSegments(segments,maxItems);
  let removed=false;
  const next=[];
  for(const segment of current){
    const items=segment.items.filter(item=>{
      if(!removed&&String(item.vehicleId)===String(vehicleId)&&item.payload.pointId===pointId){
        removed=true;
        return false;
      }
      return true;
    });
    if(items.length)next.push({...segment,items});
  }
  return {segments:next,removed};
}

export function updatePendingGpsQueueSegmentItem(segments,vehicleId,pointId,patch,maxItems=MAX_PENDING_GPS_POINTS) {
  const current=normalizePendingGpsQueueSegments(segments,maxItems);
  let updated=false;
  const next=current.map(segment=>({
    ...segment,
    items:segment.items.map(item=>{
      if(!updated&&String(item.vehicleId)===String(vehicleId)&&item.payload.pointId===pointId){
        updated=true;
        return {...item,...patch};
      }
      return item;
    })
  }));
  return {segments:next,updated};
}

export function getGpsQueueRetryDelay(attempts,baseMs=15000,maxMs=30*60*1000) {
  return Math.min(baseMs*(2**Math.min(Number(attempts)-1,7)),maxMs);
}

export function isGpsQueueItemExpired(item,now,maxAgeMs) {
  return now-Number(item.queuedAt||item.payload.observedAt)>maxAgeMs;
}
