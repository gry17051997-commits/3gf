import {findNearestWarehouse} from '../GrafikPracy_Final/warehouseLocations.js';

const TZ='Europe/Warsaw';
const DEFAULT_TIMES={10:{s1:'06:00',e1:'16:00',s2:'16:00',e2:'02:00'},12:{s1:'06:00',e1:'18:00',s2:'18:00',e2:'06:00'}};
const partsAt=value=>Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).filter(p=>p.type!=='literal').map(p=>[p.type,p.value]));
const dateKey=value=>{const p=partsAt(value);return p.year+'-'+p.month+'-'+p.day;};
const mondayKey=value=>{const p=partsAt(value);const d=new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)));const wd=d.getUTCDay();d.setUTCDate(d.getUTCDate()+(wd===0?-6:1-wd));return d.toISOString().slice(0,10);};
const addDays=(key,amount)=>{const d=new Date(key+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+amount);return d.toISOString().slice(0,10);};
const hm=value=>{const m=String(value||'').match(/^(\d{1,2}):(\d{2})$/);return m?Number(m[1])*60+Number(m[2]):null;};
const shiftDateTime=(date,time)=>{const [y,m,d]=date.split('-').map(Number),minute=hm(time);if(minute==null)return null;return zonedLocalToUtc(y,m,d,Math.floor(minute/60),minute%60);};
function zonedLocalToUtc(y,m,d,h,mi){
 let guess=Date.UTC(y,m-1,d,h,mi);
 for(let i=0;i<3;i++){const p=partsAt(guess);const represented=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute));guess+=Date.UTC(y,m-1,d,h,mi)-represented;}
 return guess;
}
function shiftRows(weekId,payload){
 const map=payload?.shifts&&typeof payload.shifts==='object'?payload.shifts:{};
 const config=payload?.config||{};
 const hours=Number(config.hours)||10;
 const times=config.times?.s1?config.times:(config.times?.[hours]||DEFAULT_TIMES[hours]||DEFAULT_TIMES[10]);
 const rows=[];
 for(let day=0;day<7;day++)for(let number=1;number<=2;number++){
  const date=addDays(weekId,day),slot=map['shift_'+date+'_'+number]||{};
  const person=String(slot.person||'').toUpperCase();
  if(!['P','M','L'].includes(person))continue;
  const startTime=number===1?times.s1:times.s2,endTime=number===1?times.e1:times.e2;
  const start=shiftDateTime(date,startTime);
  let end=shiftDateTime(date,endTime);
  if(start==null||end==null)continue;
  if(end<=start)end+=24*60*60*1000;
  rows.push({driverKey:person,shiftDate:date,shiftNumber:number,start,end});
 }
 return rows;
}
export async function resolveDriverForGps({vehicleId,observedAt,point,previousPoint,warehouseGeo={},query}){
 const at=new Date(observedAt).getTime();
 if(!Number.isFinite(at))return {driverKey:'',shiftDate:null,shiftNumber:null};
 const localDate=dateKey(at),week=mondayKey(at);
 const keys=[addDays(week,-7),week,addDays(week,7)];
 const result=await query('SELECT week_id,payload FROM schedules WHERE week_id=ANY($1::text[])', [keys]);
 const shifts=result.rows.flatMap(row=>shiftRows(row.week_id,row.payload)).sort((a,b)=>a.start-b.start);
 const scheduled=shifts.find(s=>at>=s.start&&at<s.end)||null;
 const upcoming=shifts.find(s=>s.start>at&&s.start-at<=30*60*1000)||null;
 const previous=previousPoint||null;
 const previousDriver=String(previous?.driver_key||'').toUpperCase();
 const currentAtSp3=findNearestWarehouse(point,warehouseGeo)?.name==='SP3';
 const previousAtSp3=previous&&findNearestWarehouse(previous,warehouseGeo)?.name==='SP3';
 const slowEnough=value=>value==null||Number(value)*3.6<5;
 const atSp3=currentAtSp3&&previousAtSp3&&slowEnough(point.speed)&&slowEnough(previous.speed);
 let chosen=null;
 if(!previousDriver){
  chosen=scheduled||((atSp3&&upcoming)?upcoming:null);
 }else{
  const previousShift=shifts.find(s=>s.driverKey===previousDriver&&s.shiftDate===String(previous?.shift_date||'').slice(0,10)&&Number(s.shiftNumber)===Number(previous?.shift_number))||null;
  if(atSp3){
   if(scheduled&&scheduled.driverKey!==previousDriver)chosen=scheduled;
   else if(upcoming&&upcoming.driverKey!==previousDriver)chosen=upcoming;
   else chosen=scheduled?.driverKey===previousDriver?scheduled:(previousShift||scheduled);
  }else{
   chosen=scheduled?.driverKey===previousDriver?scheduled:(previousShift||shifts.find(s=>s.driverKey===previousDriver&&s.start<=at&&s.end>at)||null);
  }
 }
 if(!chosen&&previousDriver)return {driverKey:previousDriver,shiftDate:previous?.shift_date?String(previous.shift_date).slice(0,10):null,shiftNumber:previous?.shift_number==null?null:Number(previous.shift_number)};
 return {driverKey:chosen?.driverKey||'',shiftDate:chosen?.shiftDate||localDate,shiftNumber:chosen?.shiftNumber||null};
}
