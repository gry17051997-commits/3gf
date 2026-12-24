import {getWarehouseLocations} from './warehouseLocations.js';

export function tripMapHtml(points, routeId = '', matchedSegments = [], assignedColor = '#2d7cff', warehouseGeo = {}, stops = []) {
  const cleanPoints = (points || []).filter(p => {
    const lat=Number(p.latitude),lon=Number(p.longitude);
    const stamp=p.observedAt||p.observed_at;
    return Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180
      && Number.isFinite(Date.parse(stamp))
      && !(p.accuracy!=null&&Number.isFinite(Number(p.accuracy))&&Number(p.accuracy)>100);
  }).slice().sort((a,b)=>Date.parse(a.observedAt||a.observed_at)-Date.parse(b.observedAt||b.observed_at));
  const coords=cleanPoints.map(p=>[Number(p.latitude),Number(p.longitude)]);
  const rawSegments=[];let current=[],previous=null;
  const distance=(a,b)=>{const r=v=>v*Math.PI/180,dl=r(b[1]-a[1]),dp=r(b[0]-a[0]),h=Math.sin(dp/2)**2+Math.cos(r(a[0]))*Math.cos(r(b[0]))*Math.sin(dl/2)**2;return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(Math.max(0,1-h)));};
  cleanPoints.forEach(p=>{const c=[Number(p.latitude),Number(p.longitude)],rawTime=p.observedAt??p.observed_at??p.receivedAt??p.received_at,t=typeof rawTime==="number"?(rawTime<1e12?rawTime*1000:rawTime):Date.parse(rawTime);if(!Number.isFinite(t))return;if(previous){const dt=t-previous.t,meters=distance(previous.c,c),speed=dt>0?meters/(dt/1000)*3.6:Infinity;if(dt<=0||dt>120000||speed>200||meters>2500){if(current.length>1)rawSegments.push(current);current=[];}}current.push(c);previous={c,t};});if(current.length>1)rawSegments.push(current);
  const matched=(Array.isArray(matchedSegments)?matchedSegments:[]).map(segment=>
    (Array.isArray(segment)?segment:segment?.points||[])
      .filter(p=>Array.isArray(p)&&Number.isFinite(Number(p[0]))&&Number.isFinite(Number(p[1]))&&Math.abs(Number(p[0]))<=90&&Math.abs(Number(p[1]))<=180)
      .map(p=>[Number(p[0]),Number(p[1])])
  ).filter(segment=>segment.length>1);
  const segments=matched.length?matched:rawSegments;
  const warehouses=getWarehouseLocations(warehouseGeo).map(w=>({name:w.name,latitude:Number(w.latitude),longitude:Number(w.longitude)}))
    .filter(w=>Number.isFinite(w.latitude)&&Number.isFinite(w.longitude));
  const slash=String.fromCharCode(92);
  const markers=(Array.isArray(stops)?stops:[]).map((s,i)=>[s?.latitude,s?.longitude,i+1])
    .filter(([lat,lon])=>Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=90&&Math.abs(lon)<=180);
  const payload=JSON.stringify({segments,warehouses,markers,color:assignedColor}).replace(/[<>\u2028\u2029]/g,char=>'\\u'+char.charCodeAt(0).toString(16).padStart(4,'0'));
  const script=[
    '(()=>{const data=',payload,';const root=document.getElementById("map");const render=()=>{',
    'const W=Math.max(280,root.clientWidth||320),H=Math.max(220,root.clientHeight||260),tile=256;',
    'const all=data.segments.flat().concat(data.markers);const bounds=all.length?all:data.warehouses.map(w=>[w.latitude,w.longitude]);',
    'const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));',
    'const project=(lat,lon,z)=>{const n=Math.pow(2,z);const x=(lon+180)/360*n*tile;const s=Math.sin(clamp(lat,-85.05112878,85.05112878)*Math.PI/180);const y=(0.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n*tile;return [x,y];};',
    'let z=7,cx=51,cy=16.8;',
    'if(bounds.length){const lats=bounds.map(p=>p[0]),lons=bounds.map(p=>p[1]);cx=(Math.min(...lats)+Math.max(...lats))/2;cy=(Math.min(...lons)+Math.max(...lons))/2;',
    'for(let test=18;test>=3;test--){const pts=bounds.map(p=>project(p[0],p[1],test));const dx=Math.max(...pts.map(p=>p[0]))-Math.min(...pts.map(p=>p[0]));const dy=Math.max(...pts.map(p=>p[1]))-Math.min(...pts.map(p=>p[1]));if(dx<=W-72&&dy<=H-72){z=test;break;}}}',
    'const center=project(cx,cy,z),left=center[0]-W/2,top=center[1]-H/2;',
    'const minX=Math.floor(left/tile),maxX=Math.floor((left+W)/tile),minY=Math.floor(top/tile),maxY=Math.floor((top+H)/tile),n=Math.pow(2,z);',
    'root.innerHTML="";root.style.position="relative";root.style.overflow="hidden";root.style.background="#182333";',
    'const tiles=document.createElement("div");tiles.style.cssText="position:absolute;inset:0;overflow:hidden";root.appendChild(tiles);',
    'const sources=["https://tile.openstreetmap.org/{z}/{x}/{y}.png","https://tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png"];',
    'for(let x=minX;x<=maxX;x++)for(let y=minY;y<=maxY;y++){if(y<0||y>=n)continue;const img=document.createElement("img");img.alt="";img.draggable=false;img.style.cssText="position:absolute;width:256px;height:256px;max-width:none;left:"+(x*tile-left)+"px;top:"+(y*tile-top)+"px";let source=0;const setSource=()=>{img.src=sources[source].replace("{z}",z).replace("{x}",((x%n)+n)%n).replace("{y}",y)};img.onerror=()=>{if(source<sources.length-1){source++;setSource()}else img.style.display="none"};setSource();tiles.appendChild(img)}',
    'const svg=document.createElementNS("http://www.w3.org/2000/svg","svg");svg.setAttribute("viewBox","0 0 "+W+" "+H);svg.setAttribute("width","100%");svg.setAttribute("height","100%");svg.style.cssText="position:absolute;inset:0;width:100%;height:100%;overflow:hidden;pointer-events:none";root.appendChild(svg);',
    'const xy=p=>{const q=project(p[0],p[1],z);return [q[0]-left,q[1]-top]};',
    'data.segments.forEach(segment=>{if(segment.length<2)return;const points=segment.map(p=>xy(p).join(",")).join(" ");const casing=document.createElementNS(svg.namespaceURI,"polyline");casing.setAttribute("points",points);casing.setAttribute("fill","none");casing.setAttribute("stroke","#ffffff");casing.setAttribute("stroke-opacity","0.72");casing.setAttribute("stroke-width","4.2");casing.setAttribute("stroke-linecap","round");casing.setAttribute("stroke-linejoin","round");casing.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(casing);const path=document.createElementNS(svg.namespaceURI,"polyline");path.setAttribute("points",points);path.setAttribute("fill","none");path.setAttribute("stroke",data.color||"#64748b");path.setAttribute("stroke-width","2.4");path.setAttribute("stroke-linecap","round");path.setAttribute("stroke-linejoin","round");path.setAttribute("vector-effect","non-scaling-stroke");svg.appendChild(path);});',
    'if(data.segments.length){const first=data.segments[0][0],last=data.segments[data.segments.length-1].slice(-1)[0];[[first,"#22c55e"],[last,"#ef4444"]].forEach(item=>{const p=xy(item[0]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","5.5");dot.setAttribute("fill",item[1]);dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});}',
    'data.warehouses.forEach(w=>{const p=xy([w.latitude,w.longitude]),dot=document.createElementNS(svg.namespaceURI,"circle");dot.setAttribute("cx",p[0]);dot.setAttribute("cy",p[1]);dot.setAttribute("r","4");dot.setAttribute("fill","#f59e0b");dot.setAttribute("stroke","#fff");dot.setAttribute("stroke-width","2");svg.appendChild(dot)});',
    'data.markers.forEach(m=>{const p=xy(m),badge=document.createElement("div");badge.textContent=String(m[2]);badge.title="Postój "+m[2];badge.style.cssText="position:absolute;transform:translate(-50%,-50%);background:#fcd34d;color:#0f172a;border:2px solid #0f172a;border-radius:20px;min-width:22px;text-align:center;font:bold 14px/22px sans-serif;left:"+p[0]+"px;top:"+p[1]+"px";root.appendChild(badge)});',
    'const attribution=document.createElement("div");attribution.textContent="© OpenStreetMap contributors";attribution.style.cssText="position:absolute;right:3px;bottom:2px;padding:2px 4px;background:rgba(255,255,255,.82);color:#222;font:10px sans-serif;border-radius:3px";root.appendChild(attribution);',
    'if(!data.segments.length){const note=document.createElement("div");note.textContent="Brak poprawnych punktów GPS dla tego przejazdu";note.style.cssText="position:absolute;left:8px;top:8px;padding:6px 8px;background:rgba(15,23,42,.86);color:#fff;font:12px sans-serif;border-radius:5px";root.appendChild(note)}',
    '};window.setTripMapSize=render;window.addEventListener("resize",render);render();})();'
  ].join('');
  return '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=3,user-scalable=yes"><style>html,body,#map{height:100%;width:100%;min-height:100%;margin:0;padding:0;overflow:hidden;background:#182333}*{box-sizing:border-box}</style></head><body><div id="map"></div><script>'+script+'</script></body></html>';
};
