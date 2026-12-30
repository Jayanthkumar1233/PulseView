import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HIDDEN, unmask } from '../src/core/api.js';
import { question } from '../src/core/ai.js';
import { sampleSession } from '../src/core/demo.js';
import { NO_FILTER, filterRequests } from '../src/core/filter.js';
import { improvements } from '../src/core/flow.js';
import { health } from '../src/core/health.js';
import { compareEndpoints } from '../src/core/repeat.js';
import { openApi, typescript } from '../src/core/schema.js';
import { Session, readStack } from '../src/core/session.js';
import { curl, fetchCode, har, htmlReport, postman } from '../src/core/share.js';
import { mostParallel, treemap, withoutIdle } from '../src/core/stats.js';
import { duplicates, unchanged } from '../src/core/waste.js';

const session = () => { const s = new Session(); s.page = { actionId: null, origin: 'http://x.test', until: 0 }; return s; };
let n = 0;
function call(s, at, method, path, { json, status = 200, duration = 50, body, headers = {}, ...more } = {}) {
  const r = s.addRequest({ id: String(++n), method, url: `http://x.test${path}`, type: 'Fetch', at, frames: [], traceId: null, reqHeaders: headers, reqBody: body ? { json: body } : null, duration: null, status: null, ...more });
  r.status = status; s.finish(r, { duration }); if (json !== undefined) s.setResponse(r, { json });
  return r;
}

test('drift is kept per method, route and status, and skips mocked answers', () => {
  const s = session();
  call(s, 0, 'GET', '/u/1', { json: { id: 1, plan: 'a' } });
  call(s, 100, 'GET', '/u/2', { json: { message: 'none' }, status: 404 });
  assert.equal(s.contractChanges.length, 0, 'an error is not compared with a success');
  call(s, 200, 'GET', '/u/3', { json: { fake: true }, mocked: true });
  assert.equal(s.contractChanges.length, 0);
  call(s, 300, 'GET', '/u/4', { json: { id: '4', extra: 1 } });
  assert.deepEqual(s.contractChanges.map((c) => c.kind).sort(), ['added', 'removed', 'retyped']);
  const later = session(); later.shapes = s.shapes; // a new recording knows the old shapes
  call(later, 0, 'GET', '/u/9', { json: { id: 4, extra: 1 } });
  assert.deepEqual(later.contractChanges.map((c) => c.kind), ['retyped']);
});

test('a repeating timer is never guessed to be caused by the last click', () => {
  const frame = { functionName: 'ask', url: 'http://x.test/a.js', lineNumber: 0 };
  assert.equal(readStack({ callFrames: [frame], parent: { description: 'setInterval', callFrames: [frame] } }).repeats, true);
  const s = session();
  s.addAction({ id: 'aaaaaaaa', kind: 'click', label: 'A', at: 0, last: 0 });
  assert.equal(call(s, 1900, 'GET', '/late').confidence, 'likely');
  assert.equal(call(s, 1900, 'GET', '/tick', { repeats: true }).confidence, 'background');
  assert.equal(call(s, 2100, 'GET', '/later').confidence, 'background');
});

test('duplicates need the same method, address and body within a second', () => {
  const s = session();
  const pay = (at, amount) => call(s, at, 'POST', '/pay', { body: { amount } });
  pay(0, 5); pay(500, 6); assert.equal(duplicates(s.list()).length, 0);
  pay(2000, 5); assert.equal(duplicates(s.list()).length, 0, 'too late');
  pay(2300, 5); assert.match(duplicates(s.list())[0].title, /POST \/pay was sent 2 times/);
  const t = session();
  call(t, 0, 'GET', '/cart'); call(t, 100, 'PUT', '/cart', { body: {} }); call(t, 300, 'GET', '/cart');
  assert.equal(duplicates(t.list()).length, 0, 'reading again after a change is fine');
});

test('polling needs a steady pace and unchanged answers', () => {
  const poll = (times, answer = () => ({ n: 0 })) => { const s = session(); times.forEach((t, i) => call(s, t, 'GET', '/n', { json: answer(i) })); return unchanged(s.list()).map((x) => x.kind); };
  assert.deepEqual(poll([0, 2000, 4000, 6100]), ['poll']);
  assert.deepEqual(poll([0, 200, 9000, 9900]), ['same']);
  assert.deepEqual(poll([0, 2000, 4000, 6000], (i) => ({ n: i })), []);
});

