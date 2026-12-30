/** Turns one timeline step into an ordered account of what happened. Facts only. */
import { endpointName, ms, plural, valueText } from './explain.js';
import { failureText } from './failure.js';
import { settleTime } from './stats.js';

const CLOSE = 50; // ms: near enough to say "when X finished" or "at once"
const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const name = (r) => `${r.method} ${endpointName(r)}`;

/**
 * When a request started, measured from the last thing that happened before it in the
 * same step: the action itself, or an earlier request finishing.
 */
function startedWhen(r, action, earlier) {
  // Typing and scrolling go on for a while, so use their latest moment before the request.
  const acted = action.last && action.last <= r.at ? action.last : action.at;
  let before = null, end = -Infinity;
  for (const p of earlier) {
    const e = p.duration === null ? Infinity : p.at + p.duration;
    if (e <= r.at + 1 && e > end) { before = p; end = e; }
  }
  if (before && end > acted) {
    const gap = r.at - end;
    return gap <= CLOSE ? { key: before.id, text: `When ${name(before)} finished` }
      : { key: `${before.id} ${Math.round(gap / CLOSE)}`, text: `${ms(gap)} after ${name(before)} finished` };
  }
  const gap = r.at - acted;
  if (gap <= CLOSE) return { key: 'now', text: 'At once' };
  return action.kind === 'load' ? { key: 'load', text: 'While loading' } : { key: `wait ${Math.round(gap / CLOSE)}`, text: `After ${ms(gap)}` };
}

/** Returns [{at, tone, text, request?}] in time order. `at` is ms after the action. */
export function narrate({ action, requests, errors = [], routes = [] }) {
  const out = [];
  const add = (at, text, tone = 'plain', request = null) => out.push({ at: Math.max(0, at - action.at), text, tone, request });

  if (action.form) {
    const { label, fields } = action.form;
    add(action.at, `The form “${label}” was submitted${fields.length ? ` with ${plural(fields.length, 'field')}: ${list(fields)}` : ''}.`);
  }
  if (action.invalid?.length && !action.form) {
    add(action.at, `The browser did not submit the form, because ${list(action.invalid)} ${action.invalid.length === 1 ? 'is' : 'are'} not filled in correctly.`, 'bad');
  }

  const waves = new Map();
  requests.forEach((r, i) => {
    const when = startedWhen(r, action, requests.slice(0, i));
    if (!waves.has(when.key)) waves.set(when.key, { text: when.text, requests: [] });
    waves.get(when.key).requests.push(r);
  });
  for (const w of waves.values()) {
    const unique = [...new Set(w.requests.map(name))];
    const shown = unique.length > 4 ? [...unique.slice(0, 3), `${unique.length - 3} more`] : unique;
    add(w.requests[0].at, `${w.text}: ${list(shown)}${w.requests.length > unique.length ? ` (${w.requests.length} requests)` : ''}.`, 'plain', w.requests[0]);
  }
  for (const r of requests) {
    const end = r.at + (r.duration ?? 0);
    if (r.state === 'failed') add(end, `${name(r)} failed: ${failureText(r).replace(/\.$/, '')}.`, 'bad', r);
    const changed = r.changes?.values;
    if (changed?.length) {
      const c = changed[0];
      const first = c.kind === 'added' ? `${c.path} is new` : c.kind === 'removed' ? `${c.path} is gone` : `${c.path} went from ${valueText(c.from)} to ${valueText(c.to)}`;
      add(end, `${name(r)} came back different: ${first}${changed.length > 1 ? `, and ${plural(changed.length - 1, 'more change')}` : ''}.`, 'good', r);
    }
  }
  for (const e of errors) add(e.at, `The page’s code stopped with an error: ${e.message}${e.where ? ` (${e.where})` : ''}`, 'bad');
  for (const n of routes) add(n.at, `The address changed to ${n.path}.`);

  out.sort((a, b) => a.at - b.at);
  const running = requests.filter((r) => r.state === 'pending').length;
  if (running) out.push({ at: null, text: `${plural(running, 'request is', 'requests are')} still running.`, tone: 'plain', request: null });
  else if (requests.length) out.push({ at: settleTime(action, requests), text: 'Everything it asked for had arrived.', tone: 'plain', request: null });
  else if (!out.length) out.push({ at: null, text: 'It sent no GET, POST or PUT request, caused no error and did not change the address.', tone: 'plain', request: null });
  return out;
}

/** Short reasons to show when an action sent nothing. */
export function quietReason({ action, errors = [], routes = [] }) {
  if (action.invalid?.length && !action.form) return `form not submitted, check ${list(action.invalid)}`;
  if (errors.length) return 'the page’s code failed';
  if (routes.length) return `went to ${routes.at(-1).path}`;
  return 'no requests';
}
