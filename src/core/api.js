/** Endpoint naming, secret masking, and response comparison. Pure functions. */

export const HIDDEN = '[hidden]';
const SECRET = /pass(word|wd|code)|secret|token|api[-_]?key|authorization|cookie|credential|session[-_]?id|card[-_]?number|cvv|cvc|\bssn\b|\botp\b/i;
const MAX_CHANGES = 200;

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{12,}|(?=.*\d)[\w-]{20,})$/i;

export function template(url) {
  return new URL(url).pathname.split('/').map((s) => (ID_SEGMENT.test(s) ? ':id' : s)).join('/');
}

/** Requests with the same key are treated as calls to the same endpoint. */
export function endpointOf(method, url, body, pageOrigin) {
  const u = new URL(url);
  const op = body && typeof body === 'object' && typeof body.operationName === 'string' ? body.operationName : null;
  const path = template(url) + (op ? ` · ${op}` : '');
  const host = u.origin === pageOrigin ? '' : u.host;
  return { key: `${method} ${u.origin}${path}`, method, path, host };
}

export function maskUrl(url) {
  const u = new URL(url);
  let touched = false;
  for (const k of [...u.searchParams.keys()]) if (SECRET.test(k)) { u.searchParams.set(k, 'hidden'); touched = true; }
  if (u.username || u.password) { u.username = ''; u.password = ''; touched = true; }
  return touched ? u.href : url;
}

export function maskHeaders(headers = {}) {
  return Object.fromEntries(Object.entries(headers).map(([k, v]) => [k, SECRET.test(k) ? HIDDEN : String(v)]));
}

export function maskJson(value) {
  if (Array.isArray(value)) return value.map(maskJson);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) =>
      [k, SECRET.test(k) && v !== null && typeof v !== 'object' ? HIDDEN : maskJson(v)]));
  }
  return value;
}

/** Returns {json} or {text}, already masked. */
export function parseBody(text, mime = '') {
  if (text === undefined || text === null || text === '') return null;
  try {
    const json = JSON.parse(text);
    if (json && typeof json === 'object') return { json: maskJson(json) };
  } catch { /* not JSON */ }
  if (/x-www-form-urlencoded/i.test(mime)) {
    return { json: maskJson(Object.fromEntries(new URLSearchParams(text))) };
  }
  if (/multipart/i.test(mime)) return { text: 'Multipart body, not shown.' };
  return { text: text.length > 20000 ? text.slice(0, 20000) + '\n… cut at 20,000 characters' : text };
}

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const isBox = (v) => v !== null && typeof v === 'object';
const join = (path, key) => (path ? `${path}.${key}` : key);

/** Value-level differences between two JSON documents. */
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
      for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const p = `${path}[${i}]`;
        if (i >= a.length) put('added', p, b[i]);
        else if (i >= b.length) put('removed', p, a[i]);
        else walk(a[i], b[i], p);
      }
      return;
    }
    for (const k of Object.keys(b)) if (!Object.hasOwn(a, k)) put('added', join(path, k), b[k]); else walk(a[k], b[k], join(path, k));
    for (const k of Object.keys(a)) if (!Object.hasOwn(b, k)) put('removed', join(path, k), a[k]);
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
