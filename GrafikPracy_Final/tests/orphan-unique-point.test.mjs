import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as policy from '../locationQueuePolicy.js';
import * as storage from '../locationQueueStorage.js';
import {createLocationOptions} from '../locationOptions.js';

// Load the real migration path without Expo or native storage.
const source = readFileSync(new URL('../LocationService.js', import.meta.url), 'utf8')
  .replace(/^(import .*|export \{.*)$/gm, '').replace(/^export /gm, '');
const boot = new Function('AsyncStorage', 'Platform', 'Location', 'createLocationOptions',
  ...Object.keys(policy), ...Object.keys(storage),
  source + '\nreturn readPendingGpsQueueSegments;');

test('a valid shortened v1 cannot overwrite the only orphan copy across two boots', async () => {
  const item = n => ({vehicleId:'A', payload:{
    pointId:'sample-' + n, observedAt:1700000000000 + n, latitude:0, longitude:0
  }});
  const legacy = '3gf-location-pending-queue-v1';
  const orphan = '3gf-location-pending-queue-segment-v2-00000001';
  const original = new Map([
    [legacy, JSON.stringify([item(1)], null, 2)],
    [orphan, JSON.stringify([item(1), item(2)], null, 4) + '\n']
  ]);
  const bytes = new Map(original);
  const writes = [];
  for (let pass = 1; pass <= 2; pass++) {
    const read = boot({
      async getItem(key) { return bytes.get(key) ?? null; },
      async getAllKeys() { return [...bytes.keys()]; },
      async setItem(key, value) { writes.push(key); bytes.set(key, value); },
      async removeItem(key) { writes.push(key); bytes.delete(key); }
    }, {OS:'web'}, {Accuracy:{High:1}}, createLocationOptions, ...Object.values(policy), ...Object.values(storage));
    await assert.rejects(read(), {message:'GPS_QUEUE_INDEX_MISSING_WITH_ORPHAN_SEGMENTS'});
    for (const [key, raw] of original) {
      assert.equal(bytes.get(key), raw, 'changed bytes on pass ' + pass + ': ' + key);
    }
    assert.deepEqual(writes.filter(key => key.startsWith('3gf-location-pending-queue-')), []);
  }
});
