// Phase 11: DELETE and PATCH, recordings as files, and light recordings without the debugger.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}`;

// Chrome's own permission question cannot be answered by a test, so this copy may see the demo from the start.
// The folder is ignored by git and written over by each run.
const temp = fileURLToPath(new URL('../release/test', import.meta.url));
const dist = join(temp, 'dist'), files = join(temp, 'files');
mkdirSync(files, { recursive: true });
cpSync(fileURLToPath(new URL('../dist', import.meta.url)), dist, { recursive: true });
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json')));
assert.deepEqual(manifest.optional_host_permissions, ['*://*/*']);
assert.equal(manifest.host_permissions, undefined, 'no site is allowed without asking');
writeFileSync(join(dist, 'manifest.json'), JSON.stringify({ ...manifest, host_permissions: ['*://127.0.0.1/*'] }));

const browser = await puppeteer.launch({ channel: 'chrome', headless: true, pipe: true, enableExtensions: [dist] });
try {
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  await page.goto(`${site}/waste`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/waste')).id);
  const panel = await browser.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  panel.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
  await (await browser.target().createCDPSession()).send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: files });
  await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 });
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  const shot = async (name) => { if (shots) await panel.screenshot({ path: `${shots}/p11-${name}.png` }); };
  const press = async (label, pause = 250) => {
    const found = await panel.evaluate((l) => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(l) || x.ariaLabel === l); b?.click(); return !!b; }, label);
    assert.ok(found, `button ${label}`); await wait(pause);
  };
  const tab = (name) => panel.evaluate((n) => [...document.querySelectorAll('#tabs [role=tab]')].find((b) => b.textContent === n).click(), name).then(() => wait(250));
  const text = (q = '#view') => panel.$eval(q, (v) => v.innerText.replace(/\s+/g, ' '));
  const rows = () => panel.$$eval('.rows tbody tr', (list) => list.map((r) => r.innerText.replace(/\s+/g, ' ')));
  const openRow = async (start) => { await panel.evaluate((s) => [...document.querySelectorAll('.rows tbody tr')].find((r) => r.innerText.replace(/\s+/g, ' ').startsWith(s)).click(), start); await wait(250); };
  const onPage = async (id, pause = 600) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(200); };
  const attached = () => worker.evaluate(async (id) => (await chrome.debugger.getTargets()).find((t) => t.tabId === id).attached, tabId);
  await shot('start');

  // --- DELETE and PATCH ---
  await press('Reload page and record', 1200);
  await onPage('#rename'); await onPage('#remove', 1300); await onPage('#removetwice');
  await shot('timeline');
  assert.match(await text(), /Sent DELETE \/api\/items\/:id, then read \/api\/items\./);
  await tab('Requests');
  assert.equal((await rows()).filter((r) => r.startsWith('DELETE /api/items/11 204')).length, 3);
  await shot('requests');
  await openRow('PATCH /api/items/11 200');
  const patch = await text();
  assert.match(patch, /Proven\./); assert.match(patch, /"name": "Tea"/);
  assert.ok(!patch.includes('patch-secret'), 'the password in a PATCH is hidden');
  await press('Back');
  await tab('Dashboard');
  assert.match(await text(), /DELETE \/api\/items\/:id was sent 2 times within a second .*nothing left to delete/);
  await shot('dashboard');

  // --- Save as a file, close, open it again ---
  await tab('Requests');
  const before = await rows();
  await press('Save file', 800);
  assert.match(await text('#notice'), /Saved as a file\. Passwords and tokens are hidden/);
  const saved = readdirSync(files).filter((f) => /\.pulseview.*\.json$/.test(f)).map((f) => join(files, f)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
  assert.ok(saved, 'a file was saved');
  assert.ok(!readFileSync(saved, 'utf8').includes('patch-secret'));
  await press('Stop'); await press('Close');
  await panel.waitForSelector('#saved li');
  const picker = await panel.$('input[type=file]');
  writeFileSync(join(files, 'wrong.json'), '{"a":1}');
  await picker.uploadFile(join(files, 'wrong.json')); await wait(300);
  assert.match(await text('#notice'), /not a PulseView recording/);
  await picker.uploadFile(saved); await wait(500);
  assert.match(await text('#bar'), /File: Waste lab/);
  assert.deepEqual(await rows(), before);
  await tab('Dashboard'); assert.match(await text(), /nothing left to delete/);
  await press('Clear'); await press('Close');
  await panel.waitForSelector('#saved li');
  assert.equal((await panel.$$('#saved li')).length, 1, 'clearing an opened file leaves the saved recording alone');

  // --- Light recording ---
  const debugged = () => worker.evaluate((id) => chrome.debugger.sendCommand({ tabId: id }, 'Page.enable').then(() => true, (e) => e.message), tabId);
  await press('Light recording', 1500);
  assert.match(String(await debugged()), /not attached/i, 'the debugger is not used');
  assert.match(await text('#notice'), /Light recording: no clicks, bodies or headers/);
  assert.ok((await rows()).some((r) => r.startsWith('GET /waste 200')), 'the page itself');
  await onPage('#rename'); await onPage('#removetwice'); await onPage('#twice'); await onPage('#list', 900);
  const list = await rows();
  for (const start of ['PATCH /api/items/11 200', 'DELETE /api/items/11 204', 'POST /api/pay 200', 'GET /api/items 200']) assert.ok(list.some((r) => r.startsWith(start)), `${start} in ${list.join('\n')}`);
  assert.equal(list.filter((r) => /GET \/api\/items\/\d+ 200/.test(r)).length, 6);
  const took = Number(/(\d+) ms/.exec(list.find((r) => r.startsWith('POST /api/pay')))[1]);
  assert.ok(took >= 110 && took < 400, `the time is plausible: ${took}`);
  await shot('light');
  await openRow('PATCH /api/items/11');
  const seen = await text();
  assert.match(seen, /Not known\. A light recording does not follow user actions/); assert.match(seen, /Not seen by a light recording/);
  assert.ok(!/Tea|patch-secret/.test(seen));
  await shot('light-detail');
  await press('Back');
  await tab('Dashboard');
  assert.ok(!/sent 2 times/.test(await text()), 'requests with unknown bodies are not called duplicates');
  await tab('Speed'); assert.match(await text(), /\/api\/pay/);
  await tab('Timeline'); await shot('light-timeline');
  await press('Pause'); const paused = await text('#vitals'); await onPage('#rename'); assert.equal(await text('#vitals'), paused); await press('Resume');
  await wait(1200); await press('Stop');
  const count = await text('#vitals'); await onPage('#rename'); assert.equal(await text('#vitals'), count, 'stopped means stopped');
  await press('Close');
  await panel.waitForSelector('#saved .open');
  await panel.evaluate(() => document.querySelector('#saved .open').click()); await wait(400);
  assert.match(await text('#notice'), /Light recording/, 'a saved light recording says what it is');
  await press('Close');

  // A light recording gives way to a full one
  await press('Light recording', 1200); await press('Record everything', 1200);
  assert.equal(await debugged(), true);
  assert.match(await text('#bar'), /Recording/);
  await press('Settings'); await shot('settings');
  assert.match(await text('#allowed'), /127\.0\.0\.1/);
  assert.deepEqual(errors, []);
  console.log('light passed');
} finally { await browser.close(); server.close(); }
