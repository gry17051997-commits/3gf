import test from 'node:test';
import assert from 'node:assert/strict';
import {tripMapHtml} from '../tripMapHtml.js';

test('tripMapHtml filters invalid GPS points and keeps chronological route order', () => {
  const html = tripMapHtml([
    {latitude:51.0005,longitude:16.8005,observedAt:'2026-12-18T10:00:20Z'},
    {latitude:91,longitude:16.82,observedAt:'2026-12-18T10:00:10Z'},
    {latitude:51,longitude:16.8,observedAt:'2026-12-18T10:00:10Z'},
    {latitude:51.02,longitude:16.82,observedAt:'invalid'}
  ], 'trip-1');
  assert.match(html, /"segments":\[\[\[51,16\.8\],\[51\.0005,16\.8005\]\]\]/);
  assert.ok(html.includes('"segments":[[[51,16.8],[51.0005,16.8005]]]'));
  assert.ok(html.includes('if(!data.segments.length)'));

});

test('tripMapHtml prefers valid matched road segments over raw GPS segments', () => {
  const html = tripMapHtml([
    {latitude:51,longitude:16.8,observedAt:'2026-12-18T10:00:00Z'},
    {latitude:51.01,longitude:16.81,observedAt:'2026-12-18T10:00:10Z'}
  ], 'trip-2', [[[52,17],[52.01,17.01],[100,200]]]);
  assert.match(html, /"segments":\[\[\[52,17\],\[52\.01,17\.01\]\]\]/);
});

test('tripMapHtml escapes untrusted color text before embedding it in an inline script', () => {
  const html = tripMapHtml([], 'trip-3', [], '</script><img src=x onerror=alert(1)>');
  assert.ok(html.includes('\\u003c/script\\u003e'));
  assert.ok(html.includes('\\u003e'));
  assert.ok(!html.includes('</script><img src=x'));
});

test('tripMapHtml returns a usable empty-state map when no route points are valid', () => {
  const html = tripMapHtml([{latitude:999,longitude:999,observedAt:'2026-12-18T10:00:00Z'}]);
  assert.ok(html.includes('Brak poprawnych punktów GPS dla tego przejazdu'));
  assert.ok(html.includes('window.setTripMapSize=render'));
});

test('trip map includes ordered stop coordinates only and ignores malformed stops',()=>{
  const valid={accuracy:5,startedAt:'2026-01-01T10:00:00Z',endedAt:'2026-01-01T10:12:00Z',durationSeconds:720};
  const html=tripMapHtml([], 'trip-5', [], '#123456', {}, [
    {...valid,latitude:51,longitude:17,label:'private address'},
    {latitude:51,longitude:17},
    {...valid,latitude:51.1,longitude:17.2},
    {latitude:120,longitude:12}
  ]);
  assert.ok(html.includes('"markers":[[51,17,1],[51.1,17.2,2]]'));
  assert.ok(!html.includes('private address'));
  assert.ok(tripMapHtml([]).includes('"markers":[]'));
});
