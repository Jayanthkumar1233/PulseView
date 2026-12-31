import { startTransition, useEffect, useState } from 'react';
import { improvements } from '../core/flow.js';
import { health } from '../core/health.js';
import { actionTitle, endpointName, ms, plural } from '../core/explain.js';
import { METHODS, statusOf } from '../core/filter.js';
import { byDuration, byOutcome, endpoints, failures, headline, overTime, percent, slowestActions, totals } from '../core/stats.js';
import { TICKS, scale, tickText } from './pulse-chart.js';
import { Improvements, Regression } from './Insights.jsx';
import { Drift } from './Api.jsx';
import { Method, bytes, clock } from './bits.jsx';

const SLOW = [300, 500, 1000, 2000, 5000];
const at = (d) => ({ left: `${scale(d) * 100}%` });

export function Dashboard(props) {
  const { session, requests, slowMs, onFilter } = props;
  const [ready, setReady] = useState(false);
  // The summary first. The rest is worked out in slices, so opening a long recording does not freeze the panel.
  useEffect(() => { startTransition(() => setReady(true)); }, []);
  if (!requests.length) return <p className="empty">No requests yet. Use the page, and the numbers will appear here.</p>;
  return (
    <div className="dash">
      {ready && <Judgement {...props} />}
      <Summary requests={requests} slowMs={slowMs} onFilter={onFilter} dropped={session.dropped} />
      {ready && <Rest {...props} />}
    </div>
  );
}

function Judgement({ session, requests, steps, budgets, slowMs, onFilter }) {
  return <Health session={session} requests={requests} advice={adviceFor(steps, requests)} budgets={budgets} slowMs={slowMs} onFilter={onFilter} />;
}

/** The health score and the advice list need the same answer in the same drawing. */
const known = new WeakMap();
function adviceFor(steps, requests) {
  if (!known.has(steps)) known.set(steps, improvements(steps, requests));
  return known.get(steps);
}
const AdviceList = ({ steps, requests, onSelect }) => <Improvements list={adviceFor(steps, requests)} onSelect={onSelect} />;

function Rest({ session, last, requests, steps, slowMs, setSlowMs, origin, onCompare, onSelect, onFilter, onAction }) {
  return (
    <>
      <Regression session={session} last={last} origin={origin} steps={steps} requests={requests} onCompare={onCompare} onSelect={onSelect} onAction={onAction} />
      <AdviceList steps={steps} requests={requests} onSelect={onSelect} />
      <OverTime requests={requests} />
      <div className="pair">
        <Bars title="Response time" rows={byDuration(requests)} />
        <Bars title="Result" rows={byOutcome(requests)} bad={['4', '5', 'none']} onPick={(row) => onFilter({ status: row.id })} />
      </div>
      <Failures requests={requests} session={session} onSelect={onSelect} />
      <Endpoints requests={requests} slowMs={slowMs} setSlowMs={setSlowMs} onSelect={onSelect} />
      <Actions steps={steps} onAction={onAction} />
      <section className="block log">
        <h2>Contract drift</h2>
        <Drift session={session} onSelect={onSelect} />
      </section>
    </>
  );
}

function Summary({ requests, slowMs, onFilter, dropped }) {
  const t = totals(requests);
  return (
    <section className="block">
      <p className="headline">{headline(requests, slowMs)}</p>
      <dl className="tiles">
        <div><dt>Requests</dt><dd>{t.count.toLocaleString()}</dd><dd className="sub">{t.pending ? `${t.pending} in progress` : bytes(t.bytes)}</dd></div>
        <div><dt>Average time</dt><dd>{t.average === null ? '–' : ms(t.average)}</dd><dd className="sub">{t.median !== null && `median ${ms(t.median)}`}</dd></div>
        <div><dt>95% are within</dt><dd>{t.p95 === null ? '–' : ms(t.p95)}</dd><dd className="sub">{plural(t.timed, 'response')}</dd></div>
        <div>
          <dt>Failed</dt><dd className={t.failed ? 'bad' : undefined}>{t.failed}</dd>
          <dd className="sub">{t.failed ? <button className="more" onClick={() => onFilter({ status: 'failed' })}>{percent(t.failedShare)}, show</button> : '0%'}</dd>
        </div>
      </dl>
      {dropped > 0 && <p className="dim">Covers the latest {requests.length} requests. {dropped} older ones were dropped to save memory.</p>}
    </section>
  );
}

