import { useMemo, useState } from 'react';
import { countChanges, diffValues } from '../core/api.js';
import { contractText, endpointName, plural } from '../core/explain.js';
import { statusOf } from '../core/filter.js';
import { writesBetween } from '../core/group.js';
import { ChangeList, clock } from './bits.jsx';

const hasJson = (body) => !!body && 'json' in body;

/** Compares this request's payload or response with an earlier call to the same endpoint. */
export function Compare({ r, session }) {
  const [part, setPart] = useState('response');
  const [chosen, setChosen] = useState('');
  const field = part === 'response' ? 'resBody' : 'reqBody';
  const canRequest = hasJson(r.reqBody);
  const earlier = session.earlierCalls(r).filter((x) => hasJson(x[field]));
  const auto = part === 'response' && r.changes?.since ? r.changes : null;
  // By default use the last response to the same input; otherwise the last call to the endpoint.
  const other = chosen ? earlier.find((x) => x.id === chosen) : auto ? null : earlier[0];
  const values = useMemo(
    () => (other && hasJson(r[field]) ? diffValues(other[field].json, r[field].json) : null),
    [other, r, field, r.resBody, r.reqBody],
  );
  const shown = other ? values : auto?.values;
  const since = other ? other.at : auto?.since;
  const writes = part === 'response' && r.method === 'GET' && shown?.length ? writesBetween(session.list(), since, r) : [];
  const contract = r.changes?.contract || [];
  if (!hasJson(r.resBody) && !canRequest) return null;

  return (
    <section>
      <h3>What changed</h3>
      <div className="pick">
        {r.method !== 'GET' && canRequest && (
          <span role="group" aria-label="Part to compare">
            {[['response', 'Response'], ['request', 'Request']].map(([id, name]) => (
              <button key={id} aria-pressed={part === id} onClick={() => { setPart(id); setChosen(''); }}>{name}</button>
            ))}
          </span>
        )}
        {(auto || earlier.length > 0) && (
          <label>Compare with{' '}
            <select value={chosen || (auto ? '' : earlier[0].id)} onChange={(e) => setChosen(e.target.value)}>
              {auto && <option value="">{clock(auto.since)}, last same input</option>}
              {earlier.filter((x) => !auto || x.at !== auto.since).map((x) => (
                <option key={x.id} value={x.id}>{clock(x.at)}, {statusOf(x)} {new URL(x.url).pathname + new URL(x.url).search}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {shown ? <Result values={shown} /> : (
        <p className="dim">{!hasJson(r[field]) ? `The ${part} is not JSON, so it cannot be compared.` : 'No earlier call to this endpoint to compare with.'}</p>
      )}
      {writes.length > 0 && <p className="dim">In between: {[...new Set(writes.map((w) => `${w.method} ${endpointName(w)}`))].join(', ')}.</p>}
      {part === 'response' && contract.length > 0 && (
        <>
          <p className="lead">Different fields or types than the endpoint’s last response:</p>
          <ul className="log">{contract.map((x) => <li key={x.kind + x.path}>{contractText(x)}</li>)}</ul>
        </>
      )}
    </section>
  );
}

function Result({ values }) {
  if (!values.length) return <p className="dim">No differences.</p>;
  const n = countChanges(values);
  return (
    <>
      <p className="counts">{n.added} added, {n.removed} deleted, {n.changed} modified{n.cut && ` (first ${plural(values.length, 'change')} only)`}</p>
      <ChangeList values={values} limit={20} />
    </>
  );
}
