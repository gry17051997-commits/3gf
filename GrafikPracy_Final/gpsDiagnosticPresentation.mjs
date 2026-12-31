// Presentation only. Never infer tracking, queue admission, or a fresh fix
// from a persisted diagnostic counter or a missing/future timestamp.
export function positionFreshness(value,now=Date.now()){
  const timestamp=typeof value==='number'?value:typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)?Date.parse(value):NaN;
  const parts=typeof value==='string'?/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value):null;
  if(parts){const [,y,m,d,h,mi,se]=parts.map(Number);if(m<1||m>12||d<1||d>new Date(Date.UTC(y,m,0)).getUTCDate()||h>23||mi>59||se>59)return {status:'unknown',ageMinutes:null};}
  if(!Number.isFinite(now)||!Number.isFinite(timestamp)||timestamp<=0||timestamp>now)
    return {status:'unknown',ageMinutes:null};
  const elapsed=now-timestamp;
  return {status:elapsed<=180000?'fresh':'stale',ageMinutes:Math.floor(elapsed/60000)};
}
export function positionAgeLabel(value,now=Date.now()){
  const {status,ageMinutes}=positionFreshness(value,now);
  return status==='unknown'?'czas pozycji nieznany':ageMinutes+' min temu'+(status==='stale'?' · pozycja nieaktualna':'');
}
export function phoneGpsPresentation(phone,now=Date.now(),confirmed=false){
  const {status}=positionFreshness(phone?.last_seen_at,now);
  const known=status!=='unknown';
  const date=known?new Date(phone.last_seen_at).toLocaleString('pl-PL'):'nieznany';
  if(confirmed!==true)return {recentContact:false,label:'⚪ KONTAKT NIEPOTWIERDZONY',lastSeen:date};
  if(phone?.active===false)return {recentContact:false,label:'🔴 TELEFON WYŁĄCZONY',lastSeen:date};
  if(phone?.active!==true||!known)return {recentContact:false,label:'⚪ CZAS KONTAKTU NIEZNANY',lastSeen:date};
  // /phones.last_seen_at is server arrival receipt, including offline replay,
  // not GPS fix observation or proof of a running transmitter.
  return {recentContact:status==='fresh',label:status==='fresh'?'🟢 KONTAKT W OSTATNICH 3 MIN':'🟠 KONTAKT STARSZY NIŻ 3 MIN',lastSeen:date};
}
export function queueCountLabel(diagnostics){
  const count=diagnostics?.pendingGpsQueueLength;
  if(diagnostics?.pendingGpsQueueCorrupt===true||diagnostics?.pendingGpsQueueReadError||
    !Number.isSafeInteger(count)||count<0)return 'brak wiarygodnych danych';
  // This persisted counter has no source timestamp; even 0 is only the last
  // recorded diagnostic value, not evidence of the current queue contents.
  return 'ostatni zapis: '+count+' (stan bieżący niepotwierdzony)';
}
