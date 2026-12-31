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

test('Historical PR177, PR168 and PR167 retain pinned official baselines and strict E4 gates', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const checksum='3e9f38921a9625c749852d672e271bc02f532d74c3405d2aaaa5d0d09ce53a76';
  const gates=pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 166/.test(line));
  assert.equal(gates.length,7);
  for(const line of gates)for(const number of [161,162,165,166,167,168,177])assert.ok(line.includes('github.event.pull_request.number == '+number));
  assert.match(gates[0],/ubuntu-24\.04/);
  assert.ok(pr.includes('case "$RELEASE_PR" in 161|162|165|166|167|168|177|178)'));
  assert.ok(pr.includes('168) OLD_VERSION=1.4.22; OLD_CODE=63; OLD_SHA='+checksum+'; test "$CURRENT_VERSION" = 1.4.23; test "$CURRENT_VERSION_CODE" = 64 ;;'));
  assert.match(pr,/test "\$\{\{ steps\.web\.outcome \}\}" = success\s+test "\$\{\{ steps\.android\.outcome \}\}" = success/);
  assert.match(pr,/167\) OLD_VERSION=1\.4\.21; OLD_CODE=62; OLD_SHA=7371a1c45b07b5a216ebbfca7009f93e07d248e1850f2866d197544b3b32989d; test "\$CURRENT_VERSION" = 1\.4\.22; test "\$CURRENT_VERSION_CODE" = 63 ;;/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/visible-trip-history-export\.test\.mjs/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.23.md'),/nie jest pełną historią ani kopią zapasową/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.23.md'),/1\.4\.22 \(63\)/);
  assert.ok(pr.includes('177) OLD_VERSION=1.4.23; OLD_CODE=64; OLD_SHA=3909f32255f7154f985792854f424d033c5a0d63b3cb1ba170895c3e30d1fb8f; test "$CURRENT_VERSION" = 1.4.24; test "$CURRENT_VERSION_CODE" = 65 ;;'));
  assert.match(await read('../../RELEASE_NOTES_v1.4.24.md'),/1\.4\.23 \(64\)/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.24.md'),/Nie rozszerzono usuwania historii/);
});


test('3GF 1.4.25 PR178 uses the pinned official baseline and every strict E4 gate', async () => {
  const fs = await import('node:fs/promises');
  const read = path => fs.readFile(new URL(path, import.meta.url), 'utf8');
  const app = JSON.parse(await read('../app.json')).expo;
  const pr = await read('../../.github/workflows/pr-validation.yml');
  const release = await read('../../.github/workflows/build-apk.yml');
  const checksum='6d913c01cf88393c11f9305d3926e5a87ccb997971d61bea0a72d7a5cb6d3057';
  assert.equal(app.version,'1.4.25');
  assert.equal(app.android.versionCode,66);
  assert.equal(app.android.package,'pl.grafikpracy.threegf');
  assert.equal(isNewerVersion(app.version,'1.4.24'),true);
  const gates=pr.split('\n').filter(line => /(?:runs-on:|if:).*github\.event\.pull_request\.number == 166/.test(line));
  assert.equal(gates.length,7);
  for(const line of gates)assert.match(line,/github\.event\.pull_request\.number == 178/);
  for(const line of gates)assert.match(line,/github\.event\.pull_request\.number == 167/);
  assert.match(gates[0],/ubuntu-24\.04/);
  assert.ok(pr.includes('case "$RELEASE_PR" in 161|162|165|166|167|168|177|178)'));
  assert.ok(pr.includes('178) OLD_VERSION=1.4.24; OLD_CODE=65; OLD_SHA='+checksum+'; test "$CURRENT_VERSION" = 1.4.25; test "$CURRENT_VERSION_CODE" = 66 ;;'));
  assert.match(pr,/test "\$\{\{ steps\.web\.outcome \}\}" = success\s+test "\$\{\{ steps\.android\.outcome \}\}" = success/);
  assert.match(release,/1\.4\.25\) RELEASE_PR=178 ;;/);
  assert.match(release,/test "\$VERSION" = "1\.4\.25"/);
  assert.match(release,/steps\.app_version\.outputs\.value \}\}" != "1\.4\.25" \] \|\|\s+\[ "\$\{\{ steps\.app_version\.outputs\.code \}\}" != "66" \] \|\| \[ "\$LATEST_TAG" != "v1\.4\.24" \]/);
  assert.match(release,/\.number==178 and \.merged==true and \.merge_commit_sha==\$sha/);
  assert.match(release,/issues\/178/);
  assert.match(release,/\.created_at>\$merged and \.updated_at==\.created_at/);
  assert.match(release,/test "\$OLD_VERSION" = "1\.4\.24"\s+test "\$OLD_CODE" = "65"/);
  assert.ok(release.includes(checksum+'  $RUNNER_TEMP/app-release.apk'));
  assert.match(release,/RELEASE_NOTES_v1\.4\.25\.md/);
  assert.match(JSON.parse(await read('../package.json')).scripts.test,/tests\/visible-trip-history-export\.test\.mjs/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.25.md'),/1\.4\.24 \(65\)/);
  assert.match(await read('../../RELEASE_NOTES_v1.4.25.md'),/Nie rozszerzono usuwania historii/);
});
