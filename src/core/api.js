/** Endpoint naming, secret masking, and response comparison. Pure functions. */

export const HIDDEN = '[hidden]';
const SECRET = /pass(word|wd|code)|secret|token|api[-_]?key|authorization|cookie|credential|session[-_]?id|card[-_]?number|cvv|cvc|\bssn\b|\botp\b/i;
const MAX_CHANGES = 200;

let extraFields = [], personal = false;
/** User choices that apply on top of the built-in list. */
export function setPrivacy({ hiddenFields = [], hidePersonal = false }) { extraFields = hiddenFields; personal = hidePersonal; }

const isSecret = (name) => SECRET.test(name) || extraFields.some((w) => name.toLowerCase().includes(w));

const EMAIL = /[\w.+-]+(?:@|%40)[\w-]+(?:\.[\w-]+)+/gi;
const CARD = /\b\d(?:[ -]?\d){12,18}\b/g;
/** The check digit rule of payment cards, so that ordinary long numbers are left alone. */
function isCard(text) {
  const digits = text.replace(/\D/g, '');
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return digits.length >= 13 && sum % 10 === 0;
}
/** Hides email addresses and card numbers in free text, if the user asked for it. */
export const maskText = (text) => (personal && typeof text === 'string'
  ? text.replace(EMAIL, HIDDEN).replace(CARD, (n) => (isCard(n) ? HIDDEN : n)) : text);

/** The same, whatever the setting. For text that leaves this computer. */
export const scrub = (text) => text.replace(EMAIL, HIDDEN).replace(CARD, (n) => (isCard(n) ? HIDDEN : n));

/** Puts the real values back where an edited, masked document still says [hidden]. */
export function unmask(edited, real) {
  if (edited === HIDDEN) return real === undefined ? edited : real;
  if (Array.isArray(edited)) return edited.map((v, i) => unmask(v, Array.isArray(real) ? real[i] : undefined));
  if (edited && typeof edited === 'object') return Object.fromEntries(Object.entries(edited).map(([k, v]) => [k, unmask(v, real && typeof real === 'object' ? real[k] : undefined)]));
  return edited;
}

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{12,}|(?=.*\d)[\w-]{20,})$/i;

export function template(url) {
  return new URL(url).pathname.split('/').map((s) => (ID_SEGMENT.test(s) ? ':id' : s)).join('/');
}

/** The name of a GraphQL operation: many share one address, so the name tells them apart. */
function operationOf(body) {
  const b = Array.isArray(body) ? body[0] : body;
  if (!b || typeof b !== 'object') return null;
  if (typeof b.operationName === 'string' && b.operationName) return b.operationName.slice(0, 80);
  const named = typeof b.query === 'string' && /^\s*(?:query|mutation|subscription)\s+(\w+)/.exec(b.query);
  return named ? named[1].slice(0, 80) : null;
}

/** Requests with the same key are treated as calls to the same endpoint. */
export function endpointOf(method, url, body, pageOrigin) {
  const u = new URL(url);
  const op = operationOf(body) ?? (/graphql/i.test(u.pathname) ? u.searchParams.get('operationName') : null);
  const path = template(url) + (op ? ` · ${op}` : '');
  // The usual development setup, a page and an API on two ports of one machine, only needs the port.
  const page = pageOrigin && pageOrigin !== 'null' ? new URL(pageOrigin) : null;
  const host = u.origin === pageOrigin ? '' : page?.hostname === u.hostname && u.port ? `:${u.port}` : u.host;
  return { key: `${method} ${u.origin}${path}`, method, path, host };
}

export function maskUrl(url) {
  const u = new URL(url);
  let touched = false;
  for (const k of [...u.searchParams.keys()]) {
    const v = u.searchParams.get(k);
    if (isSecret(k)) { u.searchParams.set(k, 'hidden'); touched = true; }
    else if (maskText(v) !== v) { u.searchParams.set(k, maskText(v)); touched = true; }
  }
  const path = maskText(u.pathname);
  if (path !== u.pathname) { u.pathname = path; touched = true; }
  if (u.username || u.password) { u.username = ''; u.password = ''; touched = true; }
  return touched ? u.href : url;
}

