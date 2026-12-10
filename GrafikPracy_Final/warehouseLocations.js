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

export const DEFAULT_WAREHOUSE_GEO = Object.freeze({
  'PNT A': {latitude:50.9961422, longitude:16.9643789, radius:220},
  'PNT B': {latitude:50.9980866, longitude:16.9668673, radius:220},
  'PNT C': {latitude:50.9988285, longitude:16.9700280, radius:220},
  'GLP': {latitude:50.9960831, longitude:16.9458874, radius:220},
  'SP3': {latitude:51.0047273, longitude:16.8875672, radius:220},
  'UNICO': {latitude:51.0074463, longitude:16.8946666, radius:220},
  'ECE': {
    latitude:51.0169755, longitude:16.7504107, radius:220,
    additionalPoints:[{latitude:51.01866, longitude:16.74644, radius:220}]
  },
  'DC1': {latitude:51.0150493, longitude:16.7373467, radius:220},
  'DC2': {latitude:51.0143134, longitude:16.7397359, radius:220},
  'DC3': {latitude:51.0145933, longitude:16.7413817, radius:220}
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

export const getWarehouseLocations = warehouseGeo => {
  const overrides = Object.fromEntries(Object.entries(warehouseGeo || {})
    .map(([name, point]) => [String(name).trim().toUpperCase(), point]));
  const merged = {...DEFAULT_WAREHOUSE_GEO, ...overrides};
  // Keep the built-in secondary ECE geofence when an administrator overrides
  // only the primary ECE point through cloud calibration.
  for (const [name, point] of Object.entries(overrides)) {
    const defaults = DEFAULT_WAREHOUSE_GEO[name];
    if (defaults?.additionalPoints?.length && !Array.isArray(point?.additionalPoints)) {
      merged[name] = {...defaults, ...point, additionalPoints: defaults.additionalPoints};
    }
  }
  return Object.entries(merged)
    .filter(([name, point]) => validPoint(point) && WAREHOUSE_MAP_LINKS[name])
    .flatMap(([name, point]) => [point, ...(Array.isArray(point.additionalPoints) ? point.additionalPoints : [])]
      .filter(validPoint)
      .map((entry, index) => ({
        name,
        latitude: Number(entry.latitude),
        longitude: Number(entry.longitude),
        radius: Math.max(50, Math.min(1000, Number(entry.radius || point.radius) || 220)),
        mapUrl: WAREHOUSE_MAP_LINKS[name],
        pointIndex: index
      })));
};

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
