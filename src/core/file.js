/** A recording as a file, to give to someone else and open there. Pure functions. */
import { endpointOf, maskHeaders, maskJson, maskText, maskUrl, parseBody, parseJson, stringify } from './api.js';
import { CONFIDENCE } from './explain.js';
import { METHODS } from './filter.js';

const FORMAT = 'pulseview-recording', VERSION = 1;
export const MAX_FILE = 100_000_000; // bytes
const MAX_REQUESTS = 5000;

/** Everything on screen, already masked. */
export function toFile(session, { origin = '', title = '', startedAt = 0 } = {}) {
  return stringify({ format: FORMAT, version: VERSION, recording: { origin, title, startedAt, ...session.outline() }, requests: session.list({ assets: true }) });
}

// A file can come from anyone, so nothing in it is trusted: each field is checked and rebuilt, unknown ones are
// left out, and secrets are hidden again with the reader's own privacy settings.
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = 200) => (typeof v === 'string' ? maskText(v.slice(0, max)) : '');
const number = (v, otherwise = null) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 8e15 ? v : otherwise);
const list = (v, max, make) => (Array.isArray(v) ? v.slice(-max).filter(isObject).map(make).filter(Boolean) : []);
const texts = (v) => (Array.isArray(v) ? v.slice(0, 12).map((x) => text(x, 60)).filter(Boolean) : []);
const frame = (f) => (typeof f.url === 'string' ? { name: text(f.name) || '(anonymous)', url: text(f.url, 2000), line: number(f.line, 0) } : null);

function address(v, protocols) {
  if (typeof v !== 'string') return null;
  try { return protocols.test(new URL(v).protocol) ? maskUrl(v) : null; } catch { return null; }
}

function body(b) {
  if (!isObject(b)) return null;
  const read = 'json' in b ? { json: maskJson(b.json) } : typeof b.text === 'string' ? parseBody(b.text) : null;
  const note = text(b.note, 300);
  return read && note ? { ...read, note } : read;
}

/** Masks a changed value by the name of its field, which is the end of its path. */
function changed(c) {
  if (!['added', 'removed', 'changed'].includes(c.kind) || typeof c.path !== 'string') return null;
  const name = c.path.split('.').at(-1);
  const out = { kind: c.kind, path: text(c.path, 500) };
  if (c.kind !== 'added') out.from = maskJson({ [name]: c.from ?? null })[name];
  if (c.kind !== 'removed') out.to = maskJson({ [name]: c.to ?? null })[name];
  return out;
}
const contract = (c) => (['added', 'removed', 'retyped'].includes(c.kind) && typeof c.path === 'string'
  ? { kind: c.kind, path: text(c.path, 500), type: text(c.type, 60), ...(c.kind === 'retyped' && { from: text(c.from, 60) }) } : null);

function request(r, origin) {
  const url = address(r.url, /^https?:$/), at = number(r.at);
  if (!url || at === null || !METHODS.includes(r.method) || typeof r.id !== 'string') return null;
  const status = Number.isInteger(r.status) && r.status >= 100 && r.status <= 599 ? r.status : null;
  const reqBody = body(r.reqBody), t = r.timing;
  return {
    id: r.id.slice(0, 80), method: r.method, url, at, started: 0, status, duration: number(r.duration),
    // Nothing is still running in a file.
    state: ['done', 'failed'].includes(r.state) && (status || r.state === 'failed') ? r.state : 'unknown',
    type: text(r.type, 30), mime: text(r.mime, 100), statusText: text(r.statusText, 100), error: text(r.error, 300) || undefined, size: number(r.size, undefined),
    mainDocument: r.mainDocument === true, byBrowser: r.byBrowser === true, isApi: r.isApi === true, cached: r.cached === true, fromServiceWorker: r.fromServiceWorker === true,
    replayed: r.replayed === true, mocked: r.mocked === true, delayed: number(r.delayed, 0), repeats: r.repeats === true,
    reqHeaders: isObject(r.reqHeaders) ? maskHeaders(r.reqHeaders) : undefined, resHeaders: isObject(r.resHeaders) ? maskHeaders(r.resHeaders) : undefined,
    reqBody, reqBodyNote: text(r.reqBodyNote, 300) || null, resBody: body(r.resBody), resBodyNote: text(r.resBodyNote, 300) || undefined,
    timing: isObject(t) && [t.before, t.waiting, t.download].every((v) => number(v) !== null) ? { before: t.before, waiting: t.waiting, download: t.download } : undefined,
    changes: isObject(r.changes) ? { since: number(r.changes.since), values: list(r.changes.values, 200, changed), contract: list(r.changes.contract, 200, contract) } : null,
    actionId: typeof r.actionId === 'string' ? r.actionId.slice(0, 80) : null, traceId: typeof r.traceId === 'string' ? r.traceId.slice(0, 80) : null,
    confidence: Object.hasOwn(CONFIDENCE, r.confidence) ? r.confidence : 'background', frames: list(r.frames, 60, frame),
    endpoint: endpointOf(r.method, url, reqBody?.json, origin),
  };
}

