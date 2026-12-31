// 260 clicks and 5,200 requests: how much does recording slow the page, and does the panel stay usable?
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import { createDemo } from '../demo/server.js';

const CLICKS = 260;
const wait = (t) => new Promise((r) => setTimeout(r, t));
const server = createDemo().listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const browser = await puppeteer.launch({
  channel: 'chrome', headless: true, pipe: true, enableExtensions: [fileURLToPath(new URL('../dist', import.meta.url))],
  args: ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'],
});
try {
  const worker = await (await browser.waitForTarget((t) => t.url().endsWith('background.js'))).worker();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/load`);
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('requestfailed', (r) => problems.push(`${r.url()} ${r.failure()?.errorText}`));
  const run = async (name) => {
    await page.evaluate(() => { if (!window.seen) { window.seen = { clicks: 0 }; addEventListener('click', () => { window.seen.clicks++; }, true); } });
    await page.bringToFront();
    const from = await page.$eval('#done', (e) => Number(e.textContent));
    const start = performance.now();
    for (let i = 1; i <= CLICKS; i++) { await page.click('#burst'); await page.waitForFunction((n) => Number(document.getElementById('done').textContent) >= n, { polling: 5 }, from + i).catch(async (e) => {
      const page_ = await page.evaluate(() => ({ clicks: window.seen.clicks, done: document.getElementById('done').textContent }));
      throw new Error(`Stalled ${name} at click ${i}: ${JSON.stringify(page_)} ${problems.join('; ')}`, { cause: e });
    }); }
    return (performance.now() - start) / CLICKS;
  };
  await run('warming up');
  const plain = await run('without recording');

  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.endsWith('/load')).id);
  const panel = await browser.newPage();
  await panel.goto(worker.url().replace('background.js', `panel.html?tab=${tabId}`));
  await panel.waitForSelector('#start .primary:enabled');
  await panel.evaluate(() => {
    window.tasks = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.tasks.push(Math.round(e.duration)))).observe({ entryTypes: ['longtask'] });
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Reload page')).click();
  });
  await wait(1200);
  const recorded = await run('while recording');
  await panel.bringToFront(); await wait(1000);
  const views = {};
  for (const tab of ['Timeline', 'Requests', 'Speed', 'Graphs', 'API', 'Dashboard']) {
    views[tab] = await panel.evaluate(async (t) => {
      const start = performance.now();
      [...document.querySelectorAll('#tabs button')].find((b) => b.textContent === t).click();
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
      return Math.round(performance.now() - start);
    }, tab);
  }
  const { tasks, memory } = await panel.evaluate(() => ({ tasks: window.tasks, memory: Math.round(performance.memory.usedJSHeapSize / 1e6) }));
  const worst = Math.max(0, ...tasks);
  console.log(`page: ${plain.toFixed(0)} ms per click without recording, ${recorded.toFixed(0)} ms with (20 requests each)`);
  console.log(`panel: ${tasks.length} long tasks, worst ${worst} ms, total ${tasks.reduce((a, b) => a + b, 0)} ms; memory ${memory} MB; opening tabs`, views);
  const text = await panel.$eval('#view', (v) => v.innerText.replace(/\s+/g, ' '));
  assert.match(text, /5000 requests/); assert.match(text, /older ones were dropped/);
  // An action can be opened from the dashboard even if the timeline has not drawn it yet.
  for (let i = 0; i < 5; i++) {
    const shown = await panel.evaluate(async (n) => {
      const tab = (t) => [...document.querySelectorAll('#tabs button')].find((b) => b.textContent === t).click();
      const next = () => new Promise((r) => setTimeout(r, 300));
      tab('Dashboard'); await next();
      const waits = () => [...document.querySelectorAll('#view button')].filter((b) => /^\d+\s*Clicked “Burst”/.test(b.innerText));
      for (let k = 0; k < 20 && !waits()[n]; k++) await next(); // the dashboard is drawn in slices
      waits()[n].click(); await next();
      return !!document.querySelector('.step.flash');
    }, i);
    assert.ok(shown, 'the timeline shows the chosen action');
  }
  // Scrolling 5,000 rows: every frame shows rows, and few are drawn at a time.
  const scroll = await panel.evaluate(async () => {
    [...document.querySelectorAll('#tabs button')].find((b) => b.textContent === 'Requests').click();
    await new Promise((r) => setTimeout(r, 500));
    const view = document.getElementById('view'), frames = []; let empty = 0, most = 0, last = performance.now();
    const height = view.scrollHeight;
    // 120 frames of a hard flick, then 60 big jumps as with a dragged scrollbar
    for (let i = 1; i <= 180; i++) {
      view.scrollTop = i <= 120 ? i * 240 : (height * (i - 120)) / 60;
      await new Promise(requestAnimationFrame);
      const now = performance.now(); if (i <= 120) frames.push(now - last); last = now;
      const drawn = document.querySelectorAll('.rows tr.go'); most = Math.max(most, drawn.length);
      const v = view.getBoundingClientRect();
      if (!document.elementFromPoint(v.left + 30, v.top + v.height / 2)?.closest('tr.go')) empty++;
    }
    frames.sort((a, b) => a - b);
    return { rows: Number(document.querySelector('.rows').getAttribute('aria-rowcount')) - 1, height, most, empty, median: Math.round(frames[60]), p95: Math.round(frames[113]) };
  });
  console.log('scrolling', scroll);
  assert.equal(scroll.rows, 5000); assert.ok(scroll.most < 120, 'only the visible rows are drawn'); assert.ok(scroll.empty <= 2, `${scroll.empty} blank frames`); assert.ok(scroll.p95 < 60, 'scrolling stays smooth');
  if (process.env.MEASURE_ONLY) process.exitCode = 0;
  else {
    assert.ok(worst < 250, `the panel froze for ${worst} ms`);
    assert.ok(Object.values(views).every((t) => t < 400), 'tabs open quickly');
    assert.ok(memory < 200, `${memory} MB used`);
  }
  console.log('performance passed');
} finally { await browser.close(); server.close(); }
