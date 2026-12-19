import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrips, buildWarehouseStops, distanceMeters } from './tripHistory.js';

const point = (id, at, latitude, longitude, speed = 10) => ({
  id, observed_at: new Date(at).toISOString(), latitude, longitude,
  accuracy: 5, altitude: 100, speed, heading: 90, received_at: new Date(at).toISOString()
});

test('buildTrips separates independent trips after a long GPS gap', () => {
  const rows = [
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0),
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(3, '2026-10-17T09:00:00Z', 51.1, 17.1),
    point(4, '2026-10-17T09:00:10Z', 51.1045, 17.1)
  ];
  const trips = buildTrips(rows, { vehicleId: 'vehicle-1', includePoints: true });
  assert.equal(trips.length, 2);
  assert.equal(trips[0].id, 'trip-3');
  assert.equal(trips[1].id, 'trip-1');
  assert.equal(trips[0].pointCount, 2);
  assert.equal(trips[0].points[0].speedKmh, 36);
});

test('buildTrips calculates duration, distance and speed statistics', () => {
  const rows = [
    point(10, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(11, '2026-10-17T08:00:30Z', 51.0055, 17.0, 12)
  ];
  const [trip] = buildTrips(rows, { vehicleId: 'v' });
  assert.equal(trip.durationSeconds, 30);
  assert.ok(trip.distanceKm >= 0.5);
  assert.equal(trip.maxSpeedKmh, 43.2);
  assert.equal(trip.pointCount, 2);
});

test('invalid rows are ignored and duplicate ordering remains stable', () => {
  const rows = [
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0),
    { id: 3, observed_at: 'invalid', latitude: 0, longitude: 0 }
  ];
  const trips = buildTrips(rows);
  assert.equal(trips.length, 1);
  assert.deepEqual(trips[0].points, undefined);
  assert.equal(trips[0].id, 'trip-1');
});

test('distance is zero for identical coordinates', () => {
  assert.equal(distanceMeters({ latitude: 51, longitude: 17 }, { latitude: 51, longitude: 17 }), 0);
});

