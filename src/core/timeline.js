/** Filtering and ordering of the activity timeline. Pure functions. */
import { settleTime } from './stats.js';

export const KINDS = [['', 'All activity'], ['click', 'Clicks'], ['form', 'Forms'], ['input', 'Typing and keys'], ['load', 'Page loads'], ['problem', 'With problems']];
const INPUT = new Set(['type', 'paste', 'change', 'key', 'drop']);

export const hasProblem = (s) => s.errors.length > 0 || (!!s.action.invalid?.length && !s.action.form) || s.requests.some((r) => r.state === 'failed');

const TESTS = {
  click: ({ action }) => action.kind === 'click',
  form: ({ action }) => action.kind === 'submit' || !!action.form || !!action.invalid?.length,
  input: ({ action }) => INPUT.has(action.kind),
  load: ({ action }) => action.kind === 'load' || action.kind === 'history',
  problem: hasProblem,
};
export const filterSteps = (steps, kind) => (kind ? steps.filter(TESTS[kind]) : steps);

const PAUSE = 5000;

/** Adds `pause`: the quiet time before each step, when it is long enough to matter. Expects oldest first. */
export function withPauses(steps) {
  let end = null;
  return steps.map((s) => {
    const pause = end !== null && s.action.at - end >= PAUSE ? s.action.at - end : null;
    end = Math.max(end ?? 0, s.action.last ?? 0, s.action.at + settleTime(s.action, s.requests));
    return { ...s, pause };
  });
}

export function pauseText(t) {
  const s = Math.round(t / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`;
}
