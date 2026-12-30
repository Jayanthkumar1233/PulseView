import test from 'node:test';
import assert from 'node:assert/strict';
import { byDuration, byOutcome, endpoints, failures, headline, overTime, percentile, settleTime, totals } from '../src/core/stats.js';
import { narrate, quietReason } from '../src/core/narrate.js';
import { filterSteps, pauseText, withPauses } from '../src/core/timeline.js';
import { groupRequests, resourceOf, writesBetween } from '../src/core/group.js';
import { bodyNote, failureHelp, failureText } from '../src/core/failure.js';
import { isBlocked } from '../src/shared/settings.js';
import { setPrivacy, countChanges, stringify, diffShapes, diffValues, endpointOf, maskHeaders, maskUrl, parseBody, shapeOf } from '../src/core/api.js';
import { flowOf, improvements, whyNow } from '../src/core/flow.js';
import { actionKey, compareRecordings } from '../src/core/repeat.js';
import { playwrightTest, report } from '../src/core/export.js';
import { NO_FILTER, filterRequests } from '../src/core/filter.js';
import { Session, readStack } from '../src/core/session.js';
import { findings, summary } from '../src/core/explain.js';

const O = 'https://x.test';
let n = 0;
const req = (s, at, method, path, extra = {}) => s.addRequest({ id: `r${++n}`, method, url: O + path, type: 'Fetch', at, ...extra });
const act = (s, id, at, kind = 'click') => s.addAction({ id, kind, label: 'Save', at, last: at });
const frames = (...names) => ({ callFrames: names.map((functionName) => ({ functionName, url: 'a.js', lineNumber: 0 })) });

test('ids in paths collapse to one endpoint, versions do not', () => {
  assert.equal(endpointOf('GET', O + '/v2/users/42', null, O).path, '/v2/users/:id');
  assert.equal(endpointOf('POST', O + '/graphql', { operationName: 'Me' }, O).path, '/graphql · Me');
});

test('secrets are masked in bodies, headers and URLs', () => {
  assert.deepEqual(parseBody('{"user":"a","password":"p","n":{"accessToken":"t"}}').json, { user: 'a', password: '[hidden]', n: { accessToken: '[hidden]' } });
  assert.equal(parseBody('a=1&password=p', 'application/x-www-form-urlencoded').json.password, '[hidden]');
  assert.equal(maskHeaders({ Authorization: 'Bearer x' }).Authorization, '[hidden]');
  assert.ok(!maskUrl(O + '/?access_token=abc').includes('abc'));
});

test('value diff matches list items by id, so order does not matter', () => {
  const a = { items: [{ id: 1, q: 1 }, { id: 2, q: 1 }] };
  const b = { items: [{ id: 2, q: 5 }, { id: 1, q: 1 }] };
  assert.deepEqual(diffValues(a, b), [{ kind: 'changed', path: 'items[id=2].q', from: 1, to: 5 }]);
});

test('contract diff reports real changes and ignores empty lists and nulls', () => {
  const d = (a, b) => diffShapes(shapeOf(a), shapeOf(b));
  assert.deepEqual(d({ total: 1 }, { total: '1', tax: 2 }), [
    { kind: 'added', path: 'tax', type: 'number' }, { kind: 'retyped', path: 'total', from: 'number', type: 'string' }]);
  assert.deepEqual(d({ items: [{ a: 1 }] }, { items: [] }), []);
  assert.deepEqual(d({ a: 1 }, { a: null }), []);
});

test('the action id is read from nested frames, across async parents', () => {
  const stack = { ...frames('save'), parent: frames('onClick', ...[...'deadbeef'].reverse().map((c) => `__pv_${c}`), 'dispatch') };
  const out = readStack(stack);
  assert.equal(out.traceId, 'deadbeef');
  assert.deepEqual(out.frames.map((f) => f.name), ['save', 'onClick']);
});