test('buildTrips ignores prolonged non-warehouse stops in trip statistics', () => {
  const rows = [
    point(20, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(21, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    point(22, '2026-10-17T08:00:10Z', 51.0045, 17.0, 0),
    point(23, '2026-10-17T08:00:30Z', 51.0045, 17.0, 0),
    point(24, '2026-10-17T08:35:00Z', 51.0045, 17.0, 0),
    point(25, '2026-10-17T08:36:00Z', 51.02, 17.0, 10),
    point(26, '2026-10-17T08:36:10Z', 51.0245, 17.0, 10)
  ];
  const trips = buildTrips(rows);
  assert.equal(trips.length, 1);
  assert.equal(trips[0].id, 'trip-20');
  assert.equal(trips[0].stops.length, 0);
  assert.ok(trips[0].durationSeconds < 34 * 60);
});

test('buildTrips handles newest-first database results without losing chronology', () => {
  const newestFirst = [
    point(4, '2026-10-17T09:00:10Z', 51.1045, 17.1),
    point(3, '2026-10-17T09:00:00Z', 51.1, 17.1),
    point(2, '2026-10-17T08:00:10Z', 51.0045, 17.0),
    point(1, '2026-10-17T08:00:00Z', 51.0, 17.0)
  ];
  const trips = buildTrips(newestFirst, { includePoints: true });
  assert.equal(trips.length, 2);
  assert.equal(trips[0].id, 'trip-3');
  assert.equal(trips[0].points[0].id, '3');
  assert.equal(trips[0].points[1].id, '4');
  assert.equal(trips[1].id, 'trip-1');
});

test('buildTrips includes a stop that continues through the last GPS sample', () => {
  const rows = [
    point(30, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(31, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    point(32, '2026-10-17T08:01:00Z', 51.0045, 17.0, 0),
    point(33, '2026-10-17T08:02:00Z', 51.0045, 17.0, 0),
    point(34, '2026-10-17T08:03:00Z', 51.0045, 17.0, 0)
  ];
  const [trip] = buildTrips(rows);
  assert.equal(trip.stops.length, 0);
});

test('buildTrips groups by scheduled driver and splits when the driver changes', () => {
  const rows = [
    {...point(40,'2026-10-17T08:00:00Z',51,17,10),driver_key:'P'},
    {...point(41,'2026-10-17T08:00:10Z',51.0045,17,10),driver_key:'P'},
    {...point(42,'2026-10-17T08:00:20Z',51.02,17,10),driver_key:'M'},
    {...point(43,'2026-10-17T08:00:30Z',51.0245,17,10),driver_key:'M'}
  ];
  const trips=buildTrips(rows);
  assert.equal(trips.length,2);
  assert.deepEqual(trips.map(t=>t.driverKey).sort(),['M','P']);
});

test('buildTrips keeps one assigned shift together across long GPS gaps and stops', () => {
  const shift = {driver_key:'P',shift_date:'2026-10-17',shift_number:2};
  const rows = [
    {...point(70,'2026-10-17T08:00:00Z',51.0,17.0,10),...shift},
    {...point(71,'2026-10-17T08:00:10Z',51.0045,17.0,10),...shift},
    {...point(72,'2026-10-17T08:40:00Z',51.0045,17.0,0),...shift},
    {...point(73,'2026-10-17T09:20:00Z',51.0045,17.0,0),...shift},
    {...point(74,'2026-10-17T09:21:00Z',51.009,17.0,10),...shift}
  ];
  const trips = buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].pointCount,5);
  assert.equal(trips[0].driverKey,'P');
});

test('buildTrips excludes routes shorter than 500 metres', () => {
  const rows=[
    point(50,'2026-10-17T08:00:00Z',51,17,10),
    point(51,'2026-10-17T08:00:30Z',51.003,17,10)
  ];
  assert.equal(buildTrips(rows).length,0);
});

test('buildTrips ignores GPS fixes with accuracy worse than 50 metres', () => {
  const rows=[
    point(60,'2026-10-17T08:00:00Z',51,17,10),
    {...point(61,'2026-10-17T08:00:10Z',51.001,17.001,10),accuracy:90},
    point(62,'2026-10-17T08:00:20Z',51.002,17.0,10)
  ];
  const trips=buildTrips(rows);
  assert.equal(trips.length,0);
});


test('buildTrips retains the first GPS fix as the actual trip start', () => {
  const rows = [
    point(80, '2026-10-17T08:00:00Z', 51.0, 17.0, 0),
    point(81, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10)
  ];
  const [trip] = buildTrips(rows, {includePoints:true});
  assert.equal(trip.startedAt, '2026-10-17T08:00:00.000Z');
  assert.equal(trip.points[0].id, '80');
});

test('buildTrips excludes a long non-warehouse stop when GPS speed is unavailable', () => {
  const rows = [
    point(90, '2026-10-17T08:00:00Z', 51.0, 17.0, 10),
    point(91, '2026-10-17T08:00:10Z', 51.0045, 17.0, 10),
    {...point(92, '2026-10-17T08:01:00Z', 51.0045, 17.0, 0), speed:null},
    {...point(93, '2026-10-17T08:20:00Z', 51.0045, 17.0, 0), speed:null},
    {...point(94, '2026-10-17T08:40:00Z', 51.0045, 17.0, 0), speed:null},
    point(95, '2026-10-17T08:41:00Z', 51.009, 17.0, 10)
  ];
  const [trip] = buildTrips(rows, {includePoints:true});
  assert.ok(trip);
  assert.equal(trip.stops.length, 0);
  assert.equal(trip.distanceKm, Number(((distanceMeters(rows[0], rows[1]) + distanceMeters(rows[4], rows[5])) / 1000).toFixed(2)));
});

test('buildTrips ignores a long non-warehouse stop even when all GPS points belong to the same shift', () => {
  const shift = {driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows = [
    {...point(100,'2026-10-17T08:00:00Z',51,17,10),...shift},
    {...point(101,'2026-10-17T08:00:10Z',51.0045,17,10),...shift},
    {...point(102,'2026-10-17T08:01:00Z',51.0045,17,0),...shift},
    {...point(103,'2026-10-17T08:20:00Z',51.0045,17,0),...shift},
    {...point(104,'2026-10-17T08:40:00Z',51.0045,17,0),...shift},
    {...point(105,'2026-10-17T08:41:00Z',51.009,17,10),...shift}
  ];
  const [trip] = buildTrips(rows);
  assert.equal(trip.stops.length, 0);
});

test('warehouse stop of at least ten minutes splits two legs of the same shift', () => {
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows=[
    {...point(199,'2026-10-17T07:59:30Z',50.9935,16.9644,10),...shift},
    {...point(200,'2026-10-17T08:00:00Z',50.9961,16.9644,10),...shift},
    {...point(201,'2026-10-17T08:00:30Z',50.9990,16.9644,10),...shift},
    {...point(202,'2026-10-17T08:01:00Z',50.9990,16.9644,0),...shift},
    {...point(203,'2026-10-17T08:06:00Z',50.9992,16.9644,0),...shift},
    {...point(204,'2026-10-17T08:12:00Z',50.9989,16.9644,0),...shift},
    {...point(205,'2026-10-17T08:13:00Z',51.0020,16.9644,10),...shift},
    {...point(206,'2026-10-17T08:13:30Z',51.0050,16.9644,10),...shift},
    {...point(207,'2026-10-17T08:14:00Z',51.0080,16.9644,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,2);
  assert.equal(trips[0].points[0].id,'204');
  assert.equal(trips[1].points.at(-1).id,'202');
});


test('warehouse dwell is a separate ten-minute history event, not trip duration', () => {
  const rows=[
    point(300,'2026-10-17T07:59:30Z',50.9961,16.9680,10),
    point(301,'2026-10-17T08:00:00Z',50.9990,16.9680,10),
    point(302,'2026-10-17T08:01:00Z',50.9990,16.9680,0),
    point(303,'2026-10-17T08:06:00Z',50.9991,16.9680,0),
    point(304,'2026-10-17T08:12:00Z',50.9990,16.9680,0),
    point(305,'2026-10-17T08:13:00Z',51.0020,16.9680,10)
  ];
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:2};
  const assignedRows=rows.map(row=>({...row,...shift}));
  const stops=buildWarehouseStops(assignedRows);
  assert.equal(stops.length,1);
  assert.equal(stops[0].warehouseName,'PNT B');
  assert.ok(stops[0].durationSeconds>=10*60);
  assert.equal(stops[0].driverKey,'P');
  assert.equal(stops[0].shiftDate,'2026-10-17');
  assert.equal(stops[0].shiftNumber,2);
});
test('a route outside a warehouse is not marked completed after a long GPS gap',()=>{
  const rows=[
    point(310,'2026-10-17T08:00:00Z',50.9961,16.9644,10),
    point(311,'2026-10-17T08:00:30Z',51.0040,16.9644,10),
    point(312,'2026-10-17T09:30:00Z',51.10,17.10,0),
    point(313,'2026-10-17T09:45:00Z',51.10,17.10,0)
  ];
  const trips=buildTrips(rows,{requireWarehouseEndpoints:true,includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].completed,false);
});

test('long stop away from warehouses does not split a trip', () => {
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows=[
    {...point(210,'2026-10-17T08:00:00Z',51.0,17.0,10),...shift},
    {...point(211,'2026-10-17T08:00:30Z',51.005,17.0,10),...shift},
    {...point(212,'2026-10-17T08:01:00Z',51.005,17.0,0),...shift},
    {...point(213,'2026-10-17T08:04:00Z',51.005,17.0,0),...shift},
    {...point(214,'2026-10-17T08:07:00Z',51.005,17.0,0),...shift},
    {...point(215,'2026-10-17T08:08:00Z',51.01,17.0,10),...shift},
    {...point(216,'2026-10-17T08:08:30Z',51.015,17.0,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,1);
  assert.equal(trips[0].pointCount,7);
});

test('buildTrips preserves assigned shift date and number for history filters', () => {
  const shift={driver_key:'M',shift_date:'2026-10-17',shift_number:2};
  const rows=[
    {...point(400,'2026-10-17T08:00:00Z',51,17,10),...shift},
    {...point(401,'2026-10-17T08:00:30Z',51.0055,17,12),...shift}
  ];
  const [trip]=buildTrips(rows);
  assert.equal(trip.driverKey,'M');
  assert.equal(trip.shiftDate,'2026-10-17');
  assert.equal(trip.shiftNumber,2);
});


test('buildTrips rejects Android speed spikes when coordinates show only stationary GPS drift', () => {
  const rows = [
    {...point(500,'2026-10-17T08:00:00Z',51.00000,17.00000,15),accuracy:12},
    {...point(501,'2026-10-17T08:00:30Z',51.00001,17.00001,0),accuracy:12},
    {...point(502,'2026-10-17T08:01:00Z',51.00002,17.00000,18),accuracy:12},
    {...point(503,'2026-10-17T08:01:30Z',51.00001,17.00002,14),accuracy:12}
  ];
  assert.deepEqual(buildTrips(rows),[]);
});

test('buildWarehouseStops recognizes a stationary warehouse dwell despite noisy reported speed', () => {
  const rows = [
    {...point(510,'2026-10-17T08:00:00Z',50.99900,16.96800,15),accuracy:5},
    {...point(511,'2026-10-17T08:05:00Z',50.99901,16.96800,0),accuracy:5},
    {...point(512,'2026-10-17T08:10:00Z',50.99900,16.96801,18),accuracy:5}
  ];
  const stops = buildWarehouseStops(rows);
  assert.equal(stops.length,1);
  assert.equal(stops[0].warehouseName,'PNT B');
  assert.ok(stops[0].durationSeconds>=10*60);
});

test('buildTrips splits warehouse arrival and departure when Android reports false speed while parked', () => {
  const shift={driver_key:'P',shift_date:'2026-10-17',shift_number:1};
  const rows = [
    {...point(520,'2026-10-17T08:00:00Z',50.99350,16.96440,10),...shift},
    {...point(521,'2026-10-17T08:00:30Z',50.99900,16.96800,10),...shift},
    {...point(522,'2026-10-17T08:01:00Z',50.99900,16.96800,15),...shift},
    {...point(523,'2026-10-17T08:06:00Z',50.99901,16.96800,0),...shift},
    {...point(524,'2026-10-17T08:12:00Z',50.99900,16.96801,18),...shift},
    {...point(525,'2026-10-17T08:13:00Z',51.00450,16.96801,10),...shift}
  ];
  const trips=buildTrips(rows,{includePoints:true});
  assert.equal(trips.length,2);
  assert.equal(trips[0].points[0].id,'524');
  assert.equal(trips[1].points.at(-1).id,'522');
  assert.ok(trips.every(trip=>trip.distanceKm>=0.5));
});
