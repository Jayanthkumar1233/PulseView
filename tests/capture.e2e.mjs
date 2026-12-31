// Phase 2: capture completeness, live updates and filtering, on the demo's /lab page.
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
  await page.goto(`http://127.0.0.1:${server.address().port}/lab`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/lab')).id);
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
  await press('Requests');

  // Live: the row appears at once and its timer runs until the response arrives.
  await onPage('#slow', 300);
  const time = () => panel.evaluate(() => [...document.querySelectorAll('.rows tr')].find((r) => r.innerText.includes('/api/slow')).cells[3].innerText);
  const first = await time(); await wait(400); const second = await time();
  assert.notEqual(first, second, 'the timer runs');
  assert.match((await rows()).find((r) => r.includes('/api/slow')), /…/);
  await panel.select('[aria-label=Status]', 'pending'); await wait(150);
  assert.equal((await rows()).length, 1);
  if (shots) await panel.screenshot({ path: `${shots}/p2-pending.png` });
  await press('Reset filters'); await wait(2300);
  assert.match((await rows()).find((r) => r.includes('/api/slow')), /200 2\.\d+ s/);

  await onPage('#big'); await onPage('#broken'); await onPage('#hop'); await onPage('#query'); await onPage('#work');
  await page.bringToFront();
  const frame = page.frames().find((f) => f.url().endsWith('/frame'));
  await frame.click('#pay'); await wait(500); await panel.bringToFront(); await wait(200);
  const all = await rows();
  const has = (re) => assert.ok(all.some((r) => re.test(r)), `${re} in\n${all.join('\n')}`);
  has(/POST localhost:\d+\/api\/pay 200 .*Clicked “Pay in iframe”/);
  has(/GET \/api\/from-worker 200/);
  has(/PUT \/api\/broken 500 .*Clicked “Server error”/);
  has(/GET \/api\/old 302 .*Clicked “Redirect”/);
  has(/GET \/api\/products 200 .*Clicked “Redirect”/);
  if (shots) await panel.screenshot({ path: `${shots}/p2-requests.png` });

  await panel.select('[aria-label=Status]', '5'); await wait(150);
  assert.equal((await rows()).length, 1);
  assert.match(await panel.$eval('.count', (c) => c.innerText), new RegExp(`^1 of ${all.length}$`));
  if (shots) await panel.screenshot({ path: `${shots}/p2-filtered.png` });
  await press('Reset filters');
  await panel.select('[aria-label=Duration]', '1000'); await wait(150);
  assert.deepEqual((await rows()).filter((r) => !r.includes('/api/slow')), []);
  await press('Reset filters');
  await panel.type('#filters input', 'iframe post'); await wait(150);
  assert.equal((await rows()).length, 1);
  await press('/api/pay');
  assert.match(await view(), /Proven\./, 'actions inside the iframe are traced');
  assert.match(await view(), /"amount": 5[\s\S]*"paid": 5/);
  await press('Back'); await press('Reset filters');

  await press('/api/upload');
  assert.match(await view(), /"marker": "big-body"/, 'large request bodies are recorded');
  await press('Back'); await press('/api/products?q=tea');
  assert.match(await view(), /Query parameters\s+q\s+tea\s+page\s+2/);
  assert.match(await view(), /Type\s+Fetch, application\/json\s+Transferred\s+\d+ B/);
  if (shots) await panel.screenshot({ path: `${shots}/p2-detail.png` });
  await press('Back');

  await press('Clear');
  assert.match(await view(), /No requests yet/);
  await onPage('#query');
  assert.equal((await rows()).length, 1, 'recording goes on after clearing');
  assert.deepEqual(errors, []);
  console.log('capture passed');
} finally { await browser.close(); server.close(); }
