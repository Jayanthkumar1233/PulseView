/**
 * How the requests of one action depend on each other. Pure functions.
 *
 * Two kinds of evidence are kept apart:
 * - uses:  a value from an earlier response appears in this request's address or body.
 * - after: this request started right when an earlier one finished. That is order, not need.
 * When there is only "after", the wait may have been unnecessary.
 */
import { HIDDEN, stringify } from './api.js';
import { endpointName, ms, plural } from './explain.js';

const CLOSE = 50; // ms between one request ending and the next starting
const MAX_LEAVES = 3000;
const REFERENCE = /(id|key|code|slug|ref|number|no)s?$/i; // fields that point at something

const plain = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
const singular = (s) => plain(s).replace(/ies$/, 'y').replace(/s$/, '');
const endOf = (r) => (r.duration === null || r.duration === undefined ? Infinity : r.at + r.duration);
const name = (r) => `${r.method} ${endpointName(r)}`;

/** Every single value in a JSON document, with the names that lead to it. */
function leaves(json) {
  const out = [];
  const walk = (v, path, names) => {
    if (out.length >= MAX_LEAVES || v === null || v === undefined || typeof v === 'boolean') return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`, names));
    else if (typeof v === 'object') for (const k of Object.keys(v)) walk(v[k], path ? `${path}.${k}` : k, [...names, k]);
    else if (v !== '' && v !== HIDDEN) out.push({ value: String(v), path, names });
  };
  walk(json, '', []);
  return out;
}

/** What a request was given: path segments, query parameters and body fields. */
function inputsOf(r) {
  const u = new URL(r.url);
  const parts = u.pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  return [
    ...parts.map((value, i) => ({ value, segment: parts[i - 1] ?? '' })),
    ...[...u.searchParams].map(([key, value]) => ({ key, value })),
    ...leaves(r.reqBody?.json).map((l) => ({ key: l.names.at(-1) ?? '', value: l.value })),
  ];
}

/** Long or unusual enough that finding it twice is not a coincidence. */
function distinctive(v) {
  if (/^\d+$/.test(v)) return v.length >= 4 && !/^(19|20)\d\d$/.test(v);
  return v.length >= 12 || (v.length >= 6 && /\d/.test(v));
}

/** Short values such as 7 only count when the names agree: products[].id and /products/7, or cartId and cartId. */
function related(input, leaf, source) {
  const field = leaf.names.at(-1) ?? '';
  if (input.key !== undefined) {
    if (plain(input.key) === plain(field)) return REFERENCE.test(field) && plain(field) !== 'id';
  }
  const thing = singular(input.segment ?? input.key.replace(/_?ids?$/i, ''));
  if (thing.length < 3) return false;
  if (/^_?id$/i.test(field)) {
    const owner = leaf.names.at(-2) ?? source.endpoint.path.split('/').filter((s) => s && s !== ':id').at(-1) ?? '';
    return singular(owner) === thing;
  }
  return singular(field.replace(/_?ids?$/i, '')) === thing && /ids?$/i.test(field);
}

/** The first earlier response that holds a value this request was given. */
function sourceOf(r, earlier) {
  const inputs = inputsOf(r);
  for (const p of earlier) {
    if (!p.leaves) p.leaves = leaves(p.r.resBody?.json);
    if (!p.leaves.length) continue;
    p.given ??= new Set(inputsOf(p.r).map((i) => i.value)); // an echo of its own input is not news
    for (const input of inputs) {
      if (p.given.has(input.value)) continue;
      const leaf = p.leaves.find((l) => l.value === input.value && (distinctive(l.value) || related(input, l, p.r)));
      if (leaf) return { node: p, field: leaf.path, value: leaf.value };
    }
  }
  return null;
}

/** Only a fully visible JSON answer can show that nothing in it was used. */
const readable = (r) => !!r.resBody && 'json' in r.resBody && !stringify(r.resBody).includes(HIDDEN);

const cache = new WeakMap(); // action -> the flow for the state its requests were in

/** Returns { nodes, total, insights }. Nodes are in tree order: each one after its parent. */
export function flowOf({ action, requests }) {
  const state = requests.map((r) => `${r.id}${r.state}${r.duration}${r.resBody ? 1 : 0}`).join();
  const known = cache.get(action);
  if (known?.state === state) return known.flow;
  const flow = build(action, requests);
  cache.set(action, { state, flow });
  return flow;
}

function build(action, requests) {
  const list = [...requests].sort((a, b) => a.at - b.at).map((r) => ({ r, uses: null, after: null, gap: 0, parent: null, children: [], depth: 0, critical: false }));
  const acted = (r) => (action.last && action.last <= r.at ? action.last : action.at);
  for (const [i, n] of list.entries()) {
    const earlier = list.slice(0, i).filter((p) => endOf(p.r) <= n.r.at + 1).sort((a, b) => endOf(a.r) - endOf(b.r));
    const last = earlier.at(-1);
    if (last && endOf(last.r) > acted(n.r)) { n.after = last; n.gap = Math.max(0, n.r.at - endOf(last.r)); }
    n.uses = sourceOf(n.r, earlier);
    n.parent = n.uses?.node ?? n.after;
    n.parent?.children.push(n);
  }

  const nodes = [];
  const visit = (n, depth) => { n.depth = depth; nodes.push(n); n.children.forEach((c) => visit(c, depth + 1)); };
  list.filter((n) => !n.parent).forEach((n) => visit(n, 0));

  // The chain that decided how long the user waited, from the last answer backwards.
  const done = list.filter((n) => Number.isFinite(endOf(n.r)));
  const final = done.reduce((a, b) => (!a || endOf(b.r) > endOf(a.r) ? b : a), null);
  for (let n = final; n; n = n.after) n.critical = true;

  const total = final ? endOf(final.r) - action.at : null;
  return { nodes, total, insights: done.length === list.length ? insightsOf(list, total, action) : [] };
}

/** How long the action would take if `free` had started together with the request it waited for. */
function without(list, free, action) {
  const start = new Map(), end = (n) => start.get(n) + n.r.duration;
  for (const n of list) {
    const before = list.filter((p) => p !== n && start.has(p) && endOf(p.r) <= n.r.at + 1);
    if (n === free) start.set(n, start.get(n.after));
    else if (!before.length) start.set(n, n.r.at);
    else {
      const latest = Math.max(...before.map((p) => endOf(p.r)));
      start.set(n, Math.min(n.r.at, Math.max(...before.map(end)) + (n.r.at - latest)));
    }
  }
  return Math.max(...list.map(end)) - action.at;
}

function insightsOf(list, total, action) {
  const out = [];
  for (const n of list) {
    const p = n.after;
    if (!p || n.uses || n.gap > CLOSE || n.r.method !== 'GET' || p.r.method !== 'GET' || n.r.mainDocument || p.r.mainDocument) continue;
    if (n.r.state !== 'done' || p.r.state !== 'done' || !readable(p.r) || p.r.url === n.r.url) continue;
    const save = total - without(list, n, action);
    if (save < 50) continue;
    out.push({
      kind: 'wait', key: `wait ${n.r.endpoint.key} ${p.r.endpoint.key}`, request: n.r, save,
      title: `${name(n.r)} waited ${ms(n.r.at - p.r.at)} for ${name(p.r)}`,
      detail: `Nothing from that answer appears in the request. If the page does not need it first, send both together, for example with Promise.all.`,
    });
  }

  const reads = list.map((n) => n.r).filter((r) => r.method === 'GET' && !r.mainDocument);
  for (const calls of Map.groupBy(reads, (r) => r.endpoint.key).values()) {
    const distinct = new Set(calls.map((r) => r.url)).size;
    if (distinct >= 4 && calls[0].endpoint.path.includes(':id')) {
      out.push({
        kind: 'many', key: `many ${calls[0].endpoint.key}`, request: calls[0], save: 0,
        title: `${name(calls[0])} was called ${distinct} times, once per item`,
        detail: 'This grows with the list (an “N+1” pattern). One request for all items would replace them.',
      });
    }
  }
  const writes = list.map((n) => n.r).filter((r) => r.method !== 'GET');
  for (const calls of Map.groupBy(reads, (r) => r.url).values()) {
    if (calls.length < 2) continue;
    if (writes.some((w) => w.at >= calls[0].at && w.at <= calls.at(-1).at)) continue; // reading again after a change is fine
    out.push({
      kind: 'twice', key: `twice ${calls[0].endpoint.key}`, request: calls[1], save: 0,
      title: `${name(calls[0])} was asked ${calls.length} times by one action`,
      detail: 'The address is identical and nothing was saved in between. Share one result. React’s StrictMode also does this, in development only.',
    });
  }
  return out;
}

/** Why a request started when it did, in words. */
export function whyNow(n) {
  if (n.uses) return `Uses ${n.uses.field || 'the value'} from ${name(n.uses.node.r)}`;
  if (n.after) return n.gap <= CLOSE ? `Sent when ${name(n.after.r)} finished` : `Sent ${ms(n.gap)} after ${name(n.after.r)} finished`;
  return 'Sent by the action itself';
}

/** Advice for the whole recording. The same advice for several actions is given once. */
export function improvements(steps, requests) {
  const found = new Map();
  for (const step of steps) {
    for (const i of flowOf(step).insights) {
      const same = found.get(i.key);
      if (!same) found.set(i.key, { ...i, times: 1 });
      else { same.times++; if (i.save > same.save) Object.assign(same, i); }
    }
  }
  for (const calls of Map.groupBy(requests.filter((r) => r.method === 'GET' && r.changes), (r) => r.url).values()) {
    const again = calls.filter((r) => r.changes.since !== null);
    if (again.length < 3 || again.some((r) => r.changes.values.length)) continue;
    const r = again.at(-1);
    found.set(`same ${r.url}`, {
      kind: 'same', key: `same ${r.url}`, request: r, save: 0, times: 1,
      title: `${name(r)} gave the same answer ${again.length + 1} times`,
      detail: `Fetched again ${plural(again.length, 'time')} without any change. A cache, or asking less often, would avoid most of it.`,
    });
  }
  return [...found.values()].sort((a, b) => b.save - a.save || b.times - a.times);
}
