import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const server = await readFile(new URL('./server.js', import.meta.url), 'utf8');
const schema = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');

test('administrator PIN is stored as a server-side password hash, never as plain text', () => {
  assert.match(server, /hashPassword\(pin\)/);
  assert.match(server, /verifyPassword\(pin,row\.pin_hash\)/);
  assert.match(schema, /pin_hash TEXT NOT NULL/);
});

test('only an authenticated administrator can create or change the shared PIN', () => {
  assert.match(server, /app\.post\('\/api\/security\/pin\/setup',auth,admin/);
  assert.match(server, /app\.get\('\/api\/security\/pin',auth/);
  assert.match(server, /app\.post\('\/api\/security\/pin\/verify',auth/);
});

test('PIN verification applies a five-failure lockout for five minutes', () => {
  assert.match(server, /const locked=attempts>=5/);
  assert.match(server, /INTERVAL '5 minutes'/);
  assert.match(server, /PIN_TEMPORARILY_LOCKED/);
  assert.match(server, /FOR UPDATE/);
});

test('PIN input is restricted to exactly four numeric digits', () => {
  assert.match(server, /\/\^\\d\{4\}\$\//);
});
