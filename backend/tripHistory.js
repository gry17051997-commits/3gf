import {findNearestWarehouse} from '../GrafikPracy_Final/warehouseLocations.js';

const TRIP_GAP_MS = 45 * 60 * 1000;
const WAREHOUSE_STOP_SPLIT_MS = 10 * 60 * 1000;
const MAX_SEGMENT_GAP_MS = 2 * 60 * 1000;
const MIN_MOVING_SPEED_KMH = 5;
const MIN_TRIP_DISTANCE_METERS = 500;
const MAX_POINT_ACCURACY_METERS = 50;
const DRIVER_NAMES = { P: 'Paweł', M: 'Mateusz', L: 'Łukasz' };

const asMillis = value => {
  const result = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
};
const numeric = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const speedKmh = value => {
  const speed = numeric(value);
  if (speed == null || speed < 0) return null;
  const kmh = speed * 3.6;
  return kmh <= 200 ? kmh : null;
};

// A device-reported speed is only a hint. Android GPS can report movement
// while a phone is stationary, so a segment must also exceed its GPS uncertainty.
function evaluateSegmentMovement(previous, current, elapsedMs) {
  const dt = Number(elapsedMs);
  if (!previous || !current || !Number.isFinite(dt) || dt <= 0 || dt > MAX_SEGMENT_GAP_MS) {
    return {moving:false, distanceMeters:0, effectiveDistanceMeters:0, derivedSpeedKmh:0, noiseFloorMeters:0};
  }
  const rawDistance = distanceMeters(previous, current);
  if (!Number.isFinite(rawDistance) || rawDistance > 2000) {
    return {moving:false, distanceMeters:0, effectiveDistanceMeters:0, derivedSpeedKmh:0, noiseFloorMeters:0};
  }
  const derivedSpeedKmh = rawDistance / (dt / 1000) * 3.6;
  if (!Number.isFinite(derivedSpeedKmh) || derivedSpeedKmh > 200) {
    return {moving:false, distanceMeters:rawDistance, effectiveDistanceMeters:0, derivedSpeedKmh:0, noiseFloorMeters:0};
  }
  const previousAccuracy = numeric(previous.accuracy) ?? 10;
  const currentAccuracy = numeric(current.accuracy) ?? 10;
  const noiseFloorMeters = Math.max(8, (previousAccuracy + currentAccuracy) * 0.75);
  const effectiveDistanceMeters = Math.max(0, rawDistance - noiseFloorMeters);
  const reportedSpeeds = [speedKmh(previous.speed), speedKmh(current.speed)].filter(value => value != null);
  const reportedSpeedKmh = reportedSpeeds.length ? Math.max(...reportedSpeeds) : null;
  const referenceSpeedKmh = reportedSpeedKmh ?? derivedSpeedKmh;
  const expectedDistanceMeters = referenceSpeedKmh * dt / 3600;
  const requiredDistanceMeters = Math.max(10, Math.min(35, expectedDistanceMeters * 0.25));
  const moving = effectiveDistanceMeters >= requiredDistanceMeters
    && (reportedSpeedKmh != null ? reportedSpeedKmh >= MIN_MOVING_SPEED_KMH : derivedSpeedKmh >= MIN_MOVING_SPEED_KMH);
  return {moving, distanceMeters:rawDistance, effectiveDistanceMeters, derivedSpeedKmh, noiseFloorMeters};
}
const radians = value => value * Math.PI / 180;

