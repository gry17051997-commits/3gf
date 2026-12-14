import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveDriverForGps} from './driverAssignment.js';
import {DEFAULT_WAREHOUSE_GEO} from '../GrafikPracy_Final/warehouseLocations.js';

const sp3=DEFAULT_WAREHOUSE_GEO.SP3;
const schedule={
  shifts:{
    'shift_2026-10-12_1':{person:'P'},
    'shift_2026-10-12_2':{person:'M'}
  },
  config:{hours:10,times:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'}}
};
const query=async()=>({rows:[{week_id:'2026-10-12',payload:schedule}]});
const previous={driver_key:'P',shift_date:'2026-10-12',shift_number:1,latitude:sp3.latitude,longitude:sp3.longitude,speed:0};
const previousAway={...previous,latitude:51.01,longitude:16.80};

test('driver stays assigned after scheduled change until vehicle arrives at SP3',async()=>{
  const result=await resolveDriverForGps({observedAt:'2026-10-12T14:30:00Z',point:{latitude:51.01,longitude:16.80},previousPoint:previousAway,query});
  assert.equal(result.driverKey,'P');
  assert.equal(result.shiftDate,'2026-10-12');
  assert.equal(result.shiftNumber,1);
});

test('driver changes to the scheduled worker when the vehicle reaches SP3 after shift start',async()=>{
  const result=await resolveDriverForGps({observedAt:'2026-10-12T14:30:00Z',point:{latitude:sp3.latitude,longitude:sp3.longitude,speed:0},previousPoint:previous,query});
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftNumber,2);
});

test('at SP3 the next worker is assigned up to 30 minutes before shift start',async()=>{
  const result=await resolveDriverForGps({observedAt:'2026-10-12T13:45:00Z',point:{latitude:sp3.latitude,longitude:sp3.longitude},previousPoint:previous,query});
  assert.equal(result.driverKey,'M');
  assert.equal(result.shiftNumber,2);
});

test('without an SP3 arrival the previous driver remains assigned even after scheduled shift end',async()=>{
  const result=await resolveDriverForGps({observedAt:'2026-10-12T18:30:00Z',point:{latitude:51.01,longitude:16.80},previousPoint:previous,query});
  assert.equal(result.driverKey,'P');
});
