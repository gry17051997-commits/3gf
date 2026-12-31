import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRouteExpectedTokenAuthority} from '../routeExpectedTokenAuthority.mjs';

const source = readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8')
  .replace(/^import AsyncStorage .*$/m, '')
  .replace(/^import \{createRouteExpectedTokenAuthority\} .*$/m, '')
  .replace(/^export /gm, '');
const makePost = new Function('process', 'fetch', 'AsyncStorage', 'createRouteExpectedTokenAuthority', source + '\nreturn apiPostGps;');
const origin = 'https://synthetic.invalid';
const code = 'DEVICE_NOT_ASSIGNED';

for (const status of [401, 500]) {
  for (const malformed of [false, true]) {
    test('apiPostGps HTTP ' + status + (malformed ? ' malformed JSON' : ' same error code'), async t => {
      const calls = [];
      const post = makePost({env:{EXPO_PUBLIC_API_URL:origin}}, async (url, options) => {
        calls.push([url, options.method]);
        return new Response(malformed ? '{' : JSON.stringify({error:code}), {status});
      }, {},createRouteExpectedTokenAuthority);
      await assert.rejects(post({pointId:'synthetic'}, 'fixture'), error => {
        const http = error.status ?? error.statusCode ?? error.response?.status;
        const structured = error.code ?? error.response?.data?.error;
        const expected = malformed ? 'GPS_API_INVALID_RESPONSE' : code;
        // Expose missing metadata without making its absence a requirement.
        t.diagnostic(JSON.stringify({message:error.message, status:http ?? null, code:structured ?? null}));
        if (http != null) assert.equal(http, status);
        assert.ok(error.message === expected || structured === expected);
        return true;
      });
      assert.deepEqual(calls, [[origin + '/api/gps', 'POST']]);
    });
  }
}

// Focused HTTP transport contract regressions; preserve legacy tests above.
{
const source=readFileSync(new URL('../apiClient.js',import.meta.url),'utf8').replace(/^import AsyncStorage .*$/m,'').replace(/^import \{createRouteExpectedTokenAuthority\} .*$/m,'').replace(/^export /gm,'');
const make=new Function('process','fetch','AsyncStorage','setTimeout','clearTimeout','AbortController','createRouteExpectedTokenAuthority',source+'\nreturn apiPostGps;');
const base='https://synthetic.invalid', body={pointId:'synthetic'};
function harness(fetcher) {
 let timer,clears=0,controller, calls=[];
 class Controller extends AbortController {constructor(){super();controller=this}}
 const post=make({env:{EXPO_PUBLIC_API_URL:base}},async(url,opts)=>{calls.push({url,method:opts.method,body:opts.body,token:opts.headers['X-Device-Token']});return fetcher(url,opts)}, {},(fn,ms)=>{assert.equal(ms,12000);timer=fn;return 0},()=>{clears++;timer=null},Controller,createRouteExpectedTokenAuthority);
 return {post,calls,fire:()=>timer?.(),clears:()=>clears,aborted:()=>controller?.signal.aborted};
}
const response=(status,data)=>({ok:status>=200&&status<300,status,json:async()=>data});
for (const status of [401,403,429,500]) {
 test('HTTP '+status+' same server error keeps message but classifies response accurately',async()=>{
   const h=harness(async()=>response(status,{error:'DEVICE_NOT_ASSIGNED'}));
   await assert.rejects(h.post(body,'fixture'),e=>{
    assert.equal(e.message,'DEVICE_NOT_ASSIGNED');assert.equal(e.status,status);
    assert.equal(e.code,status===401?'DEVICE_NOT_ASSIGNED':'GPS_API_HTTP_'+status);
    assert.equal(e.serverCode,'DEVICE_NOT_ASSIGNED');assert.ok(!e.message.includes('fixture'));return true;
   });
   assert.deepEqual(h.calls,[{url:base+'/api/gps',method:'POST',body:JSON.stringify(body),token:'fixture'}]);
   assert.equal(h.clears(),1);
 });
 test('HTTP '+status+' malformed body retains status and HTTP code',async()=>{
   const h=harness(async()=>({...response(status,null),json:async()=>{throw SyntaxError('bad json')}}));
   await assert.rejects(h.post(body,'fixture'),e=>e.message==='GPS_API_INVALID_RESPONSE'&&e.code==='GPS_API_HTTP_'+status&&e.status===status);
   assert.equal(h.clears(),1);
 });
}
test('200 valid payload unmodified',async()=>{
  const data={ok:true,ack:['synthetic'],extra:{legacy:true}};const h=harness(async()=>response(200,data));
  assert.deepEqual(await h.post(body,'fixture'),data);assert.equal(h.clears(),1);
});
test('200 malformed body distinct invalid response, not timeout',async()=>{
  const h=harness(async()=>({...response(200,null),json:async()=>{throw SyntaxError()}}));
  await assert.rejects(h.post(body,'fixture'),e=>e.message==='GPS_API_INVALID_RESPONSE'&&e.code==='GPS_API_INVALID_RESPONSE'&&e.status===200);assert.equal(h.clears(),1);
});
for (const mode of ['fetch','body']) {
 test('deadline covers '+mode+' even when mock ignores AbortSignal', async()=>{
   let release,entered;
   const hit=new Promise(r=>entered=r),blocked=new Promise(r=>release=r);
   const h=harness(async()=>mode==='fetch'?(entered(),blocked):({...response(200,null),json:async()=>{entered();return blocked}}));
   const observed=h.post(body,'fixture').then(v=>({v}),e=>({e}));
   await hit;h.fire();
   const result=await Promise.race([observed,new Promise(r=>setImmediate(()=>r({pending:true})))]);
   release(mode==='fetch'?response(200,{ok:true}):{ok:true});
   const settled=await observed;
   assert.equal(result.pending,undefined,'must settle by next event loop turn');
   assert.equal(settled.e?.message,'GPS_API_TIMEOUT');assert.equal(settled.e?.code,'GPS_API_TIMEOUT');assert.equal(settled.e?.status,408);
   assert.equal(h.aborted(),true);assert.equal(h.clears(),1);
 });
}
test('non-code error text not copied to structured serverCode',async()=>{
 const h=harness(async()=>response(500,{error:'arbitrary text'}));
 await assert.rejects(h.post(body,'fixture'),e=>e.status===500&&e.code==='GPS_API_HTTP_500'&&e.serverCode===undefined);
});

test('401 other server code is not an assignment failure',async()=>{
 const h=harness(async()=>response(401,{error:'INVALID_DEVICE_TOKEN'}));
 await assert.rejects(h.post(body,'fixture'),e=>e.status===401&&e.code==='GPS_API_HTTP_401'&&e.serverCode==='INVALID_DEVICE_TOKEN');
});
test('2xx null JSON preserves prior response shape',async()=>{
 const h=harness(async()=>response(200,null));
 assert.equal(await h.post(body,'fixture'),null);assert.equal(h.clears(),1);
});
test('abort during body parser is classified as timeout, not invalid JSON',async()=>{
 const h=harness(async()=>({...response(200,null),json:async()=>{const error=new Error('aborted');error.name='AbortError';throw error}}));
 await assert.rejects(h.post(body,'fixture'),e=>e.code==='GPS_API_TIMEOUT'&&e.status===408);
 assert.equal(h.clears(),1);
});

}
