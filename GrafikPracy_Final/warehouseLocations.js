export const WAREHOUSE_MAP_LINKS = {
  'PNT A': 'https://maps.app.goo.gl/7AE6U1L3m8qJDAiWA',
  'PNT B': 'https://maps.app.goo.gl/BujmARk8d8aSEScg6',
  'PNT C': 'https://maps.app.goo.gl/tT2todf4xTTQSNgP7',
  'GLP B': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'GLP C': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'SP3': 'https://www.google.com/maps/search/?api=1&query=51.00444%2C16.89073',
  'UNICO': 'https://maps.app.goo.gl/XSyTPLQNozBMBfUT8',
  'ECE': 'https://maps.app.goo.gl/Y2pDxfZDbvM1zcEH6',
  'DC1': 'https://maps.app.goo.gl/pAXyE2rPKpEHTsGv8',
  'DC2': 'https://maps.app.goo.gl/mXc6ChK6jYTf2dSp6',
  'DC3': 'https://maps.app.goo.gl/73Kjvd4k5emc1Edi8'
};

const PNT_A_BOUNDARY = [
  {latitude:51.00092244425366, longitude:16.96295530339478},
  {latitude:50.99433061680912, longitude:16.96309661708455},
  {latitude:50.99439546401481, longitude:16.96667459602905},
  {latitude:51.00111501981846, longitude:16.96655708477643},
  {latitude:51.00127872861038, longitude:16.96595305530273},
  {latitude:51.00124940575977, longitude:16.96316764599988}
];

const PNT_B_BOUNDARY = [
  {latitude:50.99454632403404, longitude:16.96980001207488},
  {latitude:51.00022804143826, longitude:16.96966772002403},
  {latitude:51.00106622554704, longitude:16.96661807181572},
  {latitude:50.99437504042949, longitude:16.96672789304345}
];

const PNT_C_BOUNDARY = [
  {latitude:50.99468747575032, longitude:16.96993051105804},
  {latitude:50.99484673508343, longitude:16.97313147744563},
  {latitude:50.99946617383709, longitude:16.9734456909899},
  {latitude:51.00023548608601, longitude:16.96970431417822}
];

const GLP_B_BOUNDARY = [
  {latitude:50.99330197270262, longitude:16.94590548323635},
  {latitude:50.99265292438504, longitude:16.94943147707769},
  {latitude:50.99469192939995, longitude:16.94951127924952},
  {latitude:50.99616782142076, longitude:16.94899337528447},
  {latitude:50.99639564115787, longitude:16.94742529791558}
];

const GLP_C_BOUNDARY = [
  {latitude:50.99408090053486, longitude:16.94173246079787},
  {latitude:50.99331492661603, longitude:16.94584748505615},
  {latitude:50.99650737300374, longitude:16.94738440645242},
  {latitude:50.9976110790068, longitude:16.94809851803821},
  {latitude:50.99824744900857, longitude:16.94498264039259}
];

const SP3_BOUNDARY = [
  {latitude:51.00325643042164, longitude:16.88789349934925},
  {latitude:51.00284635440038, longitude:16.89188780075597},
  {latitude:51.00591016880645, longitude:16.89330390529187},
  {latitude:51.00621566582071, longitude:16.89226416662179},
  {latitude:51.00397926336303, longitude:16.88827906351844}
];

const UNICO_BOUNDARY = [
  {latitude:51.00638293794492, longitude:16.89219594820094},
  {latitude:51.00835784022443, longitude:16.89548940141566},
  {latitude:51.00972795599791, longitude:16.89232027249306},
  {latitude:51.0061325266343, longitude:16.88651234327492}
];

const ECE_BOUNDARY = [
  {latitude:51.01565877131112, longitude:16.75167043168619},
  {latitude:51.01707773220922, longitude:16.75281708909787},
  {latitude:51.01803594218468, longitude:16.75044997640288},
  {latitude:51.01978157706989, longitude:16.74530540418575},
  {latitude:51.01707644412245, longitude:16.74396866725201}
];

