import { CONFIDENCE, actionTitle } from '../core/explain.js';
import { METHODS, NO_FILTER, SPEEDS, STATUSES, isFiltering } from '../core/filter.js';
import { Duration, MethodKey, Status, clock } from './bits.jsx';

const LIMIT = 300;

export function Requests({ session, requests, total, filter, setFilter, onSelect }) {
  const newest = requests.slice(-LIMIT).reverse();
  return (
    <>
      <Filters filter={filter} setFilter={setFilter} shown={requests.length} total={total} />
      {!requests.length ? <p className="empty">{total ? 'No request matches these filters.' : 'No requests yet.'}</p> : (
        <table className="rows">
          <thead><tr>{['Method', 'Path', 'Status', 'Duration', 'Caused by'].map((t) => <th key={t}>{t}</th>)}</tr></thead>
          <tbody>{newest.map((r) => <Row key={r.id} r={r} action={r.actionId ? session.actions.get(r.actionId) : null} onSelect={onSelect} />)}</tbody>
        </table>
      )}
      {requests.length > LIMIT && <p className="empty">Showing the newest {LIMIT} of {requests.length}. Filter to narrow it down.</p>}
    </>
  );
}

function Row({ r, action, onSelect }) {
  const u = new URL(r.url);
  return (
    <tr className="go" onClick={() => onSelect(r)}>
      <td><MethodKey method={r.method} />{r.method}</td>
      <td title={`${r.url}\n${clock(r.at)}`}><button>{r.endpoint.host + u.pathname + u.search}</button></td>
      <td className="num"><Status r={r} /></td>
      <td className="num"><Duration r={r} /></td>
      <td title={CONFIDENCE[r.confidence].why}>
        {action ? `${action.number ?? ''} ${actionTitle(action)}` : <span className="dim">Background</span>}
      </td>
    </tr>
  );
}

function Filters({ filter, setFilter, shown, total }) {
  const set = (change) => setFilter({ ...filter, ...change });
  const { off } = filter;
  const toggle = (m) => set({ off: off.includes(m) ? off.filter((x) => x !== m) : [...off, m] });
  return (
    <div id="filters">
      <input type="search" placeholder="Filter by URL, status or action" aria-label="Filter requests"
        value={filter.query} onChange={(e) => set({ query: e.target.value })} />
      <span id="methods" role="group" aria-label="Methods">
        {METHODS.map((m) => <button key={m} aria-pressed={!off.includes(m)} onClick={() => toggle(m)}>{m}</button>)}
      </span>
      <select aria-label="Status" value={filter.status} onChange={(e) => set({ status: e.target.value })}>
        {STATUSES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      <select aria-label="Duration" value={filter.slower} onChange={(e) => set({ slower: Number(e.target.value) })}>
        {SPEEDS.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
      </select>
      <span className="count num dim" role="status">{isFiltering(filter) ? `${shown} of ${total}` : `${total} total`}</span>
      {isFiltering(filter) && <button className="more" onClick={() => setFilter(NO_FILTER)}>Reset filters</button>}
    </div>
  );
}
