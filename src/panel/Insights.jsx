import { ms, plural } from '../core/explain.js';
import { compareRecordings } from '../core/repeat.js';
import { improvements } from '../core/flow.js';
import { useState } from 'react';

export function Differences({ list, onSelect }) {
  return list.map((d) => {
    const body = <><b aria-hidden="true">{{ critical: '!', warning: '!', good: '✓', info: 'i' }[d.level]}</b><span>{d.text}</span></>;
    return d.request ? <button key={d.text} className={`finding ${d.level}`} onClick={() => onSelect(d.request)}>{body}</button>
      : <p key={d.text} className={`finding ${d.level}`}>{body}</p>;
  });
}

/** Advice with its evidence. Selecting it opens the request it is about. */
export function Advice({ list, onSelect }) {
  return (
    <ul className="advice">
      {list.map((i) => (
        <li key={i.key}>
          {onSelect ? <button onClick={() => onSelect(i.request)}>{i.title}</button> : <b>{i.title}</b>}
          {i.save >= 50 && <span className="save num">up to {ms(i.save)} faster</span>}
          <p className="dim">{i.detail}{i.times > 1 && ` Seen in ${plural(i.times, 'action')}.`}</p>
        </li>
      ))}
    </ul>
  );
}

export function Improvements({ steps, requests, onSelect }) {
  const [all, setAll] = useState(false);
  const list = improvements(steps, requests);
  const shown = all ? list : list.slice(0, 5);
  return (
    <section className="block">
      <h2>What could be better</h2>
      {list.length ? <Advice list={shown} onSelect={onSelect} />
        : <p className="dim">Nothing found. PulseView looks for requests that waited without needing to, one call per list item, and data fetched again unchanged.</p>}
      {list.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {list.length - shown.length} more</button>}
    </section>
  );
}

/** What behaves differently since the recording before this one. */
export function Regression({ last, steps, onSelect, onAction }) {
  if (!last) return null;
  const { compared, changed, same, missing } = compareRecordings(last.steps, steps);
  return (
    <section className="block" id="regression">
      <h2>Compared with your last recording</h2>
      {!compared ? <p className="dim">Repeat the actions of your last recording, and PulseView will show what they do differently now.</p> : (
        <>
          <p className="lead">{changed.length ? `${changed.length} of ${plural(compared, 'action')} ${changed.length === 1 ? 'behaves' : 'behave'} differently.` : `${plural(same, 'action')} checked, no differences.`}
            {missing > 0 && <span className="dim"> {plural(missing, 'action')} not repeated yet.</span>}</p>
          {changed.slice(0, 20).map(({ step, title, differences }) => (
            <div className="diff" key={step.action.id}>
              <button className="link" onClick={() => onAction(step.action)}>{title}</button>
              <Differences list={differences} onSelect={onSelect} />
            </div>
          ))}
        </>
      )}
    </section>
  );
}