test('proof beats timing, even when the action is reported late', () => {
  const s = new Session();
  act(s, 'aaaaaaaa', 1000);
  const r = req(s, 1500, 'GET', '/a', { traceId: 'bbbbbbbb' });
  assert.equal(r.confidence, 'likely');
  act(s, 'bbbbbbbb', 100);
  // reported late but older than the request: must win
  assert.equal(r.actionId, 'bbbbbbbb');
  assert.equal(r.confidence, 'proven');
});

test('polling is not blamed on the click it follows', () => {
  const s = new Session();
  for (const t of [0, 2000, 4000]) req(s, t, 'GET', '/poll');
  act(s, 'aaaaaaaa', 5900);
  assert.equal(req(s, 6000, 'GET', '/poll').confidence, 'background');
  assert.equal(req(s, 6001, 'GET', '/other').confidence, 'likely');
});

test('a reload from the browser is not blamed on the last click', () => {
  const s = new Session();
  act(s, 'aaaaaaaa', 0);
  assert.equal(req(s, 100, 'GET', '/', { type: 'Document', mainDocument: true, byBrowser: true }).confidence, 'load');
  assert.equal(req(s, 200, 'GET', '/', { type: 'Document', mainDocument: true }).confidence, 'likely');
});

test('responses are compared and explained', () => {
  const s = new Session();
  const go = (r, json, status = 200) => { s.finish(r, { status, duration: 50 }); s.setResponse(r, { json }); return r; };
  go(req(s, 0, 'GET', '/cart'), { total: 40 });
  act(s, 'aaaaaaaa', 5000);
  const w = go(req(s, 5010, 'PUT', '/cart', { traceId: 'aaaaaaaa' }), { ok: true });
  const g = go(req(s, 5100, 'GET', '/cart', { traceId: 'aaaaaaaa' }), { total: 55, tax: 5 });
  assert.equal(g.changes.values.length, 2);
  assert.equal(s.contractChanges.length, 1);
  assert.equal(summary([w, g]), 'Sent PUT x.test/cart, then read x.test/cart.');
  assert.match(findings([w, g])[0].text, /new field tax/);
});

test('filters combine text, method, status and speed', () => {
  const s = new Session();
  act(s, 'aaaaaaaa', 0);
  const done = (r, status, duration) => { s.finish(r, { status, duration }); return r; };
  const a = done(req(s, 10, 'GET', '/users?q=tea', { traceId: 'aaaaaaaa' }), 200, 50);
  const b = done(req(s, 20, 'POST', '/orders'), 500, 900);
  const c = req(s, 30, 'PUT', '/users/1');
  const f = (change, now = 100) => filterRequests([a, b, c], { ...NO_FILTER, ...change }, s.actions, now);
  assert.deepEqual(f({}), [a, b, c]);
  assert.deepEqual(f({ query: 'users save get' }), [a]);
  assert.deepEqual(f({ off: ['GET', 'PUT'] }), [b]);
  assert.deepEqual(f({ status: '5' }), [b]);
  assert.deepEqual(f({ status: 'failed' }), [b]);
  assert.deepEqual(f({ status: 'pending' }), [c]);
  assert.deepEqual(f({ slower: 500 }), [b]);
  assert.deepEqual(f({ slower: 500 }, 1000), [b, c]);
});

test('clearing keeps the baseline for the next comparison', () => {
  const s = new Session();
  const go = (at, json) => { const r = req(s, at, 'GET', '/cart'); s.finish(r, { status: 200, duration: 5 }); s.setResponse(r, { json }); return r; };
  go(0, { total: 1 });
  s.clear();
  assert.equal(s.list().length, 0);
  assert.deepEqual(go(10, { total: 2 }).changes.values, [{ kind: 'changed', path: 'total', from: 1, to: 2 }]);
});

