// Phase 9: which APIs are fast and slow, why, and what changed, checked against APIs of known speed.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await puppeteer.launch({ channel: 'chrome', headless: true, pipe: true, enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))] });
try {
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/speed`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/speed')).id);
  const panel = await browser.newPage(), errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  panel.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
  await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 });
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  const press = async (label) => { assert.ok(await panel.evaluate((l) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(l)); b?.click(); return !!b; }, label), label); await wait(250); };
  const text = (q = '#view') => panel.$eval(q, (v) => v.innerText.replace(/\s+/g, ' '));
  const apis = () => panel.$$eval('button.api', (list) => list.map((b) => b.innerText.replace(/\s+/g, ' ')));
  const visit = async () => { await page.bringToFront(); await page.click('#visit'); await page.waitForFunction(() => document.getElementById('out').textContent === 'Done'); await wait(200); await panel.bringToFront(); await wait(300); };

  await page.reload();
  await press('Reload page and record'); await wait(1200);
  await press('Speed');
  await visit();
  let list = await apis();
  assert.match(list[0], /GET \/api\/speed\/report Slow, 1 call 1\.\d+ s/, 'slowest first');
  const row = (path) => list.find((r) => r.includes(path));
  assert.match(row('/speed/export'), /OK/); assert.match(row('/speed/search'), /OK/);
  assert.match(row('/speed/orders'), /Fast, 4 calls/); assert.match(row('/speed/status'), /Fast/);
  assert.match(await text('.headline'), /5 APIs: 1 slow, 2 OK, 2 fast\. The slowest is GET \/api\/speed\/report/);
  assert.match(await text('#one'), /report, call by call .*Slow\. Mostly waiting for the server/);
  assert.match(await text('#changes'), /No API got clearly slower/);

  await press('/api/speed/export');
  assert.match(await text('#one'), /Mostly download \((5|6|7)\d\d ms of/);

  // The change is noticed while recording, and opens by itself.
  await page.bringToFront(); await page.click('#release'); await visit();
  assert.match(await text('#changes'), /▲ Slower GET \/api\/speed\/orders: latest 3 calls typically 4\d\d ms, earlier \d\d ms/);
  assert.match((await apis()).find((r) => r.includes('/orders')), /Fast, 8 calls, ▲ now 4\d\d ms/);
  await press('▲ Slower');
  assert.match(await text('#one'), /speed\/orders, call by call/);
  assert.equal((await panel.$$('.shafts button')).length, 8);
  if (shots) {
    const shot = async (name, width, height, scheme) => { await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]); await panel.setViewport({ width, height, deviceScaleFactor: 1 }); await wait(300); await panel.screenshot({ path: `${shots}/${name}.png` }); };
    await shot('p9-dark', 1300, 1150, 'dark'); await shot('p9-light', 1300, 1150, 'light'); await shot('p9-narrow', 420, 1300, 'light');
    await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 });
  }

  // Limits are the developer's choice and are remembered.
  await panel.select('[aria-label="Slow from"]', '300'); await wait(300);
  assert.match(await text('.headline'), /3 slow/);
  assert.equal(await panel.evaluate(async () => (await chrome.storage.local.get('slowMs')).slowMs), 300);

  // A column narrows everything to that time.
  await panel.evaluate(() => { const c = [...document.querySelectorAll('.col[tabindex]')].at(-1); c.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); }); await wait(250);
  list = await apis(); assert.ok(list.length < 6 && list.length > 0, String(list)); await press('Show all');

  // From a call to its details and back, and to the list.
  await panel.click('.shafts button:last-of-type'); await wait(250);
  assert.match(await text(), /Status 200/); await press('Back');
  await press('Show these requests in the list');
  assert.ok((await panel.$$eval('.rows tbody tr.go', (l) => l.map((r) => r.innerText))).every((r) => r.includes('/api/speed/')));

  // Also compared with the recording before.
  await press('Stop'); await press('Record again'); await wait(1200); await press('Speed');
  await page.bringToFront(); await page.click('#release'); await visit();
  assert.match(await text('#changes'), /▲ Slower GET \/api\/speed\/orders: typically 4\d\d ms, in the other recording \d\d+ ms/);
  assert.deepEqual(errors, []);
  console.log('speed passed');
} finally { await browser.close(); server.close(); }
