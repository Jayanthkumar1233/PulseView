import { actionTitle, endpointName, ms, plural } from '../core/explain.js';
import { narrate } from '../core/narrate.js';
import { ChangeList, clock } from './bits.jsx';
import { Waterfall, trustText } from './Timeline.jsx';

/** One user action: what was used, and what followed, in order. */
export function ActionDetail({ step, onBack, onSelect }) {
  const { action, requests } = step;
  const trust = requests.length > 0 && trustText(action, requests);
  return (
    <div className="detail">
      <button className="btn" onClick={onBack}>Back</button>
      <h2 className="title">{actionTitle(action)}</h2>
      <dl className="facts">
        <dt>When</dt><dd>{clock(action.at)}</dd>
        {action.where && <><dt>Element</dt><dd className="mono">{action.where}</dd></>}
        {action.page && <><dt>Page</dt><dd>{action.page}</dd></>}
        {trust && <><dt>Requests</dt><dd>{plural(requests.length, 'request')}<small>Link to this action: {trust}.</small></dd></>}
      </dl>
      <section>
        <h3>What happened</h3>
        <ol className="tale">
          {narrate(step).map((line, i) => (
            <li key={i} className={line.tone}>
              <span className="num dim">{line.at === null ? '' : `+${ms(line.at)}`}</span>
              {line.request ? <button onClick={() => onSelect(line.request)}>{line.text}</button> : <span>{line.text}</span>}
            </li>
          ))}
        </ol>
      </section>
      {requests.length > 0 && <section><h3>Requests</h3><Waterfall action={action} requests={requests} onSelect={onSelect} /></section>}
      {requests.filter((r) => r.changes?.values.length).map((r) => (
        <section key={r.id}><h3>Changes in {r.method} {endpointName(r)}</h3><ChangeList values={r.changes.values} limit={10} /></section>
      ))}
    </div>
  );
}
