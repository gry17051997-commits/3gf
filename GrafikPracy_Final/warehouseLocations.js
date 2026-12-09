export const WAREHOUSE_MAP_LINKS = {
  'PNT A': 'https://maps.app.goo.gl/7AE6U1L3m8qJDAiWA',
  'PNT B': 'https://maps.app.goo.gl/BujmARk8d8aSEScg6',
  'PNT C': 'https://maps.app.goo.gl/tT2todf4xTTQSNgP7',
  'GLP': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'GLP B': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'GLP C': 'https://maps.app.goo.gl/AexPaxuQP9KZgzGL8',
  'SP3': 'https://maps.app.goo.gl/YfLUD18CzjSBtJZbA',
  'UNICO': 'https://maps.app.goo.gl/XSyTPLQNozBMBfUT8',
  'ECE': 'https://maps.app.goo.gl/Y2pDxfZDbvM1zcEH6',
  'DC1': 'https://maps.app.goo.gl/pAXyE2rPKpEHTsGv8',
  'DC2': 'https://maps.app.goo.gl/mXc6ChK6jYTf2dSp6',
  'DC3': 'https://maps.app.goo.gl/73Kjvd4k5emc1Edi8'
};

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

export const getWarehouseLocations = warehouseGeo => Object.entries(warehouseGeo || {})
  .filter(([name, point]) => validPoint(point) && WAREHOUSE_MAP_LINKS[String(name).toUpperCase()])
  .map(([name, point]) => ({
    name: String(name).toUpperCase(),
    latitude: Number(point.latitude),
    longitude: Number(point.longitude),
    radius: Math.max(50, Math.min(1000, Number(point.radius) || 220)),
    mapUrl: WAREHOUSE_MAP_LINKS[String(name).toUpperCase()]
  }));

export const findNearestWarehouse = (point, warehouseGeo) => {
  if (!validPoint(point)) return null;
  const matches = getWarehouseLocations(warehouseGeo)
    .map(warehouse => ({...warehouse, distance: warehouseDistanceMeters(point, warehouse)}))
    .filter(warehouse => warehouse.distance <= warehouse.radius)
    .sort((a, b) => a.distance - b.distance);
  return matches[0] || null;
};

export const getTripWarehouseRoute = (trip, warehouseGeo) => {
  const points = Array.isArray(trip?.points) ? trip.points : [];
  const origin = findNearestWarehouse(trip?.start || points[0], warehouseGeo);
  const destination = findNearestWarehouse(trip?.end || points[points.length - 1], warehouseGeo);
  return {origin, destination, label: origin && destination ? origin.name + ' → ' + destination.name : origin ? origin.name + ' → poza magazynem' : destination ? 'spoza magazynu → ' + destination.name : null};
};