const DC1_BOUNDARY = [
  {latitude:51.01761216633263, longitude:16.73972676106436},
  {latitude:51.01821347444675, longitude:16.73585110542152},
  {latitude:51.01122358732897, longitude:16.73512459900827},
  {latitude:51.01094047759263, longitude:16.73862530919151}
];

const DC2_BOUNDARY = [
  {latitude:51.01725950488888, longitude:16.74152178865259},
  {latitude:51.01762792213405, longitude:16.73979028623786},
  {latitude:51.01601317709451, longitude:16.73942936183339},
  {latitude:51.01103214216718, longitude:16.73869341135442},
  {latitude:51.01183482585515, longitude:16.74070293742295}
];

const DC3_BOUNDARY = [
  {latitude:51.01727694742373, longitude:16.7416064969832},
  {latitude:51.01193582806895, longitude:16.74077712601577},
  {latitude:51.01349273421189, longitude:16.74564108108245},
  {latitude:51.01641622505928, longitude:16.74619314432783}
];

const polygonCenter = boundary => ({
  latitude: boundary.reduce((sum,p)=>sum+p.latitude,0)/boundary.length,
  longitude: boundary.reduce((sum,p)=>sum+p.longitude,0)/boundary.length
});

export const DEFAULT_WAREHOUSE_GEO = Object.freeze({
  'PNT A': {...polygonCenter(PNT_A_BOUNDARY), radius:125, boundary:PNT_A_BOUNDARY},
  'PNT B': {...polygonCenter(PNT_B_BOUNDARY), radius:105, boundary:PNT_B_BOUNDARY},
  'PNT C': {...polygonCenter(PNT_C_BOUNDARY), radius:110, boundary:PNT_C_BOUNDARY},
  'GLP B': {...polygonCenter(GLP_B_BOUNDARY), radius:240, boundary:GLP_B_BOUNDARY},
  'GLP C': {...polygonCenter(GLP_C_BOUNDARY), radius:345, boundary:GLP_C_BOUNDARY},
  'SP3': {...polygonCenter(SP3_BOUNDARY), radius:260, boundary:SP3_BOUNDARY},
  'UNICO': {...polygonCenter(UNICO_BOUNDARY), radius:260, boundary:UNICO_BOUNDARY},
  'ECE': {...polygonCenter(ECE_BOUNDARY), radius:310, boundary:ECE_BOUNDARY},
  'DC1': {...polygonCenter(DC1_BOUNDARY), radius:85, boundary:DC1_BOUNDARY},
  'DC2': {...polygonCenter(DC2_BOUNDARY), radius:54, boundary:DC2_BOUNDARY},
  'DC3': {...polygonCenter(DC3_BOUNDARY), radius:54, boundary:DC3_BOUNDARY}
});

const validPoint = point => {
  const latitude = Number(point?.latitude), longitude = Number(point?.longitude);
  return Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180;
};

export const warehouseDistanceMeters = (a, b) => {
  if (!validPoint(a) || !validPoint(b)) return Infinity;
  const radians = value => value * Math.PI / 180;
  const dLat = radians(Number(b.latitude) - Number(a.latitude));
  const dLon = radians(Number(b.longitude) - Number(a.longitude));
  const lat1 = radians(Number(a.latitude)), lat2 = radians(Number(b.latitude));
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
};

export const isPointInsideWarehouseBoundary = (point, boundary) => {
  if (!validPoint(point) || !Array.isArray(boundary) || boundary.length < 3) return false;
  const x = Number(point.longitude), y = Number(point.latitude);
  let inside = false;
  for (let i=0,j=boundary.length-1;i<boundary.length;j=i++) {
    const xi=Number(boundary[i].longitude), yi=Number(boundary[i].latitude);
    const xj=Number(boundary[j].longitude), yj=Number(boundary[j].latitude);
    const intersects=((yi>y)!==(yj>y)) &&
      (x < ((xj-xi)*(y-yi))/((yj-yi)||Number.EPSILON)+xi);
    if (intersects) inside=!inside;
  }
  return inside;
};

