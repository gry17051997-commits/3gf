import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {positionFreshness,positionAgeLabel,phoneGpsPresentation,queueCountLabel} from '../gpsDiagnosticPresentation.mjs';
const now=Date.UTC(2026,11,31,8),iso=x=>new Date(x).toISOString();
test('unknown/future/invalid timestamps are neutral, not zero age or online',()=>{
 for(const value of [undefined,null,'',false,{},[],NaN,Infinity,-1,0,'bad','2026-02-31T08:00:00Z',iso(now+1),iso(now+86400000)]){
  assert.deepEqual(positionFreshness(value,now),{status:'unknown',ageMinutes:null});
  assert.equal(positionAgeLabel(value,now),'czas pozycji nieznany');
  assert.deepEqual(phoneGpsPresentation({active:true,last_seen_at:value},now,true),{recentContact:false,label:'⚪ CZAS KONTAKTU NIEZNANY',lastSeen:'nieznany'});
 }
});
test('fresh/old boundary remains 180s inclusive, real zero age and disabled phone distinct',()=>{
 for(const [delta,status,ageMinutes] of [[0,'fresh',0],[179999,'fresh',2],[180000,'fresh',3],[180001,'stale',3]]){
  const value=iso(now-delta);assert.deepEqual(positionFreshness(value,now),{status,ageMinutes});
  assert.equal(phoneGpsPresentation({active:true,last_seen_at:value},now,true).recentContact,status==='fresh');
 }
 assert.equal(positionAgeLabel(iso(now),now),'0 min temu');
 assert.match(positionAgeLabel(iso(now-180001),now),/nieaktualna/);
 assert.equal(phoneGpsPresentation({active:false,last_seen_at:iso(now)},now,true).label,'🔴 TELEFON WYŁĄCZONY');
 assert.equal(phoneGpsPresentation({last_seen_at:iso(now)},now).recentContact,false);
});
test('queue missing, invalid, corrupt/read error never claims zero and persisted zero is historical',()=>{
 for(const diagnostics of [undefined,null,{}, {pendingGpsQueueLength:'0'},{pendingGpsQueueLength:-1},{pendingGpsQueueLength:1.2},{pendingGpsQueueLength:Infinity},{pendingGpsQueueLength:0,pendingGpsQueueCorrupt:true},{pendingGpsQueueLength:0,pendingGpsQueueReadError:'failure'}])
  assert.equal(queueCountLabel(diagnostics),'brak wiarygodnych danych');
 assert.equal(queueCountLabel({pendingGpsQueueLength:0}),'ostatni zapis: 0 (stan bieżący niepotwierdzony)');
 assert.equal(queueCountLabel({pendingGpsQueueLength:2}),'ostatni zapis: 2 (stan bieżący niepotwierdzony)');
});
test('actual screen expressions delegate to tested presentation helpers, no stale zero coercion',()=>{
 const app=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
 const fleet=readFileSync(new URL('../AdminFleetPanel.js',import.meta.url),'utf8');
 const ageSource=app.split('\n').find(line=>line.includes('const ageLabel='));
 const queueSource=app.match(/Kolejka offline \(diagnostyka\): \{([^}]*)\}/)?.[1];
 const age=Function('observedAt','positionAgeLabel',ageSource+';return ageLabel;');
 const queue=Function('diagnostics','queueCountLabel','return '+queueSource);
 assert.equal(age('invalid',value=>positionAgeLabel(value,now)),'czas pozycji nieznany');
 assert.equal(queue({},queueCountLabel),'brak wiarygodnych danych');
 assert.match(app,/\{' · '\+ageLabel\}/);
 assert.doesNotMatch(app,/Number\(diagnostics\.pendingGpsQueueLength\)\|\|0/);
 const phoneSource=fleet.match(/const gps=(phoneGpsPresentation\(p,Date\.now\(\),phonesReadConfirmed\));/)?.[1];
 const phone=Function('p','phoneGpsPresentation','phonesReadConfirmed','return '+phoneSource);
 assert.equal(phone({active:true,last_seen_at:iso(now+1)},(p,_now,confirmed)=>phoneGpsPresentation(p,now,confirmed),true).recentContact,false);
 assert.match(fleet,/\{gps\.label\} · ostatni zapis kontaktu: \{gps\.lastSeen\}/);
 assert.doesNotMatch(fleet,/const gpsOnline=/);
});

test('actual phone refresh callback preserves historical receipt but revokes current contact on failure or stale response',async()=>{
 const fleet=readFileSync(new URL('../AdminFleetPanel.js',import.meta.url),'utf8');
 const start=fleet.indexOf(' const load=async'),end=fleet.indexOf('\n useEffect(',start);
 const source=fleet.slice(start,end);
 const waiters=[];let phones=[],confirmed=false;
 const api=path=>path==='/phones'?new Promise((resolve,reject)=>waiters.push({resolve,reject})):Promise.resolve({});
 const load=Function('api','setPhones','setPhonesReadConfirmed','phonesReadSequence','setVehicles','setUsers','setAssignments','setError','setSuccess',source+';return load;')(api,v=>phones=v,v=>confirmed=v,{current:0},()=>{},()=>{},()=>{},()=>{},()=>{});
 const fixture={active:true,last_seen_at:iso(now)};
 let work=load();waiters[0].resolve({phones:[fixture]});await work;
 assert.equal(confirmed,true);assert.match(phoneGpsPresentation(phones[0],now,confirmed).label,/KONTAKT W OSTATNICH/);
 assert.doesNotMatch(phoneGpsPresentation(phones[0],now,confirmed).label,/GPS ONLINE/);
 let old=load();assert.equal(confirmed,false);
 let latest=load();waiters[2].reject(Error('synthetic timeout'));await assert.rejects(latest,/timeout/);
 waiters[1].resolve({phones:[fixture]});await old;
 assert.equal(confirmed,false);assert.deepEqual(phones,[fixture]);
 const display=phoneGpsPresentation(phones[0],now,confirmed);
 assert.equal(display.recentContact,false);assert.match(display.label,/NIEPOTWIERDZONY/);assert.notEqual(display.lastSeen,'nieznany');
 work=load();waiters[3].resolve({phones:null});await work;assert.equal(confirmed,false);
 work=load();waiters[4].resolve({phones:[fixture]});await work;assert.equal(confirmed,true);
});
test('vehicle observation uses explicit observed_at only, never generic updated or receipt',()=>{
 const app=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
 const expression=app.split('\n').find(line=>line.includes('const observedAt='));
 const observed=Function('selectedVehicle',expression+';return observedAt;');
 assert.equal(observed({updatedAt:iso(now),received_at:iso(now)}),null);
 assert.equal(observed({observed_at:iso(now-1000),received_at:iso(now)}),iso(now-1000));
});
