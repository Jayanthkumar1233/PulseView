import { actionTitle, contractText, endpointName, ms, plural } from '../core/explain.js';
import { TICKS, scale, tickText } from './pulse-chart.js';
import { statusOf } from '../core/filter.js';
import { MethodKey, clock } from './bits.jsx';

function median(list) {
  const s = [...list].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const at = (d) => ({ left: `${scale(d) * 100}%` });

export function Endpoints({ session, assets, onSelect }) {
  const rows = [...session.endpoints.values()].map((ep) => {
    const calls = ep.calls.filter((r) => assets || r.isApi);
    const timed = calls.filter((r) => r.duration !== null);
    return { ep, calls, timed, mid: timed.length ? median(timed.map((r) => r.duration)) : null };
  }).filter((x) => x.calls.length).sort((a, b) => (b.mid ?? -1) - (a.mid ?? -1));
  if (!rows.length) return <p className="empty">No endpoints yet.</p>;
  return (
    <>
      <section className="block log">
        <h2>Response shape changes</h2>
        <ShapeChanges session={session} onSelect={onSelect} />
      </section>
      <section className="block">
        <h2>Duration by endpoint, slowest first</h2>
        <p className="dim lead">One dot per request, × for a failed one. The line and the number are the median.</p>
        <div className="ep axis">
          <span />
          <div className="ticks">{TICKS.map((t) => <span key={t} style={at(t)}>{tickText(t)}</span>)}</div>
          <span className="num">Median</span>
        </div>
        {rows.map(({ ep, calls, timed, mid }) => {
          const m = ep.method.toLowerCase();
          const failed = calls.filter((r) => r.state === 'failed').length;
          return (
            <div className="ep" key={ep.key}>
              <div className="path">
                <MethodKey method={ep.method} />{ep.method} {ep.host}{ep.path}
                <div className="dim">{plural(calls.length, 'request')}{failed > 0 && `, ${failed} failed`}</div>
              </div>
              <div className="plot">
                {mid !== null && <span className={`med ${m}`} style={at(mid)} />}
                {timed.slice(-60).map((r) => (
                  <button key={r.id} className={`${m} ${r.state}`} style={at(r.duration)} title={`${statusOf(r)}, ${ms(r.duration)}, ${clock(r.at)}`}
                    aria-label={`${statusOf(r)}, ${ms(r.duration)}`} onClick={() => onSelect(r)} />
                ))}
              </div>
              <span className="num">{ms(mid)}</span>
            </div>
          );
        })}
      </section>
    </>
  );
}

function ShapeChanges({ session, onSelect }) {
  if (!session.contractChanges.length) {
    return <p className="dim">None so far. PulseView compares each JSON response with the one before it from the same endpoint, and lists fields that appear, disappear or change type.</p>;
  }
  return (
    <ul>
      {session.contractChanges.slice(-50).reverse().map((c) => {
        const action = session.actions.get(c.request.actionId);
        return (
          <li key={c.request.id + c.kind + c.path}>
            <button onClick={() => onSelect(c.request)}>
              {c.request.method} {endpointName(c.request)}: {contractText(c)}
              <span className="dim"> ({action && `${actionTitle(action)}, `}{clock(c.request.at)})</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
