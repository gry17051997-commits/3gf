import {readTripTiming,activityStatusLabel} from './historyEvidence.js';

// This local adapter exports the already-authorized visible list only. It
// does not create a server manifest, request data, or prove retained history.
const SCOPE='Widoczne przejazdy wybranego pojazdu — nie pełna historia ani kopia zapasowa; bez osobnych postojów magazynowych';
const MIME='text/csv;charset=utf-8', MAX_ROWS=20000, MAX_CHARS=4_000_000;
const fail=error=>({ok:false,error});
const quote=value=>'"'+String(value).replace(/"/g,'""')+'"';
const record=values=>values.map(quote).join(';')+'\r\n';
const decimal=value=>value.toFixed(3).replace(/\.?0+$/,'').replace('.',',');
function safeText(value){
  if(typeof value!=='string'||value.length>512||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))return '';
  // Guard formula-like text after whitespace or invisible formatting marks.
  return /^[\t\r\n]/u.test(value)||/^[\s\p{Cf}\p{Default_Ignorable_Code_Point}]*[=+\-@]/u.test(value)?"'"+value:value;
}
function filterLabel({historyRange,periodFilter,driverFiltered,shiftFilter}){
  if(!['recent','older'].includes(historyRange)||!['all','day','week','month','year'].includes(periodFilter)||
     typeof driverFiltered!=='boolean'||!['','1','2'].includes(shiftFilter))return null;
  const range=historyRange==='recent'?'30 dni':'Powyżej 30 dni (okno API)';
  const period={all:'cały widoczny zakres',day:'dzisiaj',week:'bieżący tydzień od poniedziałku',month:'bieżący miesiąc',year:'bieżący rok'}[periodFilter];
  const shift={'':'obie zmiany','1':'I zmiana','2':'II zmiana'}[shiftFilter];
  return [range,period+' (filtr Europe/Warsaw)',driverFiltered?'wybrany kierowca':'wszyscy dostępni kierowcy',shift].join(' · ');
}
const columns=['Zakres','Filtr widoku','Eksport UTC','Rozpoczęcie UTC','Zakończenie UTC','Magazyn początkowy','Magazyn końcowy',
  'Status zakończenia przy eksporcie','Okres pomiarów [s]','Rozpoznana jazda [s]','Zweryfikowany postój [s]',
  'Długie przerwy próbkowania [s]','Czas niesklasyfikowany [s]','Rozpoznany dystans [km]'];

export function formatVisibleTripHistoryCsv({rows,vehicleId,filters,exportedAtMs}={}){
  if(typeof vehicleId!=='string'||!vehicleId||!Array.isArray(rows)||!rows.length||
    !Number.isSafeInteger(exportedAtMs)||exportedAtMs<=0||!Number.isFinite(new Date(exportedAtMs).getTime()))return fail('VISIBLE_EXPORT_INVALID');
  if(rows.length>MAX_ROWS)return fail('VISIBLE_EXPORT_LIMIT');
  const label=filters&&filterLabel(filters);if(!label)return fail('VISIBLE_EXPORT_FILTER');
  const now=new Date(exportedAtMs).toISOString(),ids=new Set();
  let csv='\uFEFF'+record(columns);
  // Preserve visible order; only exact input rows, no fetch, inferred points or IDs.
  for(const row of rows){
    if(!row||String(row.vehicleId??'')!==vehicleId||typeof row.id!=='string'||!row.id||row.id.length>128||ids.has(row.id))return fail('VISIBLE_EXPORT_ROW_CONTEXT');
    ids.add(row.id);
    const timing=readTripTiming(row);
    if(timing.wallMs===null||Date.parse(row.endedAt)>exportedAtMs)return fail('VISIBLE_EXPORT_ROW_TIME');
    const e=timing.evidence;
    const metrics=e?[e.wallMs/1000,e.recognizedDrivingMs/1000,e.verifiedStationaryMs/1000,e.longSampleGapMs/1000,
      e.unclassifiedMs/1000,e.recognizedDrivingDistanceMeters/1000].map(decimal):Array(6).fill('');
    // Never present a live label in a file that may be read much later.
    csv+=record([SCOPE,label,now,new Date(row.startedAt).toISOString(),new Date(row.endedAt).toISOString(),
      safeText(row.startWarehouse),safeText(row.endWarehouse),activityStatusLabel(row,{wall:exportedAtMs,mono:null},false),...metrics]);
    if(csv.length>MAX_CHARS)return fail('VISIBLE_EXPORT_LIMIT');
  }
  return {ok:true,scope:'visible_subset',complete:false,rowCount:rows.length,csv,mimeType:MIME,
    fileName:'historia-tras-widoczna-'+now.replace(/[:.]/g,'-')+'.csv'};
}

