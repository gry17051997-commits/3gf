import test from 'node:test';
import assert from 'node:assert/strict';
import {filterTripHistory} from '../tripHistoryFilters.js';

const trip = (id, startedAt, driverKey, shiftNumber) => ({id, startedAt, driverKey, shiftNumber});
const stop = (id, startedAt, driverKey, shiftNumber) => ({id, startedAt, driverKey, shiftNumber});

test('filterTripHistory preserves all history by default', () => {
  const trips = [trip('a','2026-12-16T08:00:00Z','P',1),trip('b','2026-12-10T08:00:00Z','M',2)];
  const result = filterTripHistory({trips,now:'2026-12-16T12:00:00Z'});
  assert.deepEqual(result.trips.map(item=>item.id),['a','b']);
  assert.deepEqual(result.warehouseStops,[]);
});

test('filterTripHistory filters by Warsaw calendar day and week boundaries', () => {
  const trips = [
    trip('today','2026-12-16T00:30:00Z','P',1),
    trip('monday','2026-12-14T08:00:00Z','M',2),
    trip('previous-week','2026-12-13T22:30:00Z','P',1),
    trip('future','2026-12-17T08:00:00Z','P',1)
  ];
  assert.deepEqual(filterTripHistory({trips,period:'day',now:'2026-12-16T12:00:00Z'}).trips.map(x=>x.id),['today']);
  assert.deepEqual(filterTripHistory({trips,period:'week',now:'2026-12-16T12:00:00Z'}).trips.map(x=>x.id),['today','monday']);
});

test('filterTripHistory filters by driver and scheduled shift for trips and warehouse stops', () => {
  const trips = [trip('p1','2026-12-16T08:00:00Z','P',1),trip('p2','2026-12-16T09:00:00Z','P',2),trip('m1','2026-12-16T10:00:00Z','M',1)];
  const stops = [stop('s1','2026-12-16T08:30:00Z','P',1),stop('s2','2026-12-16T09:30:00Z','P',2),stop('s3','2026-12-16T10:30:00Z','M',1)];
  const result = filterTripHistory({trips,warehouseStops:stops,driver:'p',shift:2,now:'2026-12-16T12:00:00Z'});
  assert.deepEqual(result.trips.map(x=>x.id),['p2']);
  assert.deepEqual(result.warehouseStops.map(x=>x.id),['s2']);
});

test('filterTripHistory supports month and year periods', () => {
  const trips = [trip('current-month','2026-12-01T10:00:00Z','P',1),trip('previous-month','2026-11-30T10:00:00Z','P',1),trip('previous-year','2025-12-31T10:00:00Z','P',1)];
  const now='2026-12-16T12:00:00Z';
  assert.deepEqual(filterTripHistory({trips,period:'month',now}).trips.map(x=>x.id),['current-month']);
  assert.deepEqual(filterTripHistory({trips,period:'year',now}).trips.map(x=>x.id),['current-month','previous-month']);
});

test('filterTripHistory ignores invalid timestamps and missing assignment when a filter is active', () => {
  const trips = [trip('valid','2026-12-16T08:00:00Z','P',1),trip('invalid','not-a-date','P',1),trip('unassigned','2026-12-16T09:00:00Z','',null)];
  const result = filterTripHistory({trips,driver:'P',shift:1,now:'2026-12-16T12:00:00Z'});
  assert.deepEqual(result.trips.map(x=>x.id),['valid']);
});
