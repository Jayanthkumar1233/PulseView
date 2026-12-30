import { useEffect, useReducer, useState } from 'react';
import { ms, valueText } from '../core/explain.js';
import { statusOf } from '../core/filter.js';

/** The final duration, or a running timer while the request is in progress. */
export function Duration({ r }) {
  const [, tick] = useReducer((n) => n + 1, 0);
  const pending = r.state === 'pending';
  useEffect(() => {
    if (!pending) return undefined;
    const timer = setInterval(tick, 100);
    return () => clearInterval(timer);
  }, [pending]);
  return pending ? <span className="dim">{ms(Math.max(0, Date.now() - r.at))}</span> : ms(r.duration);
}

export function bytes(n) {
  if (n === undefined || n === null) return '…';
  if (n < 1000) return `${n} B`;
  return n < 1e6 ? `${(n / 1000).toFixed(1)} kB` : `${(n / 1e6).toFixed(1)} MB`;
}

const TIME = new Intl.DateTimeFormat([], { timeStyle: 'medium' }); // made once: creating one per call is slow
export const clock = (t) => TIME.format(t);
export const Status = ({ r }) => <span className={`status ${r.state === 'failed' ? 'fail' : r.state === 'done' && r.status < 300 ? 'ok' : ''}`}>{statusOf(r)}</span>;
/** Colour plus the word, so the method never depends on colour alone. */
export const Method = ({ method }) => <span className={`method ${method.toLowerCase()}`}>{method}</span>;
export const MethodKey = ({ method }) => <i className={`key ${method.toLowerCase()}`} />;

export function ChangeList({ values, limit }) {
  const [all, setAll] = useState(false);
  const shown = all ? values : values.slice(0, limit);
  return (
    <>
      <ul className="changes">
        {shown.map((c) => (
          <li key={c.kind + c.path} className={c.kind}>
            <span className="sign" title={{ added: 'Added', removed: 'Deleted', changed: 'Modified' }[c.kind]}>{{ added: '+', removed: '−', changed: '~' }[c.kind]}</span><b>{c.path}</b>{' '}
            {c.kind !== 'added' && <span className="from">{valueText(c.from)}</span>}
            {c.kind === 'changed' && ' → '}
            {c.kind !== 'removed' && valueText(c.to)}
          </li>
        ))}
      </ul>
      {values.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {values.length - shown.length} more</button>}
    </>
  );
}
