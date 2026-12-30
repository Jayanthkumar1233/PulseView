// Flow, advice, comparing two recordings, and exports, on the demo's /shop page.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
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
  await page.goto(`http://127.0.0.1:${server.address().port}/shop`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/shop')).id);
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

  const all = async () => (await view()).replace(/\s+/g, ' ');
  if (shots) await panel.screenshot({ path: `${shots}/p7-start.png` });
  await press('Reload page and record'); await wait(1000);
  await onPage('#order', 1700); await onPage('#stock', 500);
  await press('Clicked “Place order”');
  const detail = await all();
  assert.match(detail, /Uses id from POST \/api\/shop\/orders/);
  assert.match(detail, /Uses lines\[0\]\.productId from GET \/api\/shop\/orders\/:id/);
  assert.match(detail, /GET \/api\/shop\/rates waited [12]\d\d ms for GET \/api\/shop\/orders\/:id up to [12]\d\d ms faster/);
  assert.match(detail, /products\/:id was called 5 times, once per item/);
  if (shots) await panel.screenshot({ path: `${shots}/p7-flow.png` });

  // Exports
  const copied = async (label) => { await panel.evaluate(() => { window.copied = ''; navigator.clipboard.writeText = async (t) => { window.copied = t; }; }); await press(label); return panel.evaluate(() => window.copied); };
  assert.match(await copied('Copy report'), /^## Clicked “Place order”[\s\S]*\| Uses id from POST/);
  await press('Back');
  const spec = await copied('Copy as test');
  assert.match(spec, /page\.goto\('http:\/\/127\.0\.0\.1:\d+\/shop'\)[\s\S]*#order[\s\S]*#stock/);
  if (process.env.SPEC) writeFileSync(process.env.SPEC, spec);

  // Change the code, record again, repeat
  await page.bringToFront(); await page.click('#version'); await panel.bringToFront();
  await press('Stop'); await press('Record again'); await wait(1000);
  await press('Dashboard');
  await onPage('#order', 1700);
  assert.match(await all(), /1 of \d actions behaves differently\. 1 action not repeated yet\..*No longer sent: POST \/api\/shop\/audit/);
  await onPage('#stock', 500);
  assert.match(await all(), /2 of \d actions behave differently\..*GET \/api\/shop\/stock answers in another shape: left went from number to string/);
  assert.match(await all(), /What could be better GET \/api\/shop\/rates waited/);
  if (shots) await panel.screenshot({ path: `${shots}/p7-compare.png` });
  await press('Timeline'); await press('Clicked “Check stock”');
  assert.match(await all(), /Compared with the last recording/);
  await press('Back');
  await panel.setViewport({ width: 1280, height: 800 }); await wait(400);
  assert.match(await panel.$eval('#latest', (v) => v.innerText), /Check stock/);
  await press('Clicked “Place order”'); await wait(200);
  if (shots) await panel.screenshot({ path: `${shots}/p7-wide.png` });
  await press('Clear'); await press('Dashboard');
  assert.equal(await panel.$('#regression'), null, 'Clear also forgets the last recording');
  assert.deepEqual(errors, []);
  console.log('flow passed');
} finally { await browser.close(); server.close(); }
