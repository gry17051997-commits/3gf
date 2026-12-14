import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const app = await readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
const api = await readFile(new URL('../apiClient.js', import.meta.url), 'utf8');

test('3gf requires administrator PIN before showing its application interface', () => {
  assert.match(app, /if\(!pinUnlocked&&!pinDisabled\)/);
  assert.match(app, /Wymagany PIN administratora/);
  assert.match(app, /setPinUnlocked\(false\)/);
  assert.match(app, /state==='background'/);
});

test('3gf PIN is checked by the central API and never stored in local app storage', () => {
  assert.match(app, /apiVerifyAdminPin\(pinValue\)/);
  assert.match(api, /api\('\/security\/pin\/verify'/);
  assert.doesNotMatch(app, /AsyncStorage\.setItem\([^\n]*adminPin/i);
  assert.match(app, /const PIN_DISABLED_KEY='3gf-local-access-mode-v1'/);
  assert.match(app, /AsyncStorage\.setItem\(PIN_DISABLED_KEY,'true'\)/);
  assert.match(app, /AsyncStorage\.removeItem\(PIN_DISABLED_KEY\)/);
});

test('administrator setup is available only to the admin role', () => {
  assert.match(app, /user\.role==='admin'\s*\?/);
  assert.match(api, /api\('\/security\/pin\/setup'/);
});

test('administrator can change the shared PIN from the authenticated 3gf panel', () => {
  assert.match(app, /user\?\.role!=='admin'/);
  assert.match(app, /saveChangedAdminPin/);
  assert.match(app, /apiSetAdminPin\(pinChangeValue\)/);
  assert.match(app, /ZMIEŃ PIN ADMINISTRATORA/);
  assert.match(app, /setPinChangeValue\(''\)/);
});

test('locked-out administrator can recover the shared PIN only after password reauthentication', () => {
  assert.match(app, /const recoverAdminPin=async/);
  assert.match(app, /apiLogin\(user\.email,pinRecoveryPassword\)/);
  assert.match(app, /verified\.uid!==user\.uid/);
  assert.match(app, /apiSetAdminPin\(pinRecoveryValue\)/);
  assert.match(app, /POTWIERDŹ HASŁEM I ZRESETUJ PIN/);
  assert.match(app, /setPinRecoveryPassword\(''\)/);
  assert.match(app, /!\/\^\[0-9\]\{4\}\$\//);
  assert.equal((app.match(/v\.replace\(\/\[\^0-9\]\/g/g)||[]).length, 2);
});