test('JSON is recognised in the forms servers send it', () => {
  const J = 'application/json';
  assert.deepEqual(parseBody(")]}',\n{\"a\":1}", J).json, { a: 1 });
  assert.deepEqual(parseBody('{"a":1}\n{"a":2}\n', 'application/x-ndjson').json, [{ a: 1 }, { a: 2 }]);
  assert.equal(parseBody('5', J).json, 5);
  assert.equal(parseBody('null', J).json, null);
  assert.equal(parseBody('5', 'text/plain').text, '5');
  assert.deepEqual(parseBody('a=1&a=2&b=x', 'application/x-www-form-urlencoded').json, { a: ['1', '2'], b: 'x' });
  const broken = parseBody('{"password":"p1","a":', J);
  assert.match(broken.note, /not valid/);
  assert.ok(!broken.text.includes('p1'));
});

test('large ids stay exact', () => {
  const a = parseBody('{"id":9007199254740993,"n":1.5}').json, b = parseBody('{"id":9007199254740992,"n":1.5}').json;
  assert.deepEqual(diffValues(a, b).map((c) => c.path), ['id']);
  assert.equal(stringify(a), '{"id":9007199254740993,"n":1.5}');
  assert.deepEqual(diffShapes(shapeOf(a), shapeOf({ id: 1, n: 1 })), []);
});

test('added, deleted and modified fields, at any depth', () => {
  const list = diffValues({ a: 1, gone: true, deep: { x: [1, 2] } }, { a: '1', deep: { x: [1, 2, 3], y: null } });
  assert.deepEqual(list, [
    { kind: 'changed', path: 'a', from: 1, to: '1' }, { kind: 'added', path: 'deep.x[2]', to: 3 },
    { kind: 'added', path: 'deep.y', to: null }, { kind: 'removed', path: 'gone', from: true }]);
  assert.deepEqual(countChanges(list), { added: 2, removed: 1, changed: 1, cut: false });
});

test('one inserted or deleted list item is one change', () => {
  const d = (a, b) => diffValues(a, b).map((c) => `${c.kind} ${c.path}`);
  assert.deepEqual(d(['a', 'b', 'c'], ['new', 'a', 'b', 'c']), ['added [0]']);
  assert.deepEqual(d([{ n: 1 }, { n: 2 }, { n: 3 }], [{ n: 1 }, { n: 3 }]), ['removed [1]']);
  assert.deepEqual(d({ 'a.b': 1 }, { 'a.b': 2 }), ['changed ["a.b"]']);
});

test('POST is compared only with the same payload', () => {
  const s = new Session();
  const go = (at, q, json) => {
    const r = req(s, at, 'POST', '/search', { reqBody: { json: { q } } });
    s.finish(r, { status: 200, duration: 5 }); s.setResponse(r, { json }); return r;
  };
  go(0, 'tea', { hits: 1 });
  assert.equal(go(10, 'milk', { hits: 9 }).changes.since, null);
  const again = go(20, 'tea', { hits: 2 });
  assert.equal(again.changes.values.length, 1);
  assert.deepEqual(s.earlierCalls(again).map((r) => r.at), [10, 0]);
});

test('related requests are grouped by resource', () => {
  const s = new Session();
  const done = (r) => { s.finish(r, { status: 200, duration: 5 }); return r; };
  const a = done(req(s, 0, 'GET', '/api/v2/cart')), b = done(req(s, 10, 'POST', '/api/v2/cart/items/7')), c = done(req(s, 20, 'GET', '/api/v2/cart'));
  const d = done(req(s, 30, 'GET', '/api/v2/users/1'));
  assert.equal(resourceOf(a), 'x.test cart');
  assert.deepEqual(groupRequests([a, b, c, d], 'resource', s.actions).map((g) => g.requests), [[d], [a, b, c]]);
  assert.equal(groupRequests([a, b, c, d], 'endpoint', s.actions).length, 3);
  assert.deepEqual(writesBetween([a, b, c, d], a.at, c), [b]);
});

