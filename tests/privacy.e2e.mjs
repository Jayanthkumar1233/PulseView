// Privacy settings, on the demo's /actions page.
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
  await page.goto(`http://127.0.0.1:${server.address().port}/actions`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/actions')).id);
  const panel = await browser.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  panel.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
  await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 2 });
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start button:enabled');
  const press = async (label) => {
    await panel.evaluate((l) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(l)).click(), label);
    await wait(200);
  };
  const rows = () => panel.$$eval('.rows tbody tr', (list) => list.map((r) => r.innerText.replace(/\s+/g, ' ')));
  const view = () => panel.$eval('#view', (v) => v.innerText);
  const onPage = async (id, pause = 500) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(150); };

  const html = () => panel.evaluate(() => document.documentElement.outerHTML);
  const settings = () => panel.click('[aria-label=Settings]');
  const check = (label) => panel.evaluate((l) => [...document.querySelectorAll('label')].find((x) => x.textContent.includes(l)).click(), label);
  if (shots) await panel.screenshot({ path: `${shots}/p6-start.png` });

  await settings(); await wait(150);
  await check('Hide email addresses'); await panel.type('#fields', 'note, user'); await wait(200);
  if (shots) await panel.screenshot({ path: `${shots}/p6-settings.png` });
  await press('Back');
  await press('Reload page and record'); await wait(1200);
  await onPage('#chain', 2300);
  await press('PUT /api/cart');
  assert.match(await view(), /"note": "\[hidden\]"/);
  await press('Back');

  // Bodies off: everything else keeps working
  await settings(); await check('Record request and response bodies'); await wait(200); await settings();
  await onPage('#late');
  await press('/api/cart');
  assert.match(await view(), /Not recorded\. Recording bodies is turned off/);
  assert.match(await view(), /Proven\./);
  await press('Back');

  // Excluded while recording: nothing more is added
  await settings(); await panel.type('#sites', '127.0.0.1'); await wait(200); await settings();
  const before = await panel.$eval('#vitals', (v) => v.innerText);
  await onPage('#inline'); await onPage('#boom');
  assert.equal(await panel.$eval('#vitals', (v) => v.innerText), before);
  await press('Stop'); await panel.reload(); await panel.waitForSelector('#start');
  await panel.waitForSelector('.blocked');
  assert.match(await panel.$eval('#start', (v) => v.innerText), /You excluded this site in Settings/, 'settings are kept, the recording is not');
  assert.equal(await panel.$('#start button:enabled'), null);
  const stored = await panel.evaluate(() => chrome.storage.local.get(null));
  assert.deepEqual(Object.keys(stored).sort(), ['blockedSites', 'bodies', 'hiddenFields', 'personal'], 'only settings are stored');

  await settings(); await wait(150); await check('Light'); await wait(150);
  assert.equal(await panel.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
  assert.deepEqual(errors, []);
  console.log('privacy passed');
} finally { await browser.close(); server.close(); }
