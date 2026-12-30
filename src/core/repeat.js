/** The same action, done twice: what does it do differently now? Pure functions. */
import { diffShapes, shapeOf } from './api.js';
import { actionTitle, contractText, endpointName, ms, plural } from './explain.js';
import { failureText } from './failure.js';
import { isTimed, percent, percentile, settleTime } from './stats.js';

/** The same control with the same name. Numbers may differ: "Cart (2)" and "Cart (3)". */
export function actionKey({ kind, where, label }) {
  const group = /^(click|press|submit|key)$/.test(kind) ? 'act' : kind;
  return `${group}|${kind === 'load' ? '' : where ?? ''}|${String(label ?? '').replace(/\d+/g, '#')}`;
}

const settled = (s) => s.requests.every((r) => r.state !== 'pending');
const shape = (list) => { const r = list.findLast((x) => x.state === 'done' && x.resBody && 'json' in x.resBody); return r && shapeOf(r.resBody.json); };

/** Differences from `before` to `now`, most serious first. Null while requests are still running. */
export function compareSteps(before, now) {
  if (!settled(before) || !settled(now)) return null;
  const out = [];
  const add = (level, text, request = null) => out.push({ level, text, request });
  const api = (s) => Map.groupBy(s.requests.filter((r) => r.isApi !== false), (r) => r.endpoint.key);
  const a = api(before), b = api(now);

  for (const [key, calls] of b) {
    const r = calls.at(-1), name = `${r.method} ${endpointName(r)}`, old = a.get(key);
    const failed = calls.find((x) => x.state === 'failed');
    if (!old) { add(failed ? 'critical' : 'warning', `New request: ${name}${failed ? `, and it failed: ${failureText(failed)}` : ''}`, failed ?? r); continue; }
    const failedBefore = old.find((x) => x.state === 'failed');
    if (failed && !failedBefore) add('critical', `${name} now fails: ${failureText(failed)}`, failed);
    else if (!failed && failedBefore) add('good', `${name} works again. Before: ${failureText(failedBefore)}`, r);
    if (calls.length !== old.length) add('info', `${name} was sent ${plural(calls.length, 'time')}, before ${plural(old.length, 'time')}`, r);
    const x = shape(old), y = shape(calls);
    if (x && y) {
      const diff = diffShapes(x, y);
      if (diff.length) add('warning', `${name} answers in another shape: ${contractText(diff[0])}${diff.length > 1 ? `, and ${diff.length - 1} more` : ''}`, r);
    }
  }
  for (const [key, calls] of a) if (!b.has(key)) add('warning', `No longer sent: ${calls[0].method} ${endpointName(calls[0])}`);

  const known = new Set((before.errors ?? []).map((e) => e.message));
  for (const e of now.errors ?? []) if (!known.has(e.message)) { known.add(e.message); add('critical', `New error in the page’s code: ${e.message}`); }

  const was = settleTime(before.action, before.requests), is = settleTime(now.action, now.requests);
  if (now.requests.length && before.requests.length && Math.abs(is - was) >= 200 && (is >= was * 1.5 || was >= is * 1.5)) {
    add(is > was ? 'warning' : 'good', `${is > was ? 'Slower' : 'Faster'}: ${ms(is)}, before ${ms(was)}`);
  }
  const rank = { critical: 0, warning: 1, info: 2, good: 3 };
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}

const occurrences = (steps) => Map.groupBy(steps.toReversed(), (s) => actionKey(s.action)); // oldest first

/** The run to compare a step with: the one before it, or its counterpart in the last recording. */
export function earlierRun(step, steps, last) {
  const key = actionKey(step.action);
  const here = occurrences(steps).get(key) ?? [];
  const i = here.findIndex((s) => s.action.id === step.action.id);
  if (i > 0) return { step: here[i - 1], from: 'last time' };
  const there = last && occurrences(last.steps).get(key)?.[0];
  return there ? { step: there, from: 'the last recording' } : null;
}

/** Pairs the first, second, ... run of every action in two recordings. Steps are newest first. */
export function compareRecordings(before, now) {
  const a = occurrences(before), b = occurrences(now);
  const pairs = [];
  let missing = 0;
  for (const [key, old] of a) {
    const runs = b.get(key) ?? [];
    if (!runs.length && old.some((s) => s.requests.length)) missing++;
    old.slice(0, runs.length).forEach((s, i) => {
      if (!s.requests.length && !runs[i].requests.length && !runs[i].errors?.length) return;
      const differences = compareSteps(s, runs[i]);
      if (differences) pairs.push({ step: runs[i], title: actionTitle(runs[i].action), differences });
    });
  }
  const changed = pairs.filter((p) => p.differences.length);
  return { compared: pairs.length, changed, same: pairs.length - changed.length, missing };
}

/** Endpoints of two recordings: new, gone, broken, repaired, slower and faster ones. */
export function compareEndpoints(before, now) {
  const group = (list) => Map.groupBy(list.filter((r) => r.state !== 'pending' && !r.mocked && !r.replayed), (r) => r.endpoint.key);
  const a = group(before), b = group(now), out = [];
  const facts = (calls) => ({ share: calls.filter((r) => r.state === 'failed').length / calls.length, p50: percentile(calls.filter(isTimed).map((r) => r.duration), 50) });
  for (const [key, calls] of b) {
    const request = calls.at(-1), name = `${request.method} ${endpointName(request)}`, old = a.get(key), is = facts(calls);
    if (!old) { out.push({ level: 'info', request, text: `New endpoint: ${name}` }); continue; }
    const was = facts(old);
    if (is.share > was.share + 0.2) out.push({ level: 'critical', request: calls.findLast((r) => r.state === 'failed'), text: `Fails more often: ${name}, ${percent(is.share)} of requests, before ${percent(was.share)}` });
    else if (was.share > is.share + 0.2) out.push({ level: 'good', request, text: `Fails less often: ${name}, ${percent(is.share)} of requests, before ${percent(was.share)}` });
    if (is.p50 !== null && was.p50 !== null && Math.abs(is.p50 - was.p50) >= 100) {
      if (is.p50 >= was.p50 * 1.5) out.push({ level: 'warning', request, text: `Slower: ${name}, typically ${ms(is.p50)}, before ${ms(was.p50)}` });
      else if (was.p50 >= is.p50 * 1.5) out.push({ level: 'good', request, text: `Faster: ${name}, typically ${ms(is.p50)}, before ${ms(was.p50)}` });
    }
  }
  for (const [key, calls] of a) if (!b.has(key)) out.push({ level: 'info', request: null, text: `Not called now: ${calls[0].method} ${endpointName(calls[0])}` });
  const rank = { critical: 0, warning: 1, info: 2, good: 3 };
  return out.sort((x, y) => rank[x.level] - rank[y.level]);
}