const COLUMN = 26; // widest a column gets, in px
const slotName = (step) => (step === 1000 ? 'second' : step === 60000 ? 'minute' : step === 3600000 ? 'hour' : step < 60000 ? `${step / 1000} s` : step < 3600000 ? `${step / 60000} min` : `${step / 3600000} h`);

/** Stacked columns. The text at the top right names the column under the pointer or focus. */
function OverTime({ requests }) {
  const [hover, setHover] = useState(null);
  const { step, slots } = overTime(requests);
  const max = Math.max(...slots.map((s) => s.total));
  const slot = slots.find((s) => s.at === hover);
  const describe = (s) => `${clock(s.at)}: ${METHODS.filter((m) => s[m]).map((m) => `${s[m]} ${m}`).join(', ') || 'none'}`;
  return (
    <section className="block">
      <div className="head"><h2>Requests per {slotName(step)}</h2><span className="dim num">{slot && describe(slot)}</span></div>
      <div className="legend">{METHODS.map((m) => <span key={m}><Method method={m} /> {requests.filter((r) => r.method === m).length}</span>)}</div>
      <div className="columns" style={{ maxWidth: slots.length * COLUMN + 30 }} onPointerLeave={() => setHover(null)}>
        <span className="top num dim">{max}</span>
        <div className="cols">
          {slots.map((s) => (
            <div key={s.at} className="col" tabIndex={s.total ? 0 : undefined} role="img" aria-label={describe(s)}
              onPointerEnter={() => setHover(s.at)} onFocus={() => setHover(s.at)}>
              {METHODS.filter((m) => s[m]).reverse().map((m) => <i key={m} className={m.toLowerCase()} style={{ flexGrow: s[m] }} />)}
              <i className="air" style={{ flexGrow: max - s.total }} />
            </div>
          ))}
        </div>
        <div className="ends num dim"><span>{clock(slots[0].at)}</span>{slots.length >= 7 && <span>{clock(slots.at(-1).at)}</span>}</div>
      </div>
    </section>
  );
}

function Bars({ title, rows, bad = [], onPick }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section className="block">
      <h2>{title}</h2>
      {rows.map((row) => {
        const Row = onPick && row.count ? 'button' : 'div';
        return (
          <Row key={row.label} className="bar" onClick={onPick && row.count ? () => onPick(row) : undefined}>
            <span className={row.count ? '' : 'dim'}>{row.label}</span>
            <span className="track">{row.count > 0 && <i className={bad.includes(row.id) ? 'fail' : 'plain'} style={{ width: `${(row.count / max) * 100}%` }} />}</span>
            <span className={`num ${row.count ? '' : 'dim'}`}>{row.count}</span>
          </Row>
        );
      })}
    </section>
  );
}

function Failures({ requests, session, onSelect }) {
  const [all, setAll] = useState(false);
  const list = failures(requests);
  return (
    <section className="block log">
      <h2>Failed requests</h2>
      {!list.length && <p className="dim">None.</p>}
      <ul>
        {(all ? list : list.slice(0, 5)).map(({ key, reason, requests: group, last }) => {
          const action = session.actions.get(last.actionId);
          return (
            <li key={key}>
              <button onClick={() => onSelect(last)}>
                {last.method} {endpointName(last)}: <span className="bad">{reason}</span>{group.length > 1 && `, ${group.length} times`}
                <span className="dim"> ({group.length > 1 && 'last: '}{action ? `${actionTitle(action)}, ` : 'background, '}{clock(last.at)})</span>
              </button>
            </li>
          );
        })}
      </ul>
      {!all && list.length > 5 && <button className="more" onClick={() => setAll(true)}>Show {list.length - 5} more</button>}
    </section>
  );
}

