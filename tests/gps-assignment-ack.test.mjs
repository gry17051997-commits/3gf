// Characterization of 3GF main. Tests marked RISK reproduce unsafe outcomes,
// not acceptance criteria. No HTTP, real devices, storage or database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as policy from '../GrafikPracy_Final/locationQueuePolicy.js';
import {normalizeVehicleId} from '../GrafikPracy_Final/locationGeo.js';

function section(file,from,to) {
  const source=readFileSync(new URL('../GrafikPracy_Final/'+file,import.meta.url),'utf8');
  const start=source.indexOf(from), end=source.indexOf(to,start);
  assert.ok(start>=0 && end>start,'update fixture boundaries for '+file);
  return source.slice(start,end);
}
const post=section('apiClient.js','async function apiPostGps','\n}\n')+'\n}';
const flush=section('LocationService.js','let gpsQueueFlushPromise','export const setLocationDeviceToken');
const t=1700000000000;
function fixture(count=1) {
  let now=t+3600000;
  const rows=new Map(), requests=[];
  let segments=[{id:'00000001',items:Array.from({length:count},(_,i)=>({
    vehicleId:'A',queuedAt:t+i,attempts:0,nextAttemptAt:0,
    payload:{pointId:'p'+i,observedAt:t+i,latitude:0,longitude:0}
  }))}];
  const state={active:'A',reply:ack=>ack,requests,rows,
    pending:()=>segments.flatMap(s=>s.items).map(i=>i.payload.pointId),
    advance:()=>{now+=3600000;}};
  // Model only the central active assignment and (vehicle_id,point_id)
  // uniqueness rules. All data are synthetic.
  async function fetch(_,options) {
    const body=JSON.parse(options.body);
    requests.push(body);
    const key=state.active+'/'+body.pointId;
    const duplicate=rows.has(key);
    if(!duplicate) rows.set(key,body);
    const ack={ok:true,vehicleId:state.active,pointId:body.pointId,
      observedAt:new Date(body.observedAt).toISOString(),inserted:!duplicate,duplicate};
    const result=state.reply(ack);
    return {ok:true,json:async()=>result};
  }
  const send=runInNewContext(post+'\n'+flush+'\nflushPendingGpsQueue',{
    ...policy,normalizeVehicleId,API_BASE_URL:'https://synthetic.invalid/api',fetch,
    AbortController,setTimeout,clearTimeout,Date:{now:()=>now},
    MAX_GPS_QUEUE_FLUSH_PER_PASS:20,GPS_QUEUE_RETRY_BASE_MS:15000,GPS_QUEUE_RETRY_MAX_MS:1800000,
    patchDiagnostics:async()=>{},getLocationDiagnostics:async()=>({}),
    readPendingGpsQueueSegments:async()=>({segments,total:state.pending().length}),
    writePendingGpsQueueSegments:async next=>{segments=next;}
  });
  state.flush=(vehicle='A')=>send('synthetic',vehicle);
  return state;
}

test('fresh local assignment B holds queued A without sending',async()=>{
  const f=fixture();
  f.active='B';
  await f.flush('B');
  assert.deepEqual(f.pending(),['p0']);
  assert.equal(f.requests.length,0);
});

test('RISK: stale A after offline reassignment sends to B and removes A',async()=>{
  const f=fixture();
  f.active='B';
  await f.flush();
  assert.equal(f.requests[0].observedAt,t);
  assert.equal(f.requests[0].vehicleId,undefined);
  assert.equal(f.requests[0].assignmentId,undefined);
  assert.deepEqual([...f.rows.keys()],['B/p0']);
  assert.deepEqual(f.pending(),[]);
});

for(const active of ['A','B']){
  test((active==='B'?'RISK: cross-vehicle duplicate':'same vehicle deduplicates')+' after lost reply',async()=>{
    const f=fixture(3);
    f.reply=ack=>{
      if(ack.pointId==='p1')throw Error('response lost after insert');
      return ack;
    };
    await f.flush();
    assert.deepEqual(f.pending(),['p1','p2']);
    assert.equal(f.requests.length,2);
    f.active=active;
    f.reply=ack=>ack;
    f.advance();
    await f.flush();
    assert.deepEqual(f.requests[1],f.requests[2]);
    assert.equal(f.requests[2].observedAt,t+1);
    assert.deepEqual(f.pending(),[]);
    assert.deepEqual([...f.rows.keys()],active==='A'?['A/p0','A/p1','A/p2']:['A/p0','A/p1','B/p1','B/p2']);
  });
}

for(const patch of [{ok:false},{pointId:'other'},{vehicleId:'B'},{observedAt:null},null]){
  test('RISK: 2xx removes point despite '+(patch?Object.keys(patch)[0]:'missing ACK fields'),async()=>{
    const f=fixture();
    f.reply=ack=>patch?{...ack,...patch}:{};
    await f.flush();
    assert.deepEqual(f.pending(),[]);
  });
}

test('RISK: A to B to A cannot distinguish the original assignment period',async()=>{
  const f=fixture();
  f.active='B';
  await f.flush('B');
  assert.equal(f.requests.length,0);
  f.active='A';
  f.advance();
  await f.flush();
  assert.equal(f.requests[0].assignmentId,undefined);
  assert.equal(f.requests[0].observedAt,t);
  assert.deepEqual(f.pending(),[]);
});
