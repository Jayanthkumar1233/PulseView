import { useMemo } from 'react';
import { stringify } from '../core/api.js';
import { CONFIDENCE, actionTitle, ms } from '../core/explain.js';
import { Compare } from './Compare.jsx';
import { Duration, MethodKey, Status, bytes, clock } from './bits.jsx';

const MAX = 60000;

export function Detail({ r, session, onBack, onAction }) {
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
        <dd>{action ? <button className="link" onClick={() => onAction(action)}>{action.number} {actionTitle(action)}</button> : 'No user action'}<small>{c.name}. {c.why}</small></dd>
        <dt>Started</dt><dd>{clock(r.at)}{action && action.kind !== 'load' && `, ${ms(r.at - action.at)} after the action`}</dd>
        <dt>Type</dt><dd>{r.type}{r.mime && `, ${r.mime}`}</dd>
        {r.size !== undefined && <><dt>Transferred</dt><dd>{bytes(r.size)}</dd></>}
      </dl>
      <Query url={r.url} />
      <Compare r={r} session={session} />
      {r.frames.length > 0 && (
        <section>
          <h3>Code that sent it</h3>
          <ol className="frames">
            {r.frames.map((f, i) => <li key={i}>{f.name} <span className="dim" title={f.url}>{f.url.split(/[?#]/)[0].split('/').pop() || 'page'}:{f.line}</span></li>)}
          </ol>
        </section>
      )}
      {r.method !== 'GET' && <Body title="Request body" body={r.reqBody} note={r.reqBodyNote} />}
      <Body title="Response" body={r.resBody} note={r.state === 'pending' ? 'Waiting.' : r.resBodyNote} />
      <section>
        <Headers title="Request headers" headers={r.reqHeaders} />
        <Headers title="Response headers" headers={r.resHeaders} />
      </section>
    </div>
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
    const s = 'json' in body ? stringify(body.json, 2) : body.text;
    return s.length > MAX ? s.slice(0, MAX) + '\n… cut at 60,000 characters' : s;
  }, [body]);
  return <section><h3>{title}</h3>{body?.note && <p className="dim lead">{body.note}</p>}{text !== null ? <pre tabIndex={0}>{text}</pre> : <p className="dim">{note || 'Empty.'}</p>}</section>;
}

function Headers({ title, headers }) {
  return (
    <details>
      <summary>{title}</summary>
      <dl className="facts headers">{Object.entries(headers || {}).flatMap(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={k + '='}>{v}</dd>])}</dl>
    </details>
  );
}
