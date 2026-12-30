/** The recording: actions, requests, who caused what, and what changed. No browser APIs. */
import { diffShapes, diffValues, endpointOf, shapeOf, stringify } from './api.js';

const LIKELY_MS = 1000;
const MAX_REQUESTS = 1500;
const MAX_ACTIONS = 3000;
const MAX_BODY_CHARS = 60_000_000; // all response bodies together
const API_TYPES = new Set(['XHR', 'Fetch', 'EventSource']);

/** Reads the action id spelled by the hook's nested frames, plus the app's own frames. */
export function readStack(stack) {
  let id = '', found = null;
  const frames = [];
  for (let s = stack; s; s = s.parent) {
    for (const f of s.callFrames) {
      const m = /(?:^|\.)__pv_([0-9a-f])$/.exec(f.functionName);
      if (m) {
        id = m[1] + id;
        if (id.length === 8) { found ??= id; id = ''; }
      } else if (!found && f.url && frames.length < 60) {
        frames.push({ name: f.functionName || '(anonymous)', url: f.url, line: f.lineNumber + 1 });
      }
    }
  }
  return { traceId: found, frames };
}

export class Session {
  constructor() {
    this.id = crypto.randomUUID();
    this.actions = new Map();
    this.requests = new Map();
    this.endpoints = new Map();
    this.contractChanges = [];
    this.page = null; // {actionId, origin, until}
    this.nextNumber = 1;
    this.dropped = 0;
    this.errors = []; // uncaught errors: {at, message, where, traceId}
    this.routes = []; // address changes without a page load: {at, path}
    this.bodies = []; // requests holding a response body, oldest first
    this.bodyChars = 0;
  }

  /** Empties the lists but keeps the last responses, so changes are still found afterwards. */
  clear() {
    this.actions.clear();
    this.requests.clear();
    this.contractChanges = [];
    this.nextNumber = 1;
    this.dropped = 0;
    this.errors = [];
    this.routes = [];
    this.bodies = [];
    this.bodyChars = 0;
    for (const ep of this.endpoints.values()) ep.calls = [];
    if (this.page) this.page.actionId = null;
  }

  addError(e) { this.errors.push(e); if (this.errors.length > 300) this.errors.shift(); }

  addRoute(n) {
    if (this.routes.at(-1)?.path === n.path) return;
    this.routes.push(n);
    if (this.routes.length > 300) this.routes.shift();
  }

  addAction({ id, kind, label, at, last, ...more }) {
    const known = this.actions.get(id);
    if (known) { Object.assign(known, { kind, label, last, ...more }); }
    else this.actions.set(id, { id, kind, label, at, last, number: null, ...more });
    if (this.actions.size > MAX_ACTIONS) {
      for (const a of this.actions.values()) if (a.number === null) { this.actions.delete(a.id); break; }
    }
    // The request and the action travel separately and can arrive in either order.
    for (const r of [...this.requests.values()].slice(-50)) {
      if (r.confidence !== 'proven' && r.at >= at) this.attribute(r);
    }
  }

  addRequest(r) {
    r.state = 'pending';
    r.changes = null;
    if (r.mainDocument) this.page = { actionId: null, origin: new URL(r.url).origin, until: Infinity };
    r.isApi = API_TYPES.has(r.type) || !!r.mainDocument;
    r.endpoint = endpointOf(r.method, r.url, r.reqBody?.json, this.page?.origin);
    this.requests.set(r.id, r);
    let ep = this.endpoints.get(r.endpoint.key);
    if (!ep) this.endpoints.set(r.endpoint.key, (ep = { ...r.endpoint, calls: [], shape: null, last: new Map() }));
    ep.calls.push(r);
    this.attribute(r);
    if (this.requests.size > MAX_REQUESTS) this.dropOldest();
    return r;
  }

  dropOldest() {
    const [id, r] = this.requests.entries().next().value;
    this.requests.delete(id);
    const ep = this.endpoints.get(r.endpoint.key);
    ep.calls = ep.calls.filter((c) => c !== r);
    if (!ep.calls.length) this.endpoints.delete(ep.key);
    this.dropped++;
  }

  /** The latest user action that was still fresh at this moment. */
  nearest(at) {
    let near = null;
    for (const a of this.actions.values()) {
      if (a.kind === 'load' || a.kind === 'press' || a.at > at) continue;
      if (at - Math.min(a.last, at) <= LIKELY_MS && (!near || a.at > near.at)) near = a;
    }
    return near;
  }

