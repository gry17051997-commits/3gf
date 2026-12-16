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
