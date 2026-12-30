import { actionTitle, endpointName, plural } from '../core/explain.js';
import { playwrightTest, report } from '../core/export.js';
import { har, htmlReport } from '../core/share.js';
import { stringify } from '../core/api.js';
import { download } from './download.js';
import { flowOf } from '../core/flow.js';
import { narrate } from '../core/narrate.js';
import { ms } from '../core/explain.js';
import { compareSteps } from '../core/repeat.js';
import { ChangeList, clock } from './bits.jsx';
import { CopyButton } from './CopyButton.jsx';
import { Flow, FlowKey } from './Flow.jsx';
import { Advice, Differences } from './Insights.jsx';
import { trustText } from './Timeline.jsx';

/** One user action: what was used, and what followed, in order. */
export function ActionDetail({ step, earlier, origin, pageTitle, onBack, onSelect }) {
  const { action, requests } = step;
  const trust = requests.length > 0 && trustText(action, requests);
  const { insights } = flowOf(step);
  const differences = earlier && compareSteps(earlier.step, step);
  return (
    <div className="detail">
      <div className="top">
        <button className="btn" onClick={onBack}>Back</button>
        <CopyButton title="A bug report for this action, in Markdown" text={() => report({ step, title: pageTitle })}>Copy report</CopyButton>
        <CopyButton title="A Playwright test for this action" text={() => playwrightTest([step], { origin, title: actionTitle(action) })}>Copy test</CopyButton>
        <button className="btn small" title="A web page to attach to a bug report. Hidden values stay hidden" onClick={() => download(`${actionTitle(action)}.html`, htmlReport(step, { title: pageTitle, origin }), 'text/html')}>Save HTML</button>
        <button className="btn small" disabled={!requests.length} title="Opens in DevTools and other network tools. Hidden values stay hidden" onClick={() => download(`${actionTitle(action)}.har`, stringify(har(requests, pageTitle), 1))}>Save HAR</button>
      </div>
      <h2 className="title">{actionTitle(action)}</h2>
      <dl className="facts">
        <dt>When</dt><dd>{clock(action.at)}</dd>
        {action.where && <><dt>Element</dt><dd className="mono">{action.where}</dd></>}
        {action.page && <><dt>Page</dt><dd>{action.page}</dd></>}
        {trust && <><dt>Requests</dt><dd>{plural(requests.length, 'request')}<small>Link to this action: {trust}.</small></dd></>}
      </dl>
      {requests.length > 0 && <section><h3>Flow</h3><Flow step={step} title={actionTitle(action)} onSelect={onSelect} /><FlowKey /></section>}
      {insights.length > 0 && <section><h3>What could be better</h3><Advice list={insights} onSelect={onSelect} /></section>}
      {differences && (
        <section>
          <h3>Compared with {earlier.from}</h3>
          {differences.length ? <Differences list={differences} onSelect={onSelect} /> : <p className="dim">The same requests, results and response fields.</p>}
        </section>
      )}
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
      {requests.filter((r) => r.changes?.values.length).map((r) => (
        <section key={r.id}><h3>Changes in {r.method} {endpointName(r)}</h3><ChangeList values={r.changes.values} limit={10} /></section>
      ))}
    </div>
  );
}