test('health explains every lost point', () => {
  const s = session();
  assert.equal(health({ requests: [], advice: [], drift: [] }), null);
  for (let i = 0; i < 10; i++) call(s, i * 5000, 'GET', `/a${i}`);
  assert.deepEqual(health({ requests: s.list(), advice: [], drift: [] }), { score: 100, level: 'Healthy', lost: [] });
  call(s, 60000, 'GET', '/bad', { status: 500, duration: 1500 });
  const h = health({ requests: s.list(), advice: [{}], drift: [{ kind: 'removed' }, { kind: 'added' }], budgets: { [s.list()[0].endpoint.key]: 10 } });
  assert.equal(h.score, 100 - h.lost.reduce((a, l) => a + l.points, 0));
  assert.deepEqual(h.lost.map((l) => l.text.replace(/\d+/g, '#')), ['# request failed (#%)', '# response took #.# s or more', '# endpoint went over the time you allow', '# breaking change in responses', '# way to avoid needless requests or waits']);
});

test('copied requests are quoted, leave out browser headers and keep secrets masked', () => {
  const s = session();
  const r = call(s, 0, 'POST', "/it's?q=$(id)", { body: { name: "O'Hara `x`" }, headers: { 'Content-Type': 'application/json', Authorization: HIDDEN, 'User-Agent': 'x', 'sec-ch-ua': 'y', Cookie: HIDDEN } });
  const text = curl(r);
  assert.ok(text.includes(`--data-raw '{"name":"O'\\''Hara \`x\`"}'`), text);
  assert.match(text, /-X POST/); assert.doesNotMatch(text, /User-Agent|sec-ch|Cookie/); assert.match(text, /Authorization: \[hidden\]/);
  assert.doesNotThrow(() => new Function(`return async () => { ${fetchCode(r)} }`));
  const p = postman([r]); assert.equal(p.item[0].request.body.raw, `{"name":"O'Hara \`x\`"}`); assert.equal(p.item[0].request.url.query[0].value, '$(id)');
  const h = har([r]).log; assert.equal(h.entries[0].request.postData.mimeType, 'application/json'); assert.equal(h.entries[0].response.status, 200);
});

test('the HTML report never runs page data', () => {
  const s = session(), evil = '<img src=x onerror=alert(1)>';
  s.addAction({ id: 'aaaaaaaa', kind: 'click', label: evil, at: 0, last: 0, page: evil });
  call(s, 5, 'GET', '/x', { json: { a: `</pre><script>1</script>${evil}` }, status: 500 });
  const html = htmlReport(s.story().steps[0], { title: evil });
  assert.doesNotMatch(html, /<img|<script/i); assert.match(html, /default-src 'none'/); assert.match(html, /&lt;img/);
});

test('hidden values are put back only where they were', () => {
  const real = { user: 'a', password: 'p', list: [{ token: 't' }] };
  assert.deepEqual(unmask({ user: 'b', password: HIDDEN, list: [{ token: HIDDEN }], other: HIDDEN }, real), { user: 'b', password: 'p', list: [{ token: 't' }], other: HIDDEN });
});