export const getWarehouseLocations = warehouseGeo => {
  const overrides = Object.fromEntries(Object.entries(warehouseGeo || {})
    .map(([name, point]) => [String(name).trim().toUpperCase(), point]));
  const merged = {...DEFAULT_WAREHOUSE_GEO};
  for (const [name, point] of Object.entries(overrides)) {
    const defaults = DEFAULT_WAREHOUSE_GEO[name];
    merged[name] = {...(defaults || {}), ...(point || {})};
    const coordinatesChanged = defaults && validPoint(point)
      && (Number(point.latitude) !== Number(defaults.latitude)
        || Number(point.longitude) !== Number(defaults.longitude));
    if (Array.isArray(point?.boundary) && point.boundary.length >= 3) {
      merged[name].boundary = point.boundary;
    } else if (coordinatesChanged) {
      // Manual coordinate calibration moves the geofence center. Do not keep
      // the old KML polygon at a different location; use the configured radius.
      merged[name].boundary = null;
    } else if (defaults?.boundary?.length) {
      merged[name].boundary = defaults.boundary;
    }
    if (defaults?.additionalPoints?.length && !Array.isArray(point?.additionalPoints)) merged[name].additionalPoints=defaults.additionalPoints;
  }
  const valid = Object.entries(merged)
    .filter(([name, point]) => validPoint(point) && WAREHOUSE_MAP_LINKS[name])
    .flatMap(([name, point]) => [point, ...(Array.isArray(point.additionalPoints) ? point.additionalPoints : [])]
      .filter(validPoint)
      .map((entry,index) => ({
        name,
        latitude:Number(entry.latitude),
        longitude:Number(entry.longitude),
        radius:Math.max(50,Math.min(1000,Number(entry.radius || point.radius) || 220)),
        boundary:Array.isArray(entry.boundary) ? entry.boundary : (index===0 && Array.isArray(point.boundary) ? point.boundary : null),
        mapUrl:WAREHOUSE_MAP_LINKS[name],
        pointIndex:index
      })));
  return valid.map(location => {
    if (location.boundary?.length >= 3) return location;
    const nearest = Math.min(...valid.filter(other=>other.name!==location.name).map(other=>warehouseDistanceMeters(location,other)));
    const nonOverlappingLimit = Number.isFinite(nearest) ? Math.max(1,nearest*0.46) : 1000;
    return {...location,radius:Math.min(location.radius,nonOverlappingLimit)};
  });
};

export const findNearestWarehouse = (point, warehouseGeo) => {
  if (!validPoint(point)) return null;
  const matches = getWarehouseLocations(warehouseGeo)
    .map(warehouse => ({
      ...warehouse,
      insideBoundary: isPointInsideWarehouseBoundary(point,warehouse.boundary),
      distance: warehouseDistanceMeters(point,warehouse)
    }))
    .filter(warehouse => warehouse.insideBoundary || (!warehouse.boundary && warehouse.distance <= warehouse.radius))
    .sort((a,b) => Number(b.insideBoundary)-Number(a.insideBoundary) || a.distance-b.distance);
  return matches[0] || null;
};

// Missing coordinates are unknown, even when Number(null) would yield zero.
const hasRouteCoordinates = point =>
  [point?.latitude, point?.longitude].every(value =>
    typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')
  ) && validPoint(point);

export const getTripWarehouseRoute = (trip, warehouseGeo) => {
  const points = Array.isArray(trip?.points) ? trip.points : [];
  const start = trip?.start ?? points[0];
  const end = trip?.end ?? (points.length > 1 ? points[points.length - 1] : undefined);
  const knownStart = hasRouteCoordinates(start);
  const knownEnd = hasRouteCoordinates(end);
  const origin = knownStart ? findNearestWarehouse(start, warehouseGeo) : null;
  const destination = knownEnd ? findNearestWarehouse(end, warehouseGeo) : null;
  const label = knownStart && knownEnd
    ? (origin?.name ?? 'spoza magazynu') + ' → ' + (destination?.name ?? 'poza magazynem')
    : null;
  return {origin, destination, label};
};
