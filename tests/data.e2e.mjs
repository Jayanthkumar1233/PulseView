// Phase 3: parsing, grouping and comparing JSON, on the demo's /data page.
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
  await page.goto(`http://127.0.0.1:${server.address().port}/data`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/data')).id);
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
  await press('Requests');

  await onPage('#read'); await onPage('#save1'); await onPage('#save2'); await onPage('#read');
  for (const id of ['#lines', '#guard', '#bad']) await onPage(id);

  await panel.select('[aria-label=Group]', 'resource'); await wait(150);
  const groups = await panel.$$eval('.rows .group', (g) => g.map((x) => x.innerText.replace(/\s+/g, ' ')));
  assert.ok(groups.some((g) => /profile 4 requests, 1 changed response/.test(g)), groups.join('|'));
  if (shots) await panel.screenshot({ path: `${shots}/p3-groups.png` });
  await panel.select('[aria-label=Group]', 'action'); await wait(150);
  assert.ok((await panel.$$('.rows .group')).length >= 7);
  await panel.select('[aria-label=Group]', ''); await wait(150);

  await press('/api/v1/profile'); // the newest match is the second read
  assert.match(await view(), /Method\s+GET/);
  const text = await view();
  assert.match(text, /2 added, 1 deleted, 2 modified/);
  assert.match(text, /id 9007199254740993 → 9007199254740992/);
  assert.match(text, /\+\s*tags\[0\] "a"/);
  assert.match(text, /−\s*city/);
  assert.match(text, /In between: PUT \/api\/v1\/profile\/settings\./);
  assert.match(text, /field city is gone/);
  if (shots) await panel.screenshot({ path: `${shots}/p3-compare.png` });
  await press('Back');

  await press('/api/v1/profile/settings');
  assert.match(await view(), /saved "blue" → "green"/, 'falls back to the previous call');
  await panel.evaluate(() => [...document.querySelectorAll('.pick button')].find((b) => b.textContent === 'Request').click()); await wait(150);
  assert.match(await view(), /1 added, 1 deleted, 1 modified/);
  assert.match(await view(), /theme "blue" → "green"/);
  if (shots) await panel.screenshot({ path: `${shots}/p3-request.png` });
  await press('Back');

  await press('/api/lines'); assert.match(await view(), /2 JSON lines/); await press('Back');
  await press('/api/guard'); assert.match(await view(), /security prefix[\s\S]*"safe": true/); await press('Back');
  await press('/api/bad'); assert.match(await view(), /not valid/);
  assert.ok(!(await view()).includes('leak-me'));
  assert.deepEqual(errors, []);
  console.log('data passed');
} finally { await browser.close(); server.close(); }
