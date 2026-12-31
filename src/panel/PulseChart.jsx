import { useEffect, useRef } from 'react';
import { Pulse } from './pulse-chart.js';
import { actionTitle, plural } from '../core/explain.js';
import { METHODS } from '../core/filter.js';
import { MethodKey } from './bits.jsx';

export function PulseChart({ light, requests, steps, running, onPick }) {
  const canvas = useRef(null), tip = useRef(null), chart = useRef(null), pick = useRef(onPick);

  useEffect(() => {
    chart.current = new Pulse(canvas.current, tip.current, (mark) => pick.current(mark));
    return () => chart.current.destroy();
  }, []);

  useEffect(() => {
    pick.current = onPick;
    const actions = steps.filter((s) => s.action.number !== null)
      .map((s) => ({ action: s.action, title: actionTitle(s.action), count: plural(s.requests.length, 'request') })).reverse();
    chart.current.set({ requests, actions }, running);
  });

  return (
    <section id="pulse" aria-label="Requests in the last 60 seconds">
      <div className="legend">
        {METHODS.map((m) => <span key={m}><MethodKey method={m} />{m}</span>)}
        {light ? <span className="right">Last 60 s</span> : <span className="note">Faint stem: background<span className="right">Last 60 s</span></span>}
      </div>
      <canvas ref={canvas} role="img" aria-label="Request durations over the last 60 seconds. The Requests tab has the same data as a table." />
      <div id="tip" ref={tip} hidden />
    </section>
  );
}
