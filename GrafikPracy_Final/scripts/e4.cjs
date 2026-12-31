const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch();
 try {
 for(const width of [320,375]){
 const ctx=await browser.newContext({viewport:{width,height:720},serviceWorkers:'block'});
 const user={uid:'fixture',role:'employee',email:'fixture@example.invalid'};
 const vehicles=[{id:'TEST-A',registration:'TEST-A',speed:0,latitude:51,longitude:16},
 {id:'TEST-B',registration:'TEST-B',speed:0,latitude:null,longitude:null}];
 // Substitute only the exact existing Leaflet resources, locally; the actual
 // app srcdoc/React bridge runs unchanged without external map/tile traffic.
 const localLeaflet=`
 window.L=(()=>{
   let zoom=7;
   const map={setView(p,z){zoom=z;return this;},getZoom(){return zoom;},
     removeLayer(layer){layer.node.remove();},invalidateSize(){}};
   return {map:()=>map,tileLayer:()=>({addTo(){return this;}}),
     circleMarker:()=>({addTo(){return this;},bindTooltip(){return this;},bindPopup(){return this;}}),
     marker(point){const node=document.createElement('span');node.dataset.testid='fixture-vehicle-point';
       const layer={node,addTo(){document.getElementById('map').appendChild(node);return layer;},
         setLatLng(next){node.textContent=next.join(',');return layer;}};
       layer.setLatLng(point);return layer;}};})();
 `;
 await ctx.route('**/*',async r=>{
 const url=new URL(r.request().url());
 if(url.origin==='http://127.0.0.1:8765')return r.continue();
 if(url.href==='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js')return r.fulfill({contentType:'application/javascript',body:localLeaflet});
 if(url.href==='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css')return r.fulfill({contentType:'text/css',body:''});
 if(!url.pathname.startsWith('/api/'))return r.abort();
 const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,OPTIONS'};
 headers['access-control-allow-headers']='authorization,content-type';
 if(r.request().method()==='OPTIONS')return r.fulfill({status:204,headers});
 if(url.pathname==='/api/me')return r.fulfill({status:401,headers,json:{error:'UNAUTHORIZED'}});
 if(url.pathname.endsWith('/vehicles'))await new Promise(resolve=>setTimeout(resolve,500));
 return r.fulfill({headers,json:{user,token:'fixture',configured:true,ok:true,vehicles,trips:[],docs:[]}});
 });
 const p=await ctx.newPage();
 p.setDefaultTimeout(15000);
 try{
 await p.goto('http://127.0.0.1:8765');
 await p.getByPlaceholder('Adres e-mail').fill(user.email);
 await p.getByPlaceholder('Hasło').fill('fixture-only');
 await p.getByText('ZALOGUJ SIĘ',{exact:true}).click();
 await p.getByPlaceholder('4-cyfrowy PIN').fill('1234');
 await p.getByText('ODBLOKUJ 3gf',{exact:true}).click();
 await p.getByText('Lokalizacja na żywo').waitFor();
 const map=p.frameLocator('iframe[title="Mapa 3gf"]');
 const marker=map.locator('[data-testid="fixture-vehicle-point"]');
 await marker.waitFor({state:'visible'});
 assert.equal(await marker.textContent(),'51,16');
 for(const id of ['TEST-B','TEST-A']){
 const previous=await p.locator('iframe[title="Mapa 3gf"]').elementHandle();
 const button=p.getByText(id,{exact:true}).first();
 await button.click();
 const b=await button.boundingBox();
 assert(b && b.x>=0 && b.x+b.width<=width+1);
 await p.getByText(id+' · 0 km/h',{exact:true}).waitFor();
 await map.locator('#map').waitFor({state:'visible'});
 assert.equal(await previous.evaluate(node=>node.isConnected),false,'Selected vehicle must remount frame');
 await previous.dispose();
 if(id==='TEST-B')assert.equal(await marker.count(),0,'No fix must clear selected vehicle marker');
 else {await marker.waitFor({state:'visible'});assert.equal(await marker.textContent(),'51,16');}
 }
 await p.getByText('ODŚWIEŻ',{exact:true}).click();
 await p.getByText('ODŚWIEŻANIE…',{exact:true}).waitFor();
 await p.getByText('ODŚWIEŻ',{exact:true}).waitFor();
 await p.getByText(/Aktualizacje/).first().click();
 await p.getByText(/SPRAWDŹ AKTUALIZACJE/).waitFor();
 console.log('E4 web selected marker and no-fix PASS',width);
 console.log('E4 web PASS',width);
 }finally{await p.screenshot({path:process.env.E4_EVIDENCE+'/web-'+width+'.png'});await ctx.close()}
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
