// Phase 4: the dashboard, checked against the known traffic of the demo's /traffic page.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await puppeteer.launch({
  channel: 'chrome', headless: true, pipe: true, enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))],
});
try {
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/traffic`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/traffic')).id);
  const panel = await browser.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  panel.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
  await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 2 });
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  const press = async (label) => {
    await panel.evaluate((l) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(l)).click(), label);
    await wait(200);
  };
  const rows = () => panel.$$eval('.rows tbody tr', (list) => list.map((r) => r.innerText.replace(/\s+/g, ' ')));
  const view = () => panel.$eval('#view', (v) => v.innerText);
  const onPage = async (id, pause = 500) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(150); };

  await page.reload(); // the first load after Chrome starts can be slower than anything measured here
  await press('Reload page and record'); await wait(1500);
  await press('Dashboard');

  await onPage('#mix', 3600);
  const text = (await view()).replace(/\s+/g, ' ');
  // 1 page + 6 products + 2 recommendations + 3 coupons + 1 broken + 1 dropped
  assert.match(text, /14 requests to 6 endpoints\. 5 failed, most often POST \/api\/coupon \(422 Unprocessable Entity: Coupon expired\)/);
  assert.match(text, /slowest endpoint is GET \/api\/recommendations at [78]\d\d ms on average/);
  assert.match(text, /GET 10 POST 3 PUT 1/);
  assert.match(text, /2xx success 9 3xx redirect 0 4xx client error 3 5xx server error 1 No complete response 1/);
  assert.match(text, /POST \/api\/coupon: 422 Unprocessable Entity: Coupon expired, 3 times \(last: Clicked “Make traffic”/);
  assert.match(text, /GET \/api\/dropped: connection dropped/);
  assert.match(text, /No endpoint averages 1 s or more/);
  assert.match(text, /Longest waits .*2 Clicked “Make traffic”, 13 requests [1-3]\.\d+ s/);

  // The shown average must equal the average of the durations in the Requests table.
  const shown = await panel.$eval('.tiles div:nth-child(2) dd', (e) => e.innerText);
  await press('Requests');
  const times = (await rows()).filter((r) => !r.includes('/api/dropped')).map((r) => { const m = /([\d.]+) (ms|s) /.exec(r); return m[1] * (m[2] === 's' ? 1000 : 1); });
  assert.equal(times.length, 13);
  assert.ok(Math.abs(times.reduce((a, b) => a + b) / 13 - parseFloat(shown)) <= 2, `${shown} vs ${times}`);
  await press('Dashboard');
  if (shots) {
    await panel.setViewport({ width: 420, height: 1900, deviceScaleFactor: 1.5 }); await wait(200);
    await panel.screenshot({ path: `${shots}/p4-narrow.png` });
    await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
    await panel.setViewport({ width: 1000, height: 1300, deviceScaleFactor: 1.2 }); await wait(200);
    await panel.screenshot({ path: `${shots}/p4-wide.png` });
    await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 2 }); await wait(200);
  }

  await panel.select('[aria-label="Slow from"]', '500'); await wait(150);
  assert.match(await view(), /1 endpoint averages 500 ms or more/);
  await press('4xx client error');
  assert.equal((await rows()).length, 3, 'a bar opens the matching requests');
  await press('Dashboard'); await press(', show');
  assert.equal((await rows()).length, 5);
  await press('Dashboard'); await press('POST /api/coupon: 422');
  assert.match(await view(), /Status\s+422/);
  await press('Dashboard'); await press('2 Clicked');
  assert.match(await panel.$eval('#tabs [aria-selected=true]', (t) => t.innerText), /Timeline/);

  await press('Dashboard'); await onPage('#more');
  assert.match((await view()).replace(/\s+/g, ' '), /15 requests to 6 endpoints/, 'the dashboard is live');
  assert.deepEqual(errors, []);
  console.log('dashboard passed');
} finally { await browser.close(); server.close(); }
