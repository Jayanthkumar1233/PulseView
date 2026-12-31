import { useEffect, useState } from 'react';
import { plural } from '../core/explain.js';
import { flowOf } from '../core/flow.js';
import { deleteRecording, listRecordings } from '../core/store.js';
import { TabCard } from '../shared/TabCard.jsx';
import { canInspect } from '../shared/useInspectedTab.js';
import { Flow, FlowKey } from './Flow.jsx';
import { Advice } from './Insights.jsx';

/** A fixed sample, drawn like a real recording, so a first-time user sees what to expect. */
const EXAMPLE = (() => {
  const call = (id, method, path, at, duration, url, json) => ({ id, method, at, duration, url: `https://shop.example${url ?? path}`, state: 'done', status: 200, type: 'Fetch',
    endpoint: { key: method + path, method, path, host: '' }, resBody: { json } });
  return {
    action: { id: 'example', kind: 'click', label: 'Place order', at: 0, last: 0 },
    requests: [
      call('a', 'POST', '/api/orders', 4, 320, null, { id: 8123 }),
      call('b', 'GET', '/api/orders/:id', 328, 140, '/api/orders/8123', { id: 8123, total: 55 }),
      call('c', 'GET', '/api/offers', 470, 210, null, []),
    ],
  };
})();
const Example = () => (
  <figure className="example" aria-label="Example of a recorded action">
    <figcaption>Example</figcaption>
    <Flow step={EXAMPLE} title="Clicked “Place order”" />
    <Advice list={flowOf(EXAMPLE).insights} />
    <FlowKey />
  </figure>
);

export function Start({ tab, excluded, saving, onStart, onOpen, onSample, lightReady, onFile }) {
  const ready = canInspect(tab) && !excluded;
  return (
    <main id="start">
      <div className="lede">
      <h1>One click.<br />Every request behind it, explained.</h1>
      <p>PulseView proves which action caused each API request, follows values from one response into the next request, and points out waits your users do not need.</p>
      <TabCard tab={tab} />
      {excluded && <p className="blocked">You excluded this site in Settings, so it is not recorded.</p>}
      <div className="choices">
        <button className="btn primary" disabled={!ready} onClick={() => onStart(true)}>Reload page and record</button>
        <button className="btn" disabled={!ready} onClick={() => onStart(false)}>Record without reloading</button>
        <button className="btn" disabled={!lightReady} onClick={() => onStart(true, true)}>Light recording</button>
        <button className="btn" onClick={onSample}>Open a sample</button>
      </div>
      <p className="or">Got a recording from someone? <button className="link" onClick={onFile}>Open the file</button></p>
      <Saved onOpen={onOpen} />
      <p className="fine">Reloading lets PulseView prove which action caused a request. Without it, requests are matched by timing.</p>
      <p className="fine">Chrome shows a debugging bar while recording. A light recording has no bar, but shows only the method, address, status and time of each request. Chrome asks you for access to the site first.</p>
      <p className="fine">{saving ? 'Recordings are saved on this computer only, the latest 5,000 requests.' : 'Saving is off, so a recording disappears when you close this panel.'} Passwords and tokens are hidden before anything is stored. You can change this in Settings.</p>
      </div>
      <Example />
    </main>
  );
}

const when = (t) => new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function Saved({ onOpen }) {
  const [list, setList] = useState([]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    listRecordings().then((l) => { if (alive) setList(l); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!list.length) return null;
  const remove = async (id) => { await deleteRecording(id); setList(list.filter((x) => x.id !== id)); };
  return (
    <section id="saved">
      <h2>Saved recordings</h2>
      <ul>
        {(all ? list : list.slice(0, 5)).map((x) => (
          <li key={x.id}>
            <button className="open" onClick={() => onOpen(x.id)}><b>{x.title || x.origin}</b><span className="dim">{when(x.startedAt)}, {plural(x.count, 'request')}{x.failed > 0 && `, ${x.failed} failed`}</span></button>
            <button className="more" aria-label={`Delete ${x.title || x.origin}, ${when(x.startedAt)}`} onClick={() => remove(x.id)}>Delete</button>
          </li>
        ))}
      </ul>
      {!all && list.length > 5 && <button className="more" onClick={() => setAll(true)}>Show {list.length - 5} more</button>}
    </section>
  );
}
