import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {authTheme} from '../ui/authTheme.js';
import {getPinFieldErrors} from '../ui/authFieldErrors.js';

const luminance = hex => {
  const channels = hex.match(/[0-9a-f]{2}/gi).map(value => parseInt(value, 16) / 255);
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
};
const contrast = (foreground, background) => {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
};

test('auth visual tokens keep text readable and controls touch-sized', () => {
  assert.ok(contrast(authTheme.color.text, authTheme.color.primary) >= 4.5);
  assert.ok(contrast(authTheme.color.muted, authTheme.color.canvas) >= 4.5);
  assert.ok(contrast(authTheme.color.text, authTheme.color.errorSurface) >= 4.5);
  assert.ok(authTheme.control.minHeight >= 48);
  assert.ok(authTheme.control.touchTarget >= 48);
});

test('existing PIN validation messages are attached to the relevant field', () => {
  assert.deepEqual(getPinFieldErrors('PIN musi zawierać dokładnie 4 cyfry.', 'setup'), {
    pin: 'PIN musi zawierać dokładnie 4 cyfry.',
  });
  assert.deepEqual(getPinFieldErrors('Wpisane kody PIN nie są identyczne.', 'recovery'), {
    confirmation: 'Wpisane kody PIN nie są identyczne.',
  });
  assert.deepEqual(getPinFieldErrors('Zbyt wiele błędnych prób. Dostęp zablokowany na 5 minut.', 'verify'), {
    pin: 'Zbyt wiele błędnych prób. Dostęp zablokowany na 5 minut.',
  });
  assert.deepEqual(getPinFieldErrors('Nieprawidłowe hasło administratora.', 'recovery'), {
    password: 'Nieprawidłowe hasło administratora.',
  });
  assert.deepEqual(getPinFieldErrors('Błąd serwera.', 'change'), {});
});

test('auth controls expose visible field labels, focus, busy and error accessibility', async () => {
  const source = await readFile(new URL('../ui/AuthComponents.js', import.meta.url), 'utf8');
  assert.match(source, /<Text style={s\.label}>{label}<\/Text>/);
  assert.match(source, /accessibilityLabel={label}/);
  assert.match(source, /focused && s\.inputFocused/);
  assert.match(source, /focused && s\.buttonFocused/);
  assert.match(source, /accessibilityRole="alert"/);
  assert.match(source, /keyboardShouldPersistTaps="handled"/);
  assert.match(source, /behavior={Platform\.OS === 'ios' \? 'padding' : 'height'}/);
});

test('auth UI refactor preserves active auth and PIN API calls and critical messages', async () => {
  const source = await readFile(new URL('../TelematicsApp.js', import.meta.url), 'utf8');
  for (const fragment of [
    'apiLogin(email.trim(),password)',
    'apiSetAdminPin(pinValue)',
    'apiVerifyAdminPin(pinValue)',
    'apiLogin(user.email,pinRecoveryPassword)',
    'apiSetAdminPin(pinRecoveryValue)',
    'Nieprawidłowy e-mail lub hasło.',
    'Zbyt wiele błędnych prób. Dostęp zablokowany na 5 minut.',
    'Potwierdź to samo konto administratora, na którym jesteś zalogowany.',
  ]) assert.ok(source.includes(fragment), `Missing preserved auth behavior: ${fragment}`);
});
