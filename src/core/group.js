/** Grouping of related requests. Pure functions. */
import { actionTitle, endpointName } from './explain.js';

export const GROUPINGS = [['', 'No grouping'], ['resource', 'By resource'], ['endpoint', 'By endpoint'], ['action', 'By action']];

const NOISE = /^(api|apis|rest|v\d+(\.\d+)*|:id)$/i;

/** What a request is about: /api/v2/cart/items/7 and /api/v2/cart are both "cart". */
export function resourceOf(r) {
  const [path, operation] = r.endpoint.path.split(' · ');
  const name = path.split('/').find((s) => s && !NOISE.test(s)) || '/';
  return (r.endpoint.host ? `${r.endpoint.host} ` : '') + (operation ? `${name} · ${operation}` : name);
}

/** Groups ordered by their latest request, newest first. Requests inside keep their order. */
export function groupRequests(requests, by, actions) {
  const describe = {
    resource: (r) => [resourceOf(r), resourceOf(r)],
    endpoint: (r) => [r.endpoint.key, `${r.method} ${endpointName(r)}`],
    action: (r) => {
      const a = r.actionId && actions.get(r.actionId);
      return a ? [a.id, `${a.number ?? ''} ${actionTitle(a)}`.trim()] : ['', 'Background'];
    },
  }[by];
  const groups = new Map();
  for (const r of requests) {
    const [key, title] = describe(r);
    if (!groups.has(key)) groups.set(key, { key, title, requests: [], latest: 0 });
    const g = groups.get(key);
    g.requests.push(r);
    g.latest = Math.max(g.latest, r.at);
  }
  return [...groups.values()].sort((a, b) => b.latest - a.latest);
}

/**
 * Successful writes to the same resource that finished between two reads.
 * They are the candidates for why the second read differs, not proof of it.
 */
export function writesBetween(requests, since, r) {
  const resource = resourceOf(r);
  return requests.filter((w) => w.method !== 'GET' && w.state === 'done' && w.at >= since &&
    w.at + (w.duration ?? 0) <= r.at && resourceOf(w) === resource);
}