/** A small recording with known numbers. */
function sample() {
  const s = new Session();
  const end = (r, status, duration, error) => { s.finish(r, { status, duration, error, size: 10 }); return r; };
  end(req(s, 1000, 'GET', '/fast'), 200, 40);
  end(req(s, 1500, 'GET', '/fast'), 200, 60);
  end(req(s, 3000, 'GET', '/slow'), 200, 1500);
  end(req(s, 3100, 'POST', '/buy'), 422, 100);
  end(req(s, 5000, 'POST', '/buy'), 422, 100);
  end(req(s, 5100, 'PUT', '/x'), null, 9000, 'net::ERR_FAILED');
  req(s, 5200, 'GET', '/fast');
  return s.list();
}

test('totals leave unfinished and broken requests out of the average', () => {
  const t = totals(sample());
  assert.equal(t.average, 360); // (40 + 60 + 1500 + 100 + 100) / 5
  assert.equal(t.median, 100);
  assert.equal(t.p95, 1500);
  assert.deepEqual([t.count, t.pending, t.failed, t.failedShare, t.timed], [7, 1, 3, 0.5, 5]);
  assert.equal(totals([]).average, null);
  assert.equal(percentile([5], 95), 5);
});

test('distributions count every request once', () => {
  const list = sample();
  assert.deepEqual(byOutcome(list).map((o) => o.count), [3, 0, 2, 0, 1]);
  assert.deepEqual(byDuration(list).map((d) => d.count), [1, 1, 2, 0, 0, 1, 0]);
  const { step, slots } = overTime(list);
  assert.equal(step, 1000);
  assert.deepEqual(slots.map((s) => s.total), [2, 0, 2, 0, 3]);
  assert.deepEqual([slots[4].GET, slots[4].POST, slots[4].PUT], [1, 1, 1]);
  const long = overTime([{ at: 0, method: 'GET' }, { at: 3600000, method: 'GET' }]);
  assert.ok(long.slots.length <= 30 && long.slots.reduce((n, s) => n + s.total, 0) === 2);
  for (const o of byOutcome(list)) assert.equal(filterRequests(list, { ...NO_FILTER, status: o.id }, new Map()).length, o.count, o.label);
});

test('failures are grouped and slow endpoints ranked', () => {
  const list = sample();
  assert.deepEqual(failures(list).map((f) => [f.reason, f.requests.length]), [['422 Unprocessable Content', 2], ['net::ERR_FAILED', 1]]);
  const rows = endpoints(list, 1000);
  assert.equal(rows[0].endpoint.path, '/slow');
  assert.deepEqual(rows.map((r) => r.slow), [true, false, false, false]);
  assert.equal(rows.at(-1).average, null);
  assert.match(headline(list, 1000), /^7 requests to 4 endpoints\. 3 failed, most often POST x\.test\/buy \(422 Unprocessable Content\)\. The average response took 360 ms; the slowest endpoint is GET x\.test\/slow at 1\.50 s on average\.$/);
});

test('waiting time ends when the action goes quiet', () => {
  const call = (at, duration) => ({ at, duration });
  assert.equal(settleTime({ at: 0 }, [call(100, 200), call(2500, 100)]), 2600);
  assert.equal(settleTime({ at: 0 }, [call(100, 200), call(5000, 50), call(10000, 50)]), 300);
});

test('an action is explained in order, with what each request waited for', () => {
  const s = new Session();
  s.addAction({ id: 'aaaaaaaa', kind: 'click', label: 'Buy', at: 0, last: 0, form: { label: 'order', fields: ['Email', 'Size'] } });
  const go = (at, method, path, status, duration) => { const r = req(s, at, method, path, { traceId: 'aaaaaaaa' }); s.finish(r, { status, duration }); return r; };
  go(5, 'PUT', '/cart', 200, 400); go(410, 'GET', '/cart', 200, 50); go(412, 'GET', '/tips', 500, 30); go(1000, 'GET', '/late', 200, 10);
  s.addError({ at: 470, message: 'TypeError: x', where: 'app.js:3', traceId: 'aaaaaaaa' });
  s.addRoute({ at: 480, path: '/done' });
  const [step] = s.story().steps;
  assert.deepEqual(narrate(step).map((l) => l.text), [
    'The form “order” was submitted with 2 fields: Email and Size.', 'At once: PUT x.test/cart.',
    'When PUT x.test/cart finished: GET x.test/cart and GET x.test/tips.', 'GET x.test/tips failed: 500 Internal Server Error.',
    'The page’s code stopped with an error: TypeError: x (app.js:3)', 'The address changed to /done.',
    '540 ms after GET x.test/cart finished: GET x.test/late.', 'Everything it asked for had arrived.']);
});

