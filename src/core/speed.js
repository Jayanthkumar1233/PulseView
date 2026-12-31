/** Which APIs are fast, which are slow, why, and what changed. Pure functions. */
import { ms, plural } from './explain.js';
import { endpoints, isTimed, percentile } from './stats.js';

export const FAST = 200, SLOW = 1000;
export const GRADES = [['slow', 'Slow'], ['ok', 'OK'], ['fast', 'Fast']];
export const PARTS = [['before', 'Queue and connect'], ['server', 'Waiting for the server'], ['download', 'Download']];

/** Pages are not APIs, and answers from the cache or changed by PulseView say nothing about one. */
export const isMeasured = (r) => isTimed(r) && r.type !== 'Document' && !r.cached && !r.mocked && !r.delayed;
export const gradeOf = (time, { fast = FAST, slow = SLOW } = {}) => (time >= slow ? 'slow' : time < fast ? 'fast' : 'ok');

/** Where the time of one request went, or null when Chrome did not say. The parts add up to its duration. */
export function partsOf(r) {
  const t = r.timing;
  if (!t || t.download === undefined || !(t.waiting >= 0)) return null;
  const server = Math.min(r.duration, t.waiting), download = Math.min(r.duration - server, t.download);
  return { before: r.duration - server - download, server, download };
}

const middle = (calls) => percentile(calls.map((r) => r.duration), 50);
/** Small or rare differences are noise, so both a clear ratio and a clear number of ms are needed. */
const differs = (now, before) => Math.abs(now - before) >= 50 && Math.max(now, before) >= 1.5 * Math.min(now, before);

/** Compares the latest calls with all earlier ones. Null when there are too few calls, or no clear change. */
export function trendOf(calls) {
  if (calls.length < 6) return null;
  const recent = Math.max(3, Math.min(10, Math.floor(calls.length / 3)));
  const late = calls.slice(-recent), early = calls.slice(0, -recent);
  const now = middle(late), before = middle(early);
  if (!differs(now, before)) return null;
  const times = early.map((r) => r.duration);
  // An endpoint that was always unsteady did not change.
  if (now > before ? now <= percentile(times, 80) : now >= percentile(times, 20)) return null;
  return { slower: now > before, now, before, recent };
}

/** Why the typical call takes as long as it does, with what to look at. */
function reasonOf(typical) {
  const p = partsOf(typical);
  if (!p) return '';
  const [part] = Object.entries(p).sort((a, b) => b[1] - a[1])[0];
  const share = `${ms(p[part])} of ${ms(typical.duration)}`;
  if (part === 'server') return `Mostly waiting for the server (${share}). Look at what it does before it answers, such as database queries or calls to other services.`;
  if (part === 'download') return `Mostly download (${share}). Send less data, in pages, or turn on compression.`;
  return `Mostly before the request left the browser (${share}): a new connection, a CORS check, or a queue behind other requests.`;
}

/** One row per endpoint, slowest typical response first. `before` holds the requests of an earlier recording. */
export function speeds(requests, { fast = FAST, slow = SLOW, budgets = {}, before = [] } = {}) {
  const old = Map.groupBy(before.filter(isMeasured), (r) => r.endpoint.key);
  return endpoints(requests.filter(isMeasured), slow).map(({ key, endpoint, calls, p50, p95 }) => {
    const limit = budgets[key] || slow;
    const typical = calls.findLast((r) => r.duration === p50);
    const grade = gradeOf(p50, { fast: Math.min(fast, limit), slow: limit });
    const was = old.has(key) ? middle(old.get(key)) : null;
    const late = calls.filter((r) => r.duration >= limit).length;
    return {
      key, endpoint, calls, p50, p95, typical, grade, limit, parts: partsOf(typical),
      reason: grade === 'fast' ? '' : reasonOf(typical),
      uneven: grade !== 'slow' && late ? `${late} of ${calls.length} took ${ms(limit)} or more` : '',
      trend: trendOf(calls),
      was: was !== null && differs(p50, was) ? was : null,
    };
  }).sort((a, b) => b.p50 - a.p50);
}

export const nameOf = (row) => `${row.endpoint.method} ${row.endpoint.host}${row.endpoint.path}`;

/** What got slower or faster, slower first. */
export function speedChanges(rows) {
  const list = [];
  for (const row of rows) {
    if (row.trend) list.push({ row, slower: row.trend.slower, gap: Math.abs(row.trend.now - row.trend.before), text: `latest ${row.trend.recent} calls typically ${ms(row.trend.now)}, earlier ${ms(row.trend.before)}` });
    if (row.was !== null) list.push({ row, slower: row.p50 > row.was, gap: Math.abs(row.p50 - row.was), text: `typically ${ms(row.p50)}, in the other recording ${ms(row.was)}` });
  }
  return list.sort((a, b) => b.slower - a.slower || b.gap - a.gap);
}

/** The result in words. */
export function verdict(rows) {
  if (!rows.length) return '';
  const count = (g) => rows.filter((r) => r.grade === g).length;
  const parts = GRADES.map(([g, name]) => [count(g), name]).filter(([n]) => n).map(([n, name]) => `${n} ${name === 'OK' ? name : name.toLowerCase()}`);
  const top = rows[0], end = rows.at(-1);
  const ends = rows.length > 1 ? ` The slowest is ${nameOf(top)} at ${ms(top.p50)}, the fastest is ${nameOf(end)} at ${ms(end.p50)}.` : ` ${nameOf(top)} typically takes ${ms(top.p50)}.`;
  return `${plural(rows.length, 'API')}: ${parts.join(', ')}.${ends}`;
}

/** The same report as Markdown, for an issue or a chat. */
export function speedReport(rows, { fast = FAST, slow = SLOW } = {}, title = '') {
  const cell = (t) => String(t).replaceAll('|', '\\|');
  const changes = speedChanges(rows);
  return [
    `## API speed${title && `: ${title}`}`, '', verdict(rows), '',
    `Fast is under ${ms(fast)}, slow is ${ms(slow)} or more, or over the endpoint's own limit. Judged by the typical response (median).`, '',
    '| API | Speed | Typical | 95% within | Calls |', '|---|---|---:|---:|---:|',
    ...rows.map((r) => `| ${cell(nameOf(r))} | ${GRADES.find(([g]) => g === r.grade)[1]} | ${ms(r.p50)} | ${ms(r.p95)} | ${r.calls.length} |`),
    ...rows.filter((r) => r.grade === 'slow' && r.reason).flatMap((r, i) => [...(i ? [] : ['', '### Why', '']), `- **${nameOf(r)}**: ${r.reason}`]),
    ...(changes.length ? ['', '### Changes', '', ...changes.map((c) => `- ${c.slower ? 'Slower' : 'Faster'}: ${nameOf(c.row)}, ${c.text}`)] : []),
  ].join('\n');
}