  /** Which action an error or address change belongs to, or null. */
  ownerOf({ at, traceId }) {
    if (traceId && this.actions.has(traceId)) return traceId;
    const near = this.nearest(at);
    if (near) return near.id;
    // Often the last step after a response: log in, then go to the next page.
    for (const r of [...this.requests.values()].slice(-50).reverse()) {
      const end = r.at + (r.duration ?? Infinity);
      if (r.actionId && end <= at + 5 && at - end <= 200) return r.actionId;
    }
    return null;
  }

  attribute(r) {
    const set = (action, confidence) => {
      r.actionId = action ? action.id : null;
      r.confidence = confidence;
      if (action && r.isApi && action.number === null) action.number = this.nextNumber++;
      if (r.mainDocument && this.page) this.page.actionId = r.actionId;
    };
    if (r.traceId && this.actions.has(r.traceId)) return set(this.actions.get(r.traceId), 'proven');

    const near = this.nearest(r.at);
    // Something that keeps firing by itself is not caused by the click it happens to follow.
    const alone = this.endpoints.get(r.endpoint.key).calls.filter((c) => c !== r && c.at < r.at && c.confidence === 'background').length;
    if (near && alone < 2 && !r.byBrowser) return set(near, 'likely');

    if (r.mainDocument) {
      const id = `load-${r.id}`;
      if (!this.actions.has(id)) this.actions.set(id, { id, kind: 'load', label: r.endpoint.path, at: r.at, last: r.at, number: null });
      return set(this.actions.get(id), 'load');
    }
    const page = this.page && this.actions.get(this.page.actionId);
    if (page && r.at <= this.page.until && alone < 2) return set(page, 'load');
    return set(null, 'background');
  }

  pageLoaded(at) { if (this.page && this.page.until === Infinity) this.page.until = at + LIKELY_MS; }

  finish(r, fields) {
    Object.assign(r, fields);
    r.state = r.error || r.status >= 400 ? 'failed' : 'done';
  }

  /**
   * Stores a parsed response and compares it with the last one that had the same input:
   * the same URL and, for POST and PUT, the same payload. The set of fields is compared
   * with the endpoint's last response, whatever its input was.
   */
  setResponse(r, body, chars = 0) {
    r.resBody = body;
    this.limitBodies(r, chars);
    if (!body || !('json' in body) || !(r.status >= 200 && r.status < 300)) return;
    const ep = this.endpoints.get(r.endpoint.key);
    if (!ep) return;
    const shape = shapeOf(body.json);
    const input = r.method === 'GET' ? r.url : `${r.url}\n${stringify(r.reqBody)}`;
    const previous = ep.last.get(input);
    r.changes = {
      since: previous ? previous.at : null,
      values: previous ? diffValues(previous.json, body.json) : [],
      contract: ep.shape ? diffShapes(ep.shape, shape) : [],
    };
    for (const c of r.changes.contract) this.contractChanges.push({ ...c, request: r });
    ep.shape = shape;
    ep.last.delete(input);
    ep.last.set(input, { at: r.at, json: body.json });
    if (ep.last.size > 20) ep.last.delete(ep.last.keys().next().value);
  }

  limitBodies(r, chars) {
    r.bodyChars = chars;
    this.bodies.push(r);
    this.bodyChars += chars;
    while (this.bodyChars > MAX_BODY_CHARS && this.bodies.length > 1) {
      const old = this.bodies.shift();
      this.bodyChars -= old.bodyChars;
      old.resBody = null;
      old.resBodyNote = 'Dropped to save memory.';
    }
  }

  /** Calls to the same endpoint before this one, newest first. */
  earlierCalls(r) {
    return (this.endpoints.get(r.endpoint.key)?.calls || []).filter((x) => x.at < r.at).reverse().slice(0, 30);
  }

  list({ assets = false } = {}) {
    return [...this.requests.values()].filter((r) => assets || r.isApi);
  }

  /** Actions with their requests, newest first, and the leftover background requests. */
  story(opts) {
    const groups = new Map();
    const background = [];
    for (const r of this.list(opts)) {
      if (!r.actionId) { background.push(r); continue; }
      if (!groups.has(r.actionId)) groups.set(r.actionId, []);
      groups.get(r.actionId).push(r);
    }
    const by = (items) => Map.groupBy(items, (x) => this.ownerOf(x));
    const errors = by(this.errors), routes = by(this.routes);
    const quiet = new Set(['click', 'submit', 'key']);
    const steps = [...this.actions.values()]
      .filter((a) => groups.has(a.id) || errors.has(a.id) || routes.has(a.id) || quiet.has(a.kind))
      .map((action) => ({
        action, requests: (groups.get(action.id) || []).sort((a, b) => a.at - b.at),
        errors: errors.get(action.id) || [], routes: routes.get(action.id) || [],
      }))
      .sort((a, b) => b.action.at - a.action.at);
    return { steps, background, strayErrors: errors.get(null) || [] };
  }
}
