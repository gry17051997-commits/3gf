import test from 'node:test';
import assert from 'node:assert/strict';
import {getTripWarehouseRoute} from '../warehouseLocations.js';
import {filterTripHistory} from '../tripHistoryFilters.js';

const a={latitude:51,longitude:16}, b={latitude:51.01,longitude:16.01};
const outside={latitude:40,longitude:10}, other={latitude:41,longitude:11};
const geo={'PNT A':a,ECE:b};
const cases=[
  [a,b,'PNT A → ECE'],
  [outside,b,'spoza magazynu → ECE'],
  [a,outside,'PNT A → poza magazynem'],
  [outside,other,'spoza magazynu → poza magazynem']
];
for(const [start,end,label] of cases)test('history label '+label,()=>{
  const points=Object.freeze([start,end]);
  assert.equal(getTripWarehouseRoute({start,end},geo).label,label);
  assert.equal(getTripWarehouseRoute({points},geo).label,label);
});

test('missing or malformed evidence is not an outside endpoint',()=>{
  for(const end of [undefined,{}, {latitude:null,longitude:1},{latitude:' ',longitude:1},
    {latitude:false,longitude:1},{latitude:91,longitude:0}]){
    assert.equal(getTripWarehouseRoute({start:a,end},geo).label,null);
    assert.equal(getTripWarehouseRoute({start:end,end:a},geo).label,null);
  }
  assert.equal(getTripWarehouseRoute({points:[outside]},geo).label,null);
});

test('history retains all four trip types and does not change observation or completion evidence',()=>{
  const trips=cases.map(([start,end],id)=>Object.freeze({id,start,end,startedAt:'2026-01-01T10:00:00Z',
    points:Object.freeze([start,end]),completed:false}));
  const visible=filterTripHistory({trips,now:Date.parse('2026-01-02T10:00:00Z')}).trips;
  assert.deepEqual(visible.map(t=>getTripWarehouseRoute(t,geo).label),cases.map(c=>c[2]));
  visible.forEach((trip,i)=>assert.equal(trip,trips[i]));
});
