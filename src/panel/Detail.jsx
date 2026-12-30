import { useMemo } from 'react';
import { CONFIDENCE, actionTitle, contractText, ms } from '../core/explain.js';
import { ChangeList, Duration, MethodKey, Status, bytes, clock } from './bits.jsx';

const MAX = 60000;

export function Detail({ r, session, onBack }) {
  const action = r.actionId ? session.actions.get(r.actionId) : null;
  const c = CONFIDENCE[r.confidence];
  const t = r.timing;
  return (
    <div className="detail">
      <button className="btn" onClick={onBack}>Back</button>
      <p className="url">{r.url}</p>
      <dl className="facts">
        <dt>Method</dt><dd><MethodKey method={r.method} />{r.method}</dd>
        <dt>Status</dt><dd><Status r={r} /> {r.statusText}{r.error && <small>{r.error}</small>}</dd>
        <dt>Duration</dt>
        <dd>
          <Duration r={r} />{r.cached && ' (from cache)'}
          {t?.download !== undefined && <small>{ms(t.before)} queue and connect, {ms(t.waiting)} waiting for the server, {ms(t.download)} download</small>}
        </dd>
        <dt>Caused by</dt>
        <dd>{action ? `${action.number ?? ''} ${actionTitle(action)}` : 'No user action'}<small>{c.name}. {c.why}</small></dd>
        <dt>Started</dt><dd>{clock(r.at)}{action && action.kind !== 'load' && `, ${ms(r.at - action.at)} after the action`}</dd>
        <dt>Type</dt><dd>{r.type}{r.mime && `, ${r.mime}`}</dd>
        {r.size !== undefined && <><dt>Transferred</dt><dd>{bytes(r.size)}</dd></>}
      </dl>
      <Query url={r.url} />
      {r.frames.length > 0 && (
        <section>
          <h3>Code that sent it</h3>
          <ol className="frames">
            {r.frames.map((f, i) => <li key={i}>{f.name} <span className="dim" title={f.url}>{f.url.split(/[?#]/)[0].split('/').pop() || 'page'}:{f.line}</span></li>)}
          </ol>
        </section>
      )}
      {r.changes && <Changes r={r} />}
      {r.method !== 'GET' && <Body title="Request body" body={r.reqBody} note={r.reqBodyNote} />}
      <Body title="Response" body={r.resBody} note={r.state === 'pending' ? 'Waiting.' : r.resBodyNote} />
      <section>
        <Headers title="Request headers" headers={r.reqHeaders} />
        <Headers title="Response headers" headers={r.resHeaders} />
      </section>
    </div>
  );
}

function Changes({ r }) {
  const { contract, values, since } = r.changes;
  return (
    <section>
      <h3>What changed</h3>
      {contract.length > 0 && <ul className="log">{contract.map((x) => <li key={x.kind + x.path}>Shape: {contractText(x)}</li>)}</ul>}
      {values.length > 0
        ? <><p>Compared with the response at {clock(since)}:</p><ChangeList values={values} limit={20} /></>
        : <p className="dim">{since ? `Same values as the response at ${clock(since)}.`
          : r.method === 'GET' ? 'First response from this URL, so there is nothing to compare it with.' : 'Values are only compared for GET.'}</p>}
    </section>
  );
}

function Query({ url }) {
  const params = [...new URL(url).searchParams];
  if (!params.length) return null;
  return (
    <section>
      <h3>Query parameters</h3>
      <dl className="facts headers">{params.flatMap(([k, v], i) => [<dt key={i}>{k}</dt>, <dd key={`${i}=`}>{v}</dd>])}</dl>
    </section>
  );
}

function Body({ title, body, note }) {
  const text = useMemo(() => {
    if (!body) return null;
    const s = 'json' in body ? JSON.stringify(body.json, null, 2) : body.text;
    return s.length > MAX ? s.slice(0, MAX) + '\n… cut at 60,000 characters' : s;
  }, [body]);
  return <section><h3>{title}</h3>{text !== null ? <pre tabIndex={0}>{text}</pre> : <p className="dim">{note || 'Empty.'}</p>}</section>;
}

function Headers({ title, headers }) {
  return (
    <details>
      <summary>{title}</summary>
      <dl className="facts headers">{Object.entries(headers || {}).flatMap(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={k + '='}>{v}</dd>])}</dl>
    </details>
  );
}
