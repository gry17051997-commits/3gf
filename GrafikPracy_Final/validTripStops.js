export function validTripStops(stops){
  if(!Array.isArray(stops))return [];
  return stops.filter(s=>{
    if(!s || !Number.isFinite(s.latitude) || !Number.isFinite(s.longitude) ||
       Math.abs(s.latitude)>90 || Math.abs(s.longitude)>180 ||
       (s.latitude===0 && s.longitude===0) ||
       !Number.isFinite(s.accuracy) || s.accuracy<=0 || s.accuracy>100 ||
       !Number.isSafeInteger(s.durationSeconds) || s.durationSeconds<=600 ||
       typeof s.startedAt!=='string' || typeof s.endedAt!=='string')return false;
    return Math.floor((Date.parse(s.endedAt)-Date.parse(s.startedAt))/1000)===s.durationSeconds;
  });
}
