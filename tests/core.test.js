import test from 'node:test';
import assert from 'node:assert/strict';
import { diffShapes, diffValues, endpointOf, maskHeaders, maskUrl, parseBody, shapeOf } from '../src/core/api.js';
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
