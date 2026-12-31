import { useLayoutEffect, useRef, useState } from 'react';
import { endpointName, ms, plural } from '../core/explain.js';
import { METHODS, outcomeOf, statusOf } from '../core/filter.js';
import { endpoints, mostParallel, overTime, treemap, withoutIdle } from '../core/stats.js';
import { TICKS, scale, tickText } from './pulse-chart.js';
import { Selection } from './Requests.jsx';
import { Method, bytes, clock } from './bits.jsx';

const slotName = (step) => (step === 1000 ? 'second' : step === 60000 ? 'minute' : step === 3600000 ? 'hour' : step < 60000 ? `${step / 1000} s` : step < 3600000 ? `${step / 60000} min` : `${step / 3600000} h`);
const at = (d) => ({ left: `${scale(d) * 100}%` });
const RESULTS = [['2', '2xx'], ['3', '3xx'], ['4', '4xx'], ['5', '5xx'], ['none', 'No answer']];

/**
 * `requests` is the selection, the same one the list shows. `wider` ignores the chosen time span,
 * so the time graphs can show where the selection sits.
 */
export function Graphs({ requests, wider, total, filter, setFilter, onSelect, onList }) {
  const set = (change) => setFilter({ ...filter, ...change });
  if (!total) return <p className="empty">No requests yet. Use the page, and its traffic is drawn here.</p>;
  const time = { requests: wider, from: filter.from, to: filter.to, onRange: (from, to) => set({ from, to }) };
  return (
    <div className="dash" id="graphs">
      <Selection filter={filter} setFilter={setFilter} shown={requests.length} total={total} />
      {wider.length > 0 && (
        <>
          <Columns {...time} title="Requests per" keys={METHODS} keyOf={(r) => r.method} classOf={(m) => m.toLowerCase()}
            legend={METHODS.map((m) => <button key={m} aria-pressed={!filter.off.includes(m)} onClick={() => set({ off: filter.off.includes(m) ? filter.off.filter((x) => x !== m) : [...filter.off, m] })}><Method method={m} /> {wider.filter((r) => r.method === m).length}</button>)} />
          <Columns {...time} title="Results per" keys={RESULTS.map(([k]) => k)} keyOf={outcomeOf} nameOf={(k) => RESULTS.find(([x]) => x === k)[1]} classOf={(k) => `s${k}`}
            legend={RESULTS.map(([k, label]) => <button key={k} aria-pressed={filter.status === k} onClick={() => set({ status: filter.status === k ? '' : k })}><i className={`swatch s${k}`} />{label} {wider.filter((r) => outcomeOf(r) === k).length}</button>)} />
        </>
      )}
      {!requests.length ? <p className="empty">No request matches the selection.</p> : (
        <>
          <Waterfall requests={requests} onSelect={onSelect} />
          <Latency requests={requests} route={filter.route} onRoute={(route) => set({ route })} />
          <TrafficMap requests={requests} route={filter.route} onRoute={(route) => set({ route })} />
          <p className="block"><button className="btn" onClick={onList}>Show {plural(requests.length, 'request')} in the list</button></p>
        </>
      )}
    </div>
  );
}

