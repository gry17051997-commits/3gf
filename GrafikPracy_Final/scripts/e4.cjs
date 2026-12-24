const {chromium}=require('playwright');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch();
 try {
 for(const width of [320,375]){
 const ctx=await browser.newContext({viewport:{width,height:720},serviceWorkers:'block'});
 const user={uid:'fixture',role:'employee',email:'fixture@example.invalid'};
 const vehicles=['TEST-A','TEST-B'].map(id=>({id,registration:id,speed:0}));
 await ctx.route('**/*',async r=>{
 const url=new URL(r.request().url());
 if(url.origin==='http://127.0.0.1:8765')return r.continue();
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
 for(const id of ['TEST-B','TEST-A']){
 const button=p.getByText(id,{exact:true}).first();
 await button.click();
 const b=await button.boundingBox();
 assert(b && b.x>=0 && b.x+b.width<=width+1);
 await p.getByText(id+' · 0 km/h',{exact:true}).waitFor();
 }
 await p.getByText('ODŚWIEŻ',{exact:true}).click();
 await p.getByText('ODŚWIEŻANIE…',{exact:true}).waitFor();
 await p.getByText('ODŚWIEŻ',{exact:true}).waitFor();
 await p.getByText(/Aktualizacje/).first().click();
 await p.getByText(/SPRAWDŹ AKTUALIZACJE/).waitFor();
 console.log('E4 web PASS',width);
 }finally{await p.screenshot({path:process.env.E4_EVIDENCE+'/web-'+width+'.png'});await ctx.close()}
 }
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
