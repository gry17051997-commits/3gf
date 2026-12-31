import {sameReadContext,validReadContext,readProjectedResponse} from './projectedRouteHistory.mjs';
import {filterTripHistory} from './tripHistoryFilters.js';
import {aggregateTripTiming} from './historyEvidence.js';
// Pure internal UI presentation; uses exact current read envelope, no network.
const periods=['day','week','month','year','all'];
const tripId=x=>typeof x==='string'&&/^trip-[1-9][0-9]{0,18}$/.test(x);
const scopeValid=s=>validReadContext(s)&&s.tripId===null&&!s.matched;
const sameOwner=(a,b)=>scopeValid(a)&&scopeValid(b)&&sameReadContext({...a,sequence:b.sequence},b);
const currentEnvelope=(e,s)=>!!e&&sameReadContext(e.scope,s);
const freeze=v=>Array.isArray(v)?Object.freeze(v.map(freeze)):v&&typeof v==='object'?Object.freeze(Object.fromEntries(Object.entries(v).map(([k,x])=>[k,freeze(x)]))):v;
const validProjection=(envelope,s,previous=false)=>{
 if(!envelope||envelope.result?.kind!=='verified'||!(previous?sameOwner(envelope.scope,s)&&envelope.scope.sequence<=s.sequence:currentEnvelope(envelope,s)))return null;
 const r=readProjectedResponse({status:200,body:envelope.result.projection},envelope.scope,envelope.scope);
 return r.kind==='verified'?r.projection:null;
};
const blank=()=>freeze({valid:false,phase:'unavailable',rows:[],stats:null,detail:null,restoreTrips:[],pending:'unknown',canExport:false,canMutate:false,canClear:false,canRecover:false,canOwnPending:false,notice:'Historia niedostępna',filters:null,ownCommand:null});
export function createProjectedRouteHistoryView({current,read,lastVerified,detail,filters={period:'all',driver:'',shift:''},now=Date.now(),isAdmin=false,capability,recovery,management,mutation={kind:'idle'}}={}){
 if(!scopeValid(current)||!periods.includes(filters?.period)||typeof filters.driver!=='string'||!['','1','2'].includes(filters.shift)||!Number.isFinite(now))return blank();
 const fresh=validProjection(read,current),kind=currentEnvelope(read,current)?read.result?.kind:'loading';
 const authLost=kind==='error'&&read?.result?.code==='AUTH_REQUIRED';
 const last=!fresh&&!authLost?validProjection(lastVerified,current,true):null;
 const projection=fresh||last;
 const phase=fresh?'verified':authLost?'unauthorized':kind==='error'?'error':'loading';
 const filtered=projection?filterTripHistory({trips:projection.trips,warehouseStops:projection.warehouseStops,...filters,now}):{trips:[],warehouseStops:[]};
 const rows=filtered.trips;
 const cap=isAdmin===true&&currentEnvelope(capability,current)&&capability.result?.kind==='capability-verified'&&capability.result.protocol==='opaque-v1';
 const rec=currentEnvelope(recovery,current)?recovery.result:null;
 const mut=currentEnvelope(mutation,current)?mutation.result?.kind:mutation?.kind;
 const mutationIdle=mut==='idle';
 const pending=rec?.kind==='own-pending'?'own':rec?.kind==='foreign-neutral-pending'?'foreign':rec?.kind==='terminal-refresh-required'?'terminal':rec?.kind==='reconcile-required'||rec?.kind==='stale'?'unknown':fresh?.routeCommandPending?'unknown':'none';
 const review=!!fresh?.routeReviewRequired;
 const held=!mutationIdle||pending!=='none'||review||!!fresh?.routeCommandPending;
 const canMutate=!!fresh&&cap&&!held;
 const canExport=!!fresh&&!held;
 const own=rec?.kind==='own-pending'&&rec.command?.state==='pending'&&rec.command.vehicleId===current.vehicleId&&rec.command.range===current.range&&tripId(rec.command.tripId)?rec.command:null;
 const restoreTrips=canMutate&&currentEnvelope(management,current)&&management.result?.kind==='management-observed'&&Array.isArray(management.result.tickets)?
  management.result.tickets.filter(t=>t?.kind==='restore'&&tripId(t.tripId)&&typeof t.expiresAt==='string'&&Date.parse(t.expiresAt)>now).map(t=>({tripId:t.tripId})): [];
 const uniqueRestore=restoreTrips.length===new Set(restoreTrips.map(x=>x.tripId)).size?restoreTrips:[];
 const d=detail?.scope,dCurrent=d&&sameReadContext({...d,tripId:null,matched:false},current);
 const detailHidden=dCurrent&&detail.result?.kind==='hidden'?d.tripId:null;
 // No raw point data or private command proof in this presentation.
 const rowView=rows.map(t=>({id:t.id,startedAt:t.startedAt,endedAt:t.endedAt,startWarehouse:t.startWarehouse,endWarehouse:t.endWarehouse,distanceKm:t.distanceKm,activityStatus:t.activityStatus,hideEligible:t.completed===true&&t.activityStatus==='completed'}));
 const stats=fresh&&mutationIdle?aggregateTripTiming(rows):null;
 const notice=phase==='verified'?(mut==='refresh-required'?'Czyszczenie potwierdzone — odśwież historię, aby poznać aktualny stan.':review?'Historia wymaga weryfikacji. Zmiany i eksport wstrzymane.':held?'Zmiana historii oczekuje na potwierdzenie. Eksport wstrzymany.':'Potwierdzona lista widocznych przejazdów.'):
   phase==='unauthorized'?'Brak dostępu do historii.':last?'Ostatnie potwierdzone dane — nieaktualne.':phase==='error'?'Nie udało się pobrać historii.':'Wczytywanie historii…';
 return freeze({valid:true,phase:!mutationIdle&&phase==='verified'?'held':phase,rows:rowView,stats,detailHidden,restoreTrips:uniqueRestore,pending,canExport,canMutate,canClear:canMutate,canRecover:cap&&(held||phase!=='verified'),
  canOwnPending:!!fresh&&!!own&&cap&&rec?.kind==='own-pending'&&mutationIdle&&!review,notice,filters:{...filters,historyRange:current.range},
  ownCommand:own?{id:own.id,tripId:own.tripId}:null,
  // Export rows kept only for the existing coordinate-free local formatter.
  // Never displayed as an entire retained-history backup.
  exportRows:canExport?rows:[],scopeKey:JSON.stringify([current.actorId,current.vehicleId,current.range,current.sequence])});
}
