/** Plain-language descriptions, built only from recorded facts. */
import { stringify } from './api.js';
import { graphqlError, failureText } from './failure.js';

export function ms(n) {
  if (n === null || n === undefined) return '…';
  if (n < 1000) return `${Math.round(n)} ms`;
  return `${(n / 1000).toFixed(n < 10000 ? 2 : 1)} s`;
}
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const endpointName = (r) => (r.endpoint.host || '') + r.endpoint.path;

export function actionTitle({ kind, label, form }) {
  const q = label ? `“${label}”` : '';
  if (form && kind === 'key') return `Submitted “${form.label}” with ${label}`;
  if (form && kind === 'click') return `Clicked ${q}, submitting “${form.label}”`;
  switch (kind) {
    case 'click': return `Clicked ${q}`;
    case 'press': return `Pressed on ${q}`;
    case 'type': return `Typed in ${q}`;
    case 'paste': return `Pasted into ${q}`;
    case 'change': return `Changed ${q}`;
    case 'submit': return `Submitted ${q}`;
    case 'drop': return `Dropped onto ${q}`;
    case 'key': return `Pressed ${label}`;
    case 'scroll': return 'Scrolled';
    case 'history': return 'Went back or forward';
    case 'load': return `Loaded ${label}`;
    case 'replay': return `Sent ${label} again from PulseView`;
    default: return kind;
  }
}

const names = (list) => {
  const unique = [...new Set(list.map((r) => (r.method === 'GET' ? '' : `${r.method} `) + endpointName(r)))];
  if (unique.length <= 2) return unique.join(' and ');
  return `${unique.slice(0, 2).join(', ')} and ${unique.length - 2} more`;
};

/** One or two sentences saying what the action did on the network. */
export function summary(requests) {
  if (!requests.length) return 'No requests.';
  const writes = requests.filter((r) => r.method !== 'GET');
  const reads = requests.filter((r) => r.method === 'GET');
  if (!writes.length) return `Read ${names(reads)}.`;
  const firstEnd = Math.min(...writes.map((w) => w.at + (w.duration ?? Infinity)));
  const after = reads.filter((r) => r.at >= firstEnd);
  const others = reads.filter((r) => r.at < firstEnd);
  let text = `Sent ${names(writes)}`;
  if (after.length) text += `, then read ${names(after)}`;
  text += '.';
  if (others.length) text += ` Also read ${names(others)}.`;
  return text;
}

/** False when there may have been a body that was not recorded, so two requests cannot be called the same. */
export const inputKnown = (r) => !!r.reqBody || !r.reqBodyNote;

/** Things worth noticing, most serious first. */
export function findings(requests) {
  const out = [];
  for (const r of requests.filter((x) => x.state === 'failed')) {
    out.push({ level: 'critical', request: r, text: `${r.method} ${endpointName(r)} failed: ${failureText(r)}` });
  }
  for (const r of requests) {
    const problem = graphqlError(r);
    if (problem) out.push({ level: 'critical', request: r, text: `${r.method} ${endpointName(r)} answered with a GraphQL error: ${problem}` });
    const n = r.changes?.contract.length;
    if (n) out.push({ level: r.changes.contract.some((c) => c.kind !== 'added') ? 'warning' : 'info', request: r, text: `${r.method} ${endpointName(r)} changed shape: ${contractText(r.changes.contract[0])}${n > 1 ? `, and ${n - 1} more` : ''}` });
  }
  const same = new Map();
  for (const r of requests) {
    if (!inputKnown(r)) continue;
    const k = `${r.method} ${r.url} ${stringify(r.reqBody)}`;
    same.set(k, [...(same.get(k) || []), r]);
  }
  for (const list of same.values()) {
    if (list.length > 1) out.push({ level: 'info', request: list[1], text: `${list[0].method} ${endpointName(list[0])} was sent ${list.length} times with the same input` });
  }
  return out;
}

export function contractText(c) {
  if (c.kind === 'added') return `new field ${c.path} (${c.type})`;
  if (c.kind === 'removed') return `field ${c.path} is gone`;
  return `${c.path} went from ${c.from} to ${c.type}`;
}

export function valueText(v) {
  const s = typeof v === 'string' ? `"${v}"` : v !== null && typeof v === 'object'
    ? (Array.isArray(v) ? `[${plural(v.length, 'item')}]` : `{${plural(Object.keys(v).length, 'field')}}`) : String(v);
  return s.length > 40 ? s.slice(0, 39) + '…' : s;
}

const LIBRARY = /node_modules|\/\.vite\/deps\/|\/(react|react-dom|vue|angular|zone|jquery|axios|vendors?|polyfills)[\w.~-]*\.js/i;
/** The page's own code, or everything if only libraries are known. */
export function appFrames(frames) {
  const own = frames.filter((f) => !LIBRARY.test(f.url));
  return (own.length ? own : frames).slice(0, 8);
}

export const CONFIDENCE = {
  proven: { name: 'Proven', why: 'The call stack of this request leads back to this action.' },
  likely: { name: 'Likely', why: 'An estimate: it started within 2 seconds of this action, and the call stack does not confirm it.' },
  load: { name: 'Page load', why: 'It was sent while the page was loading.' },
  unknown: { name: 'Not known', why: 'A light recording does not follow user actions.' },
  background: { name: 'Background', why: 'No user action leads to it: a timer, polling, or a script working by itself.' },
};
