/** Turns a recording into something to paste elsewhere. Works on masked data only. */
import { actionTitle, endpointName, ms } from './explain.js';
import { flowOf, whyNow } from './flow.js';
import { failureText } from './failure.js';
import { narrate } from './narrate.js';

const code = (s) => `\`${String(s).replace(/`/g, "'")}\``;
const text = (s) => String(s).replace(/[\\<>|*_[\]]/g, (c) => `\\${c}`).replace(/\s+/g, ' ');

/** A bug report for one action, in Markdown. */
export function report({ step, title = '' }) {
  const { action, requests } = step;
  const failed = requests.filter((r) => r.state === 'failed');
  const { nodes, total, insights } = flowOf(step);
  const lines = [`## ${text(actionTitle(action))}`, ''];
  lines.push(`- Page: ${title ? `${text(title)}, ` : ''}${code(action.page ?? action.label)}`);
  if (action.where) lines.push(`- Element: ${code(action.where)}`);
  lines.push(`- Time: ${new Date(action.at).toISOString()}`);
  if (total !== null) lines.push(`- Finished after: ${ms(total)}`);
  for (const r of failed) lines.push(`- **Failed:** ${code(`${r.method} ${endpointName(r)}`)}: ${text(failureText(r))}`);
  lines.push('', '### What happened', '');
  for (const l of narrate(step)) lines.push(`1. ${l.at === null ? '' : `+${ms(l.at)}: `}${text(l.text)}`);
  if (nodes.length) {
    lines.push('', '### Requests', '', '| Request | Result | Time | Why |', '|---|---|---|---|');
    for (const n of nodes) lines.push(`| ${code(`${n.r.method} ${endpointName(n.r)}`)} | ${text(n.r.state === 'failed' ? failureText(n.r) : n.r.status ?? n.r.state)} | ${ms(n.r.duration)} | ${text(whyNow(n))} |`);
  }
  if (insights.length) lines.push('', '### Could be better', '', ...insights.map((i) => `- ${text(i.title)}. ${text(i.detail)}`));
  return `${lines.join('\n')}\n`;
}

const js = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n\u2028\u2029]+/g, ' ')}'`;

function locator({ where = '', label = '' }) {
  const last = where.split(' > ').at(-1);
  const id = /#([A-Za-z][\w-]*)$/.exec(last);
  if (id) return `page.locator(${js(`#${id[1]}`)})`;
  const role = { button: 'button', a: 'link', summary: 'button' }[/^[a-z0-9]+/.exec(last)?.[0]];
  if (role && label && !label.endsWith('…')) return `page.getByRole('${role}', { name: ${js(label)} }).first()`;
  if (/^[\w\s#.>[\]=-]+$/.test(where)) return `page.locator(${js(where)}).first()`;
  return `page.getByText(${js(label)}).first()`;
}

/** Matches the endpoint, not the exact ids of this recording. */
function matcher(r) {
  const [path] = r.endpoint.path.split(' · ');
  const u = new URL(r.url);
  const origin = `new URL(r.url()).host === ${js(u.host)}`;
  const where = path.includes(':id')
    ? `/^${path.split('/').map((s) => (s === ':id' ? '[^/]+' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('\\/')}$/.test(new URL(r.url()).pathname)`
    : `new URL(r.url()).pathname === ${js(u.pathname)}`;
  return `(r) => r.request().method() === '${r.method}' && ${r.endpoint.host ? `${origin} && ` : ''}${where}`;
}

/** A Playwright test that repeats the actions and expects the requests they were proven to cause. */
export function playwrightTest(steps, { origin = '', title = 'recorded with PulseView' } = {}) {
  const out = ["import { test, expect } from '@playwright/test';", '', `test(${js(title)}, async ({ page }) => {`];
  const ordered = [...steps].sort((a, b) => a.action.at - b.action.at);
  if (ordered[0]?.action.kind !== 'load' && origin) out.push(`  await page.goto(${js(origin + (ordered[0]?.action.page ?? '/'))});`);
  let n = 0;
  for (const { action, requests } of ordered) {
    if (action.kind === 'replay') continue;
    let act;
    if (action.kind === 'load') act = `page.goto(${js(origin + action.label)})`;
    else if (action.kind === 'click') act = `${locator(action)}.click()`;
    else if (action.kind === 'submit' || (action.kind === 'key' && action.form)) act = "page.keyboard.press('Enter')";
    else if (action.kind === 'key') act = `page.keyboard.press(${js(action.label.replace('Ctrl+', 'ControlOrMeta+'))})`;
    if (!act) { out.push('', `  // ${actionTitle(action).replace(/\s+/g, ' ')}: add this step yourself. PulseView does not record what was typed.`); continue; }
    out.push('', `  // ${actionTitle(action).replace(/\s+/g, ' ')}`);
    if (action.form?.fields.length) out.push(`  // Fill in first: ${action.form.fields.join(', ').replace(/\s+/g, ' ')}. PulseView does not record what was typed.`);
    const expected = [...new Map(requests.filter((r) => (r.confidence === 'proven' || action.kind === 'load') && r.status && !r.mainDocument && r.isApi !== false)
      .map((r) => [r.endpoint.key, r])).values()];
    if (!expected.length) { out.push(`  await ${act};`); continue; }
    const names = expected.map(() => `response${++n}`);
    out.push(`  const [${names.join(', ')}] = await Promise.all([`);
    for (const r of expected) out.push(`    page.waitForResponse(${matcher(r)}),`);
    out.push(`    ${act},`, '  ]);');
    expected.forEach((r, i) => out.push(`  expect(${names[i]}.status()).toBe(${r.status});`));
  }
  return `${[...out, '});'].join('\n')}\n`;
}