test('types and OpenAPI hold names and types, never values', () => {
  const s = session();
  call(s, 0, 'GET', '/api/users/1?full=1', { json: { id: 1, name: 'private-value', tags: ['a'], 'odd key': null } });
  call(s, 1, 'GET', '/api/users/2', { json: { id: 2.5, name: null, tags: [] } });
  call(s, 2, 'POST', '/api/users', { body: { name: 'private-value' }, json: { message: 'no' }, status: 422 });
  const ts = typescript(s.list());
  assert.match(ts, /export type GetUsersByIdResponse = \{\n  id: number;\n  name: string \| null;\n  tags: string\[\];\n  "odd key"\?: null;\n\};/);
  assert.match(ts, /CreateUsersRequest = \{\n  name: string;/); assert.match(ts, /CreateUsersError/);
  const doc = openApi(s.list());
  const get = doc.paths['/api/users/{id}'].get;
  assert.deepEqual(get.parameters.map((p) => `${p.in} ${p.name}`), ['path id', 'query full']);
  assert.deepEqual(get.responses[200].content['application/json'].schema.required, ['id', 'name', 'tags']);
  assert.ok(doc.paths['/api/users'].post.responses[422]);
  assert.doesNotMatch(ts + JSON.stringify(doc), /private-value/);
});

test('what Claude is asked leaves out hosts, headers, queries and personal data', () => {
  const s = session();
  const r = call(s, 0, 'POST', '/api/pay/77?session=abc', { status: 500, headers: { Authorization: 'Bearer zzz' }, body: { mail: 'ada@example.com', card: '4111 1111 1111 1111' }, json: { message: 'Failed' } });
  const text = question(r);
  assert.match(text, /POST \/api\/pay\/:id/); assert.match(text, /Failed/);
  assert.doesNotMatch(text, /x\.test|zzz|abc|ada@|4111/);
});

test('recordings are compared by endpoint', () => {
  const a = session(), b = session();
  for (let i = 0; i < 3; i++) { call(a, i * 2000, 'GET', '/slow', { duration: 100 }); call(b, i * 2000, 'GET', '/slow', { duration: 400 }); call(a, i * 2000, 'GET', '/broke'); call(b, i * 2000, 'GET', '/broke', { status: 500 }); }
  call(a, 0, 'GET', '/gone'); call(b, 0, 'GET', '/new');
  assert.deepEqual(compareEndpoints(a.list(), b.list()).map((x) => x.text.split(':')[0]), ['Fails more often', 'Slower', 'New endpoint', 'Not called now']);
});

test('graphs: treemap fills its area, waterfall drops pauses, parallel calls are counted', () => {
  const boxes = treemap([5, 3, 2, 1, 0].map((value) => ({ value })), 300, 200);
  assert.equal(boxes.length, 4);
  assert.ok(Math.abs(boxes.reduce((a, b) => a + b.w * b.h, 0) - 60000) < 1);
  assert.ok(boxes.every((b) => b.x >= 0 && b.y >= 0 && b.x + b.w <= 300.01 && b.y + b.h <= 200.01));
  const list = [{ at: 0, duration: 100 }, { at: 50, duration: 100 }, { at: 60000, duration: 10 }];
  assert.deepEqual([mostParallel(list), withoutIdle(list).span], [2, 310]);
});

test('one filter: route, domain and time span', () => {
  const s = session(); const a = call(s, 0, 'GET', '/a/1'), b = call(s, 1000, 'GET', '/a/2'); call(s, 2000, 'GET', '/b');
  const f = (x) => filterRequests(s.list(), { ...NO_FILTER, ...x }, s.actions);
  assert.deepEqual(f({ route: a.endpoint.key }), [a, b]); assert.deepEqual(f({ from: 500, to: 1500 }), [b]);
  assert.equal(f({ domain: 'x.test' }).length, 3); assert.equal(f({ domain: 'y.test' }).length, 0);
});

test('a saved recording comes back whole', () => {
  const { session: s } = sampleSession(1e12);
  const recording = structuredClone({ id: s.id, origin: 'https://shop.example', ...s.outline() });
  const back = Session.restore({ recording, requests: structuredClone(s.list()) });
  const say = (x) => x.story().steps.map((t) => [t.action.number, t.action.label, t.requests.map((r) => [r.method, r.url, r.status])]);
  assert.deepEqual(say(back), say(s));
  assert.equal(back.contractChanges.length, s.contractChanges.length);
  assert.ok(s.contractChanges.length > 0);
  assert.deepEqual(new Set(improvements(s.story().steps, s.list()).map((i) => i.kind)), new Set(['wait', 'many', 'poll']));
});

test('an action with thousands of requests is analysed quickly', () => {
  const s = session();
  s.addAction({ id: 'aaaaaaaa', kind: 'load', label: '/', at: 0, last: 0 });
  for (let i = 0; i < 4000; i++) call(s, i * 10, 'GET', `/api/rows/${i}`, { traceId: 'aaaaaaaa', json: { id: i + 10000 } });
  const start = performance.now(), list = improvements(s.story().steps, s.list());
  assert.ok(performance.now() - start < 1500, 'no work that grows with the square of the requests');
  assert.ok(list.some((i) => i.kind === 'many'));
});
