import { useState } from 'react';
import { ms } from '../core/explain.js';
import { flowOf, whyNow } from '../core/flow.js';
import { endpointName } from '../core/explain.js';
import { statusOf } from '../core/filter.js';
import { Icon } from './Icon.jsx';
import { Duration, Method } from './bits.jsx';

const ROW = 46, STEP = 18, LEFT = 13, DEEPEST = 6;
const x = (depth) => LEFT + Math.min(depth, DEEPEST) * STEP;
const y = (row) => row * ROW + ROW / 2;

/**
 * The requests of one action as a tree of causes. A solid line means a value was passed on,
 * a dashed line only means "right after". The thick chain decided how long the user waited.
 */
export function Flow({ step, title, limit = 25, onSelect }) {
  const [all, setAll] = useState(false);
  const { nodes, total } = flowOf(step);
  const shown = all ? nodes : nodes.slice(0, limit);
  const row = new Map(shown.map((n, i) => [n, i + 1]));
  const width = x(Math.min(DEEPEST, 1 + Math.max(0, ...shown.map((n) => n.depth)))) + 13;
  const from = Math.min(step.action.at, ...nodes.map((n) => n.r.at));
  const span = Math.max(1, ...nodes.map((n) => n.r.at + (n.r.duration ?? 0) - from));
  const wires = shown.map((n) => {
    const top = n.parent ? row.get(n.parent) : 0, bottom = row.get(n);
    const x1 = x(n.parent ? n.parent.depth + 1 : 0), x2 = x(n.depth + 1);
    const curve = x2 > x1 ? `V${y(bottom) - 9}Q${x1} ${y(bottom)} ${x1 + 9} ${y(bottom)}H${x2}` : `V${y(bottom)}`;
    return { n, d: `M${x1} ${y(top)}${curve}`, critical: n.critical && (!n.parent || n.parent.critical) };
  }).sort((a, b) => a.critical - b.critical); // the deciding chain on top
  return (
    <div className="flow" style={{ '--gutter': `${width}px` }}>
      <svg className="wires" width={width} height={(shown.length + 1) * ROW} aria-hidden="true">
        {wires.map(({ n, d, critical }) => <path key={n.r.id} d={d} pathLength="1" className={`${critical ? 'critical' : ''} ${!n.parent || n.uses ? '' : 'after'}`} />)}
        {shown.map((n) => (
          <circle key={n.r.id} cx={x(n.depth + 1)} cy={y(row.get(n))} r="6" className={`${n.r.method.toLowerCase()} ${n.r.state}`} />
        ))}
      </svg>
      <div className="frow origin"><span className="mark"><Icon kind={step.action.kind} /></span><b>{title}</b>{total !== null && <span className="num">{ms(total)}</span>}</div>
      {shown.map((n) => {
        const { r } = n, why = whyNow(n);
        const body = (
          <>
            <span className="what">
              <span className="path"><Method method={r.method} /> {endpointName(r)}</span>
              <span className="why">{n.uses ? <>Uses <code>{n.uses.field || 'value'}</code> from {n.uses.node.r.method} {endpointName(n.uses.node.r)}</> : why}</span>
            </span>
            <span className="track">
              <i className={`${r.method.toLowerCase()} ${r.state === 'pending' ? 'pending' : ''}`}
                style={{ left: `${Math.min(97, ((r.at - from) / span) * 100)}%`, width: `${((r.duration ?? span * 0.05) / span) * 100}%` }} />
            </span>
            {r.state === 'failed' ? <span className="num bad">{statusOf(r)}</span> : <span className="num"><Duration r={r} /></span>}
          </>
        );
        const hint = `${r.method} ${r.url}\n${why}${n.uses ? ` (${n.uses.value})` : ''}`;
        return onSelect ? <button className="frow" key={r.id} title={hint} onClick={() => onSelect(r)}>{body}</button> : <div className="frow" key={r.id} title={hint}>{body}</div>;
      })}
      {nodes.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {nodes.length - shown.length} more</button>}
    </div>
  );
}

export const FlowKey = () => (
  <p className="flowkey dim">
    <span><svg width="22" height="8" aria-hidden="true"><path d="M0 4H22" /></svg>value passed on</span>
    <span><svg width="22" height="8" aria-hidden="true"><path className="after" d="M0 4H22" /></svg>only sent right after</span>
    <span><svg width="22" height="8" aria-hidden="true"><path className="critical" d="M0 4H22" /></svg>decided the waiting time</span>
  </p>
);
