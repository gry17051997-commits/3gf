const { chromium } = require(process.env.RUNNER_TEMP + '/pw/node_modules/playwright');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
(async () => {
  const cert = process.env.RUNNER_TEMP + '/qa-expo-cert.pem';
  const pem = execFileSync('openssl',['x509','-in',cert,'-pubkey','-noout']);
  const der = execFileSync('openssl',['pkey','-pubin','-outform','DER'],{input:pem});
  const pin = require('node:crypto').createHash('sha256').update(der).digest('base64');
  // Only the ephemeral fixture certificate public-key pin is accepted; no blanket TLS bypass.
  const browser = await chromium.launch({args:['--ignore-certificate-errors-spki-list='+pin]});
  try {
    const context = await browser.newContext({serviceWorkers:'block'});
    const origins = new Set(['https://127.0.0.1:18443','https://127.0.0.1:18444']);
    await context.route('**/*', route => origins.has(new URL(route.request().url()).origin)
      ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto('https://127.0.0.1:18443');
    await page.getByText('QA EXPO FETCH PASS',{exact:true}).waitFor({timeout:90000});
    assert.equal(await page.getByText('QA EXPO FETCH PASS',{exact:true}).count(),1);
    console.log('WWW actual Chromium PASS');
    await context.close();
  } finally { await browser.close(); }
})().catch(err => {console.error(err); process.exitCode=1;});
