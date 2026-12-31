import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLiveMapHtml} from '../liveMapHtml.js';

test('buildLiveMapHtml includes the configured tile source and warehouse data', () => {
  const html = buildLiveMapHtml({
    tileUrl: 'https://tiles.example/{z}/{x}/{y}.png?key=test',
    warehouses: [{name: 'PNT A', latitude: 51.1, longitude: 16.9, mapUrl: 'https://maps.example/pnt-a'}]
  });
  assert.ok(html.includes('https://tiles.example/{z}/{x}/{y}.png?key=test'));
  assert.ok(html.includes('"name":"PNT A"'));
  assert.ok(html.includes('"latitude":51.1'));
  assert.ok(html.includes('L.circleMarker'));
  assert.ok(html.includes('tooltip.textContent=String(w.name || "")'));
  assert.ok(html.includes('link.rel="noopener noreferrer"'));
});

test('buildLiveMapHtml retains the vehicle marker bridge used by WebView', () => {
  const html = buildLiveMapHtml({tileUrl: 'https://tiles.example/{z}/{x}/{y}.png'});
  assert.ok(html.includes('window.setVehiclePoint=function(lat,lon)'));
  assert.ok(html.includes('window.clearVehiclePoint=function()'));
  assert.ok(html.includes('map.invalidateSize(true)'));
});

test('buildLiveMapHtml safely defaults invalid warehouse input to an empty list', () => {
  const html = buildLiveMapHtml({tileUrl: '', warehouses: null});
  assert.ok(html.includes('L.tileLayer("",'));
  assert.ok(html.includes('const warehouses=[];'));
});

test('warehouse data cannot terminate the inline script or inject markup into tooltip and popup', () => {
  const html = buildLiveMapHtml({
    tileUrl: 'https://tiles.example/{z}/{x}/{y}.png',
    warehouses: [{name: '</script><img src=x onerror=alert(1)>', mapUrl: 'javascript:alert(1)'}]
  });
  assert.ok(html.includes('\\u003c/script\\u003e'));
  assert.ok(html.includes('tooltip.textContent=String(w.name || "")'));
  assert.ok(html.includes('heading.textContent=String(w.name || "")'));
  assert.ok(!html.includes('href=\\\\\"javascript:'));
});

test('buildLiveMapHtml escapes inline-script separators in tile URLs and warehouse fields', () => {
  const html = buildLiveMapHtml({
    tileUrl: 'https://tiles.example/{z}/{x}/{y}.png?x=1&label=</script>',
    warehouses: [{name: 'PNT\u2028A\u2029B & C', mapUrl: 'https://maps.example/?q=<tag>&x=1'}]
  });
  assert.ok(html.includes('\\u003c/script\\u003e'));
  assert.ok(html.includes('\\u0026label'));
  assert.ok(html.includes('\\u2028'));
  assert.ok(html.includes('\\u2029'));
  assert.ok(html.includes('\\u0026'));
});

import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const require=createRequire(import.meta.url);
const {transformSync}=require('@babel/core');
const componentSource=readFileSync(new URL('../WebLiveVehicleMap.js',import.meta.url),'utf8');
const component=transformSync(componentSource,{babelrc:false,configFile:false,plugins:[
  require.resolve('@babel/plugin-transform-react-jsx'),require.resolve('@babel/plugin-transform-modules-commonjs')
]}).code;

// Execute the actual existing iframe script using a local Leaflet/DOM fixture.
// No tiles, network, browser storage, user data or external map request.
function fixtureFrame(){
  const state={marker:null,zoom:7,calls:[]};
  const map={
    setView(point,zoom){state.zoom=zoom;return map;},
    getZoom(){return state.zoom;},
    removeLayer(){state.marker=null;state.calls.push(['clear']);},
    invalidateSize(){}
  };
  const L={
    map:()=>map,tileLayer:()=>({addTo(){}}),
    marker(point){return {addTo(){state.marker=Array.from(point);state.calls.push(['set',...state.marker]);return this;},
      setLatLng(next){state.marker=Array.from(next);state.calls.push(['set',...state.marker]);}};}
  };
  const window={};
  const html=buildLiveMapHtml({tileUrl:'https://fixture.invalid/{z}/{x}/{y}.png'});
  const inline=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  runInNewContext(inline,{window,L,document:{},setTimeout:()=>{}});
  return {contentWindow:window,state};
}

