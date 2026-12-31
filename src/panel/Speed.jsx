import { useState } from 'react';
import { ms, plural } from '../core/explain.js';
import { statusOf } from '../core/filter.js';
import { GRADES, PARTS, gradeOf, isMeasured, nameOf, partsOf, speedChanges, speedReport, speeds, verdict } from '../core/speed.js';
import { CopyButton } from './CopyButton.jsx';
import { Columns } from './Graphs.jsx';
import { Method, clock } from './bits.jsx';

const FASTS = [50, 100, 200, 300], SLOWS = [300, 500, 1000, 2000, 5000];
const Grade = ({ grade }) => <span className="grade"><i className={`swatch g-${grade}`} />{GRADES.find(([g]) => g === grade)[1]}</span>;

/** Which APIs are fast and which are slow, why, and when that changed. */
export function Speed({ requests, last, limits, setLimits, budgets, title, onSelect, onRoute }) {
  const [picked, setPicked] = useState('');
  const [range, setRange] = useState({ from: null, to: null });
  const [all, setAll] = useState(false);
  const measured = requests.filter(isMeasured);
  if (!measured.length) return <p className="empty">No finished API requests yet. Use the page, and PulseView will show which of its APIs are fast and which are slow.</p>;
  const inside = range.from === null ? measured : measured.filter((r) => r.at >= range.from && r.at < range.to);
  const rows = speeds(inside, { ...limits, budgets, before: last?.requests });
  const changes = speedChanges(rows);
  const open = rows.find((r) => r.key === picked) ?? changes.find((c) => c.slower)?.row ?? rows[0];
  const limitOf = (r) => budgets[r.endpoint.key] || limits.slow;
  const grade = (r) => gradeOf(r.duration, { fast: Math.min(limits.fast, limitOf(r)), slow: limitOf(r) });
  const max = Math.max(1, ...rows.map((r) => r.p95));
  const shown = all ? rows : rows.slice(0, 15);
  const skipped = requests.filter((r) => r.cached || r.mocked || r.delayed).length;
  const choose = (name, key, values) => (
    <label className="dim">{name}{' '}
      <select aria-label={name} value={limits[key]} onChange={(e) => setLimits({ [`${key}Ms`]: Number(e.target.value) })}>{values.map((t) => <option key={t} value={t}>{t < 1000 ? `${t} ms` : `${t / 1000} s`}</option>)}</select>
    </label>
  );
  return (
    <div className="dash" id="speed">
      <section className="block">
        {rows.length > 0 && <p className="headline">{verdict(rows)}</p>}
        <div className="limits">{choose('Fast under', 'fast', FASTS)}{choose('Slow from', 'slow', SLOWS)}<CopyButton title="As Markdown, for an issue or a chat" text={() => speedReport(rows, limits, title)}>Copy speed report</CopyButton></div>
        <p className="dim">Judged by the typical (median) response.{skipped > 0 && ` Left out: ${plural(skipped, 'request')} answered from the cache, or mocked or delayed by PulseView.`}</p>
      </section>

      <section className="block log" id="changes">
        <h2>What changed</h2>
        {!changes.length ? <p className="dim">No API got clearly slower or faster. This needs 6 calls to the same API, or a recording to compare with.</p> : (
          <ul>{changes.map((c) => (
            <li key={c.row.key + c.text}><button onClick={() => setPicked(c.row.key)}><b className={c.slower ? 'bad' : 'good'}>{c.slower ? '▲ Slower' : '▼ Faster'}</b> {nameOf(c.row)}: {c.text}</button></li>
          ))}</ul>
        )}
      </section>

      <Columns requests={measured} title="Responses per" keys={['fast', 'ok', 'slow']} keyOf={grade} nameOf={(k) => GRADES.find(([g]) => g === k)[1]} classOf={(k) => `g-${k}`}
        from={range.from} to={range.to} onRange={(from, to) => setRange({ from, to })}
        legend={<>{[...GRADES].reverse().map(([g, name]) => <span key={g}><i className={`swatch g-${g}`} />{name} {inside.filter((r) => grade(r) === g).length}</span>)}
          {range.from !== null && <button className="more" onClick={() => setRange({ from: null, to: null })}>{clock(range.from)} to {clock(range.to)} only. Show all</button>}</>} />

      {!rows.length ? <p className="empty">No response in this time span.</p> : (
        <>
          <section className="block graph">
            <h2>APIs, slowest first</h2>
            <p className="dim lead">The bar is a typical call, split by where its time went. The thin line reaches to where 95% are done.</p>
            <PartsKey />
            <div className="api axis"><span>API</span><span /><span className="num">Typical</span><span className="num">95%</span></div>
            {shown.map((row) => (
              <button className="api" key={row.key} aria-pressed={row === open} onClick={() => setPicked(row.key)} title={`${nameOf(row)}\n${plural(row.calls.length, 'call')}`}>
                <span className="path"><Method method={row.endpoint.method} /> {row.endpoint.host}{row.endpoint.path}<span className="dim under"><Grade grade={row.grade} />, {plural(row.calls.length, 'call')}{row.trend && <b className={row.trend.slower ? 'bad' : 'good'}>, {row.trend.slower ? '▲' : '▼'} now {ms(row.trend.now)}</b>}</span></span>
                <span className="lane"><i className="reach" style={{ width: `${(row.p95 / max) * 100}%` }} /><Split parts={row.parts} style={{ width: `${(row.p50 / max) * 100}%` }} /></span>
                <span className="num">{ms(row.p50)}</span><span className="num dim">{ms(row.p95)}</span>
              </button>
            ))}
            {rows.length > shown.length && <button className="more" onClick={() => setAll(true)}>Show {rows.length - shown.length} more</button>}
          </section>
          <One key={open.key} row={open} fast={limits.fast} onSelect={onSelect} onRoute={onRoute} />
        </>
      )}
    </div>
  );
}

