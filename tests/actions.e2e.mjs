// Phase 5: tracking and explaining user actions, on the demo's /actions page.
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
  await panel.waitForSelector('#start .primary:enabled');
  const press = async (label) => {
    await panel.evaluate((l) => [...document.querySelectorAll('button')].find((b) => b.textContent.includes(l)).click(), label);
    await wait(200);
  };
  const rows = () => panel.$$eval('.rows tbody tr', (list) => list.map((r) => r.innerText.replace(/\s+/g, ' ')));
  const view = () => panel.$eval('#view', (v) => v.innerText);
  const onPage = async (id, pause = 500) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(150); };

  await press('Reload page and record'); await wait(1500);
  await press('Timeline');

  const steps = () => panel.$$eval('.step', (list) => list.map((s) => s.innerText.replace(/\s+/g, ' ')));
  const step = async (re) => { const all = await steps(); const s = all.find((x) => re.test(x)); assert.ok(s, `${re} in\n${all.join('\n')}`); return s; };
  const text = async () => (await view()).replace(/\s+/g, ' ');

  await onPage('#join'); // empty required field: the browser blocks it
  await step(/Clicked “Join”: form not submitted, check Email/);
  await onPage('#boom'); await step(/Clicked “Crash”: the page’s code failed/);
  await onPage('#route'); await step(/Clicked “Open orders”: went to \/orders\?page=2/);
  await onPage('#inline'); assert.match(await step(/Clicked “Inline handler”/), /Link: proven/, 'inline handlers are traced');
  await onPage('#late'); assert.match(await step(/Clicked “Crash later”/), /\/api\/cart\. Link: proven.*Error in the page’s code: TypeError/);
  await onPage('#chain', 2300);

  await page.bringToFront();
  await page.type('[name=email]', 'me@x.test'); await page.type('[name=secret]', 'hunter2');
  await page.keyboard.press('Enter'); await wait(700);
  await panel.bringToFront(); await wait(200);
  await step(/Submitted “signup” with Enter .*POST \/api\/login.*Went to \/welcome\. Link: proven/);
  if (shots) await panel.screenshot({ path: `${shots}/p5-timeline.png` });

  // Explanations
  await press('Submitted “signup”');
  assert.match(await text(), /Element form#signup > .*input\[name=secret\]/);
  assert.match(await text(), /The form “signup” was submitted with 2 fields: Email and Secret word\./);
  assert.match(await text(), /The address changed to \/welcome\./);
  assert.ok(!/hunter2|me@x\.test|csrf/.test(await panel.evaluate(() => document.documentElement.outerHTML)), 'no typed values or hidden fields');
  await press('Back');
  await press('Clicked “Checkout”');
  const tale = await text();
  assert.match(tale, /At once: PUT \/api\/cart\..*When PUT \/api\/cart finished: GET \/api\/cart and GET \/api\/recommendations\..*4\d\d ms after GET \/api\/recommendations finished: GET \/api\/products\..*Everything it asked for had arrived/);
  assert.match(tale, /GET \/api\/cart came back different: note is new/);
  if (shots) await panel.screenshot({ path: `${shots}/p5-explain.png` });
  await press('When PUT /api/cart finished'); assert.match(await text(), /Method GET/);
  await press('Clicked “Checkout”'); assert.match(await text(), /What happened/, 'a request leads back to its action');
  await press('Back'); await press('Back'); await press('Back');
  await press('Clicked “Crash”:');
  assert.match(await text(), /stopped with an error: TypeError: Cannot read properties of undefined .*\(actions:\d+\)/);
  await press('Back');

  // Order and filters
  const titles = async () => (await steps()).map((s) => /(Loaded|Clicked “[^”]+|Typed|Submitted)/.exec(s)?.[1]).filter(Boolean);
  const newest = await titles();
  await panel.select('[aria-label=Order]', 'old'); await wait(200);
  assert.deepEqual(await titles(), newest.toReversed());
  assert.equal(newest.at(-1), 'Loaded');
  const gap = () => panel.$eval('#view', (v) => v.scrollHeight - v.scrollTop - v.clientHeight);
  assert.ok(await gap() < 5, 'oldest first stays at the end');
  await panel.select('[aria-label=Activity]', 'problem'); await wait(200);
  assert.deepEqual(await titles(), ['Clicked “Join', 'Clicked “Crash', 'Clicked “Crash later']);
  await panel.select('[aria-label=Activity]', 'form'); await wait(200);
  assert.deepEqual(await titles(), ['Clicked “Join', 'Submitted']);
  await panel.select('[aria-label=Activity]', ''); await panel.select('[aria-label=Order]', 'new');

  // A classic form that loads a new page
  await onPage('#post', 900);
  assert.match(await step(/Clicked “Send note”, submitting “classic”/), /Sent POST \/thanks/);
  assert.deepEqual(errors, []);
  console.log('actions passed');
} finally { await browser.close(); server.close(); }