function mountFrame(initial){
  const cells=[],effects=[];
  let cursor=0,props=initial,frame=null;
  const react={
    useState(value){const i=cursor++;if(!(i in cells))cells[i]=value;return [cells[i],next=>{cells[i]=typeof next==='function'?next(cells[i]):next;}];},
    useRef(value){const i=cursor++;return cells[i]??={current:value};},
    useCallback(fn,deps){const i=cursor++,old=cells[i];if(!old||JSON.stringify(old.deps)!==JSON.stringify(deps))cells[i]={fn,deps};return cells[i].fn;},
    useLayoutEffect(fn,deps){const i=cursor++,old=cells[i];if(!old||JSON.stringify(old.deps)!==JSON.stringify(deps)){
      cells[i]={deps};effects.push(fn);
    }},
    createElement(type,props,...children){return {type,props:props||{},children};}
  };
  const out={};new Function('exports','require',component)(out,name=>name==='react'?react:undefined);
  const render=()=>{
    cursor=0;
    const tree=out.default(props),iframe=tree.children[0];
    for(const effect of effects.splice(0))effect();
    return {tree,iframe};
  };
  const attach=node=>{render().iframe.props.ref(node);frame=node;};
  const load=(node=frame)=>render().iframe.props.onLoad({currentTarget:node});
  const update=next=>{props={...props,...next};render();};
  const visibility=()=>render().iframe.props.style.visibility;
  return {render,attach,load,update,visibility,detach:()=>attach(null)};
}

test('actual web marker bridge mounts selected fix, follows current B after late load, clears invalid and ignores retired A',()=>{
  const shell=readFileSync(new URL('../TelematicsApp.js',import.meta.url),'utf8');
  assert.match(shell,/WebLiveVehicleMap key=\{'web-vehicle-map-'\+String\(selectedVehicle\.id\)\} html=\{MAP_HTML\} latitude=\{selectedVehicle\.latitude\} longitude=\{selectedVehicle\.longitude\}/);
  const a=fixtureFrame(),b=fixtureFrame(),html='<fixture>';
  const first=mountFrame({html,latitude:51,longitude:16});
  first.attach(a);
  assert.equal(first.visibility(),'hidden');assert.equal(a.state.marker,null);
  first.load();assert.deepEqual(a.state.marker,[51,16]);assert.equal(first.visibility(),'visible');
  first.update({latitude:51.1,longitude:16.1});assert.deepEqual(a.state.marker,[51.1,16.1]);
  const lateA=first.render().iframe.props.onLoad,nativeA=a.state.calls.length;
  first.detach();
  const second=mountFrame({html,latitude:52,longitude:17});
  second.attach(b);
  second.update({latitude:52.2,longitude:'17.3'});
  lateA({currentTarget:a});second.load(a);
  assert.equal(a.state.calls.length,nativeA);assert.equal(b.state.marker,null);assert.equal(second.visibility(),'hidden');
  second.load();assert.deepEqual(b.state.marker,[52.2,17.3]);assert.equal(second.visibility(),'visible');
  for(const invalid of [{latitude:null},{latitude:' '},{latitude:91},{latitude:[],longitude:17},{latitude:52,longitude:181},{latitude:52,longitude:NaN}]){
    second.update({latitude:52,longitude:17});
    second.update(invalid);
    assert.equal(b.state.marker,null);
    assert.equal(second.visibility(),'visible');
  }
  second.update({latitude:52,longitude:17});
  assert.deepEqual(b.state.marker,[52,17]);
  // New document in the same element: replay current committed fix on load.
  const reloaded=fixtureFrame();b.contentWindow=reloaded.contentWindow;
  second.load();assert.deepEqual(reloaded.state.marker,[52,17]);
});

test('missing or throwing same-origin helper hides frame instead of showing an old marker; load can recover',()=>{
  const frame=fixtureFrame(),h=mountFrame({html:'<fixture>',latitude:51,longitude:16});
  h.attach(frame);h.load();assert.equal(h.visibility(),'visible');
  frame.contentWindow.clearVehiclePoint=()=>{throw Error('fixture failure');};
  h.update({latitude:null});assert.equal(h.visibility(),'hidden');
  assert.equal(h.render().tree.children[1].children[0],'Mapa chwilowo niedostępna.');
  frame.contentWindow={};h.load();assert.equal(h.visibility(),'hidden');
  const fresh=fixtureFrame();frame.contentWindow=fresh.contentWindow;
  h.load();assert.equal(fresh.state.marker,null);assert.equal(h.visibility(),'visible');
  h.render().iframe.props.onError({currentTarget:frame});assert.equal(h.visibility(),'hidden');
  assert.equal(h.render().tree.children[1].children[0],'Mapa chwilowo niedostępna.');
});