test('errors and address changes find their action', () => {
  const s = new Session();
  act(s, 'aaaaaaaa', 0); act(s, 'bbbbbbbb', 5000);
  s.addError({ at: 5100, message: 'traced', traceId: 'aaaaaaaa' });
  s.addError({ at: 9000, message: 'stray' });
  const r = req(s, 5100, 'POST', '/login', { traceId: 'bbbbbbbb' });
  s.finish(r, { status: 200, duration: 2000 });
  s.addRoute({ at: 7110, path: '/home' }); // 2 s after the click, right after its response
  const { steps, strayErrors } = s.story();
  const of = (id) => steps.find((x) => x.action.id === id);
  assert.equal(of('aaaaaaaa').errors[0].message, 'traced');
  assert.equal(quietReason(of('aaaaaaaa')), 'the page’s code failed');
  assert.equal(of('bbbbbbbb').routes[0].path, '/home');
  assert.deepEqual(strayErrors.map((e) => e.message), ['stray']);
});

test('the timeline filters by kind and marks pauses', () => {
  const step = (kind, at, more = {}) => ({ action: { id: String(at), kind, at, last: at, ...more }, requests: [], errors: [], routes: [] });
  const steps = [step('load', 0), step('click', 2000, { form: { label: 'f', fields: [] } }), step('type', 90000), step('click', 91000, { invalid: ['Email'] })];
  const at = (kind) => filterSteps(steps, kind).map((s) => s.action.at);
  assert.deepEqual([at('click'), at('form'), at('input'), at('load'), at('problem')], [[2000, 91000], [2000, 91000], [90000], [0], [91000]]);
  assert.deepEqual(withPauses(steps).map((s) => s.pause), [null, null, 88000, null]);
  assert.equal(pauseText(88000), '1 min 28 s');
});

test('failures are explained with the server’s own words', () => {
  const r = (status, json, extra = {}) => ({ url: 'http://localhost:8080/a', method: 'POST', type: 'Fetch', state: 'failed', status, resBody: json && { json }, ...extra });
  assert.equal(failureText(r(500, { status: 500, error: 'Internal Server Error', message: 'DB is down' })), '500 Internal Server Error: DB is down');
  assert.equal(failureText(r(404, { error: 'Not Found', message: 'No message available' })), '404 Not Found');
  assert.equal(failureText(r(400, { message: 'Validation failed', errors: [{ field: 'email', defaultMessage: 'must not be blank' }] })), '400 Bad Request: email: must not be blank');
  assert.equal(failureText(r(400, { title: 'Bad Request', detail: 'Age is negative' })), '400 Bad Request: Age is negative');
  assert.equal(failureText(r(400, { error: { message: 'nested' } })), '400 Bad Request: nested');
  assert.equal(failureText(r(502, null)), '502 Bad Gateway');
  const cors = r(null, null, { error: 'blocked by CORS (PreflightMissingAllowOriginHeader)' });
  assert.equal(failureText(cors), 'blocked by CORS');
  assert.match(failureHelp(cors, 'http://localhost:5173'), /preflight.*Allow http:\/\/localhost:5173/);
  assert.match(failureHelp(r(null, null, { error: 'net::ERR_CONNECTION_REFUSED' })), /localhost:8080\. Is the server running/);
  const bodies = [204, 304, 200].map((status) => bodyNote(r(status, null, { state: 'done' })));
  assert.equal(new Set(bodies).size, 3);
  assert.equal(bodyNote(cors), 'No response reached the page.');
});

