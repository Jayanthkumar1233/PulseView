import { useEffect, useRef, useState } from 'react';
import { actionTitle, endpointName, findings, ms, plural, summary } from '../core/explain.js';
import { statusOf } from '../core/filter.js';
import { quietReason } from '../core/narrate.js';
import { KINDS, filterSteps, pauseText, withPauses } from '../core/timeline.js';
import { ChangeList, Duration, MethodKey, clock } from './bits.jsx';

export function Timeline({ steps, background, strayErrors, dropped, focusId, options, setOptions, onSelect, onAction }) {
  const { kind, newestFirst } = options;
  const shown = withPauses(filterSteps(steps, kind).toReversed()); // oldest first
  if (newestFirst) shown.reverse();
  const rest = !kind && (background.length > 0 || strayErrors.length > 0)
    && <Background key="background" requests={background} errors={strayErrors} onSelect={onSelect} />;
  const pause = (s) => s.pause && <p className="pause" key={`p${s.action.id}`}>{pauseText(s.pause)} pause</p>;
  const empty = !steps.length && !background.length;
  return (
    <>
      <div className="options">
        <select aria-label="Activity" value={kind} onChange={(e) => setOptions({ ...options, kind: e.target.value })}>
          {KINDS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
        </select>
        <select aria-label="Order" value={newestFirst ? 'new' : 'old'} onChange={(e) => setOptions({ ...options, newestFirst: e.target.value === 'new' })}>
          <option value="new">Newest first</option><option value="old">Oldest first</option>
        </select>
        <span className="dim num">{kind ? `${shown.length} of ${steps.length}` : plural(steps.length, 'action')}</span>
      </div>
      {empty && <p className="empty">Nothing yet. Click something on the page, and what it triggers will appear here.</p>}
      {!empty && !shown.length && kind && <p className="empty">No activity of this kind yet.</p>}
      {!newestFirst && rest}
      {shown.map((s) => [
        !newestFirst && pause(s),
        <Step key={s.action.id} step={s} focused={focusId === s.action.id} onSelect={onSelect} onAction={onAction} />,
        newestFirst && pause(s),
      ])}
      {newestFirst && rest}
      {dropped > 0 && <p className="empty">The oldest {plural(dropped, 'request')} were dropped to save memory.</p>}
    </>
  );
}

export function trustText(action, requests) {
  if (action.kind === 'load') return null;
  const proven = requests.filter((r) => r.confidence === 'proven').length;
  return proven === requests.length ? 'proven' : proven ? `${proven} of ${requests.length} proven` : 'likely, by timing';
}

function Step({ step, focused, onSelect, onAction }) {
  const { action, requests, errors, routes } = step;
  const ref = useRef(null);
  useEffect(() => { if (focused) ref.current.scrollIntoView({ block: 'nearest' }); }, [focused]);
  if (!requests.length) {
    return (
      <article className="step none" ref={ref}>
        <span className="n" />
        <div className="head"><h2><button onClick={() => onAction(action)}>{actionTitle(action)}: <span className={errors.length || (action.invalid?.length && !action.form) ? 'bad' : ''}>{quietReason(step)}</span></button></h2><span className="num">{clock(action.at)}</span></div>
      </article>
    );
  }
  const trust = trustText(action, requests);
  return (
    <article className={`step ${focused ? 'flash' : ''}`} ref={ref}>
      <span className="n">{action.number}</span>
      <div>
        <div className="head"><h2><button onClick={() => onAction(action)}>{actionTitle(action)}</button></h2><span className="num dim">{clock(action.at)}</span></div>
        <p className="say">{summary(requests)}{routes.length > 0 && ` Went to ${routes.at(-1).path}.`}{trust && <span className="dim"> Link: {trust}.</span>}{' '}
          <button className="more" onClick={() => onAction(action)}>Explain</button></p>
        {errors.slice(0, 3).map((e, i) => (
          <button key={`e${i}`} className="finding critical" onClick={() => onAction(action)}><b aria-hidden="true">!</b><span>Error in the page’s code: {e.message}</span></button>
        ))}
        {findings(requests).slice(0, 5).map((f) => (
          <button key={f.level + f.request.id} className={`finding ${f.level}`} onClick={() => onSelect(f.request)}>
            <b aria-hidden="true">{f.level === 'info' ? 'i' : '!'}</b><span>{f.text}</span>
          </button>
        ))}
        <Waterfall action={action} requests={requests} onSelect={onSelect} />
        {requests.filter((r) => r.changes?.values.length).slice(0, 3).map((r) => (
          <div className="changed" key={r.id}>
            <p>{r.method} {endpointName(r)} now returns something different:</p>
            <ChangeList values={r.changes.values} limit={4} />
          </div>
        ))}
      </div>
    </article>
  );
}

export function Waterfall({ action, requests, onSelect }) {
  const [all, setAll] = useState(false);
  const shown = all ? requests : requests.slice(0, 8);
  const from = Math.min(action.at, requests[0].at);
  const span = Math.max(1, ...requests.map((r) => r.at + (r.duration ?? 0) - from));
  return (
    <div className="fall">
      {shown.map((r) => (
        <button key={r.id} title={`${r.method} ${r.url}\nStarted ${ms(r.at - from)} after the action`} onClick={() => onSelect(r)}>
          <span className="path"><MethodKey method={r.method} />{r.method} {endpointName(r)}</span>
          <span className="track">
            <i className={`${r.method.toLowerCase()} ${r.state === 'pending' ? 'pending' : ''}`}
              style={{ left: `${Math.min(97, ((r.at - from) / span) * 100)}%`, width: `${((r.duration ?? span * 0.05) / span) * 100}%` }} />
          </span>
          {r.state === 'failed' ? <span className="num bad">{statusOf(r)}</span> : <span className="num"><Duration r={r} /></span>}
        </button>
      ))}
      {requests.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {requests.length - shown.length} more</button>}
    </div>
  );
}

function Background({ requests, errors, onSelect }) {
  const groups = Map.groupBy(requests, (r) => r.endpoint.key);
  return (
    <article className="step">
      <span className="n" />
      <div>
        <h2>Background</h2>
        {requests.length > 0 && <p className="say">{plural(requests.length, 'request')} with no user action behind {requests.length === 1 ? 'it' : 'them'}.</p>}
        {errors.slice(-3).map((e, i) => <p key={i} className="finding critical"><b aria-hidden="true">!</b><span>Error in the page’s code: {e.message} {e.where && `(${e.where})`}</span></p>)}
        <div className="fall repeat">
          {[...groups].map(([key, list]) => {
            const last = list.at(-1);
            const gap = list.length > 2 ? (last.at - list[0].at) / (list.length - 1) : null;
            return (
              <button key={key} onClick={() => onSelect(last)}>
                <span className="path"><MethodKey method={last.method} />{last.method} {endpointName(last)}</span>
                <span className="num dim">{plural(list.length, 'time')}{gap && `, about every ${ms(gap)}`}</span>
              </button>
            );
          })}
        </div>
      </div>
    </article>
  );
}