export function distanceMeters(a, b) {
  if (!a || !b) return 0;
  const lat1 = numeric(a.latitude), lon1 = numeric(a.longitude);
  const lat2 = numeric(b.latitude), lon2 = numeric(b.longitude);
  if ([lat1, lon1, lat2, lon2].some(value => value == null)) return 0;
  const dLat = radians(lat2 - lat1), dLon = radians(lon2 - lon1);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function pointView(row) {
  return {
    id: String(row.id),
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracy: numeric(row.accuracy),
    altitude: numeric(row.altitude),
    speedKmh: speedKmh(row.speed),
    heading: numeric(row.heading),
    driverKey: String(row.driver_key || row.driverKey || '').toUpperCase(),
    observedAt: new Date(row.observed_at).toISOString(),
    receivedAt: row.received_at ? new Date(row.received_at).toISOString() : null
  };
}

function summarizeTrip(rows, vehicleId, includePoints, driverKey = '') {
  const points = rows.map(pointView);
  const first = points[0], last = points[points.length - 1];
  const startMs = asMillis(first.observedAt), endMs = asMillis(last.observedAt);
  let distance = 0, drivingMs = 0, maxSpeed = 0, speedSum = 0, speedCount = 0;
  const stops = [];
  let previous = null;

  for (const point of points) {
    if (previous) {
      const a = asMillis(previous.observedAt), b = asMillis(point.observedAt);
      const dt = b - a;
      const motion = evaluateSegmentMovement(previous, point, dt);
      if (motion.moving) {
        distance += motion.effectiveDistanceMeters;
        drivingMs += dt;
        const reported = [previous.speedKmh, point.speedKmh].filter(value => value != null && value >= MIN_MOVING_SPEED_KMH);
        const segmentSpeed = reported.length ? Math.max(...reported) : motion.derivedSpeedKmh;
        maxSpeed = Math.max(maxSpeed, segmentSpeed);
        speedSum += segmentSpeed;
        speedCount++;
      }
    }
    previous = point;
  }

  const elapsedSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));
  const drivingSeconds = Math.min(elapsedSeconds, Math.round(drivingMs / 1000));
  const distanceKm = distance / 1000;
  const movingAverage = drivingSeconds > 0 ? distanceKm / (drivingSeconds / 3600) : (speedCount ? speedSum / speedCount : 0);
  const wholeAverage = drivingSeconds > 0 ? distanceKm / (drivingSeconds / 3600) : 0;
  const trip = {
    id: `trip-${first.id}`,
    vehicleId,
    driverKey,
    driverName: DRIVER_NAMES[driverKey] || 'Nieprzypisany',
    shiftDate: String(rows[0]?.shift_date || rows[0]?.shiftDate || '').slice(0,10) || null,
    shiftNumber: rows[0]?.shift_number ?? rows[0]?.shiftNumber ?? null,
    startedAt: first.observedAt,
    endedAt: last.observedAt,
    start: { latitude: first.latitude, longitude: first.longitude },
    end: { latitude: last.latitude, longitude: last.longitude },
    pointCount: points.length,
    distanceKm: Number(distanceKm.toFixed(2)),
    distanceMetersExact: distance,
    durationSeconds: drivingSeconds,
    drivingSeconds,
    stopSeconds: 0,
    averageSpeedKmh: Number(movingAverage.toFixed(1)),
    averageIncludingStopsKmh: Number(wholeAverage.toFixed(1)),
    maxSpeedKmh: Number(maxSpeed.toFixed(1)),
    stops
  };
  if (includePoints) trip.points = points;
  return trip;
}

/**
 * Derive stable, independently selectable trips from retained GPS history.
 * A trip is split after a long telemetry gap; point IDs make its ID stable
 * across requests and do not require a new database migration.
 */

/** Return qualifying warehouse dwell periods as independent history entries. */
export function buildWarehouseStops(rows, {warehouseGeo = {}, minimumStopMs = WAREHOUSE_STOP_SPLIT_MS} = {}) {
  const valid = (Array.isArray(rows) ? rows : [])
    .filter(row => row && row.id != null && asMillis(row.observed_at) != null
      && Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude))
      && (numeric(row.accuracy) == null || numeric(row.accuracy) <= MAX_POINT_ACCURACY_METERS))
    .slice().sort((a,b)=>asMillis(a.observed_at)-asMillis(b.observed_at)||Number(a.id)-Number(b.id));
  const stops=[];
  let cluster=[], warehouse=null, previous=null;
  const flush=()=>{
    if(cluster.length>=2){
      const start=asMillis(cluster[0].observed_at), end=asMillis(cluster[cluster.length-1].observed_at);
      if(start!=null&&end-start>=minimumStopMs){
        const p=cluster[0], last=cluster[cluster.length-1];
        const match=findNearestWarehouse(p,warehouseGeo);
        if(match)stops.push({id:`warehouse-stop-${p.id}`,type:'warehouse_stop',warehouseName:match.name,startedAt:new Date(start).toISOString(),endedAt:new Date(end).toISOString(),durationSeconds:Math.round((end-start)/1000),latitude:Number(p.latitude),longitude:Number(p.longitude),vehicleId:'',driverKey:String(p.driver_key||p.driverKey||'').toUpperCase(),shiftDate:String(p.shift_date||p.shiftDate||'').slice(0,10)||null,shiftNumber:p.shift_number??p.shiftNumber??null});
      }
    }
    cluster=[];warehouse=null;
  };
  for(const row of valid){
    const match=findNearestWarehouse(row,warehouseGeo);
    const t=asMillis(row.observed_at), pt=previous?asMillis(previous.observed_at):null;
    const dt=pt==null?0:t-pt;
    const motion=previous?evaluateSegmentMovement(previous,row,dt):null;
    const measured=speedKmh(row.speed);
    // Confirmed coordinate movement wins over noisy device speed. A speed spike
    // without displacement beyond GPS uncertainty remains a stationary sample.
    const stationary=motion? !motion.moving : measured!=null&&measured<MIN_MOVING_SPEED_KMH;
    const sameWarehouse=!!match&&!!warehouse&&match.name===warehouse.name;
    if(!match||!stationary|| (cluster.length&&(!sameWarehouse||dt>30*60*1000))){
      flush();
    }
    if(match&&stationary){
      if(!cluster.length)warehouse=match;
      cluster.push(row);
    }
    previous=row;
  }
  flush();
  return stops.reverse();
}

