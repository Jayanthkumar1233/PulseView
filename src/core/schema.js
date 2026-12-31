/** Draft types and an OpenAPI document from the JSON that was seen. Field names and types only, never values. */
import { HIDDEN } from './api.js';

const empty = () => ({ seen: 0, types: new Set(), props: null, items: null });

/** Merges one more example into a type description. */
function learn(t, v) {
  t.seen++;
  if (v === null) t.types.add('null');
  else if (Array.isArray(v)) { t.types.add('array'); t.items ??= empty(); v.forEach((x) => learn(t.items, x)); }
  else if (typeof v === 'object') {
    t.types.add('object'); t.props ??= new Map(); t.objects = (t.objects ?? 0) + 1;
    for (const k of Object.keys(v)) { if (!t.props.has(k)) t.props.set(k, empty()); learn(t.props.get(k), v[k]); }
  } else if (typeof v === 'bigint' || (typeof v === 'number' && Number.isInteger(v))) t.types.add('integer');
  else t.types.add(typeof v === 'string' && v === HIDDEN ? 'string' : typeof v);
  return t;
}
export const describe = (examples) => examples.reduce(learn, empty());

const words = (s) => s.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join('');
const VERB = { GET: 'Get', POST: 'Create', PUT: 'Update', PATCH: 'Patch', DELETE: 'Delete' };

/** One entry per endpoint: a name, the path with named parameters, and what was sent and answered. */
export function contracts(requests) {
  const used = new Set();
  return [...Map.groupBy(requests.filter((r) => !r.mainDocument && !r.mocked && /^(XHR|Fetch)$/.test(r.type)), (r) => r.endpoint.key).values()].map((calls) => {
    const { method, path } = calls[0].endpoint;
    const [route, operation] = path.split(' · ');
    let n = 0;
    const parts = route.split('/').map((s) => (s === ':id' ? `{id${n++ ? n : ''}}` : s));
    let name = operation ? words(operation) : VERB[method] + (words(route.replace(/:id/g, 'by id').replace(/^\/api\//, '')) || 'Root');
    if (/^\d/.test(name)) name = `_${name}`;
    for (let base = name, i = 2; used.has(name); i++) name = base + i;
    used.add(name);
    const json = (field, list) => list.filter((r) => r[field] && 'json' in r[field]).map((r) => r[field].json);
    const statuses = [...Map.groupBy(calls.filter((r) => r.status), (r) => r.status)].sort(([a], [b]) => a - b)
      .map(([status, list]) => { const bodies = json('resBody', list); return { status, type: bodies.length ? describe(bodies) : null }; });
    const sent = method === 'GET' ? [] : json('reqBody', calls);
    const query = [...new Set(calls.flatMap((r) => [...new URL(r.url).searchParams.keys()]))];
    return { name, method, operation, path: parts.join('/'), params: n, origin: new URL(calls[0].url).origin, query, request: sent.length ? describe(sent) : null, statuses };
  });
}

const optional = (parent, prop) => prop.seen < parent.objects;
const key = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));

function ts(t, indent = '') {
  if (!t || !t.types.size) return 'unknown';
  const out = [...t.types].map((type) => {
    if (type === 'array') { const inner = ts(t.items, indent); return /[|]/.test(inner) && !inner.startsWith('{') ? `(${inner})[]` : `${inner}[]`; }
    if (type === 'object') {
      if (!t.props.size) return 'Record<string, never>';
      return `{\n${[...t.props].map(([k, p]) => `${indent}  ${key(k)}${optional(t, p) ? '?' : ''}: ${ts(p, `${indent}  `)};`).join('\n')}\n${indent}}`;
    }
    return type === 'integer' ? 'number' : type;
  });
  return [...new Set(out)].join(' | ');
}

export function typescript(requests) {
  const out = ['// Drafted by PulseView from observed traffic. Fields that were never seen are missing.', ''];
  for (const c of contracts(requests)) {
    out.push(`/** ${c.method} ${c.path.replace(/\*\//g, '')} */`);
    if (c.request) out.push(`export type ${c.name}Request = ${ts(c.request)};`);
    const good = c.statuses.filter((s) => s.type && s.status < 400), bad = c.statuses.filter((s) => s.type && s.status >= 400);
    if (good.length) out.push(`export type ${c.name}Response = ${good.map((s) => ts(s.type)).join(' | ')};`);
    if (bad.length) out.push(`export type ${c.name}Error = ${[...new Set(bad.map((s) => ts(s.type)))].join(' | ')};`);
    if (!c.request && !good.length && !bad.length) out.push('// No JSON was seen.');
    out.push('');
  }
  return out.join('\n');
}

function schema(t) {
  if (!t || !t.types.size) return {};
  const types = [...t.types].filter((x) => !(x === 'integer' && t.types.has('number')));
  const s = { type: types.length === 1 ? types[0] : types };
  if (t.props) {
    s.properties = Object.fromEntries([...t.props].map(([k, p]) => [k, schema(p)]));
    const required = [...t.props].filter(([, p]) => !optional(t, p)).map(([k]) => k);
    if (required.length) s.required = required;
  }
  if (t.items) s.items = schema(t.items);
  return s;
}

/** OpenAPI 3.1. GraphQL operations share one address, so they are left out. */
export function openApi(requests, title = 'Observed API') {
  const paths = {}, list = contracts(requests).filter((c) => !c.operation);
  const origins = [...new Set(list.map((c) => c.origin))];
  for (const c of list) {
    const params = [...c.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
    (paths[c.path] ??= {})[c.method.toLowerCase()] = {
      operationId: c.name,
      ...(origins.length > 1 && { servers: [{ url: c.origin }] }),
      ...((params.length || c.query.length) && { parameters: [...params, ...c.query.map((name) => ({ name, in: 'query', schema: { type: 'string' } }))] }),
      ...(c.request && { requestBody: { content: { 'application/json': { schema: schema(c.request) } } } }),
      responses: c.statuses.length ? Object.fromEntries(c.statuses.map((s) => [String(s.status), {
        description: s.status < 400 ? 'Observed answer' : 'Observed error', ...(s.type && { content: { 'application/json': { schema: schema(s.type) } } }),
      }])) : { default: { description: 'No answer was observed' } },
    };
  }
  return {
    openapi: '3.1.0', info: { title, version: '0.0.0', description: 'Drafted by PulseView from observed traffic. Review it before use.' },
    servers: origins.map((url) => ({ url })), paths,
  };
}
