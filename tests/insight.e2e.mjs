// Phase 8: saving, selection shared by list and graphs, drift, waste, replay, mocks, exports and commands.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const shots = process.env.SHOTS;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}`;
const browser = await puppeteer.launch({
  channel: 'chrome', headless: true, pipe: true, enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))],
});
const workerTarget = () => browser.waitForTarget((t) => t.type() === 'service_worker' && t.url().endsWith('background.js'));
try {
  const worker = await (await workerTarget()).worker();
  const page = await browser.newPage();
  await page.goto(`${site}/waste`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/waste')).id);
  const address = worker.url().replace('background.js', `panel.html?tab=${tabId}`);
  const errors = [];
  const openPanel = async () => {
    const p = await browser.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => ['error', 'warn'].includes(m.type()) && errors.push(m.text()));
    await p.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 });
    await p.goto(address);
    await p.waitForSelector('#start .primary:enabled');
    return p;
  };
  let panel = await openPanel();
  const press = async (label, pause = 250) => {
    const found = await panel.evaluate((l) => { const b = [...document.querySelectorAll('button, summary')].find((x) => x.textContent.includes(l)); b?.click(); return !!b; }, label);
    assert.ok(found, `button ${label}`); await wait(pause);
  };
  const tab = (name) => panel.evaluate((n) => [...document.querySelectorAll('#tabs [role=tab]')].find((b) => b.textContent === n).click(), name).then(() => wait(250));
  const text = (q = '#view') => panel.$eval(q, (v) => v.innerText.replace(/\s+/g, ' '));
  const rows = () => panel.$$eval('.rows tbody tr', (list) => list.map((r) => r.innerText.replace(/\s+/g, ' ')));
  const onPage = async (id, pause = 500) => { await page.bringToFront(); await page.click(id); await wait(pause); await panel.bringToFront(); await wait(200); };
  const fill = (label, value) => panel.evaluate((l, v) => {
    const field = [...document.querySelectorAll('.tool label')].find((x) => x.textContent.startsWith(l)).querySelector('input, textarea');
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, v);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }, label, value);

  await press('Reload page and record', 1200);

  // --- Waste: each pattern is flagged with a fix ---
  await onPage('#twice'); await onPage('#list', 700); await onPage('#poll', 3100);
  await tab('Dashboard');
  let seen = await text();
  assert.match(seen, /POST \/api\/pay was sent 2 times within a second .*Disable the button/);
  assert.match(seen, /GET \/api\/items\/:id was called 6 times, once per item .*N\+1/);
  assert.match(seen, /GET \/api\/notifications is polled about every \d+ ms, and the answer never changed .*Ask less often/);
  assert.match(seen, /Session health, out of 100/);
  const score = Number(await text('#health .score > b'));
  assert.ok(score < 100 && score >= 80, `${score}`);
  if (shots) await panel.screenshot({ path: `${shots}/p8-dashboard.png` });

  // --- Drift: the demo API changes ---
  await onPage('#read'); await onPage('#change'); await onPage('#read');
  await tab('API');
  seen = await text();
  assert.match(seen, /2 changes can break code/);
  assert.match(seen, /! Breaking GET \/api\/account: .*plan is gone/);
  assert.match(seen, /! Breaking GET \/api\/account: .*id .*number.*string/);
  assert.match(seen, /New field GET \/api\/account: .*role/);
  assert.match(seen, /\/api\/items\/:id/);
  if (shots) await panel.screenshot({ path: `${shots}/p8-api.png` });

  // --- Latency budget ---
  await panel.type('[aria-label="Longest time for GET /api/account, in ms"]', '1'); await wait(300);
  assert.match(await text(), /2 of 2 took longer than 1\.00 ms|2 of 2 took longer than 1 ms/);

  // --- GraphQL and WebSocket ---
  await onPage('#gql'); await onPage('#gqlbad'); await onPage('#chat', 700);
  seen = await text();
  assert.match(seen, /\/graphql · Cart/); assert.match(seen, /\/graphql · Pay/);
  assert.match(seen, /\/chat closed, 1 sent, 1 received, opened by Clicked “Chat”/);
  await press('/chat');
  assert.match(await text('#sockets'), /"say": "hello"/); assert.doesNotMatch(await text('#sockets'), /socket-secret/);
  await tab('Requests'); await press('/graphql');
  assert.match(await text(), /GraphQL error Card declined/); await press('Back');

  // --- List and graphs show one selection ---
  const all = (await rows()).length;
  await tab('Graphs');
  if (shots) { await panel.setViewport({ width: 420, height: 1500, deviceScaleFactor: 1.5 }); await wait(400); await panel.screenshot({ path: `${shots}/p8-graphs.png` }); await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 }); }
  await panel.evaluate(() => document.querySelector('.treemap button[aria-label*="/api/items/:id"]').click()); await wait(250);
  assert.match(await text('.selection'), new RegExp(`6 of ${all}`));
  await press('Show 6 requests in the list');
  assert.equal((await rows()).length, 6); assert.ok((await rows()).every((r) => /\/api\/items\/\d+/.test(r)));
  await press('Reset filters'); await tab('Graphs');
  // Drag over the last third of the first time graph
  await panel.$eval('.graph .cols', (e) => e.scrollIntoView({ block: 'center' }));
  const box = await (await panel.$('.graph .cols')).boundingBox();
  await panel.mouse.move(box.x + box.width * .66, box.y + 40); await panel.mouse.down();
  await panel.mouse.move(box.x + box.width - 2, box.y + 40, { steps: 5 }); await panel.mouse.up(); await wait(250);
  const part = Number(/(\d+) of/.exec(await text('.selection'))[1]);
  assert.ok(part > 0 && part < all, `${part} of ${all}`);
  await tab('Requests');
  assert.equal((await rows()).length, part, 'the list shows what was dragged over in the graph');
  await press('Reset filters');

  // --- Pause ---
  await panel.click('[aria-label=Pause]'); await wait(150);
  await onPage('#read');
  assert.equal((await rows()).length, all, 'nothing is added while paused');
  await panel.click('[aria-label=Resume]'); await wait(150);

  // --- Edit and send again, after a confirmation ---
  await press('/api/pay'); await press('Edit and send again');
  await fill('Body', '{ "amount": 9 }'); await wait(100); await press('Send again');
  assert.match(await text('.confirm'), /Send a real POST to 127\.0\.0\.1:\d+\?.*can change data/);
  await press('Yes, send it', 700);
  assert.match(await text(), /Sent POST \/api\/pay again from PulseView .*Link: proven/);
  await tab('Requests'); await press('/api/pay');
  assert.match(await text(), /"amount": 9/); await press('Back');
  // Another server must never get this site's request
  await press('/api/pay'); await press('Edit and send again');
  await fill('Address', 'https://example.com/api/pay'); await press('Send again'); await press('Yes, send it');
  assert.match(await text('.tool'), /The address must stay on/); await press('Back');

  // --- Mock and delay ---
  await press('/api/account'); await press('Mock or delay');
  await fill('Status', '503'); await fill('Response body', '{"message":"Closed for a test"}'); await fill('Hold it back', '300'); await press('Apply rule');
  await onPage('#read', 900);
  assert.match(await page.$eval('#out', (o) => o.textContent), /503 .*Closed for a test/, 'the page gets the mocked answer');
  await press('Back');
  const mocked = (await rows()).find((r) => /Mocked/.test(r));
  assert.match(mocked, /\/api\/account 503 !? ?([3-9]\d\d) ms/);
  await press('Remove'); await onPage('#read');
  assert.match(await page.$eval('#out', (o) => o.textContent), /200 .*admin/, 'removing the rule restores the server');

  // --- The badge counts failures ---
  assert.equal(await panel.evaluate((id) => chrome.action.getBadgeText({ tabId: id }), tabId), '1');

  // --- Commands ---
  await panel.keyboard.press('3'); await wait(200);
  assert.equal(await panel.$eval('#tabs [aria-selected=true]', (t) => t.textContent), 'Graphs');
  await panel.keyboard.down('Control'); await panel.keyboard.press('k'); await panel.keyboard.up('Control'); await wait(150);
  await panel.keyboard.type('go to api'); await panel.keyboard.press('Enter'); await wait(200);
  assert.equal(await panel.$eval('#tabs [aria-selected=true]', (t) => t.textContent), 'API');

  // --- Asking Claude is off by default, and the text is shown before it is sent ---
  await tab('Requests'); await panel.evaluate(() => [...document.querySelectorAll('.rows tr.go')].find((r) => r.cells[2].innerText === '503').click()); await wait(250);
  assert.equal(await panel.evaluate(() => document.body.innerText.includes('Ask Claude')), false);
  await panel.evaluate(() => chrome.storage.local.set({ ai: true })); await wait(250);
  await press('Ask Claude');
  assert.match(await text('.tool'), /This text is sent to Anthropic, and nothing else: Request: GET \/api\/account Result: 503/);
  assert.equal(await panel.$eval('.tool .primary', (b) => b.disabled), true, 'nothing can be sent without a key');
  // Nothing really goes out here: the request is caught and answered by this test.
  const sent = [];
  await panel.setRequestInterception(true);
  panel.on('request', (q) => {
    if (!q.url().startsWith('https://api.anthropic.com/')) { q.continue(); return; }
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (q.method() === 'OPTIONS') { q.respond({ status: 204, headers }); return; }
    sent.push({ url: q.url(), headers: q.headers(), body: JSON.parse(q.postData()) });
    q.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', content: [{ type: 'text', text: 'The service is closed.' }], usage: { input_tokens: 1, output_tokens: 1 } }) });
  });
  await fill('Your Anthropic', 'not-a-real-key'); await wait(100);
  assert.equal(sent.length, 0); await press('Send to Anthropic', 1500);
  assert.match(await text('.answer'), /The service is closed\. Written by Claude\. It can be wrong/);
  assert.equal(sent.length, 1); assert.equal(sent[0].headers.authorization, 'Bearer not-a-real-key');
  assert.equal(sent[0].body.model, 'claude-opus-5-6');
  assert.equal(sent[0].body.messages[0].content.replace(/\s+/g, ' '), (await panel.$eval('.tool pre', (e) => e.textContent)).replace(/\s+/g, ' '), 'exactly the text shown is sent');
  assert.ok(!JSON.stringify(sent[0].body).includes('127.0.0.1'), 'not even the server name');
  assert.ok(!('claudeKey' in await panel.evaluate(() => chrome.storage.local.get(null))), 'the key is not written to disk');
  await press('Back');

  // --- Wide: details open beside the list ---
  await panel.setViewport({ width: 1300, height: 800, deviceScaleFactor: 1 }); await wait(300);
  await press('/api/account');
  assert.ok(await panel.$('#drawer .detail')); assert.ok(await panel.$('#view .rows'));
  if (shots) await panel.screenshot({ path: `${shots}/p8-drawer.png` });
  await tab('Graphs'); if (shots) await panel.screenshot({ path: `${shots}/p8-graphs-wide.png` });
  await panel.setViewport({ width: 420, height: 800, deviceScaleFactor: 1.5 }); await wait(200);

  // --- Saved: survives the panel closing and the service worker stopping, without secrets ---
  await page.goto(site); await wait(500); await page.bringToFront();
  await page.type('[name=user]', 'ada'); await page.type('[name=password]', 'hunter2-typed'); await page.keyboard.press('Enter'); await wait(800);
  await page.goto(`${site}/waste`); // this page does not poll, so the count holds still
  await panel.bringToFront(); await wait(2500);
  const total = Number((await text('#vitals')).match(/Requests (\d+)/)[1]);
  await panel.close(); await wait(300);
  await (await (await workerTarget()).worker()).close(); await wait(500);
  await page.goto(`${site}/waste`);
  panel = await openPanel(); await wait(400);
  assert.match(await text('#saved'), /Demo shop|Waste lab/);
  const dump = await panel.evaluate(async () => {
    const db = await new Promise((ok) => { const r = indexedDB.open('pulseview'); r.onsuccess = () => ok(r.result); });
    const all_ = await Promise.all([...db.objectStoreNames].map((n) => new Promise((ok) => { const r = db.transaction(n).objectStore(n).getAll(); r.onsuccess = () => ok(r.result); })));
    return JSON.stringify(all_, (k, v) => (v instanceof Map ? [...v] : typeof v === 'bigint' ? String(v) : v)) + JSON.stringify(await chrome.storage.local.get(null));
  });
  assert.match(dump, /"password":"\[hidden\]"/, 'the sign-in was saved');
  for (const secret of ['hunter2-typed', 'super-secret-token', 'socket-secret']) assert.ok(!dump.includes(secret), `${secret} must not be saved`);
  await panel.evaluate(() => document.querySelector('#saved .open').click()); await wait(500);
  assert.match(await text('#bar'), /Saved:/);
  assert.equal(Number((await text('#vitals')).match(/Requests (\d+)/)[1]), total, 'every request is there again');
  await tab('API'); assert.match(await text(), /! Breaking GET \/api\/account/, 'the alerts are saved too');
  await tab('Timeline'); assert.match(await text(), /Clicked “Pay twice”/);

  // --- Drift is found against an earlier recording ---
  await press('Close'); await press('Reload page and record', 1200);
  await page.bringToFront(); await page.evaluate(() => fetch('/api/version', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: '{"version":1}' })); await panel.bringToFront();
  await onPage('#read'); await tab('API');
  assert.match(await text('#drift'), /! Breaking GET \/api\/account: .*role is gone/);
  await tab('Dashboard');
  assert.ok(await panel.$('[aria-label="Compare with"] option:nth-child(2)'), 'a saved recording can be compared with');
  await panel.evaluate(() => { const s = document.querySelector('[aria-label="Compare with"]'); s.value = s.options[1].value; s.dispatchEvent(new Event('change', { bubbles: true })); }); await wait(400);
  assert.match(await text('#regression'), /Compared with a saved recording/);

  // --- Clear removes the saved copy too, and the sample needs no website ---
  await press('Clear', 1300); await press('Stop'); await press('Close');
  const left = await panel.$$eval('#saved li', (l) => l.length);
  assert.equal(left, 1);
  await press('Delete', 300); assert.equal(await panel.$('#saved'), null);
  await press('Open a sample', 500);
  assert.match(await text('#notice'), /made-up data/);
  await tab('Dashboard'); seen = await text();
  assert.match(seen, /Session health/); assert.match(seen, /N\+1/); assert.match(seen, /polled/); assert.match(seen, /Breaking/);
  if (shots) {
    await panel.screenshot({ path: `${shots}/p8-sample.png` });
    await panel.setViewport({ width: 1300, height: 850, deviceScaleFactor: 1 });
    for (const t of ['Graphs', 'API', 'Dashboard', 'Timeline']) { await tab(t); await wait(200); await panel.screenshot({ path: `${shots}/p8-wide-${t}.png` }); }
    await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]); await tab('Graphs'); await wait(200); await panel.screenshot({ path: `${shots}/p8-dark.png` });
  }
  assert.deepEqual(errors, []);
  console.log('insight passed');
} finally { await browser.close(); server.close(); }