export function maskHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, isSecret(k) ? HIDDEN : maskText(String(v))]));
}

export function maskJson(value) {
  if (Array.isArray(value)) return value.map(maskJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, isSecret(k) && v !== null && typeof v !== 'object' ? HIDDEN : maskJson(v)]));
  }
  if (personal && typeof value === 'number' && value > 1e12) return isCard(String(value)) ? HIDDEN : value;
  return maskText(value);
}

/** JSON.parse, except that integers too large for a JS number stay exact (as BigInt). */
export function parseJson(text) {
  if (!/\d{16}/.test(text)) return JSON.parse(text);
  return JSON.parse(text, (_key, v, context) =>
    (typeof v === 'number' && !Number.isSafeInteger(v) && /^-?\d+$/.test(context?.source ?? '') ? BigInt(context.source) : v));
}

/** JSON.stringify that can also write the BigInts parseJson produces. */
export function stringify(value, indent) {
  return JSON.stringify(value, (_key, v) => (typeof v === 'bigint' ? JSON.rawJSON(String(v)) : v), indent);
}

function parseLines(text) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return null;
  try { return lines.map(parseJson); } catch { return null; }
}

// Prefixes servers add so that a response cannot be run as a script.
const GUARD = /^\s*(\)\]\}',?|while\s*\(1\);|for\s*\(;;\);)\s*/;

/**
 * Reads a request or response body and masks secrets.
 * Returns null when empty, {json, note?} when it holds data, otherwise {text, note?}.
 */