test('privacy settings hide extra fields, emails and cards', () => {
  const body = '{"phoneNumber":"555","note":"mail ada@x.com or 4111 1111 1111 1111","order":"1234567890123","n":4111111111111111}';
  try {
    setPrivacy({ hiddenFields: ['phone'], hidePersonal: true });
    assert.deepEqual(parseBody(body).json, { phoneNumber: '[hidden]', note: 'mail [hidden] or [hidden]', order: '1234567890123', n: '[hidden]' });
    assert.ok(!/ada/.test(maskUrl(O + '/users/ada@x.com?to=ada@x.com')));
    assert.ok(!/ada/.test(maskHeaders({ 'X-User': 'ada@x.com' })['X-User']));
  } finally { setPrivacy({}); }
  assert.match(parseBody(body).json.note, /ada@x\.com/, 'off by default');
});

test('excluded sites include their subdomains only', () => {
  const on = (url) => isBlocked(url, { blockedSites: 'bank.example, https://mail.test/inbox' });
  assert.deepEqual(['https://bank.example/x', 'https://my.bank.example', 'http://mail.test:81/', 'https://notbank.example', 'chrome://version', 'x'].map(on), [true, true, true, false, false, false]);
});

const reply = (s, r, duration, json, status = 200) => { s.finish(r, { status, duration }); s.setResponse(r, { json }); return r; };
/** Order: POST gives an id, the order is read with it, exchange rates wait for no reason, then one call per product. */
function orderFlow(s = new Session(), t = 0) {
  s.page = { actionId: null, origin: O, until: 0 };
  act(s, `flow${t}`, t);
  const T = { traceId: `flow${t}` };
  const post = reply(s, req(s, t + 5, 'POST', '/api/orders', { ...T, reqBody: { json: { sku: 'x' } } }), 100, { id: 8123, status: 'new' });
  const order = reply(s, req(s, t + 110, 'GET', '/api/orders/8123', T), 200, { id: 8123, lines: [1, 2, 3, 4, 5].map((productId) => ({ productId })) });
  const rates = reply(s, req(s, t + 315, 'GET', '/api/rates', T), 200, { eur: 1.1 });
  const products = [1, 2, 3, 4, 5].map((id) => reply(s, req(s, t + 520, 'GET', `/api/products/${id}`, T), 50, { id, name: 'P' }));
  return { s, post, order, rates, products, step: s.story().steps.find((x) => x.action.id === `flow${t}`) };
}

test('flow: values passed between requests, the deciding chain and needless waits', () => {
  const { step, post, order, rates, products } = orderFlow();
  const { nodes, total, insights } = flowOf(step);
  const at = (r) => nodes.find((n) => n.r === r);
  assert.equal(at(post).parent, null);
  assert.deepEqual([at(order).uses.node.r, at(order).uses.field], [post, 'id']);
  assert.deepEqual([at(products[1]).uses.node.r, at(products[1]).uses.field], [order, 'lines[1].productId'], 'short ids need matching names');
  assert.equal(at(rates).uses, null); assert.equal(at(rates).after.r, order);
  assert.equal(whyNow(at(rates)), 'Sent when GET /api/orders/:id finished');
  assert.deepEqual([at(post), at(order), at(rates)].map((n) => n.critical), [true, true, true]);
  assert.equal(total, 570);
  assert.deepEqual(insights.map((i) => i.kind), ['wait', 'many']);
  assert.equal(insights[0].request, rates);
  assert.ok(Math.abs(insights[0].save - 205) <= 6, `saves about 205, got ${insights[0].save}`);
});

