// Loads the real extension in the installed Chrome and drives the demo shop. Run: npm run e2e
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS; // optional folder for screenshots
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await puppeteer.launch({
  channel: 'chrome', headless: true, pipe: true, enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))],
});
try {
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('page: ' + e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.startsWith('http://127')).id);
  const openPanel = async () => {
  const panel = await browser.newPage();
  panel.on('pageerror', (e) => errors.push('panel: ' + e.message));
  panel.on('console', (m) => m.type() === 'error' && errors.push('panel console: ' + m.text()));
  await panel.setViewport({ width: 420, height: 900, deviceScaleFactor: 2 });
  await panel.goto(worker.url().replace("background.js", `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  return panel;
  };
  let panel = await openPanel();
  const shot = async (name) => { if (shots) { await panel.bringToFront(); await wait(250); await panel.screenshot({ path: `${shots}/${name}.png` }); } };
  const press = (text, root = '') => panel.evaluate((t, q) => {
    const b = [...document.querySelectorAll(`${q} button`)].find((x) => x.textContent.includes(t));
    if (!b) throw new Error('no button: ' + t);
    b.click();
  }, text, root);
  const step = (title) => panel.evaluate((t) => [...document.querySelectorAll('.step')].find((s) => s.querySelector('h2').textContent.startsWith(t))?.innerText ?? '', title);

  await shot('0-start');
  await press('Reload page and record');
  await wait(4500);
  await page.bringToFront();
  for (const [id, pause] of [['#add', 800], ['#add', 800], ['#save', 2000], ['#coupon', 700], ['#late', 3400], ['#idle', 400]]) {
    await page.click(id); await wait(pause);
  }
  await page.type('#search', 'latte', { delay: 60 }); await wait(900);
  await page.type('#login [name=user]', 'me@x.test'); await page.type('#login [name=password]', 'hunter2');
  await page.keyboard.press('Enter'); await wait(900);
  await panel.bringToFront(); await wait(300);

  assert.match(await step('Loaded /'), /\/api\/cart/);
  const add = await step('Clicked “Add coffee”');
  assert.match(add, /Sent POST \/api\/cart\/items, then read \/api\/cart\. Link: proven/);
  assert.match(add, /total 12 → 24/);
  const save = await step('Clicked “Save cart”');
  assert.match(save, /new field note \(string\)/);
  assert.match(save, /recommendations was sent 2 times/);
  assert.match(await step('Clicked “Apply coupon”'), /422/);
  const late = await step('Clicked “Slow refresh”');
  assert.match(late, /GET \/api\/cart/, 'a request 2.5 s after the click is still linked');
  assert.match(late, /Link: proven/);
  assert.doesNotMatch(late, /notifications/, 'polling is not blamed on the click');
  assert.match(await step('Clicked “Do nothing”'), /no requests/);
  assert.match(await step('Typed in “Search products”'), /\/api\/products.*Link: proven/s);
  assert.match(await step('Submitted “login” with Enter'), /POST \/api\/login.*Link: proven/s);
  assert.match(await step('Background'), /notifications/);
  await shot('1-story');

  await press('Requests', '#tabs'); await wait(200); await shot('2-requests');
  await press('/api/login', '.rows'); await wait(200);
  const detail = await panel.$eval('.detail', (d) => d.innerText);
  assert.match(detail, /Status\s+200/); assert.match(detail, /Duration\s+2\d\d ms/);
  assert.ok(!/hunter2|super-secret-token/.test(await panel.evaluate(() => document.documentElement.outerHTML)), 'secrets are hidden');
  assert.match(detail, /\[hidden\]/);
  await press('Requests', '#tabs'); await wait(200);
  await press('/api/cart', '.rows'); await wait(200); await shot('3-detail');
  await press('Dashboard', '#tabs'); await wait(200); await shot('4-dashboard');
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
  await shot('5-dashboard-dark'); await press('Timeline', '#tabs'); await shot('6-story-dark');

  await panel.close(); await wait(500);
  const attached = () => worker.evaluate((tabId) => chrome.debugger.sendCommand({ tabId }, 'Page.enable').then(() => true, () => false), tabId);
  assert.equal(await attached(), false, 'closing the panel stops debugging');

  // Second recording: light theme, no reload, then a navigation, on a page with a strict CSP.
  await page.goto(`http://127.0.0.1:${server.address().port}/strict`);
  panel = await openPanel();
  await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
  await press('Record without reloading'); await wait(500);
  await page.bringToFront(); await page.click('#prop'); await wait(400);
  await panel.bringToFront(); await wait(200);
  assert.match(await step('Clicked “Prop”'), /Read \/api\/cart\. Link: likely/);
  assert.match(await panel.$eval('#notice', (n) => n.innerText), /timing only/);
  await press('Reload page', '#notice'); await wait(800);
  await page.bringToFront(); await page.click('#prop'); await wait(400); await page.click('#removed'); await wait(400);
  await page.click('#link'); await wait(1500);
  await panel.bringToFront(); await wait(200);
  assert.match(await step('Loaded /strict'), /GET \/strict/, 'the reload is not blamed on the click before it');
  assert.match(await step('Clicked “Prop”'), /Link: proven/, 'element.onclick is traced');
  assert.match(await step('Clicked “Removed”'), /no requests/, 'removeEventListener still works');
  assert.match(await step('Clicked “Go to shop”'), /\/api\/cart/, 'the page a link opens belongs to the click');
  await shot('7-light');
  await press('Stop'); await wait(300);
  assert.equal(await attached(), false, 'Stop stops debugging');
  assert.deepEqual(errors, []);
  console.log('e2e passed');
} finally {
  await browser.close();
  server.close();
}