export function parseBody(text, mime = '') {
  if (text === undefined || text === null || text === '') return null;
  if (/multipart/i.test(mime)) return { text: 'Multipart body, not shown.' };
  if (/x-www-form-urlencoded/i.test(mime) && !/^\s*[{[]/.test(text)) {
    const form = {};
    for (const [k, v] of new URLSearchParams(text)) form[k] = Object.hasOwn(form, k) ? [].concat(form[k], v) : v;
    return { json: maskJson(form), note: 'Form fields.' };
  }
  const declared = /json/i.test(mime);
  let problem = '';
  try {
    const bare = text.replace(GUARD, '');
    const json = parseJson(bare);
    // A bare "5" or "true" only counts as JSON when the sender says so.
    if (declared || (json && typeof json === 'object')) {
      return { json: maskJson(json), ...(bare !== text && { note: 'A security prefix before the JSON was skipped.' }) };
    }
  } catch (e) { problem = e.message; }
  const lines = declared || /^\s*[{[]/.test(text) ? parseLines(text) : null;
  if (lines) return { json: maskJson(lines), note: `${lines.length} JSON lines, shown as a list.` };
  const safe = maskText(text).replace(/"([^"\\]*)"(\s*:\s*)"(?:[^"\\]|\\.)*"/g, (all, k, sep) => (isSecret(k) ? `"${k}"${sep}"${HIDDEN}"` : all));
  return {
    text: safe.length > 20000 ? safe.slice(0, 20000) + '\n… cut at 20,000 characters' : safe,
    ...(declared && problem && { note: `Labelled as JSON, but it is not valid: ${problem}` }),
  };
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'bigint' ? 'number' : typeof v);
const isBox = (v) => v !== null && typeof v === 'object';
const join = (path, key) => (path ? `${path}.${key}` : key);

// Keys that would make a path ambiguous are quoted: a["b.c"].
const joinKey = (path, key) => (/^[\w$-]+$/.test(key) ? join(path, key) : `${path}[${JSON.stringify(key)}]`);

function same(a, b) {
  if (Object.is(a, b)) return true;
  if (!isBox(a) || !isBox(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
}

export function countChanges(list) {
  const n = { added: 0, removed: 0, changed: 0, cut: list.length >= MAX_CHANGES };
  for (const c of list) n[c.kind]++;
  return n;
}

/**
 * Added, removed and changed values between two JSON documents, at most MAX_CHANGES.
 * Paths point into the new document, or into the old one for removed values.
 */
export function diffValues(before, after) {
  const out = [];
  const walk = (a, b, path) => {
    if (out.length >= MAX_CHANGES || Object.is(a, b)) return;
    const ta = typeOf(a);
    if (ta !== typeOf(b) || !isBox(a)) { out.push({ kind: 'changed', path: path || '(body)', from: a, to: b }); return; }
    const put = (kind, p, v) => out.length < MAX_CHANGES && out.push(kind === 'added' ? { kind, path: p, to: v } : { kind, path: p, from: v });
    if (ta === 'array') {
      const id = idKey(a, b);
      if (id) {
        const old = new Map(a.map((x) => [x[id], x]));
        for (const x of b) {
          const p = `${path}[${id}=${x[id]}]`;
          if (old.has(x[id])) { walk(old.get(x[id]), x, p); old.delete(x[id]); } else put('added', p, x);
        }
        for (const [k, x] of old) put('removed', `${path}[${id}=${k}]`, x);
        return;
      }
      // Skip what is equal at both ends, so an inserted item is one change and not a shift of all the rest.
      let start = 0, endA = a.length, endB = b.length;
      while (start < endA && start < endB && same(a[start], b[start])) start++;
      while (endA > start && endB > start && same(a[endA - 1], b[endB - 1])) { endA--; endB--; }
      for (let i = start; i < Math.max(endA, endB); i++) {
        const p = `${path}[${i}]`;
        if (i >= endA) put('added', p, b[i]);
        else if (i >= endB) put('removed', p, a[i]);
        else walk(a[i], b[i], p);
      }
      return;
    }
    for (const k of Object.keys(b)) if (!Object.hasOwn(a, k)) put('added', joinKey(path, k), b[k]); else walk(a[k], b[k], joinKey(path, k));
    for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) put('removed', joinKey(path, k), a[k]);
  };
  walk(before, after, '');
  return out;
}

/** A field that uniquely identifies every item in both lists, so reordering is not a change. */
function idKey(a, b) {
  return ['id', '_id', 'uuid', 'key', 'slug'].find((k) => [a, b].every((list) =>
    list.every((x) => isBox(x) && (typeof x[k] === 'string' || typeof x[k] === 'number')) &&
    new Set(list.map((x) => x[k])).size === list.length));
}

/** Map of field path to the set of types seen there. List items share the path "x[]". */
export function shapeOf(json) {
  const shape = new Map();
  const walk = (v, path) => {
    if (!shape.has(path)) shape.set(path, new Set());
    shape.get(path).add(typeOf(v));
    if (Array.isArray(v)) v.forEach((x) => walk(x, `${path}[]`));
    else if (isBox(v)) for (const k of Object.keys(v)) walk(v[k], join(path, ID_SEGMENT.test(k) ? '{id}' : k));
  };
  walk(json, '');
  return shape;
}

/**
 * Contract differences: fields that appeared, vanished or changed type.
 * Skips what the data cannot prove: fields under a parent that is absent or
 * empty on one side, and null in place of a value.
 */
export function diffShapes(before, after) {
  const out = [];
  const parent = (p) => (p.endsWith('[]') ? p.slice(0, -2) : p.includes('.') ? p.slice(0, p.lastIndexOf('.')) : '');
  const types = (set) => [...set].filter((t) => t !== 'null').sort();
  const only = (x, y, kind) => {
    for (const [p, set] of x) {
      if (y.has(p) || p.endsWith('[]')) continue;
      const other = y.get(parent(p));
      if (other && other.has('object')) out.push({ kind, path: p, type: types(set).join(' or ') || 'null' });
    }
  };
  only(after, before, 'added');
  only(before, after, 'removed');
  for (const [p, set] of after) {
    const a = types(before.get(p) || []), b = types(set);
    if (a.length && b.length && !b.some((t) => a.includes(t))) {
      out.push({ kind: 'retyped', path: p || '(body)', from: a.join(' or '), type: b.join(' or ') });
    }
  }
  return out;
}
