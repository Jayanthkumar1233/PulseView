import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { overBudget } from '../core/health.js';
import { CONFIDENCE, actionTitle, ms, plural } from '../core/explain.js';
import { METHODS, NO_FILTER, SPEEDS, STATUSES, domainOf, isFiltering } from '../core/filter.js';
import { GROUPINGS, groupRequests } from '../core/group.js';
import { scale } from './pulse-chart.js';
import { Duration, Method, Status, clock } from './bits.jsx';

const ROW = 30; // px, the same for every row, so the visible part can be computed
const SPARE = 15; // rows drawn above and below the visible part

export function Requests({ session, requests, all, filter, setFilter, groupBy, setGroupBy, budgets, onSelect, selected }) {
  const [closed, setClosed] = useState(() => new Set());
  const newest = requests.toReversed();
  const items = groupBy
    ? groupRequests(newest, groupBy, session.actions).flatMap((g) => { const id = groupBy + g.key, open = !closed.has(id); return [{ id, open, group: g }, ...(open ? g.requests.map((r) => ({ id: r.id, r })) : [])]; })
    : newest.map((r) => ({ id: r.id, r }));
  const toggle = (id) => { const next = new Set(closed); if (!next.delete(id)) next.add(id); setClosed(next); };
  return (
    <>
      <Filters filter={filter} setFilter={setFilter} shown={requests.length} all={all} groupBy={groupBy} setGroupBy={setGroupBy} />
      {!requests.length ? (all.length ? <p className="empty">No request matches these filters.</p>
        : <p className="empty">No requests yet. Use the page, and every API request appears here. If nothing comes, reload the page while recording.</p>)
        : <Table items={items} session={session} toggle={toggle} budgets={budgets} onSelect={onSelect} selected={selected} />}
    </>
  );
}

/** Draws only the rows in view, so thousands scroll as easily as ten. */
function Table({ items, session, toggle, budgets, onSelect, selected }) {
  const box = useRef(null);
  const [{ top, height }, setView] = useState({ top: 0, height: 800 });
  useLayoutEffect(() => {
    const scroller = box.current.closest('#view');
    const measure = () => {
      const from = box.current.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      // Whole rows only: scrolling a few pixels needs no new rows.
      setView((v) => { const next = { top: Math.floor(Math.max(0, -from) / ROW), height: scroller.clientHeight }; return next.top === v.top && next.height === v.height ? v : next; });
    };
    measure();
    const onScroll = () => flushSync(measure); // before this frame is painted, so fast scrolling never shows a gap
    scroller.addEventListener('scroll', onScroll, { passive: true });
    const size = new ResizeObserver(measure);
    size.observe(scroller);
    return () => { scroller.removeEventListener('scroll', onScroll); size.disconnect(); };
  }, []);
  const visible = Math.ceil(height / ROW);
  const first = Math.max(0, Math.min(top, items.length - visible) - SPARE);
  const shown = items.slice(first, first + visible + 2 * SPARE);
  return (
    <div ref={box} style={{ paddingTop: first * ROW, paddingBottom: Math.max(0, items.length - first - shown.length) * ROW }}>
      <table className="rows" aria-rowcount={items.length + 1}>
        <thead><tr>{['Method', 'Path', 'Status', 'Duration', 'Caused by'].map((t) => <th key={t}>{t}</th>)}</tr></thead>
        <tbody>
          {shown.map((item, i) => (item.group
            ? <Group key={item.id} index={first + i + 2} group={item.group} open={item.open} onToggle={() => toggle(item.id)} />
            : <Row key={item.id} index={first + i + 2} r={item.r} action={item.r.actionId ? session.actions.get(item.r.actionId) : null} limit={overBudget(item.r, budgets)} onSelect={onSelect} selected={selected === item.r} />))}
        </tbody>
      </table>
    </div>
  );
}

function Group({ group, open, onToggle, index }) {
  const failed = group.requests.filter((r) => r.state === 'failed').length;
  const changed = group.requests.filter((r) => r.changes?.values.length).length;
  return (
    <tr className="group" aria-rowindex={index}>
      <th colSpan={5} scope="rowgroup">
        <button aria-expanded={open} onClick={onToggle}>
          <span aria-hidden="true">{open ? '▾' : '▸'}</span> {group.title}
          <span className="dim"> {plural(group.requests.length, 'request')}{failed > 0 && `, ${failed} failed`}{changed > 0 && `, ${plural(changed, 'changed response')}`}</span>
        </button>
      </th>
    </tr>
  );
}

