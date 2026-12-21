export function normalizeGpsCoordinates(latitude,longitude){
  const validInput=value=>typeof value==='number'
    ||(typeof value==='string'&&value.trim()!=='');
  if(!validInput(latitude)||!validInput(longitude))
    return {valid:false,reason:'INVALID_COORDINATES'};
  const lat=Number(latitude),lon=Number(longitude);
  if(!Number.isFinite(lat)||!Number.isFinite(lon)||lat < -90||lat > 90||lon < -180||lon > 180)
    return {valid:false,reason:'INVALID_COORDINATES'};
  return {valid:true,latitude:lat,longitude:lon};
}

const finiteNumber=value=>{
  if(typeof value!=='number'&&(typeof value!=='string'||value.trim()===''))return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
};

export function normalizeGpsTelemetry(payload={},fallbackNow=Date.now()){
  const source=payload&&typeof payload==='object'?payload:{};
  const observedValue=finiteNumber(source.observedAt);
  const observedAt=observedValue!==null&&Math.abs(observedValue)<=8.64e15
    ?new Date(observedValue)
    :new Date(fallbackNow);
  const optional=value=>finiteNumber(value);
  const accuracyValue=optional(source.accuracy);
  const speedValue=optional(source.speed);
  const headingValue=optional(source.heading);
  return {
    observedAt,
    accuracy:accuracyValue!==null&&accuracyValue>=0?accuracyValue:null,
    altitude:optional(source.altitude),
    speed:speedValue!==null&&speedValue>=0?speedValue:null,
    heading:headingValue!==null&&headingValue>=0&&headingValue<=360?headingValue:null
  };
}
