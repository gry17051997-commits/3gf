import {readTripTiming} from './historyEvidence.js';

const metrics=()=>({trips:0,distanceKm:0,timingCount:0,drivingMs:0,drivingMeters:0});
function accumulate(group,distance,evidence){
  group.trips++;
  group.distanceKm+=distance;
  if(!evidence)return;
  group.timingCount++;
  group.drivingMs+=evidence.recognizedDrivingMs;
  group.drivingMeters+=evidence.recognizedDrivingDistanceMeters;
}
function finish(group){
  group.distanceKm=Number(group.distanceKm.toFixed(2));
  group.averageSpeedKmh=group.drivingMs>0
    ? Number((group.drivingMeters*3600/group.drivingMs).toFixed(1)) : null;
  return group.timingCount ? group.drivingMs/1000 : null;
}

const DRIVER_NAMES = {P:'Paweł',M:'Mateusz',L:'Łukasz'};
const DRIVER_KEYS = ['P','M','L'];

const dateKey = value => {
  const parts = new Intl.DateTimeFormat('en-GB',{
    timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'
  }).formatToParts(new Date(value));
  const get = type => parts.find(part=>part.type===type)?.value || '';
  return get('year')+'-'+get('month')+'-'+get('day');
};
const shiftDate = (key,days) => {
  const [year,month,day]=key.split('-').map(Number);
  const date=new Date(Date.UTC(year,month-1,day+days));
  return date.toISOString().slice(0,10);
};

export function buildDriverStats(trips,period='week',driverFilter='') {
  const today=dateKey(Date.now());
  let from='';
  if(period==='day')from=today;
  else if(period==='week'){
    const weekday=new Date(today+'T00:00:00Z').getUTCDay();
    from=shiftDate(today,-(weekday===0?6:weekday-1));
  }else if(period==='month')from=today.slice(0,7)+'-01';
  else if(period==='year')from=today.slice(0,4)+'-01-01';

  const filtered=(Array.isArray(trips)?trips:[]).filter(trip=>{
    const key=String(trip?.driverKey||'').toUpperCase();
    if(driverFilter&&key!==driverFilter)return false;
    const started=trip?.startedAt;
    if(!started||!Number.isFinite(Date.parse(started)))return false;
    const day=dateKey(started);
    return (!from||day>=from)&&day<=today;
  });
  const drivers=Object.fromEntries(DRIVER_KEYS.map(key=>[key,{
    driverKey:key,driverName:DRIVER_NAMES[key],...metrics()
  }]));
  const routes={};
  for(const trip of filtered){
    const key=String(trip.driverKey||'').toUpperCase();
    const driver=drivers[key];
    if(!driver)continue;
    const distance=Math.max(0,Number(trip.distanceKm)||0);
    const {evidence}=readTripTiming(trip);
    accumulate(driver,distance,evidence);
    const routeName=(trip.startWarehouse||'Poza magazynem')+' → '+(trip.endWarehouse||'Poza magazynem');
    routes[key]??={};
    routes[key][routeName]??={route:routeName,...metrics()};
    accumulate(routes[key][routeName],distance,evidence);
  }
  for(const key of DRIVER_KEYS){
    const driver=drivers[key];
    driver.drivingSeconds=finish(driver);
    for(const route of Object.values(routes[key]||{})){
      const seconds=finish(route);
      route.averageDurationSeconds=seconds===null?null:seconds/route.timingCount;
    }
  }
  return {
    from:from||null,to:today,driverKey:driverFilter||null,
    drivers:DRIVER_KEYS.map(key=>drivers[key]),
    routes:Object.fromEntries(DRIVER_KEYS.map(key=>[key,Object.values(routes[key]||{})])),
    totalTrips:filtered.length,retentionDays:400
  };
}
