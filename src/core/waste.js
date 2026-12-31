/** Requests that need not have been sent. Pure functions. */
import { stringify } from './api.js';
import { endpointName, inputKnown, ms, plural } from './explain.js';

const name = (r) => `${r.method} ${endpointName(r)}`;
const inputs = new WeakMap(); // request body -> its text, so long lists are not written out again and again
function inputOf(r) {
  if (!r.reqBody) return `${r.method} ${r.url}`;
  if (!inputs.has(r.reqBody)) inputs.set(r.reqBody, stringify(r.reqBody));
  return `${r.method} ${r.url} ${inputs.get(r.reqBody)}`;
}

/** The same method, address and body again within a second. */
export function duplicates(requests) {
  const out = [];
  for (const calls of Map.groupBy(requests.filter((r) => !r.mainDocument && !r.replayed && inputKnown(r)), inputOf).values()) {
    const again = calls.filter((r, i) => i > 0 && r.at - calls[i - 1].at < 1000);
    if (!again.length) continue;
    const [r] = again;
    const saved = r.method === 'GET' && requests.some((w) => w.method !== 'GET' && w.at >= calls[0].at && w.at <= r.at);
    if (saved) continue; // reading again after a change is fine
    out.push({
      kind: 'twice', key: `twice ${r.endpoint.key}`, request: r, save: 0, times: 1,
      title: `${name(r)} was sent ${again.length + 1} times within a second`,
      detail: r.method === 'GET'
        ? 'The address is identical and nothing was saved in between. Share one result, or cancel the earlier request. React’s StrictMode also does this, in development only.'
        : r.method === 'DELETE' ? 'The second one has nothing left to delete, and often fails with 404. Disable the button while the request runs.'
        : 'The same data was sent again, so it may be saved twice. Disable the button while the request runs, or ignore repeats on the server.',
    });
  }
  return out;
}

/** The same question at a steady pace, with the same answer every time. Otherwise, just the same answer again and again. */
export function unchanged(requests) {
  const out = [];
  for (const calls of Map.groupBy(requests.filter((r) => r.changes && !r.mocked), inputOf).values()) {
    const again = calls.filter((r) => r.changes.since !== null);
    if (again.length < 3 || again.some((r) => r.changes.values.length)) continue;
    const r = again.at(-1);
    const gaps = calls.slice(1).map((c, i) => c.at - calls[i].at);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    const spread = Math.sqrt(gaps.reduce((a, g) => a + (g - mean) ** 2, 0) / gaps.length);
    if (mean >= 500 && spread <= mean * 0.25) {
      out.push({
        kind: 'poll', key: `poll ${r.url}`, request: r, save: 0, times: 1,
        title: `${name(r)} is polled about every ${ms(mean)}, and the answer never changed`,
        detail: `${plural(calls.length, 'request')} so far. Ask less often, stop while the tab is hidden, or let the server push changes with a WebSocket or server-sent events.`,
      });
    } else if (r.method === 'GET') {
      out.push({
        kind: 'same', key: `same ${r.url}`, request: r, save: 0, times: 1,
        title: `${name(r)} gave the same answer ${again.length + 1} times`,
        detail: `Fetched again ${plural(again.length, 'time')} without any change. A cache, or asking less often, would avoid most of it.`,
      });
    }
  }
  return out;
}
