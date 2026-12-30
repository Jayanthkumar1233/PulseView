// Runs PulseView against a real React app (Vite, Axios, React Query, React Router) and a real Spring Boot server.
// Needs Java 21 and Maven. Run: npm run test:fullstack
import assert from 'node:assert/strict';
import { execSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const root = fileURLToPath(new URL('..', import.meta.url));
const back = `${root}examples/fullstack/backend`, front = `${root}examples/fullstack/frontend`;
const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
if (!existsSync(`${back}/target/shop.jar`)) execSync('mvn -q -B package', { cwd: back, stdio: 'inherit' });
if (!existsSync(`${front}/node_modules`)) execSync('npm install', { cwd: front, stdio: 'inherit' });

for (const port of [8080, 5173]) {
  if (await fetch(`http://localhost:${port}/`).then(() => true, () => false)) throw new Error(`Port ${port} is in use. Stop that program first.`);
}
const children = [
  spawn('java', ['-jar', 'target/shop.jar'], { cwd: back, stdio: 'ignore' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', '5173', '--strictPort'], { cwd: front, stdio: 'ignore' }),
];
/** On Windows "java" is a launcher for the real process, so end the whole tree. */
function stop(child) {
  if (process.platform !== 'win32') child.kill();
  else try { execSync(`taskkill /pid ${child.pid} /t /f`, { stdio: 'ignore' }); } catch { /* already gone */ }
}
async function up(url) {
  for (let i = 0; i < 80; i++) { try { await fetch(url); return; } catch { await wait(500); } }
  throw new Error(`${url} did not start`);
}
let browser;
try {
  await Promise.all([up('http://localhost:8080/api/orders'), up('http://localhost:5173/')]);
  browser = await puppeteer.launch({ channel: 'chrome', headless: true, pipe: true, enableExtensions: [`${root}dist`] });
  const worker = await (await browser.waitForTarget((t) => t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  await page.goto('http://localhost:5173/'); await page.waitForSelector('li');
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes(':5173')).id);
  const panel = await browser.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  panel.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
  await panel.setViewport({ width: 420, height: 900, deviceScaleFactor: 2 });
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  const press = async (label) => {
    await panel.evaluate((l) => {
      const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes(l));
      if (!b) throw new Error(`no button: ${l}`);
      b.click();
    }, label);
    await wait(200);
  };
  const view = async () => (await panel.$eval('#view', (v) => v.innerText)).replace(/\s+/g, ' ');
  const steps = () => panel.$$eval('.step', (l) => l.map((s) => s.innerText.replace(/\s+/g, ' ')));
  const onPage = async (id, pause = 500) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(200); };
  await press('Reload page and record'); await wait(2500);
  const step = async (re) => { const all = await steps(); const x = all.find((t) => re.test(t)); assert.ok(x, `${re} in\n${all.join('\n')}`); return x; };

  // React: every way it schedules work must still lead back to the click.
  await onPage('#next'); assert.match(await step(/Clicked “Next page” /), /\/api\/products\. Link: proven/, 'state, effect, React Query, Axios');
  await onPage('#transition'); assert.match(await step(/in a transition”/), /Link: proven/, 'startTransition');
  await onPage('#reserve'); assert.match(await step(/“Reserve one”/), /PUT :8080\/api\/products\/:id, then read :8080\/api\/products\. Link: proven.*stock \d+ → \d+/, 'mutation, then refetch');
  await page.bringToFront(); await page.click('#order'); await wait(500); await panel.bringToFront(); await wait(200);
  assert.match(await step(/“Place order”/), /400 Bad Request: customer: must not be blank/, 'Spring validation');
  if (shots) await panel.screenshot({ path: `${shots}/p6-react.png` });

  // Failures, in words
  const failures = {
    '#badLogin': [/“Wrong password”/, /401 Unauthorized: Bad credentials/, /sign-in is missing, wrong or expired/],
    '#forbidden': [/“Admin page”/, /403 Forbidden: Admins only/, /Check roles/],
    '#notFound': [/“Unknown product”/, /404 Not Found: No product 999/, /no such address or item/],
    '#noRoute': [/“Unknown address”/, /404 Not Found/, /context path/],
    '#crash': [/“Server error”/, /500 Internal Server Error: Report database is down/, /server log/],
    '#cors': [/“No CORS header”/, /blocked by CORS/, /did not allow http:\/\/localhost:5173/],
    '#offline': [/“Server not running”/, /connection refused/, /localhost:8099\. Is the server running/],
    '#timeout': [/“Times out”/, /cancelled by the page/, /a timeout in its code/],
  };
  for (const [id, [title, reason, help]] of Object.entries(failures)) {
    await onPage(id, id === '#offline' ? 2800 : 700);
    assert.match(await step(title), reason);
    await panel.evaluate((src) => [...document.querySelectorAll('.step')].find((x) => new RegExp(src).test(x.innerText)).querySelector('.fall button').click(), title.source);
    await wait(150);
    assert.match(await view(), help);
    assert.match(await view(), /Code that sent it [^:]*main\.jsx:\d+/, 'names the app’s own code, not Axios');
    if (shots && id === '#cors') await panel.screenshot({ path: `${shots}/p6-cors.png` });
    await press('Back');
  }

  // Missing and non-JSON responses
  const bodies = { '#noContent': /None, as a 204 promises/, '#empty': /server sent an empty body/, '#csv': /1,Product 1/, '#pdf': /Not shown \(application\/pdf\)/, '#broken': /Labelled as JSON, but it is not valid/ };
  for (const [id, note] of Object.entries(bodies)) {
    await onPage(id);
    await panel.evaluate(() => document.querySelector('.step .fall button').click()); await wait(150);
    assert.match(await view(), note, id);
    await press('Back');
  }
  await onPage('#login');
  assert.ok(!/jwt-value|wrong-pass/.test(await panel.evaluate(() => document.documentElement.outerHTML)));

  await page.bringToFront(); await page.type('#customer', 'Ada'); await page.click('#order'); await wait(900); await panel.bringToFront(); await wait(200);
  assert.match(await step(/“Place order”, submitting “order” .*Went to/), /POST :8080\/api\/orders, then read :8080\/api\/orders\. Went to \/orders\. Link: proven/, 'submit, navigate, load');
  await press('Dashboard');
  if (shots) await panel.screenshot({ path: `${shots}/p6-dashboard.png` });
  assert.deepEqual(errors, []);
  console.log('React and Spring Boot passed');
} finally {
  await browser?.close();
  children.forEach(stop);
}
