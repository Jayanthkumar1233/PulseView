// Checks the real popup, side panel and DevTools panel. Opens a visible Chrome window for a few seconds.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}`;
const launch = (devtools) => puppeteer.launch({
  channel: 'chrome', headless: false, devtools, pipe: true, defaultViewport: null,
  args: ['--window-size=1300,900'], enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))],
});
const workerOf = async (b) => (await b.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'))).worker();
const text = (p, q) => p.$eval(q, (e) => e.innerText);
const click = (p, label) => p.evaluate((l) => [...document.querySelectorAll('button')].find((b) => b.textContent === l).click(), label);
const attached = (worker, url) => worker.evaluate(async (u) => {
  const [tab] = (await chrome.tabs.query({})).filter((t) => t.url.startsWith(u));
  return chrome.debugger.sendCommand({ tabId: tab.id }, 'Page.enable').then(() => true, () => false);
}, url);

let browser = await launch(false);
try {
  const worker = await workerOf(browser);
  const page = (await browser.pages())[0];
  const popup = async () => {
    const [target] = await Promise.all([browser.waitForTarget((t) => t.url().endsWith('popup.html')), worker.evaluate(() => chrome.action.openPopup())]);
    const p = await target.asPage();
    await p.waitForSelector('.tabtitle');
    return p;
  };
  await page.goto('chrome://version'); await page.bringToFront();
  let p = await popup();
  assert.match(await text(p, '.popup'), /does not let extensions inspect/);
  assert.equal(await p.$eval('.btn', (b) => b.disabled), true);
  await p.close(); await wait(300);

  await page.goto(site); await page.bringToFront();
  p = await popup();
  assert.match(await text(p, '.tabcard'), /Demo shop\s+127\.0\.0\.1/);
  if (shots) await p.screenshot({ path: `${shots}/popup.png` });
  const opened = browser.waitForTarget((t) => t.url().endsWith('panel.html'), { timeout: 5000 });
  await p.click('.btn');
  const side = await (await opened).asPage();
  await side.waitForSelector('.tabtitle');
  assert.match(await text(side, '.tabcard'), /Demo shop/);
  const second = await browser.newPage(); await second.goto(`${site}/strict`); await wait(500);
  assert.match(await text(side, '.tabcard'), /Strict page/, 'the side panel follows the active tab');
  // Following is a choice: pinned first, then the recording moves with the user.
  await click(side, 'Record without reloading'); await wait(900);
  assert.match(await text(side, '#bar'), /Recording: Strict page/);
  await page.bringToFront(); await wait(1200);
  assert.match(await text(side, '#bar'), /Recording: Strict page/, 'pinned by default');
  await side.click('[aria-label="Pin to this tab"]'); await wait(1800);
  assert.match(await text(side, '#bar'), /Recording: Demo shop/, 'follows once unpinned');
  assert.equal(await attached(worker, `${site}/strict`), false, 'the tab left behind is let go');
  console.log('popup and side panel passed');
} finally { await browser.close(); }

browser = await launch(true);
try {
  const worker = await workerOf(browser);
  const page = (await browser.pages())[0];
  await page.goto(site); await wait(2000);
  const devtools = await (await browser.waitForTarget((t) => t.url().startsWith('devtools://') && t.type() === 'other')).asPage();
  const found = await devtools.evaluate(async () => {
    const UI = await import('./ui/legacy/legacy.js');
    const view = UI.InspectorView.InspectorView.instance();
    const id = view.tabbedPane.tabIds().find((t) => t.endsWith('PulseView'));
    if (id) await view.showPanel(id);
    return !!id;
  });
  assert.ok(found, 'DevTools has a PulseView tab');
  const panel = await devtools.waitForFrame((f) => f.url().endsWith('panel.html'), { timeout: 8000 });
  await panel.waitForSelector('.tabtitle');
  const other = await browser.newPage(); await other.goto(`${site}/strict`); await wait(500);
  assert.match(await text(panel, '.tabcard'), /Demo shop/, 'the DevTools panel stays on its own tab');
  await page.bringToFront();
  if (shots) await devtools.screenshot({ path: `${shots}/devtools-start.png` });
  await click(panel, 'Reload page and record'); await wait(1500);
  await page.bringToFront(); await wait(300); // the second tab's DevTools steals focus while loading
  await page.click('#add'); await wait(900);
  assert.match(await text(panel, '#view'), /Clicked “Add coffee”[\s\S]*Link: proven/);
  if (shots) await devtools.screenshot({ path: `${shots}/devtools.png` });
  assert.equal(await attached(worker, `${site}/`), true);

  // The same tab recorded from a second panel: the first one must let go cleanly.
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.title === 'Demo shop').id);
  const rival = await browser.newPage();
  await rival.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await rival.waitForSelector('#start .primary:enabled');
  await click(rival, 'Record without reloading'); await wait(800);
  assert.match(await text(panel, '#notice'), /moved to another PulseView panel/);
  assert.match(await text(rival, '#bar'), /Recording: Demo shop/);
  await devtools.close().catch(() => {}); await wait(700);
  assert.equal(await worker.evaluate((id) => chrome.debugger.sendCommand({ tabId: id }, 'Page.enable').then(() => true, () => false), tabId), true,
    'closing the panel that lost the tab does not stop the other');
  await rival.close(); await wait(700);
  assert.equal(await worker.evaluate((id) => chrome.debugger.sendCommand({ tabId: id }, 'Page.enable').then(() => true, () => false), tabId), false);
  console.log('DevTools panel passed');
} finally { await browser.close(); server.close(); }
