import { useState } from 'react';
import { stringify } from '../core/api.js';
import { actionTitle, contractText, endpointName, ms, plural } from '../core/explain.js';
import { resourceOf } from '../core/group.js';
import { isBreaking } from '../core/health.js';
import { openApi, typescript } from '../core/schema.js';
import { postman } from '../core/share.js';
import { endpoints } from '../core/stats.js';
import { CopyButton } from './CopyButton.jsx';
import { Json } from './Json.jsx';
import { download } from './download.js';
import { Method, bytes, clock } from './bits.jsx';

export function Api({ session, requests, budgets, saveBudgets, rules, setRules, title, onSelect, onRoute }) {
  const sockets = [...session.sockets.values()];
  if (!requests.length && !sockets.length) return <p className="empty">No requests yet. Use the page, and its API is mapped here: every endpoint, its response fields, and what changed about them.</p>;
  return (
    <div className="dash" id="api">
      <section className="block log" id="drift">
        <h2>Contract drift</h2>
        <Drift session={session} onSelect={onSelect} />
      </section>
      <EndpointMap requests={requests} budgets={budgets} saveBudgets={saveBudgets} onRoute={onRoute} />
      <section className="block">
        <h2>Export this API</h2>
        <p className="dim lead">Drafts from the traffic seen so far: names and types, without values. The Postman file also has the masked requests.</p>
        <p className="choices">
          <CopyButton text={() => typescript(requests)}>Copy TypeScript types</CopyButton>
          <button className="btn small" onClick={() => download(`${title || 'api'}.openapi.json`, stringify(openApi(requests, title || undefined), 2))}>Download OpenAPI</button>
          <button className="btn small" onClick={() => download(`${title || 'api'}.postman_collection.json`, stringify(postman([...new Map(requests.filter((r) => !r.mainDocument).map((r) => [r.endpoint.key, r])).values()], title || undefined), 2))}>Download Postman collection</button>
        </p>
      </section>
      {rules.length > 0 && <Rules rules={rules} setRules={setRules} />}
      {sockets.length > 0 && <section className="block" id="sockets"><h2>WebSockets</h2>{sockets.toReversed().map((s) => <Socket key={s.id} s={s} action={session.actions.get(s.traceId)} />)}</section>}
    </div>
  );
}

/** Changes of response fields against the last known answer, also from earlier recordings. */
export function Drift({ session, onSelect }) {
  const list = session.contractChanges.slice(-50).reverse();
  if (!list.length) return <p className="dim">None so far. PulseView compares the fields of each JSON answer with the last one it knows from the same method, route and status, also from earlier recordings.</p>;
  const breaking = session.contractChanges.filter(isBreaking).length;
  return (
    <>
      <p className="lead">{breaking ? `${plural(breaking, 'change')} can break code that uses the response.` : 'Only new fields, which are normally safe.'}</p>
      <ul>
        {list.map((c, i) => {
          const action = session.actions.get(c.request.actionId);
          return (
            <li key={`${c.request.id}${c.kind}${c.path}${i}`}>
              <button onClick={() => onSelect(c.request)}>
                <span className={`tag ${isBreaking(c) ? 'breaking' : ''}`}>{isBreaking(c) ? '! Breaking' : 'New field'}</span> {c.request.method} {endpointName(c.request)}: {contractText(c)}
                <span className="dim"> ({c.request.status}{action && `, ${actionTitle(action)}`}, {clock(c.request.at)})</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function EndpointMap({ requests, budgets, saveBudgets, onRoute }) {
  const groups = Map.groupBy(endpoints(requests, Infinity), (row) => resourceOf(row.calls[0]));
  return (
    <section className="block" id="map">
      <h2>Endpoints</h2>
      <p className="dim lead">Numbers and ids in addresses are shown as :id. Set a limit to be warned when an endpoint takes longer.</p>
      <div className="maprow axis"><span /><span className="num">Requests</span><span className="num">p50</span><span className="num">p95</span><span className="num">Limit, ms</span></div>
      {[...groups].sort(([a], [b]) => a.localeCompare(b)).map(([resource, rows]) => (
        <div key={resource} className="resource">
          <h3>{resource}</h3>
          {rows.sort((a, b) => a.key.localeCompare(b.key)).map((row) => {
            const limit = budgets[row.key], over = limit ? row.timed.filter((r) => r.duration > limit).length : 0;
            return (
              <div className="maprow" key={row.key}>
                <button className="path" title={`Show the requests to ${row.endpoint.host}${row.endpoint.path}`} onClick={() => onRoute(row.key)}><Method method={row.endpoint.method} /> {row.endpoint.host}{row.endpoint.path}</button>
                <span className="num">{row.calls.length}{row.failed > 0 && <span className="bad"> {row.failed} failed</span>}</span>
                <span className="num">{row.p50 === null ? '–' : ms(row.p50)}</span>
                <span className="num">{row.p95 === null ? '–' : ms(row.p95)}</span>
                <Budget value={limit} name={`${row.endpoint.method} ${row.endpoint.path}`} onChange={(v) => { const next = { ...budgets }; if (v) next[row.key] = v; else delete next[row.key]; saveBudgets(next); }} />
                {over > 0 && <span className="over bad">! {over} of {row.timed.length} took longer than {ms(limit)}</span>}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function Budget({ value, name, onChange }) {
  const [text, setText] = useState(value ? String(value) : '');
  return <input className="num" inputMode="numeric" placeholder="none" aria-label={`Longest time for ${name}, in ms`} value={text}
    onChange={(e) => { const t = e.target.value.replace(/\D/g, '').slice(0, 6); setText(t); onChange(Number(t)); }} />;
}

export function Rules({ rules, setRules }) {
  return (
    <section className="block log" id="rules">
      <h2>Mocked and delayed</h2>
      <ul>{rules.map((x) => (
        <li key={x.key}>{x.name}: {[x.delay > 0 && `held back ${ms(x.delay)}`, x.status !== null && `answered by PulseView with ${x.status}`].filter(Boolean).join(', ')}{' '}
          <button className="more" onClick={() => setRules(rules.filter((r) => r !== x))}>Remove</button></li>
      ))}</ul>
    </section>
  );
}

function Socket({ s, action }) {
  const [limit, setLimit] = useState(30);
  const shown = s.frames.slice(-limit).reverse();
  return (
    <details className="socket">
      <summary>{new URL(s.url).host}{new URL(s.url).pathname} <span className="dim">{s.closed ? 'closed' : 'open'}, {s.sent} sent, {s.received} received{action && `, opened by ${actionTitle(action)}`}</span></summary>
      {s.error && <p className="bad">{s.error}</p>}
      {!s.frames.length && <p className="dim">No messages yet.</p>}
      {shown.map((f, i) => (
        <div className="frame" key={`${f.at}${s.frames.length - i}`}>
          <p><b>{f.out ? '↑ Sent' : '↓ Received'}</b> <span className="dim num">{clock(f.at)}, {bytes(f.size)}</span></p>
          {f.body ? ('json' in f.body ? <Json text={stringify(f.body.json, 2).slice(0, 5000)} /> : <pre>{f.body.text}</pre>) : <p className="dim">{f.size ? 'Not recorded. Recording bodies is turned off in Settings.' : 'Empty.'}</p>}
        </div>
      ))}
      {s.frames.length > limit && <button className="more" onClick={() => setLimit(limit + 100)}>Show earlier messages</button>}
    </details>
  );
}
