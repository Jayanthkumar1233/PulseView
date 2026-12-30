/** Numbers for the dashboard. Pure functions. */
import { endpointName, ms, plural } from './explain.js';
import { failureText } from './failure.js';
import { METHODS, outcomeOf } from './filter.js';

const sum = (list) => list.reduce((a, b) => a + b, 0);
export const average = (list) => (list.length ? sum(list) / list.length : null);

/** Nearest-rank percentile: always a duration that really happened. */
export function percentile(list, p) {
  if (!list.length) return null;
  const s = Float64Array.from(list).sort(); // several times faster than sorting a plain list
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)];
}

/** Response time only makes sense for requests that got a complete response. Streams stay open on purpose. */
export const isTimed = (r) => r.duration !== null && r.type !== 'EventSource' && !['', 'none', 'pending'].includes(outcomeOf(r));
const durations = (requests) => requests.filter(isTimed).map((r) => r.duration);

export function totals(requests) {
  const times = durations(requests);
  const ended = requests.filter((r) => r.state === 'done' || r.state === 'failed');
  const failed = ended.filter((r) => r.state === 'failed').length;
  return {
    count: requests.length,
    pending: requests.filter((r) => r.state === 'pending').length,
    failed,
    failedShare: ended.length ? failed / ended.length : 0,
    timed: times.length,
    average: average(times),
    median: percentile(times, 50),
    p95: percentile(times, 95),
    bytes: sum(requests.map((r) => r.size || 0)),
  };
}

const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 86400].map((s) => s * 1000);

/** Requests per time slot, split by method. Slots are round lengths, at most `max` of them. */
export function overTime(requests, max = 30, keys = METHODS, keyOf = (r) => r.method) {
  if (!requests.length) return { step: STEPS[0], slots: [] };
  const first = Math.min(...requests.map((r) => r.at)), last = Math.max(...requests.map((r) => r.at));
  const step = STEPS.find((s) => Math.floor(last / s) - Math.floor(first / s) < max) ?? STEPS.at(-1);
  const start = Math.floor(first / step);
  const slots = Array.from({ length: Math.floor(last / step) - start + 1 }, (_, i) => ({
    at: (start + i) * step, total: 0, ...Object.fromEntries(keys.map((m) => [m, 0])),
  }));
  for (const r of requests) { const s = slots[Math.floor(r.at / step) - start]; const k = keyOf(r); if (k in s) { s[k]++; s.total++; } }
  return { step, slots };
}

const EDGES = [0, 50, 100, 200, 500, 1000, 3000, Infinity];

/** How many requests fall in each duration range. A range includes its lower end. */
export function byDuration(requests) {
  const times = durations(requests);
  return EDGES.slice(0, -1).map((from, i) => {
    const to = EDGES[i + 1];
    const label = i === 0 ? `Under ${ms(to)}` : to === Infinity ? `${short(from)} or more` : `${short(from)} to ${short(to)}`;
    return { from, to, label, count: times.filter((t) => t >= from && t < to).length };
  });
}
const short = (n) => (n < 1000 ? `${n} ms` : `${n / 1000} s`);

export const OUTCOMES = [['2', '2xx success'], ['3', '3xx redirect'], ['4', '4xx client error'], ['5', '5xx server error'], ['none', 'No complete response']];
export const byOutcome = (requests) => OUTCOMES.map(([id, label]) => ({ id, label, count: requests.filter((r) => outcomeOf(r) === id).length }));

/** Failures that share an endpoint and a kind, most frequent first, with the latest message. */
export function failures(requests) {
  const groups = new Map();
  for (const r of requests) {
    if (r.state !== 'failed') continue;
    // Not by message: "No product 41" and "No product 42" are one problem.
    const key = `${r.endpoint.key}\n${r.error || r.status}`;
    if (!groups.has(key)) groups.set(key, { key, requests: [] });
    groups.get(key).requests.push(r);
  }
  return [...groups.values()].map((g) => ({ ...g, last: g.requests.at(-1), reason: failureText(g.requests.at(-1)) }))
    .sort((a, b) => b.requests.length - a.requests.length || b.last.at - a.last.at);
}