function Endpoints({ requests, slowMs, setSlowMs, onSelect }) {
  const [all, setAll] = useState(false);
  const rows = endpoints(requests, slowMs);
  const slow = rows.filter((r) => r.slow).length;
  const shown = all ? rows : rows.slice(0, Math.max(10, slow));
  return (
    <section className="block">
      <div className="head">
        <h2>Slow APIs</h2>
        <label className="dim">Slow from{' '}
          <select aria-label="Slow from" value={slowMs} onChange={(e) => setSlowMs(Number(e.target.value))}>
            {SLOW.map((t) => <option key={t} value={t}>{tickText(t)}</option>)}
          </select>
        </label>
      </div>
      <p className="lead">{slow ? `${plural(slow, 'endpoint averages', 'endpoints average')} ${tickText(slowMs)} or more.` : `No endpoint averages ${tickText(slowMs)} or more.`}
        <span className="dim"> One dot per response, × for a failed one. The solid line is the average, the dashed line is the slow limit.</span></p>
      <div className="ep axis">
        <span />
        <div className="ticks">{TICKS.map((t) => <span key={t} style={at(t)}>{tickText(t)}</span>)}</div>
        <span className="num">Average</span>
      </div>
      {shown.map((row) => {
        const m = row.endpoint.method.toLowerCase();
        return (
          <div className="ep" key={row.key}>
            <div className="path">
              <Method method={row.endpoint.method} /> {row.endpoint.host}{row.endpoint.path}
              <div className="dim">{plural(row.calls.length, 'request')}{row.failed > 0 && `, ${row.failed} failed`}{row.timed.length > 1 && `, slowest ${ms(row.slowest)}`}</div>
            </div>
            <div className="plot">
              <span className="limit" style={at(slowMs)} />
              {row.average !== null && <span className={`med ${m}`} style={at(row.average)} />}
              {row.timed.slice(-40).map((r) => (
                <button key={r.id} className={`${m} ${r.state}`} style={at(r.duration)} title={`${statusOf(r)}, ${ms(r.duration)}, ${clock(r.at)}`}
                  aria-label={`${statusOf(r)}, ${ms(r.duration)}`} onClick={() => onSelect(r)} />
              ))}
            </div>
            <span className="num">{row.average === null ? '–' : ms(row.average)}{row.slow && <span className="slow"><b aria-hidden="true">!</b>Slow</span>}</span>
          </div>
        );
      })}
      {rows.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</button>}
    </section>
  );
}

function Actions({ steps, onAction }) {
  const list = slowestActions(steps);
  if (!list.length) return null;
  const max = Math.max(1, list[0].time);
  return (
    <section className="block">
      <h2>Longest waits</h2>
      <p className="dim lead">From the user’s action until its requests were done, including any delay the page added.</p>
      {list.map(({ action, requests, time }) => (
        <button key={action.id} className="bar wide" onClick={() => onAction(action)}>
          <span className="path">{action.number} {actionTitle(action)}<span className="dim">, {plural(requests.length, 'request')}</span></span>
          <span className="track"><i className="plain" style={{ width: `${(time / max) * 100}%` }} /></span>
          <span className="num">{ms(time)}</span>
        </button>
      ))}
    </section>
  );
}

/** One score, and what each lost point is for. */
function Health({ session, requests, advice, budgets, slowMs, onFilter }) {
  const h = health({ requests, advice, drift: session.contractChanges, budgets, slowMs });
  if (!h) return null;
  return (
    <section className={`block ${h.score >= 90 ? 'good' : h.score >= 70 ? 'fair' : 'poor'}`} id="health">
      <p className="score"><span className="ring"><svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="38" /><circle className="fill" cx="42" cy="42" r="38" pathLength="100" strokeDasharray={`${h.score} 100`} /></svg><b>{h.score}</b></span><span><strong>{h.level}</strong><span className="dim">Session health, out of 100</span></span></p>
      {h.lost.length ? (
        <ul>{h.lost.map((l) => <li key={l.text}><span className="num">−{l.points}</span>{l.filter ? <button onClick={() => onFilter(l.filter)}>{l.text}</button> : <span>{l.text}</span>}</li>)}</ul>
      ) : <p className="dim">No failures, slow responses, needless requests or breaking changes.</p>}
    </section>
  );
}
