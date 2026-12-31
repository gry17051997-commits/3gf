import test from 'node:test';
import assert from 'node:assert/strict';
import {createRouteCommandRecovery} from '../routeCommandRecovery.mjs';
const actorId='10000000-0000-0000-0000-000000000001',vehicleId='20000000-0000-0000-0000-000000000002',commandId='30000000-0000-0000-0000-000000000003',otherActor='40000000-0000-0000-0000-000000000004',otherCommand='50000000-0000-0000-0000-000000000005';
const req={actorId,vehicleId,token:'synthetic-secret',sequence:1,range:'recent',tripId:null,matched:false},tripId='trip-20';
const pending={id:commandId,state:'pending',kind:'hide',vehicleId,tripId,range:'recent'};
const terminal={...pending,state:'committed',outcome:{ok:true,id:commandId,vehicleId,tripId,revision:'1',restored:false}};
const ok=body=>({status:200,body});
function harness(){
 const map=new Map(),calls=[],writes=[];let current=req,token=req.token,response=ok({pending:false,command:null});
 const storage={getItem:async k=>map.get(k)??null,setItem:async(k,v)=>{writes.push([k,v]);map.set(k,v)}};
 const deps={storage,getCurrent:()=>current,getToken:async()=>token,requestJson:async x=>{calls.push(x);return typeof response==='function'?response(x):response},clock:()=>1700000000000};
 return {map,calls,writes,storage,deps,create:()=>createRouteCommandRecovery(deps),setCurrent:c=>{current=c;token=c.token},setToken:t=>{token=t},respond:r=>{response=r}};
}
test('minimal durable journal before any future mutation, same intent idempotent and different refuses',async()=>{
 const h=harness(),a=h.create();
 const r=await a.recordIntent(req,commandId,tripId);assert.equal(r.kind,'journal-held');assert.equal(h.calls.length,0);
 assert.deepEqual(JSON.parse(h.writes[0][1]),{actorId,vehicleId,commandId,tripId,stage:'uncertain'});
 assert.equal(h.writes[0][1].includes(req.token),false);
 assert.equal((await a.recordIntent(req,commandId,tripId)).kind,'journal-held');assert.equal(h.writes.length,1);
 assert.equal((await a.recordIntent(req,otherCommand,'trip-21')).kind,'reconcile-required');assert.equal(h.writes.length,1);
});
test('restart and new session recover exact own command with status GET, terminal persists until refresh',async()=>{
 const h=harness();await h.create().recordIntent(req,commandId,tripId);
 const newReq={...req,token:'new-session',sequence:2};h.setCurrent(newReq);h.respond(ok({command:pending}));
 const r=await h.create().recover(newReq);assert.equal(r.kind,'own-pending');assert.equal(h.calls[0].method,'GET');
 assert.equal(h.calls[0].path,'/gps/'+vehicleId+'/route-commands/'+commandId);assert.equal(h.calls[0].headers.Authorization,'Bearer new-session');
 h.respond(ok({command:terminal}));const done=await h.create().recover(newReq);assert.equal(done.kind,'terminal-refresh-required');assert.equal(done.actionsEnabled,false);
 assert.deepEqual(JSON.parse(h.writes.at(-1)[1]),{actorId,vehicleId,commandId,tripId,stage:'terminal-refresh'});
 assert.equal((await h.create().recover(newReq)).kind,'terminal-refresh-required');assert.equal(h.writes.length,2);
 h.respond(ok({command:pending}));assert.equal((await h.create().recover(newReq)).kind,'reconcile-required');assert.equal(h.writes.length,2);
});
test('pending status neutral foreign never persisted, own pending recovered even when range differs',async()=>{
 const h=harness(),a=h.create();h.respond(ok({pending:true,command:null}));
 assert.deepEqual(await a.recover(req),{kind:'foreign-neutral-pending',actionsEnabled:false});assert.equal(h.writes.length,0);
 h.respond(ok({pending:false,command:null}));assert.equal((await a.recover(req)).kind,'no-pending-observed');assert.equal(h.writes.length,0);
 h.respond(ok({pending:true,command:{...pending,range:'older'}}));
 assert.equal((await a.recover(req)).kind,'own-pending');assert.equal(h.calls.at(-1).path,'/gps/'+vehicleId+'/route-commands/pending');assert.equal(h.writes.length,1);
});
test('own status 404, malformed, foreign, wrong trip or illicit raw restore fields remain held',async()=>{
 const h=harness(),a=h.create();await a.recordIntent(req,commandId,tripId);
 for(const r of [{status:404,body:{error:'ROUTE_COMMAND_NOT_FOUND'}},{status:503,body:{}},ok({command:{...pending,id:otherCommand}}),ok({command:{...pending,tripId:'trip-21'}}),ok({command:{...pending,kind:'restore',expectedRevision:'1',suppressionId:otherCommand}}),ok({command:{...terminal,outcome:{...terminal.outcome,revision:'2'}}}),ok({command:{...pending,tokenHash:'secret'}})]){
  h.respond(r);assert.equal((await a.recover(req)).kind,'reconcile-required');
 }
 assert.equal(h.writes.length,1);assert.equal(h.calls.every(x=>x.method==='GET'),true);
});
test('opaque restore status has no suppression ID; rejected/cancelled exact terminal codes',async()=>{
 const h=harness(),a=h.create();await a.recordIntent(req,commandId,tripId);
 const restore={...pending,kind:'restore',expectedRevision:'1',state:'committed',outcome:{ok:true,vehicleId,tripId,revision:'2',restored:true}};
 h.respond(ok({command:{...restore,outcome:{...restore.outcome,id:otherCommand}}}));assert.equal((await a.recover(req)).kind,'reconcile-required');
 h.respond(ok({command:restore}));assert.equal((await a.recover(req)).kind,'terminal-refresh-required');
 const h2=harness(),a2=h2.create();await a2.recordIntent(req,commandId,tripId);
 h2.respond(ok({command:{...pending,state:'rejected',outcome:{error:'ROUTE_COMMAND_CANCELLED'}}}));assert.equal((await a2.recover(req)).kind,'reconcile-required');
 h2.respond(ok({command:{...pending,state:'cancelled',outcome:{error:'ROUTE_COMMAND_CANCELLED'}}}));assert.equal((await a2.recover(req)).kind,'terminal-refresh-required');
});
test('actor scope isolation and malformed durable payload never overwritten or exposed',async()=>{
 const h=harness(),a=h.create();await a.recordIntent(req,commandId,tripId);
 const second={...req,actorId:otherActor,token:'other-session',sequence:2};h.setCurrent(second);
 assert.equal((await a.recover(second)).kind,'no-pending-observed');assert.equal(h.writes.length,1);
 h.setCurrent(req);const key=[...h.map.keys()][0];h.map.set(key,JSON.stringify({actorId,vehicleId,commandId,tripId,stage:'uncertain',token:req.token}));
 const before=h.calls.length;assert.equal((await a.recover(req)).kind,'reconcile-required');assert.equal(h.calls.length,before);
 assert.equal((await a.recordIntent(req,commandId,tripId)).kind,'reconcile-required');assert.equal(h.writes.length,1);
});
test('same storage concurrent competing local intents serialize; no last-writer overwrite',async()=>{
 const h=harness();const [a,b]=await Promise.all([h.create().recordIntent(req,commandId,tripId),h.create().recordIntent(req,otherCommand,'trip-21')]);
 assert.equal(a.kind,'journal-held');assert.equal(b.kind,'reconcile-required');assert.equal(h.writes.length,1);
});
test('stale rejected HTTP and token lookup/storage errors keep hold, no automatic replay',async()=>{
 const h=harness(),a=h.create();await a.recordIntent(req,commandId,tripId);
 h.respond(()=>{h.setCurrent({...req,sequence:2});throw Error('private')});assert.equal((await a.recover(req)).kind,'stale');assert.equal(h.calls.length,1);
 h.setCurrent(req);h.respond(()=>{h.setToken('rotated');return ok({command:terminal})});assert.equal((await a.recover(req)).kind,'stale');assert.equal(h.writes.length,1);
 h.setCurrent(req);const broken=createRouteCommandRecovery({...h.deps,getToken:async()=>{throw Error('private')}});
 const n=h.calls.length;assert.equal((await broken.recover(req)).kind,'stale');assert.equal(h.calls.length,n);
 const brokenStore=createRouteCommandRecovery({...h.deps,storage:{...h.storage,getItem:async()=>{throw Error('private')}}});
 assert.equal((await brokenStore.recover(req)).kind,'reconcile-required');assert.equal(h.calls.length,n);
});
test('management only ephemeral exact handle/expiry, no durable handle or token writes',async()=>{
 const h=harness(),a=h.create(),expiry=1700000010000,item={tripId,handle:'v1.'+expiry+'.'+'a'.repeat(64),expiresAt:new Date(expiry).toISOString()};
 h.respond(ok({items:[item]}));const r=await a.management(req);assert.equal(r.kind,'management-observed');assert.deepEqual(r.items,[item]);assert.equal(h.writes.length,0);
 assert.equal(h.calls[0].path,'/gps/'+vehicleId+'/route-commands/management?range=recent');
 for(const b of [{items:[{...item,suppressionId:otherCommand}]},{items:[{...item,expiresAt:'invalid'}]},{items:[item,item]}]){
  h.respond(ok(b));assert.equal((await a.management(req)).kind,'reconcile-required');assert.equal(h.writes.length,0);
 }
 await a.recordIntent(req,commandId,tripId);const n=h.calls.length;assert.equal((await a.management(req)).kind,'reconcile-required');assert.equal(h.calls.length,n);
});

test('storage await scope change returns stale, old scoped journal may remain conservative and no dispatch',async()=>{
 const h=harness();
 const a=createRouteCommandRecovery({...h.deps,storage:{...h.storage,getItem:async k=>{h.setCurrent({...req,sequence:2});return h.storage.getItem(k)}}});
 assert.equal((await a.recordIntent(req,commandId,tripId)).kind,'stale');assert.equal(h.writes.length,0);
 h.setCurrent(req);const b=createRouteCommandRecovery({...h.deps,storage:{...h.storage,setItem:async(k,v)=>{await h.storage.setItem(k,v);h.setCurrent({...req,actorId:otherActor,sequence:2,token:'other'})}}});
 assert.equal((await b.recordIntent(req,commandId,tripId)).kind,'stale');assert.equal(h.calls.length,0);assert.equal(h.writes.length,1);
 assert.equal(JSON.parse(h.writes[0][1]).actorId,actorId);
});