const outcome=(status,extra={})=>({status,...extra});
const allowed=file=>file?.ok===true&&file.scope==='visible_subset'&&file.complete===false&&
  file.mimeType===MIME&&typeof file.csv==='string'&&file.csv.length<=MAX_CHARS&&
  /^historia-tras-widoczna-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z\.csv$/.test(file.fileName);

// Explicit click only. Recheck the UI's current authorization/context around
// every awaited native step. A file already created/written by the OS cannot
// be retracted; never delete user content or silently fall back to sharing.
export async function saveVisibleTripHistoryFile({file,platform,authorize,authorizeFresh,fileSystem,web}={}){
  if(!allowed(file)||typeof authorize!=='function'||authorizeFresh!==undefined&&typeof authorizeFresh!=='function')return outcome('invalid');
  // Optional projected-history server evidence guard. Legacy callers keep
  // their original synchronous checks; no new await/request on that path.
  const fresh=async()=>authorize()===true&&await authorizeFresh()===true&&authorize()===true;
  let created=false;
  try{
    if(authorizeFresh?(!await fresh()||authorize()!==true):!authorize())return outcome('stale');
    if(platform==='android'){
      const saf=fileSystem?.StorageAccessFramework;
      if(typeof saf?.requestDirectoryPermissionsAsync!=='function'||typeof saf.createFileAsync!=='function'||
         typeof saf.writeAsStringAsync!=='function')return outcome('unsupported');
      const permission=await saf.requestDirectoryPermissionsAsync();
      if(!authorize())return outcome('stale');
      if(!permission?.granted||typeof permission.directoryUri!=='string'||!permission.directoryUri)return outcome('cancelled');
      if(authorizeFresh&&(!await fresh()||authorize()!==true))return outcome('stale');
      const uri=await saf.createFileAsync(permission.directoryUri,file.fileName.slice(0,-4),'text/csv');
      if(typeof uri!=='string'||!uri)return outcome('failed');
      created=true;
      if(authorizeFresh?(!await fresh()||authorize()!==true):!authorize())return outcome('stale',{fileCreated:true});
      await saf.writeAsStringAsync(uri,file.csv,{encoding:'utf8'});
      return outcome(authorize()?'saved':'saved-context-changed',{fileCreated:true});
    }
    if(platform==='web'){
      const doc=web?.document,urlApi=web?.URL,BlobType=web?.Blob;
      if(!doc?.body||typeof doc.createElement!=='function'||typeof urlApi?.createObjectURL!=='function'||
         typeof urlApi.revokeObjectURL!=='function'||typeof BlobType!=='function')return outcome('unsupported');
      const href=urlApi.createObjectURL(new BlobType([file.csv],{type:MIME}));
      let anchor;
      try{
        anchor=doc.createElement('a');anchor.href=href;anchor.download=file.fileName;doc.body.appendChild(anchor);
        if(authorizeFresh?(!await fresh()||authorize()!==true):!authorize())return outcome('stale');
        anchor.click();
        return outcome('download-requested');
      }finally{
        try{anchor?.remove?.();}finally{
          // Let the browser consume the download request before revoking.
          if(typeof web.setTimeout==='function')web.setTimeout(()=>urlApi.revokeObjectURL(href),1000);
          else urlApi.revokeObjectURL(href);
        }
      }
    }
    return outcome('unsupported');
  }catch{return outcome('failed',{fileCreated:created});}
}
