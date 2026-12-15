import {getWarehouseLocations} from './warehouseLocations.js';

const validCoordinate = point => {
  const latitude=Number(point?.latitude),longitude=Number(point?.longitude);
  return Number.isFinite(latitude)&&Number.isFinite(longitude)
    &&Math.abs(latitude)<=90&&Math.abs(longitude)<=180;
};

const pointTimestamp = point => {
  const raw=point?.observedAt??point?.observed_at??point?.receivedAt??point?.received_at;
  const value=typeof raw==='number'?(raw<1e12?raw*1000:raw):Date.parse(raw);
  return Number.isFinite(value)?value:null;
};

const distanceMeters = (a,b) => {
  const radians=value=>value*Math.PI/180;
  const dLat=radians(b[0]-a[0]),dLon=radians(b[1]-a[1]);
  const lat1=radians(a[0]),lat2=radians(b[0]);
  const h=Math.sin(dLat/2)**2+Math.cos(lat1)*Math.cos(lat2)*Math.sin(dLon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));
};

export const cleanTripMapPoints = points => (Array.isArray(points)?points:[])
  .filter(point=>validCoordinate(point)
    &&Number.isFinite(Date.parse(point?.observedAt||point?.observed_at))
    &&!(point?.accuracy!=null&&Number.isFinite(Number(point.accuracy))&&Number(point.accuracy)>100))
  .slice()
  .sort((a,b)=>Date.parse(a.observedAt||a.observed_at)-Date.parse(b.observedAt||b.observed_at));

export const buildRawTripMapSegments = points => {
  const clean=cleanTripMapPoints(points);
  const segments=[];
  let current=[],previous=null;
  for(const point of clean){
    const coordinate=[Number(point.latitude),Number(point.longitude)];
    const timestamp=pointTimestamp(point);
    if(previous){
      const elapsed=timestamp-previous.timestamp;
      const meters=distanceMeters(previous.coordinate,coordinate);
      const speed=elapsed>0?meters/(elapsed/1000)*3.6:Infinity;
      if(elapsed<=0||elapsed>120000||speed>200||meters>2500){
        if(current.length>1)segments.push(current);
        current=[];
      }
    }
    current.push(coordinate);
    previous={coordinate,timestamp};
  }
  if(current.length>1)segments.push(current);
  return segments;
};

export const cleanMatchedTripMapSegments = matchedSegments => (Array.isArray(matchedSegments)?matchedSegments:[])
  .map(segment=>(Array.isArray(segment)?segment:segment?.points||[])
    .filter(point=>Array.isArray(point)
      &&Number.isFinite(Number(point[0]))&&Number.isFinite(Number(point[1]))
      &&Math.abs(Number(point[0]))<=90&&Math.abs(Number(point[1]))<=180)
    .map(point=>[Number(point[0]),Number(point[1])]))
  .filter(segment=>segment.length>1);

export const prepareTripMapData = ({
  points,
  matchedSegments=[],
  assignedColor='#2d7cff',
  warehouseGeo={}
}={}) => {
  const rawSegments=buildRawTripMapSegments(points);
  const matched=cleanMatchedTripMapSegments(matchedSegments);
  const warehouses=getWarehouseLocations(warehouseGeo)
    .map(warehouse=>({
      name:warehouse.name,
      latitude:Number(warehouse.latitude),
      longitude:Number(warehouse.longitude)
    }))
    .filter(warehouse=>Number.isFinite(warehouse.latitude)&&Number.isFinite(warehouse.longitude));
  return {
    segments:matched.length?matched:rawSegments,
    rawSegments,
    matchedSegments:matched,
    warehouses,
    color:assignedColor
  };
};
