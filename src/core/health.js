/** One number for a recording, with the reasons for every lost point. Pure functions. */
import { ms, plural } from './explain.js';
import { failureText } from './failure.js';
import { isTimed, percent } from './stats.js';

export const isBreaking = (c) => c.kind !== 'added';
export const overBudget = (r, budgets = {}) => { const limit = budgets[r.endpoint.key]; return limit && isTimed(r) && r.duration > limit ? limit : null; };

/** Null while there is nothing to judge. */
export function health({ requests, advice, drift, budgets = {}, slowMs = 1000 }) {
  const ended = requests.filter((r) => r.state === 'done' || r.state === 'failed');
  if (!ended.length) return null;
  const lost = [];
  const take = (points, text, filter) => { if (points >= 1) lost.push({ points: Math.round(points), text, filter }); };

  // A request the page cancelled by itself is not an error.
  const failed = ended.filter((r) => r.state === 'failed' && !/^cancelled/.test(failureText(r)));
  take(failed.length && Math.min(40, 5 + (failed.length / ended.length) * 100), `${plural(failed.length, 'request')} failed (${percent(failed.length / ended.length)})`, { status: 'failed' });

  const timed = ended.filter(isTimed), slow = timed.filter((r) => r.duration >= slowMs);
  take(slow.length && Math.min(25, 3 + (slow.length / timed.length) * 60), `${plural(slow.length, 'response')} took ${ms(slowMs)} or more`, { slower: slowMs - 1 });
  const over = new Set(requests.filter((r) => overBudget(r, budgets)).map((r) => r.endpoint.key)).size;
  take(Math.min(10, over * 5), `${plural(over, 'endpoint')} went over the time you allow`);
  take(Math.min(15, advice.length * 4), `${plural(advice.length, 'way', 'ways')} to avoid needless requests or waits`);
  const broken = drift.filter(isBreaking).length;
  take(Math.min(10, broken * 5), `${plural(broken, 'breaking change')} in responses`);

  const score = Math.max(0, 100 - lost.reduce((a, l) => a + l.points, 0));
  return { score, level: score >= 90 ? 'Healthy' : score >= 70 ? 'Fair' : 'Needs work', lost: lost.sort((a, b) => b.points - a.points) };
}
