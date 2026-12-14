export const WAREHOUSE_MAP_LINKS = {
  'PNT A': 'https://maps.app.goo.gl/7AE6U1L3m8qJDAiWA',
  'PNT B': 'https://maps.app.goo.gl/BujmARk8d8aSEScg6',
  'PNT C': 'https://maps.app.goo.gl/tT2todf4xTTQSNgP7',
  'GLP B': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'GLP C': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'SP3': 'https://maps.app.goo.gl/YfLUD18CzjSBtJZbA',
  'UNICO': 'https://maps.app.goo.gl/XSyTPLQNozBMBfUT8',
  'ECE': 'https://maps.app.goo.gl/Y2pDxfZDbvM1zcEH6',
  'DC1': 'https://maps.app.goo.gl/pAXyE2rPKpEHTsGv8',
  'DC2': 'https://maps.app.goo.gl/mXc6ChK6jYTf2dSp6',
  'DC3': 'https://maps.app.goo.gl/73Kjvd4k5emc1Edi8'
};

const GLP_C_BOUNDARY = [
  {latitude:50.99408090053486, longitude:16.94173246079787},
  {latitude:50.99331492661603, longitude:16.94584748505615},
  {latitude:50.99650737300374, longitude:16.94738440645242},
  {latitude:50.9976110790068, longitude:16.94809851803821},
  {latitude:50.99824744900857, longitude:16.94498264039259}
];

const GLP_B_BOUNDARY = [
  {latitude:50.99330197270262, longitude:16.94590548323635},
  {latitude:50.99265292438504, longitude:16.94943147707769},
  {latitude:50.99469192939995, longitude:16.94951127924952},
  {latitude:50.99616782142076, longitude:16.94899337528447},
  {latitude:50.99639564115787, longitude:16.94742529791558}
];

const polygonCenter = boundary => ({
  latitude: boundary.reduce((sum,p)=>sum+p.latitude,0)/boundary.length,
  longitude: boundary.reduce((sum,p)=>sum+p.longitude,0)/boundary.length
});

const polygonRadius = (center,boundary) => Math.max(
  ...boundary.map(point=>warehouseDistanceMeters(center,point))
);

export const DEFAULT_WAREHOUSE_GEO = Object.freeze({
  'PNT A': {latitude:50.9961422, longitude:16.9643789, radius:125},
  'PNT B': {latitude:50.9980866, longitude:16.9668673, radius:105},
  'PNT C': {latitude:50.9988285, longitude:16.9700280, radius:110},
  'GLP B': {...polygonCenter(GLP_B_BOUNDARY), radius:polygonRadius(polygonCenter(GLP_B_BOUNDARY),GLP_B_BOUNDARY), boundary:GLP_B_BOUNDARY},
  'GLP C': {...polygonCenter(GLP_C_BOUNDARY), radius:polygonRadius(polygonCenter(GLP_C_BOUNDARY),GLP_C_BOUNDARY), boundary:GLP_C_BOUNDARY},
  'SP3': {latitude:51.0047273, longitude:16.8875672, radius:260},
  'UNICO': {latitude:51.0074463, longitude:16.8946666, radius:260},
  'ECE': {latitude:51.0169755, longitude:16.7504107, radius:310},
  'DC1': {latitude:51.0150493, longitude:16.7373467, radius:85},
  'DC2': {latitude:51.0143134, longitude:16.7397359, radius:54},
  'DC3': {latitude:51.0145933, longitude:16.7413817, radius:54}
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
    if (defaults?.boundary?.length && !Array.isArray(point?.boundary)) merged[name].boundary=defaults.boundary;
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

export const getTripWarehouseRoute = (trip, warehouseGeo) => {
  const points = Array.isArray(trip?.points) ? trip.points : [];
  const origin = findNearestWarehouse(trip?.start || points[0], warehouseGeo);
  const destination = findNearestWarehouse(trip?.end || points[points.length - 1], warehouseGeo);
  return {origin, destination, label: origin && destination ? origin.name + ' → ' + destination.name : origin ? origin.name + ' → poza magazynem' : destination ? 'spoza magazynu → ' + destination.name : null};
};