export function buildTrips(rows, { vehicleId = '', includePoints = false, gapMs = TRIP_GAP_MS, stationarySplitMs = 30 * 60 * 1000, warehouseStopSplitMs = WAREHOUSE_STOP_SPLIT_MS, warehouseGeo = {}, requireWarehouseEndpoints = false } = {}) {
  const valid = (Array.isArray(rows) ? rows : [])
    .filter(row => row && row.id != null && asMillis(row.observed_at) != null
      && Number.isFinite(Number(row.latitude)) && Number.isFinite(Number(row.longitude))
      && (numeric(row.accuracy) == null || numeric(row.accuracy) <= MAX_POINT_ACCURACY_METERS))
    .slice()
    .sort((a, b) => asMillis(a.observed_at) - asMillis(b.observed_at) || Number(a.id) - Number(b.id));

  const groups = [];
  const isAtWarehouse = point => !!findNearestWarehouse(point,warehouseGeo);
  let current = [], stationary = [], previous = null, splitAfterWarehouseStop = false;
  const flush = () => {
    if (current.length) groups.push(current);
    current = [];
  };
  const stationaryDuration = () => stationary.length < 2 ? 0
    : asMillis(stationary[stationary.length - 1].observed_at) - asMillis(stationary[0].observed_at);
  const isWarehouseStop = () => stationary.length >= 2
    && stationaryDuration() > warehouseStopSplitMs
    && isAtWarehouse(stationary[0]);

  for (const row of valid) {
    const rowDriver = String(row.driver_key || row.driverKey || '').toUpperCase();
    const previousDriver = previous ? String(previous.driver_key || previous.driverKey || '').toUpperCase() : rowDriver;
    const sameShift = !!previous
      && previous.shift_date != null && row.shift_date != null
      && previous.shift_number != null && row.shift_number != null
      && String(previous.shift_date).slice(0,10) === String(row.shift_date).slice(0,10)
      && String(previous.shift_number) === String(row.shift_number);
    if (!previous) {
      current = [row];
      previous = row;
      continue;
    }
    if ((rowDriver !== previousDriver
      || String(previous.shift_date || '') !== String(row.shift_date || '')
      || String(previous.shift_number || '') !== String(row.shift_number || ''))) {
      if (stationary.length && !splitAfterWarehouseStop) current.push(...stationary);
      flush(); stationary = []; splitAfterWarehouseStop = false;
      current = [row]; previous = row; continue;
    }
    const previousTime = asMillis(previous.observed_at);
    const rowTime = asMillis(row.observed_at);
    const gap = previousTime == null ? 0 : rowTime - previousTime;
    if (gap > gapMs && !sameShift && !requireWarehouseEndpoints) {
      if (stationary.length && !splitAfterWarehouseStop && stationaryDuration() < stationarySplitMs) current.push(...stationary);
      flush(); stationary = []; splitAfterWarehouseStop = false;
      current = [row]; previous = row; continue;
    }

    const motion = evaluateSegmentMovement(previous, row, gap);
    // Require displacement beyond combined GPS uncertainty even when Android
    // reports speed. This prevents stationary speed spikes from creating trips.
    const isMoving = motion.moving;

    if (isMoving) {
      if (stationary.length) {
        if (!splitAfterWarehouseStop) current.push(...stationary);
        else if (stationary.length) current = [stationary[stationary.length - 1]];
        stationary = [];
      }
      splitAfterWarehouseStop = false;
      current.push(row);
    } else if (current.length || stationary.length) {
      stationary.push(row);
      if (!splitAfterWarehouseStop && isWarehouseStop()) {
        // End the arriving leg at the first stationary fix inside the warehouse.
        // The ten-minute dwell is excluded from trip duration and recorded separately.
        current.push(stationary[0]);
        flush();
        splitAfterWarehouseStop = true;
      }
    }
    previous = row;
  }

  if (stationary.length && !splitAfterWarehouseStop) current.push(...stationary);
  if (current.length) groups.push(current);

  // Stable ordering and IDs make each trip selectable across refreshes.
  return groups
    .filter(group => group.length >= 2)
    .map(group => summarizeTrip(group, vehicleId, includePoints, String(group[0].driver_key || group[0].driverKey || '').toUpperCase()))
    .filter(trip => trip.distanceMetersExact >= MIN_TRIP_DISTANCE_METERS)
    .filter(trip => !requireWarehouseEndpoints || !!findNearestWarehouse(trip.start,warehouseGeo))
    .map(trip => ({...trip, startWarehouse:findNearestWarehouse(trip.start,warehouseGeo)?.name || null, endWarehouse:findNearestWarehouse(trip.end,warehouseGeo)?.name || null, completed:!!findNearestWarehouse(trip.end,warehouseGeo)}))
    .filter(trip => !requireWarehouseEndpoints || trip.completed || trip.startedAt)
    .reverse();
}