function Row({ r, action, limit, onSelect, selected, index }) {
  const u = new URL(r.url);
  return (
    <tr className={`go ${selected ? 'open' : ''}`} aria-rowindex={index} onClick={() => onSelect(r)}>
      <td><Method method={r.method} /></td>
      <td title={`${r.url}\n${clock(r.at)}`}>{(r.mocked || r.delayed > 0 || r.replayed) && <span className="tag">{r.replayed ? 'Resent' : r.mocked ? 'Mocked' : 'Delayed'}</span>}<button>{r.endpoint.host + u.pathname + u.search}</button></td>
      <td className="num"><Status r={r} /></td>
      <td className={`num ${r.duration ? 'took' : ''} ${limit ? 'bad' : ''}`} style={r.duration ? { '--w': scale(r.duration) } : undefined} title={limit ? `Over your limit of ${ms(limit)}` : undefined}>{limit && '! '}<Duration r={r} /></td>
      <td title={CONFIDENCE[r.confidence].why}>
        {action ? `${action.number ?? ''} ${actionTitle(action)}` : <span className="dim">{CONFIDENCE[r.confidence].name}</span>}
      </td>
    </tr>
  );
}

/** What the current selection is, in a line that can be undone. Shared by the list and the graphs. */
export function Selection({ filter, setFilter, shown, total }) {
  if (!isFiltering(filter)) return null;
  const parts = [
    filter.query.trim() && `“${filter.query.trim()}”`, filter.off.length > 0 && METHODS.filter((m) => !filter.off.includes(m)).join(', '),
    filter.status && STATUSES.find(([v]) => v === filter.status)[1], filter.slower > 0 && `over ${ms(filter.slower)}`, filter.domain,
    filter.route && filter.route.replace(/ https?:\/\/[^/]+/, ' '), filter.from !== null && `${clock(filter.from)} to ${clock(filter.to)}`,
  ].filter(Boolean);
  return <p className="selection"><span><b>{shown} of {total}</b> {parts.join(' · ')}</span><button className="more" onClick={() => setFilter(NO_FILTER)}>Reset filters</button></p>;
}

function Filters({ filter, setFilter, shown, all, groupBy, setGroupBy }) {
  const input = useRef(null);
  useEffect(() => { // the "/" shortcut
    const focus = () => input.current.focus();
    addEventListener('pulseview:filter', focus);
    return () => removeEventListener('pulseview:filter', focus);
  }, []);
  const set = (change) => setFilter({ ...filter, ...change });
  const { off } = filter;
  const toggle = (m) => set({ off: off.includes(m) ? off.filter((x) => x !== m) : [...off, m] });
  const speeds = SPEEDS.some(([v]) => v === filter.slower) ? SPEEDS : [...SPEEDS, [filter.slower, `Over ${ms(filter.slower)}`]];
  const domains = [...new Set([...all.map(domainOf), ...(filter.domain ? [filter.domain] : [])])].sort();
  return (
    <div id="filters">
      <input ref={input} type="search" placeholder="Filter by URL, status or action" aria-label="Filter requests"
        value={filter.query} onChange={(e) => set({ query: e.target.value })} />
      <span id="methods" role="group" aria-label="Methods">
        {METHODS.map((m) => <button key={m} aria-pressed={!off.includes(m)} onClick={() => toggle(m)}>{m}</button>)}
      </span>
      <select aria-label="Status" value={filter.status} onChange={(e) => set({ status: e.target.value })}>
        {STATUSES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      <select aria-label="Duration" value={filter.slower} onChange={(e) => set({ slower: Number(e.target.value) })}>
        {speeds.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      {domains.length > 1 && (
        <select aria-label="Domain" value={filter.domain} onChange={(e) => set({ domain: e.target.value })}>
          <option value="">Any domain</option>{domains.map((d) => <option key={d}>{d}</option>)}
        </select>
      )}
      <select aria-label="Group" value={groupBy} onChange={(e) => setGroupBy(e.target.value)}>
        {GROUPINGS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      <span className="count num dim" role="status">{isFiltering(filter) ? `${shown} of ${all.length}` : `${all.length} total`}</span>
      {(filter.route || filter.from !== null) && <span className="count dim">{filter.route && filter.route.replace(/ https?:\/\/[^/]+/, ' ')} {filter.from !== null && `${clock(filter.from)} to ${clock(filter.to)}`}</span>}
      {isFiltering(filter) && <button className="more" onClick={() => setFilter(NO_FILTER)}>Reset filters</button>}
    </div>
  );
}
