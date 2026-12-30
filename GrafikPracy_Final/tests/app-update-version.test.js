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

test('3GF 1.4.22 PR167 uses the pinned official baseline and every strict E4 gate', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const app = JSON.parse(await read('../app.json')).expo;
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const checksum='7371a1c45b07b5a216ebbfca7009f93e07d248e1850f2866d197544b3b32989d';
  assert.equal(app.version,'1.4.22');
  assert.equal(app.android.versionCode,63);
  assert.equal(app.android.package,'pl.grafikpracy.threegf');
  assert.equal(isNewerVersion(app.version,'1.4.21'),true);
  const gates=pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 166/.test(line));
  assert.equal(gates.length,7);
  for(const line of gates)assert.match(line,/github\.event\.pull_request\.number == 167/);
  assert.match(gates[0],/ubuntu-24\.04/);
  assert.ok(pr.includes('case "$RELEASE_PR" in 161|162|165|166|167)'));
  assert.ok(pr.includes('167) OLD_VERSION=1.4.21; OLD_CODE=62; OLD_SHA='+checksum+'; test "$CURRENT_VERSION" = 1.4.22; test "$CURRENT_VERSION_CODE" = 63 ;;'));
  assert.match(pr,/test "\$\{\{ steps\.web\.outcome \}\}" = success\s+test "\$\{\{ steps\.android\.outcome \}\}" = success/);
  assert.match(release,/1\.4\.22\) RELEASE_PR=167 ;;/);
  assert.match(release,/test "\$VERSION" = "1\.4\.22"/);
  assert.match(release,/\.number==167 and \.merged==true and \.merge_commit_sha==\$sha/);
  assert.match(release,/issues\/167/);
  assert.match(release,/\.created_at>\$merged and \.updated_at==\.created_at/);
  assert.match(release,/test "\$OLD_VERSION" = "1\.4\.21"\s+test "\$OLD_CODE" = "62"/);
  assert.ok(release.includes(checksum+'  $RUNNER_TEMP/app-release.apk'));
  assert.match(release,/RELEASE_NOTES_v1\.4\.22\.md/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.22.md'),/1\.4\.21 \(62\)/);
});