/** Stacked columns over time. Drag across them, or press Enter on one, to select that span. */
export function Columns({ requests, title, keys, keyOf, nameOf = (k) => k, classOf, legend, from, to, onRange }) {
  const [hover, setHover] = useState(null);
  const [drag, setDrag] = useState(null); // [first, last] slot while dragging
  const box = useRef(null);
  const { step, slots } = overTime(requests, 30, keys, keyOf);
  const max = Math.max(1, ...slots.map((s) => s.total));
  const describe = (s) => `${clock(s.at)}: ${keys.filter((k) => s[k]).map((k) => `${s[k]} ${nameOf(k)}`).join(', ') || 'none'}`;
  const slotAt = (e) => { const b = box.current.getBoundingClientRect(); return Math.max(0, Math.min(slots.length - 1, Math.floor(((e.clientX - b.left) / b.width) * slots.length))); };
  const range = (a, b) => onRange(slots[Math.min(a, b)].at, slots[Math.max(a, b)].at + step);
  const chosen = (s, i) => (drag ? i >= Math.min(...drag) && i <= Math.max(...drag) : from === null || (s.at + step > from && s.at < to));
  const slot = slots[hover];
  return (
    <section className="block graph">
      <div className="head"><h2>{title} {slotName(step)}</h2><span className="dim num">{slot ? describe(slot) : 'Drag to select a time span'}</span></div>
      <div className="legend picks">{legend}</div>
      <div className="columns" onPointerLeave={() => setHover(null)}>
        <span className="top num dim">{max}</span>
        <div className="cols" ref={box}
          onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); const i = slotAt(e); setDrag([i, i]); }}
          onPointerMove={(e) => { const i = slotAt(e); setHover(i); if (drag) setDrag([drag[0], i]); }}
          onPointerUp={() => { if (drag) range(...drag); setDrag(null); }} onPointerCancel={() => setDrag(null)}>
          {slots.map((s, i) => (
            <div key={s.at} className={`col ${chosen(s, i) ? '' : 'out'}`} tabIndex={s.total ? 0 : undefined} role="button" aria-label={`${describe(s)}. Select`}
              onFocus={() => setHover(i)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); range(i, i); } }}>
              {keys.filter((k) => s[k]).reverse().map((k) => <i key={k} className={classOf(k)} style={{ flexGrow: s[k] }} />)}
              <i className="air" style={{ flexGrow: max - s.total }} />
            </div>
          ))}
        </div>
        <div className="ends num dim"><span>{clock(slots[0].at)}</span>{slots.length >= 7 && <span>{clock(slots.at(-1).at)}</span>}</div>
      </div>
    </section>
  );
}

const SHOWN = 40;
/** One row per request: bars above each other ran together, bars side by side ran in turn. */
function Waterfall({ requests, onSelect }) {
  const [limit, setLimit] = useState(SHOWN);
  const list = requests.slice(-limit);
  const { starts, span, cut } = withoutIdle(list);
  const most = mostParallel(requests);
  return (
    <section className="block graph">
      <div className="head"><h2>Waterfall</h2><span className="dim num">{most > 1 ? `Up to ${most} at the same time` : 'One at a time'}</span></div>
      <p className="dim lead">Bars above each other ran together, bars side by side ran in turn.{cut > 0 && ' Pauses are shortened.'}</p>
      <div className="falls">
        {list.map((r) => (
          <button key={r.id} onClick={() => onSelect(r)} title={`${r.method} ${r.url}\n${clock(r.at)}, ${ms(r.duration)}, ${statusOf(r)}`}>
            <span className="path"><Method method={r.method} /> {endpointName(r)}</span>
            <span className="track"><i className={`${r.method.toLowerCase()} ${r.state === 'pending' ? 'pending' : ''}`} style={{ left: `${Math.min(99, (starts.get(r) / span) * 100)}%`, width: `${((r.duration ?? 0) / span) * 100}%` }} /></span>
            <span className={`num ${r.state === 'failed' ? 'bad' : ''}`}>{r.state === 'failed' ? statusOf(r) : ms(r.duration)}</span>
          </button>
        ))}
      </div>
      <div className="falls ends num dim"><span /><span>0<b>{ms(span)}</b></span><span /></div>
      {requests.length > list.length && <button className="more" onClick={() => setLimit(limit + 100)}>Show {Math.min(100, requests.length - list.length)} earlier</button>}
    </section>
  );
}

