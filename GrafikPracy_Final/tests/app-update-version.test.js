import test from 'node:test';
import assert from 'node:assert/strict';
import {isNewerVersion} from '../appUpdateVersion.js';

test('isNewerVersion compares numeric version segments', () => {
  assert.equal(isNewerVersion('1.10.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.9.9', '1.10.0'), false);
});

test('isNewerVersion accepts an optional v prefix and missing trailing zeroes', () => {
  assert.equal(isNewerVersion('v2.4', '2.4.0'), false);
  assert.equal(isNewerVersion('V2.4.1', '2.4'), true);
});

test('isNewerVersion rejects equal, older and empty versions', () => {
  assert.equal(isNewerVersion('2.4.0', '2.4.0'), false);
  assert.equal(isNewerVersion('2.3.9', '2.4.0'), false);
  assert.equal(isNewerVersion('', '0.0.1'), false);
  assert.equal(isNewerVersion('0.0.0', ''), false);
});
