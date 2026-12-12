import {getWarehouseLocations, findNearestWarehouse} from '../GrafikPracy_Final/warehouseLocations.js';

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
  let stopStart = null, previous = null;

  for (const point of points) {
    if (point.speedKmh != null) {
      maxSpeed = Math.max(maxSpeed, point.speedKmh);
      if (point.speedKmh >= MIN_MOVING_SPEED_KMH) {
        speedSum += point.speedKmh;
        speedCount++;
      }
    }
    if (previous) {
      const a = asMillis(previous.observedAt), b = asMillis(point.observedAt);
      const dt = b - a;
      const segmentDistance = distanceMeters(previous, point);
      // Gaps and implausible jumps are not used for distance or speed statistics.
      const derivedSpeed = dt > 0 ? segmentDistance / (dt / 1000) * 3.6 : Infinity;
      const validSegment = dt > 0 && dt <= MAX_SEGMENT_GAP_MS && segmentDistance <= 2000 && derivedSpeed <= 200;
      const measuredMoving = (previous.speedKmh ?? 0) >= MIN_MOVING_SPEED_KMH
        || (point.speedKmh ?? 0) >= MIN_MOVING_SPEED_KMH;
      const inferredMoving = previous.speedKmh == null && point.speedKmh == null && derivedSpeed >= MIN_MOVING_SPEED_KMH;
      const segmentMoving = validSegment && (measuredMoving || inferredMoving);
      if (segmentMoving) {
        distance += segmentDistance;
        drivingMs += dt;
      }
      // Treat missing speed as stationary when consecutive valid GPS fixes
      // remain within a small radius. This catches long idle periods even
      // when Android reports speed=null instead of 0 m/s.
      const samePlace = dt > 0 && dt <= 30 * 60 * 1000 && segmentDistance <= 12;
      const stopped = (point.speedKmh != null && point.speedKmh < 3)
        || (samePlace && (point.speedKmh == null || point.speedKmh < MIN_MOVING_SPEED_KMH));
      if (stopped && stopStart == null) stopStart = point.observedAt;
      if (!stopped && stopStart != null) {
        const stopEnd = asMillis(previous.observedAt);
        const stopBegin = asMillis(stopStart);
        if (stopEnd != null && stopBegin != null && stopEnd - stopBegin >= 120000) {
          stops.push({ startedAt: stopStart, endedAt: previous.observedAt, durationSeconds: Math.round((stopEnd - stopBegin) / 1000), latitude: previous.latitude, longitude: previous.longitude });
        }
        stopStart = null;
      }
    }
    previous = point;
  }

  // Include a stop that is still in progress at the end of the available history.
  if (stopStart != null && last) {
    const stopBegin = asMillis(stopStart);
    if (stopBegin != null && endMs - stopBegin >= 120000) {
      stops.push({ startedAt: stopStart, endedAt: last.observedAt, durationSeconds: Math.round((endMs - stopBegin) / 1000), latitude: last.latitude, longitude: last.longitude });
    }
  }

  const elapsedSeconds = Math.max(0, Math.round((endMs - startMs) / 1000));
  const drivingSeconds = Math.min(elapsedSeconds, Math.round(drivingMs / 1000));
  const distanceKm = distance / 1000;
  const movingAverage = drivingSeconds > 0 ? distanceKm / (drivingSeconds / 3600) : (speedCount ? speedSum / speedCount : 0);
  const wholeAverage = elapsedSeconds > 0 ? distanceKm / (elapsedSeconds / 3600) : 0;
  const trip = {
    id: `trip-${first.id}`,
    vehicleId,
    driverKey,
    driverName: DRIVER_NAMES[driverKey] || 'Nieprzypisany',
    startedAt: first.observedAt,
    endedAt: last.observedAt,
    start: { latitude: first.latitude, longitude: first.longitude },
    end: { latitude: last.latitude, longitude: last.longitude },
    pointCount: points.length,
    distanceKm: Number(distanceKm.toFixed(2)),
    distanceMetersExact: distance,
    durationSeconds: elapsedSeconds,
    drivingSeconds,
    stopSeconds: Math.max(0, elapsedSeconds - drivingSeconds),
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
        if(match)stops.push({id:`warehouse-stop-${p.id}`,type:'warehouse_stop',warehouseName:match.name,startedAt:new Date(start).toISOString(),endedAt:new Date(end).toISOString(),durationSeconds:Math.round((end-start)/1000),latitude:Number(p.latitude),longitude:Number(p.longitude),vehicleId:''});
      }
    }
    cluster=[];warehouse=null;
  };
  for(const row of valid){
    const match=findNearestWarehouse(row,warehouseGeo);
    const t=asMillis(row.observed_at), pt=previous?asMillis(previous.observed_at):null;
    const dt=pt==null?0:t-pt, movement=previous&&dt>0&&dt<=30*60*1000?distanceMeters(previous,row):Infinity;
    const measured=speedKmh(row.speed);
    const stationary=measured!=null?measured<MIN_MOVING_SPEED_KMH:(movement<=12);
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
  const warehouses = getWarehouseLocations(warehouseGeo);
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
    if (!requireWarehouseEndpoints && (rowDriver !== previousDriver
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

    const movement = gap > 0 && gap <= MAX_SEGMENT_GAP_MS ? distanceMeters(previous, row) : 0;
    const measuredSpeed = speedKmh(row.speed);
    // Trust a valid device speed reading over GPS coordinate drift while parked.
    // Infer movement from coordinates only when the device did not provide speed.
    const isMoving = measuredSpeed != null
      ? measuredSpeed >= MIN_MOVING_SPEED_KMH
      : movement >= 12;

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