const PartsKey = () => <div className="legend">{PARTS.map(([p, name]) => <span key={p}><i className={`swatch p-${p}`} />{name}</span>)}</div>;
const Split = ({ parts, style }) => <span className="split" style={style}>{parts ? PARTS.map(([p]) => parts[p] > 0 && <i key={p} className={`p-${p}`} style={{ flexGrow: parts[p] }} />) : <i className="p-unknown" style={{ flexGrow: 1 }} />}</span>;

const CALLS = 60;
/** One API, call by call: the moment it became slow, and which part of it grew. */
function One({ row, fast, onSelect, onRoute }) {
  const [hover, setHover] = useState(null);
  const calls = row.calls.slice(-CALLS);
  const max = Math.max(...calls.map((r) => r.duration), 1) * 1.08;
  const describe = (r) => { const p = partsOf(r); return `${clock(r.at)}: ${ms(r.duration)}, ${statusOf(r)}${p ? ` (server ${ms(p.server)}, download ${ms(p.download)})` : ''}`; };
  const lines = [[fast, 'fast'], [row.limit, 'slow']].filter(([t]) => t < max);
  return (
    <section className="block graph" id="one">
      <div className="head"><h2><Method method={row.endpoint.method} /> {row.endpoint.host}{row.endpoint.path}, call by call</h2><span className="dim num">{hover ? describe(hover) : 'Oldest on the left. Select a call to open it'}</span></div>
      <p className="lead"><Grade grade={row.grade} />. {row.reason || `Typically ${ms(row.p50)}.`}{row.uneven && ` But ${row.uneven}.`}{row.trend && <b className={row.trend.slower ? 'bad' : 'good'}> It got {row.trend.slower ? 'slower' : 'faster'}: now {ms(row.trend.now)}, earlier {ms(row.trend.before)}.</b>}</p>
      <div className="calls" onPointerLeave={() => setHover(null)}>
        <span className="top num dim">{ms(max / 1.08)}</span>
        <div className="shafts">
          {lines.map(([t, name]) => <span key={name} className="line" style={{ bottom: `${(t / max) * 100}%` }}><span>{name === 'fast' ? 'Fast under' : 'Slow from'} {ms(t)}</span></span>)}
          {calls.map((r) => (
            <button key={r.id} aria-label={describe(r)} onPointerEnter={() => setHover(r)} onFocus={() => setHover(r)} onClick={() => onSelect(r)}>
              {r.state === 'failed' && <b aria-hidden="true">×</b>}<Split parts={partsOf(r)} style={{ height: `${(r.duration / max) * 100}%` }} />
            </button>
          ))}
        </div>
        <div className="ends num dim" style={{ maxWidth: calls.length * 28 }}><span>{clock(calls[0].at)}</span>{calls.length > 6 && <span>{clock(calls.at(-1).at)}</span>}</div>
      </div>
      <PartsKey />
      {row.calls.length > CALLS && <p className="dim">The latest {CALLS} of {row.calls.length} calls.</p>}
      <p><button className="more" onClick={() => onRoute(row.key)}>Show these requests in the list</button></p>
    </section>
  );
}
