import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';

const origin = 'https://127.0.0.1:18443';
const payload = JSON.stringify({ fixture: 'synthetic-only' });
const options = { method: 'POST', redirect: 'error', credentials: 'omit',
  referrer: '', referrerPolicy: 'no-referrer',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer fixture-only' }, body: payload };
const verify = (condition, name) => { if (!condition) throw new Error(name); };

async function run() {
  for (const port of [18443,18444]) {
    const canary = await expoFetch('https://127.0.0.1:' + port + '/canary', {
      credentials: 'omit', redirect: 'error', referrer: '', referrerPolicy: 'no-referrer' });
    verify(canary.status === 200 && (await canary.json()).port === port, 'destination reachability ' + port);
  }
  const seed = await expoFetch(origin + '/seed', { credentials: 'include', redirect: 'error' });
  verify(seed.status === 200, 'cookie seed');
  const positive = await expoFetch(origin + '/cookie-positive', { credentials: 'include', redirect: 'error' });
  verify(positive.status === 200 && (await positive.json()).cookie === true, 'cookie positive control');
  const ok = await expoFetch(origin + '/ok', options);
  verify(ok.status === 200 && (await ok.json()).ok === true, 'ordinary 200');
  for (const status of [301,302,303,307,308]) for (const scope of ['same','cross']) {
    let rejected = false;
    try { await expoFetch(origin + '/redirect/' + scope + '/' + status, options); }
    catch (_) { rejected = true; }
    verify(rejected, 'redirect must reject ' + scope + ':' + status);
  }
  let aborted = false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try { await expoFetch(origin + '/slow', { ...options, signal: controller.signal }); }
  catch (_) { aborted = true; }
  finally { clearTimeout(timer); }
  verify(aborted, 'timeout must remain ambiguous');
  // No replay; the server independently verifies all counts.
  const done = await expoFetch(origin + '/done', options);
  verify(done.status === 200, 'completion marker');
}
export default function App() {
  const [result,setResult] = useState('QA EXPO FETCH RUNNING');
  useEffect(() => { run().then(() => setResult('QA EXPO FETCH PASS'))
    .catch(error => setResult('QA EXPO FETCH FAIL: ' + String(error.message))); }, []);
  return React.createElement(View, {style:{flex:1,justifyContent:'center',alignItems:'center'}}, React.createElement(Text, null, result));
}