/** From the typical response (p50) to the slow end (p95), on the scale all charts share. */
function Latency({ requests, route, onRoute }) {
  const [all, setAll] = useState(false);
  const rows = endpoints(requests, Infinity).filter((r) => r.p50 !== null).sort((a, b) => b.p95 - a.p95);
  if (!rows.length) return null;
  return (
    <section className="block graph">
      <h2>Latency per endpoint</h2>
      <p className="dim lead">The dot is the typical response (p50). The line ends where 95% are done (p95).</p>
      <div className="lat axis"><span /><div className="ticks">{TICKS.map((t) => <span key={t} style={at(t)}>{tickText(t)}</span>)}</div><span className="num">p50</span><span className="num">p95</span></div>
      {(all ? rows : rows.slice(0, 10)).map((row) => {
        const m = row.endpoint.method.toLowerCase();
        return (
          <button className="lat" key={row.key} aria-pressed={route === row.key} onClick={() => onRoute(route === row.key ? '' : row.key)} title={plural(row.timed.length, 'response')}>
            <span className="path"><Method method={row.endpoint.method} /> {row.endpoint.host}{row.endpoint.path}</span>
            <span className={`plot ${m}`}><i className={`span ${m}`} style={{ left: `${scale(row.p50) * 100}%`, width: `${(scale(row.p95) - scale(row.p50)) * 100}%` }} /><i className={`p50 ${m}`} style={at(row.p50)} /></span>
            <span className="num">{ms(row.p50)}</span><span className="num">{ms(row.p95)}</span>
          </button>
        );
      })}
      {!all && rows.length > 10 && <button className="more" onClick={() => setAll(true)}>Show {rows.length - 10} more</button>}
    </section>
  );
}

const HEIGHT = 200;
/** Area by number of requests or by size. Colour is the method, as everywhere. */
function TrafficMap({ requests, route, onRoute }) {
  const [by, setBy] = useState('count');
  const [width, setWidth] = useState(0);
  const box = useRef(null);
  useLayoutEffect(() => {
    const size = new ResizeObserver(([e]) => setWidth(Math.floor(e.contentRect.width)));
    size.observe(box.current);
    return () => size.disconnect();
  }, []);
  const rows = endpoints(requests, Infinity).map((r) => ({ ...r, value: by === 'count' ? r.calls.length : r.bytes }));
  const sorted = rows.sort((a, b) => b.value - a.value), rest = sorted.slice(24);
  const items = [...sorted.slice(0, 24), ...(rest.length ? [{ key: '', value: rest.reduce((a, r) => a + r.value, 0), rest: rest.length }] : [])];
  const text = (v) => (by === 'count' ? plural(v, 'request') : bytes(v));
  return (
    <section className="block graph">
      <div className="head"><h2>Where the traffic goes</h2>
        <span className="pick"><span role="group" aria-label="Measure"><button aria-pressed={by === 'count'} onClick={() => setBy('count')}>Count</button><button aria-pressed={by === 'size'} onClick={() => setBy('size')}>Size</button></span></span>
      </div>
      <div className="treemap" ref={box} style={{ height: HEIGHT }}>
        {treemap(items, width, HEIGHT).map((i) => {
          const name = i.rest ? `${i.rest} others` : i.endpoint.host + i.endpoint.path;
          const style = { left: i.x, top: i.y, width: i.w, height: i.h };
          const label = i.w > 54 && i.h > 34 && <><b>{name}</b><span>{text(i.value)}</span></>;
          return i.rest ? <div key="rest" style={style} title={`${name}: ${text(i.value)}`}>{label}</div>
            : <button key={i.key} style={style} className={i.endpoint.method.toLowerCase()} aria-pressed={route === i.key} aria-label={`${i.endpoint.method} ${name}, ${text(i.value)}`} title={`${i.endpoint.method} ${name}: ${text(i.value)}`} onClick={() => onRoute(route === i.key ? '' : i.key)}>{label}</button>;
        })}
      </div>
      <div className="legend">{METHODS.map((m) => <span key={m}><i className={`key ${m.toLowerCase()}`} />{m}</span>)}</div>
    </section>
  );
}
