const CACHE_LIMIT = 100;
const resultCache = new Map();
const MAX_SPEED_KMH = 200;
const MAX_GAP_MS = 15 * 60 * 1000;

const asMillis = value => {
  const time = value instanceof Date ? value.getTime() : Date.parse(value ?? '');
  return Number.isFinite(time) ? time : null;
};
const numeric = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const distanceMeters = (a, b) => {
  const rad = value => value * Math.PI / 180;
  const dLat = rad(b.latitude - a.latitude), dLon = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
};
const cacheResult = (key, value) => {
  resultCache.set(key, value);
  if (resultCache.size > CACHE_LIMIT) resultCache.delete(resultCache.keys().next().value);
};
const cloneResult = value => ({...value, matchedSegments:value.matchedSegments.map(segment => segment.map(point => [...point]))});

function normalizePoints(inputPoints) {
  const sorted = (Array.isArray(inputPoints) ? inputPoints : [])
    .map(point => ({
      latitude:Number(point.latitude),
      longitude:Number(point.longitude),
      accuracy:numeric(point.accuracy),
      time:asMillis(point.observed_at ?? point.observedAt ?? point.updatedAt)
    }))
    .filter(point => Number.isFinite(point.latitude) && Number.isFinite(point.longitude)
      && Math.abs(point.latitude) <= 90 && Math.abs(point.longitude) <= 180
      && point.time != null && (point.accuracy == null || point.accuracy <= 50))
    .sort((a,b) => a.time-b.time);

  const clean = [];
  let previous = null, breakNext = false;
  for (const point of sorted) {
    if (previous) {
      const gap = point.time - previous.time;
      const speed = gap > 0 ? distanceMeters(previous, point) / (gap / 1000) * 3.6 : Infinity;
      if (gap <= 0 || speed > MAX_SPEED_KMH) {
        previous = null;
        breakNext = true;
        continue;
      }
    }
    if (breakNext) { point.breakBefore = true; breakNext = false; }
    clean.push(point);
    previous = point;
  }
  return clean;
}

function splitContinuousSegments(points) {
  const segments = [];
  let current = [];
  const flush = () => { if (current.length >= 2) segments.push(current); current = []; };
  for (const point of points) {
    const previous = current[current.length - 1];
    if (previous) {
      const gap = point.time - previous.time;
      const speed = gap > 0 ? distanceMeters(previous, point) / (gap / 1000) * 3.6 : Infinity;
      if (point.breakBefore || gap > MAX_GAP_MS || gap <= 0 || speed > MAX_SPEED_KMH) flush();
    }
    current.push(point);
  }
  flush();
  return segments;
}

const cacheKey = (vehicleId, tripId, points) =>
  [vehicleId, tripId, points.map(point => point.time + ':' + point.latitude.toFixed(6) + ',' + point.longitude.toFixed(6)).join(';')].join('|');

export async function matchGpsPoints(inputPoints, {
  vehicleId = '', tripId = '',
  osrmUrl = process.env.OSRM_URL || 'https://router.project-osrm.org',
  fetchImpl = globalThis.fetch, timeoutMs = 8000
} = {}) {
  const points = normalizePoints(inputPoints);
  const key = cacheKey(vehicleId, tripId, points);
  if (resultCache.has(key)) return cloneResult(resultCache.get(key));

  const matchedSegments = [];
  let base = String(osrmUrl || 'https://router.project-osrm.org');
  while (base.endsWith('/')) base = base.slice(0, -1);

  for (const continuous of splitContinuousSegments(points)) {
    for (let start = 0; start < continuous.length - 1; start += 99) {
      const chunk = continuous.slice(start, start + 100);
      if (chunk.length < 2) break;
      const coords = chunk.map(point => point.longitude + ',' + point.latitude).join(';');
      const params = new URLSearchParams({
        geometries:'geojson', overview:'full', tidy:'true',
        timestamps:chunk.map(point => String(Math.floor(point.time / 1000))).join(';'),
        radiuses:chunk.map(point => String(Math.max(10, Math.min(50, Math.round(point.accuracy ?? 25))))).join(';')
      });
      try {
        const controller = new AbortController();
        let timer, response;
        try {
          response = await Promise.race([
            fetchImpl(base + '/match/v1/driving/' + coords + '?' + params.toString(), {signal:controller.signal}),
            new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('OSRM_TIMEOUT')); }, timeoutMs); })
          ]);
        } finally { if (timer) clearTimeout(timer); }
        if (!response?.ok) continue;
        const payload = await response.json();
        if (payload?.code !== 'Ok' || !Array.isArray(payload.matchings)) continue;
        for (const matching of payload.matchings) {
          if (Number(matching.confidence) < 0.4 || !Array.isArray(matching.geometry?.coordinates)) continue;
          const segment = matching.geometry.coordinates
            .filter(pair => Array.isArray(pair) && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1]))
              && Math.abs(Number(pair[1])) <= 90 && Math.abs(Number(pair[0])) <= 180)
            .map(([lon,lat]) => [Number(lat), Number(lon)]);
          if (segment.length > 1) matchedSegments.push(segment);
        }
      } catch {
        // Keep unmatched portions separate. The client may show their raw GPS
        // samples as an explicitly uncorrected fallback, never as road-matched geometry.
      }
    }
  }

  const result = {matchedSegments, matched:matchedSegments.length > 0};
  cacheResult(key, result);
  return cloneResult(result);
}

export function clearMapMatchingCache() { resultCache.clear(); }
