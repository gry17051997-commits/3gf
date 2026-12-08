const MAX_TRACE_POINTS = 100;
const MAX_POINT_GAP_MS = 2 * 60 * 1000;
const MAX_JUMP_METERS = 2000;
const MAX_SPEED_METERS_PER_SECOND = 55;
const CACHE_TTL_MS = 10 * 60 * 1000;
const matchCache = new Map();

const toMillis = value => {
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
};
const radians = value => value * Math.PI / 180;

function distanceMeters(a, b) {
  const lat1 = Number(a.latitude), lon1 = Number(a.longitude);
  const lat2 = Number(b.latitude), lon2 = Number(b.longitude);
  const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function splitTrace(points) {
  const valid = (Array.isArray(points) ? points : []).filter(point => {
    const lat = Number(point?.latitude), lon = Number(point?.longitude);
    const time = toMillis(point?.observedAt);
    const accuracy = point?.accuracy == null ? null : Number(point.accuracy);
    return Number.isFinite(lat) && lat >= -90 && lat <= 90
      && Number.isFinite(lon) && lon >= -180 && lon <= 180
      && time != null && (accuracy == null || (Number.isFinite(accuracy) && accuracy <= 50));
  }).slice().sort((a, b) => toMillis(a.observedAt) - toMillis(b.observedAt));

  const groups = [];
  let current = [];
  const flush = () => {
    if (current.length >= 2) groups.push(current);
    current = [];
  };
  for (const point of valid) {
    const previous = current[current.length - 1];
    if (previous) {
      const dt = toMillis(point.observedAt) - toMillis(previous.observedAt);
      const distance = distanceMeters(previous, point);
      if (dt <= 0 || dt > MAX_POINT_GAP_MS || distance > MAX_JUMP_METERS
        || distance / (dt / 1000) > MAX_SPEED_METERS_PER_SECOND) flush();
    }
    current.push(point);
  }
  flush();
  return groups;
}

function cacheKey(points) {
  return points.map(point => [
    point.id, point.latitude, point.longitude, point.accuracy, point.observedAt
  ].join(':')).join('|');
}

async function matchChunk(points, fetchImpl, baseUrl) {
  const coordinates = points.map(point => Number(point.longitude) + ',' + Number(point.latitude)).join(';');
  const timestamps = points.map(point => Math.floor(toMillis(point.observedAt) / 1000)).join(';');
  const radiuses = points.map(point => {
    const accuracy = Number(point.accuracy);
    return Math.max(5, Math.min(50, Number.isFinite(accuracy) && accuracy > 0 ? accuracy : 20));
  }).join(';');
  const query = new URLSearchParams({
    overview: 'full',
    geometries: 'geojson',
    gaps: 'split',
    tidy: 'true',
    timestamps,
    radiuses
  });
  const url = baseUrl + '/match/v1/driving/' + coordinates + '?' + query.toString();
  const response = await fetchImpl(url, {
    headers: {Accept: 'application/json'},
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error('OSRM HTTP ' + response.status);
  const payload = await response.json();
  if (payload?.code !== 'Ok' || !Array.isArray(payload.matchings)) return [];
  return payload.matchings.map(matching => {
    const coordinates = matching?.geometry?.coordinates;
    if (!Array.isArray(coordinates)) return [];
    return coordinates
      .filter(pair => Array.isArray(pair) && Number.isFinite(Number(pair[0])) && Number.isFinite(Number(pair[1])))
      .map(([longitude, latitude]) => [Number(latitude), Number(longitude)]);
  }).filter(segment => segment.length >= 2);
}

/**
 * Match retained GPS points to the road network using the free public OSRM
 * demo endpoint. When matching is unavailable, callers should display raw GPS.
 * Results are cached in memory to avoid repeating the same external request.
 */
export async function matchTripPoints(points, options = {}) {
  const groups = splitTrace(points);
  if (!groups.length) return [];
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') return [];
  const baseUrl = String(options.baseUrl || process.env.OSRM_MATCH_URL || 'https://router.project-osrm.org').replace(/\/$/, '');
  const key = cacheKey(groups.flat());
  const cached = matchCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.segments.map(segment => segment.map(point => [...point]));
  if (cached) matchCache.delete(key);

  const segments = [];
  try {
    for (const group of groups) {
      for (let start = 0; start < group.length - 1; start += MAX_TRACE_POINTS - 1) {
        const chunk = group.slice(start, Math.min(group.length, start + MAX_TRACE_POINTS));
        if (chunk.length < 2) continue;
        segments.push(...await matchChunk(chunk, fetchImpl, baseUrl));
      }
    }
  } catch (error) {
    console.warn('GPS map matching unavailable; raw GPS will be used:', error?.message || error);
    return [];
  }

  const result = segments.filter(segment => segment.length >= 2);
  if (matchCache.size >= 100) matchCache.delete(matchCache.keys().next().value);
  matchCache.set(key, {segments: result, expiresAt: Date.now() + CACHE_TTL_MS});
  return result.map(segment => segment.map(point => [...point]));
}

export function clearMapMatchingCache() {
  matchCache.clear();
}
