import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../apiClient.js', import.meta.url), 'utf8')
  .replace(/^import AsyncStorage .*$/m, '')
  .replace(/^export /gm, '');
const makePost = new Function('process', 'fetch', 'AsyncStorage', source + '\nreturn apiPostGps;');
const origin = 'https://synthetic.invalid';
const code = 'DEVICE_NOT_ASSIGNED';

for (const status of [401, 500]) {
  for (const malformed of [false, true]) {
    test('apiPostGps HTTP ' + status + (malformed ? ' malformed JSON' : ' same error code'), async t => {
      const calls = [];
      const post = makePost({env:{EXPO_PUBLIC_API_URL:origin}}, async (url, options) => {
        calls.push([url, options.method]);
        return new Response(malformed ? '{' : JSON.stringify({error:code}), {status});
      }, {});
      await assert.rejects(post({pointId:'synthetic'}, 'fixture'), error => {
        const http = error.status ?? error.statusCode ?? error.response?.status;
        const structured = error.code ?? error.response?.data?.error;
        const expected = malformed ? 'GPS_API_INVALID_RESPONSE' : code;
        // Expose missing metadata without making its absence a requirement.
        t.diagnostic(JSON.stringify({message:error.message, status:http ?? null, code:structured ?? null}));
        if (http != null) assert.equal(http, status);
        assert.ok(error.message === expected || structured === expected);
        return true;
      });
      assert.deepEqual(calls, [[origin + '/api/gps', 'POST']]);
    });
  }
}
