import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleSession } from '../src/core/demo.js';
import { fromFile, toFile } from '../src/core/file.js';
import { accessFor } from '../src/core/light.js';
import { setPrivacy } from '../src/core/api.js';
import { duplicates } from '../src/core/waste.js';
import { findings } from '../src/core/explain.js';
import { improvements } from '../src/core/flow.js';
import { htmlReport } from '../src/core/share.js';
import { Session } from '../src/core/session.js';

const file = (change = () => {}) => {
  const { session, origin } = sampleSession(1_800_000_000_000);
  const data = JSON.parse(toFile(session, { origin, title: 'Shop', startedAt: 5 }));
  change(data);
  return JSON.stringify(data);
};

test('a recording survives being saved as a file and opened again', () => {
  const { session: before, origin } = sampleSession(1_800_000_000_000);
  before.list()[0].resBody = { json: { big: 12345678901234567890n } };
  const data = fromFile(toFile(before, { origin, title: 'Shop', startedAt: 5 }));
  const after = Session.restore(data);
  assert.equal(data.recording.title, 'Shop');
  assert.notEqual(after.id, before.id, 'Clear must not reach the original');
  const seen = (s) => s.list().sort((a, b) => a.at - b.at).map((r) => [r.id, r.method, r.url, r.status, r.duration, r.state, r.confidence, r.actionId, r.endpoint.key, r.changes?.values.length, r.resBody ?? null]);
  assert.deepEqual(seen(after), seen(before));
  assert.equal(after.contractChanges.length, before.contractChanges.length);
  const advice = (s) => improvements(s.story().steps, s.list()).map((i) => i.title);
  assert.deepEqual(advice(after), advice(before));
  assert.ok(advice(after).length);
});

test('files that are not recordings are refused with a reason', () => {
  assert.throws(() => fromFile('{oops'), /not a PulseView recording, or it is damaged/);
  assert.throws(() => fromFile('null'), /not a PulseView recording/);
  assert.throws(() => fromFile('[]'), /not a PulseView recording/);
  assert.throws(() => fromFile('{"log":{"entries":[]}}'), /HAR file/);
  assert.throws(() => fromFile(file((d) => { d.version = 2; })), /newer PulseView/);
  assert.throws(() => fromFile(file((d) => { d.requests = []; d.recording.actions = []; })), /nothing in this recording/);
  assert.throws(() => fromFile(file((d) => { d.requests[0].resBody = { json: 'DEEP' }; }).replace('"DEEP"', '['.repeat(200000) + ']'.repeat(200000))), /damaged/);
});

test('nothing in a file is trusted', () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const { recording, requests } = fromFile(file((d) => {
    const [a, b, c, e, f] = d.requests;
    a.method = evil; b.url = 'javascript:alert(1)'; c.at = 'soon';
    Object.assign(e, { status: evil, duration: {}, confidence: 'constructor', type: { x: 1 }, state: 'pending', extra: evil, timing: { before: evil, waiting: 1, download: 1 }, endpoint: { key: 'x', path: {} } });
    Object.assign(f, { resBody: { json: { password: 'open', name: 'Ada' } }, reqHeaders: { Authorization: 'Bearer open' }, url: `${f.url}?token=open`, changes: { since: 1, values: [{ kind: 'changed', path: 'user.password', from: 'open', to: 'open' }, { kind: evil }], contract: [] } });
    d.recording.actions[0].label = { evil }; d.recording.errors = ['x', null, { at: 1, message: 7 }]; d.recording.sockets = [{ id: 's', at: 1, url: 'http://no' }];
  }));
  const [e, f] = requests.slice(0, 2);
  assert.equal(requests.length, JSON.parse(file()).requests.length - 3, 'three broken requests are left out');
  assert.deepEqual([e.status, e.duration, e.confidence, e.type, e.state, e.extra, e.timing], [null, null, 'background', '', 'unknown', undefined, undefined]);
  assert.match(e.endpoint.key, /^(GET|PUT|PATCH) https:\/\/shop\.example\/api/);
  assert.ok(!JSON.stringify(f).includes('open'), 'secrets are hidden again');
  assert.deepEqual(f.changes.values, [{ kind: 'changed', path: 'user.password', from: '[hidden]', to: '[hidden]' }]);
  assert.equal(recording.actions[0].label, '');
  assert.deepEqual(recording.errors, [{ at: 1, message: '', where: '', traceId: null }]);
  assert.deepEqual(recording.sockets, []);
  for (const step of Session.restore({ recording, requests }).story().steps) if (step.requests.length) assert.ok(!htmlReport(step).includes('<img'));
});

test('the reader’s own privacy settings apply to a file', () => {
  setPrivacy({ hidePersonal: true });
  try {
    const { requests } = fromFile(file((d) => { d.requests[0].resBody = { json: { contact: 'ada@example.com' } }; }));
    assert.deepEqual(requests[0].resBody.json, { contact: '[hidden]' });
  } finally { setPrivacy({}); }
});

test('light recordings ask only for the hosts that are needed', () => {
  assert.deepEqual(accessFor('http://localhost:3000/a?b=1', ['https://api.example.com:8080/v1', 'localhost', '*', '*.com', '<all_urls>', '']), { origins: ['*://localhost/*', '*://api.example.com/*'] });
  assert.equal(accessFor('chrome://settings'), null);
  assert.equal(accessFor(''), null);
});

test('requests are not called the same when their bodies are unknown', () => {
  const make = (note, method = 'POST') => [0, 100].map((at, i) => ({ id: `${i}`, method, url: 'https://a.example/pay', at, state: 'done', status: 200, reqBody: null, reqBodyNote: note, endpoint: { key: 'k', method, path: '/pay', host: '' } }));
  assert.equal(duplicates(make('Not recorded.')).length, 0);
  assert.equal(findings(make('Not recorded.')).length, 0);
  assert.equal(duplicates(make(null)).length, 1);
  assert.match(duplicates(make(null, 'DELETE'))[0].detail, /nothing left to delete/);
});