function action(a) {
  const at = number(a.at);
  if (at === null || typeof a.id !== 'string' || typeof a.kind !== 'string') return null;
  return {
    id: a.id.slice(0, 80), kind: text(a.kind, 20), label: text(a.label), at, last: number(a.last, at), number: number(a.number), where: text(a.where), page: text(a.page),
    form: isObject(a.form) ? { label: text(a.form.label, 60), fields: texts(a.form.fields) } : null, invalid: texts(a.invalid),
  };
}

function socket(s) {
  const url = address(s.url, /^wss?:$/), at = number(s.at);
  if (!url || at === null || typeof s.id !== 'string') return null;
  return {
    id: s.id.slice(0, 80), url, at, closed: number(s.closed), sent: number(s.sent, 0), received: number(s.received, 0), traceId: typeof s.traceId === 'string' ? s.traceId.slice(0, 80) : null,
    code: isObject(s.code) ? frame(s.code) : null, ...(s.error && { error: text(s.error) }),
    frames: list(s.frames, 500, (f) => (number(f.at) === null ? null : { at: f.at, out: f.out === true, size: number(f.size, 0), body: body(f.body) })),
  };
}

/** Reads a file made by toFile. Returns what Session.restore needs. Throws an Error with a message for the user. */
export function fromFile(content) {
  let data;
  try { data = parseJson(content); } catch { throw new Error('This file is not a PulseView recording, or it is damaged.'); }
  if (isObject(data?.log) && Array.isArray(data.log.entries)) throw new Error('This is a HAR file. PulseView opens files made with “Save file”.');
  if (!isObject(data) || data.format !== FORMAT || !isObject(data.recording) || !Array.isArray(data.requests)) throw new Error('This file is not a PulseView recording.');
  if (!(data.version <= VERSION)) throw new Error('This file was made by a newer PulseView. Update PulseView to open it.');
  const from = data.recording;
  let origin = '';
  try { origin = new URL(from.origin).origin; } catch { /* unknown */ }
  let requests, recording;
  try {
    requests = list(data.requests, MAX_REQUESTS, (r) => request(r, origin)).sort((a, b) => a.at - b.at);
    recording = {
      // A new id, so that Clear can never delete a saved recording of the reader.
      id: crypto.randomUUID(), origin, title: text(from.title), startedAt: number(from.startedAt, requests[0]?.at ?? 0), light: from.light === true,
      actions: list(from.actions, 3000, action), sockets: list(from.sockets, 50, socket),
      errors: list(from.errors, 300, (e) => (number(e.at) === null ? null : { at: e.at, message: text(e.message), where: text(e.where), traceId: typeof e.traceId === 'string' ? e.traceId : null })),
      routes: list(from.routes, 300, (n) => (number(n.at) === null ? null : { at: n.at, path: text(n.path, 2000) })),
      contractChanges: list(from.contractChanges, 200, (c) => { const x = contract(c); return x && typeof c.requestId === 'string' ? { ...x, requestId: c.requestId } : null; }),
      nextNumber: number(from.nextNumber, 1), dropped: number(from.dropped, 0),
    };
  } catch { throw new Error('This file is damaged.'); }
  if (!requests.length && !recording.actions.length) throw new Error('There is nothing in this recording.');
  return { recording, requests };
}