test('flow: no needless-wait advice without evidence', () => {
  const build = (first, second = {}) => {
    const s = new Session(); act(s, 'e', 0);
    const T = { traceId: 'e' };
    const a = req(s, 0, 'GET', '/api/me', T); s.finish(a, { status: 200, duration: 300 }); if (first) s.setResponse(a, first);
    reply(s, req(s, 305, second.method ?? 'GET', second.path ?? '/api/news', T), 300, {});
    return flowOf(s.story().steps[0]).insights.length;
  };
  assert.equal(build({ json: { name: 'Ada' } }), 1);
  assert.equal(build({ json: { token: '[hidden]' } }), 0, 'a hidden value may have been used');
  assert.equal(build(null), 0, 'an answer that was not recorded');
  assert.equal(build({ json: { team: 'team-4411' } }, { path: '/api/news?team=team-4411' }), 0, 'the value is used');
  assert.equal(build({ json: { name: 'Ada' } }, { method: 'POST' }), 0, 'a save may have to wait');
});

test('flow: coincidences are not taken for use', () => {
  const s = new Session(); act(s, 'c', 0);
  reply(s, req(s, 0, 'GET', '/api/list?page=1', { traceId: 'c' }), 50, { page: 1, year: 2026, count: 7, items: [{ id: 3 }] });
  reply(s, req(s, 60, 'GET', '/api/news/7?page=1&year=2026', { traceId: 'c' }), 50, {});
  assert.equal(flowOf(s.story().steps[0]).nodes[1].uses, null);
});

test('improvements merge repeated advice and find answers that never change', () => {
  const s = new Session(); orderFlow(s, 0); orderFlow(s, 10000);
  for (let i = 0; i < 4; i++) reply(s, req(s, 30000 + i * 5000, 'GET', '/api/settings'), 10, { a: 1 });
  const list = improvements(s.story().steps, s.list());
  assert.deepEqual(list.map((i) => [i.kind, i.times]), [['wait', 2], ['many', 2], ['poll', 1]]);
  assert.match(list[2].title, /polled about every 5\.00 s, and the answer never changed/);
});

test('the same action in two recordings is compared', () => {
  const run = (change) => {
    const s = new Session();
    s.page = { actionId: null, origin: O, until: 0 };
    s.addAction({ id: 'z', kind: 'click', label: 'Cart (2)', where: 'button#cart', at: 0, last: 0 });
    const T = { traceId: 'z' };
    reply(s, req(s, 5, 'GET', '/api/cart', T), 50, change ? { total: '5' } : { total: 5 });
    if (change) { const f = req(s, 6, 'POST', '/api/log', T); s.finish(f, { status: 500, duration: 900 }); }
    else { reply(s, req(s, 6, 'POST', '/api/log', T), 40, {}); reply(s, req(s, 6, 'PUT', '/api/seen', T), 40, {}); }
    return s.story().steps;
  };
  const same = compareRecordings(run(false), run(false));
  assert.deepEqual([same.compared, same.changed.length, same.missing], [1, 0, 0]);
  const { changed } = compareRecordings(run(false), run(true));
  assert.deepEqual(changed[0].differences.map((d) => d.text), [
    'POST /api/log now fails: 500 Internal Server Error', 'GET /api/cart answers in another shape: total went from number to string',
    'No longer sent: PUT /api/seen', 'Slower: 906 ms, before 55 ms']);
  assert.equal(actionKey({ kind: 'click', where: 'a', label: 'Cart (2)' }), actionKey({ kind: 'click', where: 'a', label: 'Cart (3)' }));
});

test('exports: a report and a test, safe to paste', () => {
  const { step } = orderFlow();
  const md = report({ step, title: 'Shop | <b>' });
  assert.match(md, /Uses id from POST/); assert.match(md, /Shop \\\| \\<b\\>/); assert.match(md, /Could be better/);
  step.action.where = 'form > button#go'; step.action.label = "It's";
  const spec = playwrightTest([step], { origin: O });
  assert.match(spec, /page\.locator\('#go'\)\.click\(\)/);
  assert.match(spec, /\^\\\/api\\\/orders\\\/\[\^\/\]\+\$/);
  assert.equal((spec.match(/waitForResponse/g) || []).length, 4, 'one per endpoint');
  step.action.where = 'button'; step.action.label = "'); evil('";
  const lines = playwrightTest([step], { origin: O }).split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.ok(!/[^\\]'\); evil/.test(lines), 'page text cannot leave its string');
});