/** One row per endpoint, slowest average first. */
export function endpoints(requests, slowMs) {
  return [...Map.groupBy(requests, (r) => r.endpoint.key)].map(([key, calls]) => {
    const times = durations(calls);
    const avg = average(times);
    return {
      key, calls, endpoint: calls[0].endpoint, average: avg, p50: percentile(times, 50), p95: percentile(times, 95), bytes: sum(calls.map((r) => r.size || 0)), slowest: times.length ? Math.max(...times) : null,
      timed: calls.filter(isTimed), failed: calls.filter((r) => r.state === 'failed').length, slow: avg !== null && avg >= slowMs,
    };
  }).sort((a, b) => (b.average ?? -1) - (a.average ?? -1));
}

const QUIET = 3000;

/**
 * Time from an action until its requests were finished. A pause of over 3 s after the
 * last one ends it, so polling that an action started does not count forever.
 */
export function settleTime(action, requests) {
  let end = action.at;
  for (const r of [...requests].filter((x) => x.duration !== null).sort((a, b) => a.at - b.at)) {
    if (r.at - end > QUIET) break;
    end = Math.max(end, r.at + r.duration);
  }
  return end - action.at;
}

export function slowestActions(steps, limit = 5) {
  return steps.filter((s) => s.requests.some((r) => r.duration !== null))
    .map((s) => ({ ...s, time: settleTime(s.action, s.requests) }))
    .sort((a, b) => b.time - a.time).slice(0, limit);
}

export const percent = (share) => (share > 0 && share < 0.01 ? 'under 1%' : `${Math.round(share * 100)}%`);

/** The dashboard in words. */
export function headline(requests, slowMs) {
  const t = totals(requests);
  const rows = endpoints(requests, slowMs);
  const parts = [`${plural(t.count, 'request')} to ${plural(rows.length, 'endpoint')}.`];
  if (t.failed) {
    const [worst, ...rest] = failures(requests);
    const from = `${worst.last.method} ${endpointName(worst.last)}`;
    parts.push(rest.length ? `${t.failed} failed, most often ${from} (${worst.reason}).` : `${t.failed} failed, all from ${from} (${worst.reason}).`);
  } else if (t.timed) parts.push('None failed.');
  if (t.average !== null) {
    const top = rows[0];
    parts.push(`The average response took ${ms(t.average)}${rows.length > 1 ? `; the slowest endpoint is ${top.endpoint.method} ${endpointName(top.calls[0])} at ${ms(top.average)} on average` : ''}.`);
  }
  return parts.join(' ');
}

/** The most requests that were running at the same moment. */
export function mostParallel(requests) {
  const edges = requests.filter((r) => r.duration !== null).flatMap((r) => [[r.at, 1], [r.at + r.duration, -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, most = 0;
  for (const [, step] of edges) { now += step; most = Math.max(most, now); }
  return most;
}

/** Squarified treemap: [{value, ...}] to the same items with x, y, w, h that fill the area. */
export function treemap(items, w, h) {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = sum(list.map((i) => i.value)), out = [];
  if (!total || w <= 0 || h <= 0) return out;
  const scale = (w * h) / total;
  let x = 0, y = 0, row = [];
  const worst = (r, side) => { const a = sum(r.map((i) => i.value)) * scale; return Math.max(...r.map((i) => { const v = i.value * scale; return Math.max((side * side * v) / (a * a), (a * a) / (side * side * v)); })); };
  const place = () => {
    const side = Math.min(w, h), thick = (sum(row.map((i) => i.value)) * scale) / side;
    let along = 0;
    for (const i of row) {
      const length = (i.value * scale) / thick;
      out.push(w >= h ? { ...i, x, y: y + along, w: thick, h: length } : { ...i, x: x + along, y, w: length, h: thick });
      along += length;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    row = [];
  };
  for (const item of list) {
    if (row.length && worst([...row, item], Math.min(w, h)) > worst(row, Math.min(w, h))) place();
    row.push(item);
  }
  if (row.length) place();
  return out;
}

const IDLE = 150; // ms. A longer pause is drawn this wide
/** Where each request starts on a time line without the long pauses. Returns {starts, span, cut}. */
export function withoutIdle(requests) {
  const starts = new Map();
  let busyUntil = null, cut = 0, span = 1;
  for (const r of [...requests].sort((a, b) => a.at - b.at)) {
    busyUntil ??= r.at;
    if (r.at - busyUntil > IDLE) cut += r.at - busyUntil - IDLE;
    const start = r.at - requests[0].at - cut;
    starts.set(r, start);
    span = Math.max(span, start + (r.duration ?? 0));
    busyUntil = Math.max(busyUntil, r.at + (r.duration ?? 0));
  }
  return { starts, span, cut };
}
