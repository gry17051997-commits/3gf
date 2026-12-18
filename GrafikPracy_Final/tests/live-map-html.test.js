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
