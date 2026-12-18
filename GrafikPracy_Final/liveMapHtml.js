// Pure HTML builder for the Leaflet live vehicle map embedded in WebView/iframe.
function serializeForInlineScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => {
    const escapes = {'<': '\\u003c', '>': '\\u003e', '&': '\\u0026', '\u2028': '\\u2028', '\u2029': '\\u2029'};
    return escapes[character];
  });
}

export function buildLiveMapHtml({tileUrl, warehouses = []} = {}) {
  const serializedTileUrl = serializeForInlineScript(String(tileUrl || ''));
  const serializedWarehouses = serializeForInlineScript(Array.isArray(warehouses) ? warehouses : []);
  return `<!doctype html>
<html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css">
<style>html,body,#map{height:100%;width:100%;margin:0;background:#101722}.leaflet-control-attribution{font-size:9px}</style>
</head><body><div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
const map=L.map("map",{zoomControl:true}).setView([51.0,16.8],7);
L.tileLayer(${serializedTileUrl},{maxZoom:19,attribution:"© OpenStreetMap contributors"}).addTo(map);
let marker=null;
const warehouses=${serializedWarehouses};
warehouses.forEach(w=>{
  const p=L.circleMarker([w.latitude,w.longitude],{radius:7,color:"#fff",weight:2,fillColor:"#f59e0b",fillOpacity:1}).addTo(map);
  const tooltip=document.createElement("span");
  tooltip.textContent=String(w.name || "");
  p.bindTooltip(tooltip,{permanent:true,direction:"top"});
  const popup=document.createElement("div");
  const heading=document.createElement("b");
  heading.textContent=String(w.name || "");
  popup.appendChild(heading);
  try {
    const url=new URL(String(w.mapUrl || ""));
    if(url.protocol==="https:" || url.protocol==="http:") {
      const link=document.createElement("a");
      link.href=url.href;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.textContent="Otwórz magazyn";
      popup.appendChild(document.createElement("br"));
      popup.appendChild(link);
    }
  } catch (_) {}
  p.bindPopup(popup);
});
window.setVehiclePoint=function(lat,lon){lat=Number(lat);lon=Number(lon);if(!Number.isFinite(lat)||!Number.isFinite(lon))return;if(!marker){marker=L.marker([lat,lon]).addTo(map);}else marker.setLatLng([lat,lon]);map.setView([lat,lon],Math.max(map.getZoom(),14));};
window.clearVehiclePoint=function(){if(marker){map.removeLayer(marker);marker=null;}map.setView([51.0,16.8],7);};
setTimeout(()=>map.invalidateSize(true),250);
</script></body></html>`;
}
