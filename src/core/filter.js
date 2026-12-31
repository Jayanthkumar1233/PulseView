/** Request filtering. Pure functions. */
import { actionTitle } from './explain.js';

/** The methods that are recorded. Each has a colour in base.css, pulse-chart.js and share.js. */
export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
export const STATUSES = [['', 'Any status'], ['2', '2xx success'], ['3', '3xx redirect'], ['4', '4xx client error'], ['5', '5xx server error'], ['none', 'No complete response'], ['failed', 'All failures'], ['pending', 'In progress']];
export const SPEEDS = [[0, 'Any duration'], [200, 'Over 200 ms'], [500, 'Over 500 ms'], [1000, 'Over 1 s'], [3000, 'Over 3 s']];
export const NO_FILTER = { query: '', off: [], status: '', slower: 0, domain: '', route: '', from: null, to: null };

export const isFiltering = (f) => !!(f.query.trim() || f.off.length || f.status || f.slower || f.domain || f.route || f.from !== null);
const hosts = new WeakMap(); // reading an address is slow when done for thousands of requests on every change
export function domainOf(r) {
  if (!hosts.has(r)) hosts.set(r, new URL(r.url).host);
  return hosts.get(r);
}

export function statusOf(r) {
  if (r.state === 'pending') return '…';
  return r.status ?? (r.state === 'failed' ? 'failed' : 'unknown');
}

/** '2' to '5' for the status class, 'none' if it broke off, 'pending', or '' if the recording stopped first. */
export function outcomeOf(r) {
  if (r.state === 'pending') return 'pending';
  if (r.state === 'failed' && !(r.status >= 400)) return 'none';
  return r.state === 'unknown' || !r.status ? '' : String(r.status)[0];
}

/** Every word of the query must appear in the URL, method, status, type or cause. */
export function filterRequests(requests, f, actions, now = Date.now()) {
  const words = f.query.toLowerCase().split(/\s+/).filter(Boolean);
  return requests.filter((r) => {
    if (f.off.includes(r.method)) return false;
    if (f.route && r.endpoint.key !== f.route) return false;
    if (f.from !== null && (r.at < f.from || r.at >= f.to)) return false;
    if (f.domain && domainOf(r) !== f.domain) return false;
    if (f.status === 'failed') { if (r.state !== 'failed') return false; }
    else if (f.status && outcomeOf(r) !== f.status) return false;
    // An unfinished request counts as soon as it has waited long enough.
    if (f.slower && (r.duration ?? (r.state === 'pending' ? now - r.at : 0)) <= f.slower) return false;
    if (!words.length) return true;
    const action = r.actionId && actions.get(r.actionId);
    const text = `${r.method} ${r.url} ${statusOf(r)} ${r.type} ${action ? actionTitle(action) : 'background'}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}
