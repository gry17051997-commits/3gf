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
