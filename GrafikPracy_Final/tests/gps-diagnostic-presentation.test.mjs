import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {positionFreshness,positionAgeLabel,phoneGpsPresentation,queueCountLabel} from '../gpsDiagnosticPresentation.mjs';
const now=Date.UTC(2026,11,31,8),iso=x=>new Date(x).toISOString();
test('unknown/future/invalid timestamps are neutral, not zero age or online',()=>{
 for(const value of [undefined,null,'',false,{},[],NaN,Infinity,-1,0,'bad','2026-02-31T08:00:00Z',iso(now+1),iso(now+86400000)]){
  assert.deepEqual(positionFreshness(value,now),{status:'unknown',ageMinutes:null});
  assert.equal(positionAgeLabel(value,now),'czas pozycji nieznany');
  assert.deepEqual(phoneGpsPresentation({active:true,last_seen_at:value},now),{online:false,label:'⚪ STAN GPS NIEZNANY',lastSeen:'nieznany'});
 }
});
test('fresh/old boundary remains 180s inclusive, real zero age and disabled phone distinct',()=>{
 for(const [delta,status,ageMinutes] of [[0,'fresh',0],[179999,'fresh',2],[180000,'fresh',3],[180001,'stale',3]]){
  const value=iso(now-delta);assert.deepEqual(positionFreshness(value,now),{status,ageMinutes});
  assert.equal(phoneGpsPresentation({active:true,last_seen_at:value},now).online,status==='fresh');
 }
 assert.equal(positionAgeLabel(iso(now),now),'0 min temu');
 assert.match(positionAgeLabel(iso(now-180001),now),/nieaktualna/);
 assert.equal(phoneGpsPresentation({active:false,last_seen_at:iso(now)},now).label,'🔴 TELEFON WYŁĄCZONY');
 assert.equal(phoneGpsPresentation({last_seen_at:iso(now)},now).online,false);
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
 const phoneSource=fleet.match(/const gps=(phoneGpsPresentation\(p\));/)?.[1];
 const phone=Function('p','phoneGpsPresentation','return '+phoneSource);
 assert.equal(phone({active:true,last_seen_at:iso(now+1)},p=>phoneGpsPresentation(p,now)).online,false);
 assert.match(fleet,/\{gps\.label\} · ostatnio: \{gps\.lastSeen\}/);
 assert.doesNotMatch(fleet,/const gpsOnline=/);
});
