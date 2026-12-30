import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {validTripStops} from '../validTripStops.js';
const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const source=readFileSync(new URL('../TripStops.js',import.meta.url),'utf8');
const {code}=transformSync(source,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]});
const first={id:'a',latitude:51,longitude:17,accuracy:5,durationSeconds:600,
  startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:10:00Z'};
const second={...first,id:'b',estimated:true,latitude:52,accuracy:100,durationSeconds:720,
  startedAt:'2026-01-01T11:00:00Z',endedAt:'2026-01-01T11:12:00Z'};
const stops=validTripStops([first,...[{durationSeconds:undefined},{accuracy:null},{accuracy:101},
  {startedAt:'invalid'},{durationSeconds:599,endedAt:'2026-01-01T10:09:59Z'},
  {durationSeconds:601},{longitude:181}].map(extra=>({...first,...extra})),second]);

test('stop list rejects malformed entries and handles the old API',()=>{
  assert.deepEqual(stops,[first,second]);
  assert.deepEqual(validTripStops(undefined),[]);
});

test('confirmed intermediate stop includes exactly 600 seconds, not 599',()=>{
  const start=Date.parse(first.startedAt);
  const candidates=[599,600,601].map(durationSeconds=>({...first,
    id:'boundary-'+durationSeconds,durationSeconds,
    endedAt:new Date(start+durationSeconds*1000).toISOString()}));
  assert.deepEqual(validTripStops(candidates),candidates.slice(1));
  assert.deepEqual(validTripStops([{...first,endedAt:new Date(start+599999).toISOString()}]),[]);
  assert.deepEqual(validTripStops([{...first,endedAt:new Date(start+600001).toISOString()}]),
    [{...first,endedAt:new Date(start+600001).toISOString()}]);
  assert.deepEqual(validTripStops([{...first,accuracy:null},{...first,latitude:null}]),[]);
});

for(const os of ['web','android']){
  for(const mode of os==='web'?['fallback']:['denied','timeout','empty','offline','success']){
    test(os+' stop controls and address lookup '+mode,async()=>{
      const state=[],links=[],buttons=[];
      let cursor=0,calls=0;
      const react={useState(value){
        const index=cursor++;
        if(!(index in state))state[index]=value;
        return [state[index],v=>{state[index]=v;}];
      },createElement(type,props,...children){
        if(typeof type==='function')return type(props);
        if(props?.onPress)buttons.push(props.onPress);
        return children.join('');
      }};
      const modules={react,'react-native':{Platform:{OS:os},Linking:{openURL:async url=>links.push(url)}},
        'expo-location':{requestForegroundPermissionsAsync:async()=>({granted:mode!=='denied'}),
          reverseGeocodeAsync:async()=>{
            calls++;
            if(mode==='timeout')return new Promise(()=>{});
            if(mode==='offline')throw Error('offline');
            return mode==='empty'?[]:[{street:'Testowa',streetNumber:'7'}];
          }}};
      const out={};
      new Function('exports','require','setTimeout',code)(out,id=>modules[id],fn=>queueMicrotask(fn));
      const render=()=>{cursor=0;buttons.length=0;return out.default({stops}).join('');};
      assert.match(render(),/Postój 1 · 10 min 0 s.*±5 m.*Postój 2 · ok. 12 min 0 s.*±100 m.*Postój przybliżony/s);
      assert.equal(calls,0);
      assert.equal(buttons.length,os==='web'?2:4);
      await buttons.at(-1)();
      assert.match(links[0],/52\.00000%2C%2017\.00000$/);
      if(os==='web')return;
      await buttons[2]();
      const text=render();
      assert.equal(calls,mode==='denied'?0:1);
      if(mode==='success'){
        assert.match(text,/W pobliżu: Testowa/);
        assert.doesNotMatch(text,/Testowa 7/);
      }else assert.match(text,mode==='denied'?/bez zgody/:/±100 m.*Adres niedostępny/);
    });
  }
}

// Exercise the active panel and its initial-trip effect with isolated native controls.
for(const os of ['web','android'])for(const legacy of [false,true]){
  test(os+' detail renders synchronized marker and row counts, legacy='+legacy,async()=>{
    const trip={id:'route',vehicleId:'A',startedAt:first.startedAt,endedAt:second.endedAt,
      points:[first,second].map(s=>({...s,observedAt:s.startedAt})),
      ...legacy?{}:{stops:[first,{...first,durationSeconds:null},second]}};
    const hooks=[],effects=[];
    let cursor=0,html='',rows,load,poll,open,refresh,older,fresh;
    const react={useState(value){
      const index=cursor++;
      if(!(index in hooks))hooks[index]=value;
      return [hooks[index],v=>{hooks[index]=v;}];
    },useEffect(fn,deps){if(deps?.[0]==='A')load=fn; if(deps?.includes('route'))effects.push(fn);},
      useRef(value){return thisRef(value);},useMemo:fn=>fn(),
      createElement(type,props,...children){
        if(props?.key==='route' && props.onPress)open=props.onPress;
        if(props?.key==='older')older=props.onPress;
        if(props?.onPress?.name==='refreshTrips')refresh=props.onPress;
        if(children.some(c=>typeof c==='string'&&c.includes('Aktualne dane GPS')))fresh++;
        if(type==='iframe')html=props.srcDoc;
        if(type==='WebView')html=props.source.html;
        if(type==='TripStops')rows=props.stops;
      }};
    function thisRef(value){const index=cursor++;return hooks[index]??={current:value};}
    const modules={react,'react-native':{Platform:{OS:os}},'react-native-webview':{WebView:'WebView'},
      './TripStops':'TripStops','./validTripStops.js':{validTripStops},
      './tripHistoryFilters':{filterTripHistory:x=>x},'./driverStats':{buildDriverStats:()=>({})},
      './warehouseLocations':{getWarehouseLocations:()=>[],getTripWarehouseRoute:()=>''},
      './apiClient':{apiGetGpsTrip:async()=>({vehicleId:'A',trip})}};
    const panel=readFileSync(new URL('../TripHistoryPanel.js',import.meta.url),'utf8');
    modules['./historyEvidence.js']=await import('../historyEvidence.js');
    if(panel.includes("from './tripMapHtml'"))modules['./tripMapHtml']=await import('../tripMapHtml.js');
    const compiled=transformSync(panel,{babelrc:false,configFile:false,plugins:[
      require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
    ]});
    const out={};
    new Function('exports','require','setInterval','clearInterval',compiled.code)(
      out,id=>modules[id],fn=>{poll=fn;return 1;},()=>{});
    const render=()=>{cursor=0;fresh=0;effects.length=0;out.default({vehicleId:'A',initialTripId:'route'});};
    render();
    hooks[hooks.findIndex(Array.isArray)]=[trip];
    render();
    effects.forEach(effect=>effect());
    await Promise.resolve();
    render();
    assert.deepEqual(rows,legacy?[]:[first,second]);
    assert.ok(html.includes('"markers":'+JSON.stringify(legacy?[]:[[51,17,1],[52,17,2]])));

    const now=Date.now();
    const recent={...trip,completed:false,activityStatus:'recent_open',
      endedAt:new Date(now).toISOString(),activityAsOf:now,activityExpiresAt:now+180000};
    let fail=false;
    modules['./apiClient'].apiGetGpsTrips=async()=>{
      if(fail)throw new Error('timeout');
      return {vehicleId:'A',trips:[recent]};
    };
    modules['./apiClient'].apiGetGpsTrip=async()=>({vehicleId:'A',trip:legacy?trip:recent});
    const cleanup=load();
    await Promise.resolve();
    render();
    assert.equal(fresh,1);
    for(const read of [poll,refresh]){
      fail=true;
      await read();
      render();
      assert.equal(fresh,0);
      await open();
      render();
      assert.equal(fresh,0,'detail must not restore failed list evidence');
      fail=false;
      await read();
      render();
      assert.equal(fresh,legacy?1:2);
    }
    const realNow=Date.now;
    try {
      Date.now=()=>now+180000;
      render();
      assert.equal(fresh,0);
    } finally { Date.now=realNow; }
    cleanup();
    older();
    render();
    const end=load();
    await Promise.resolve();
    render();
    assert.equal(fresh,0);
    end();
  });
}
