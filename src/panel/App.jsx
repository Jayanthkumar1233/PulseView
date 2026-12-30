import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { TabCard } from '../shared/TabCard.jsx';
import { canInspect, useInspectedTab } from '../shared/useInspectedTab.js';
import { NO_FILTER, filterRequests } from '../core/filter.js';
import { actionTitle, ms } from '../core/explain.js';
import { earlierRun } from '../core/repeat.js';
import { Flow, FlowKey } from './Flow.jsx';
import { totals } from '../core/stats.js';
import { Logo } from '../shared/Logo.jsx';
import { isBlocked, useSettings } from '../shared/settings.js';
import { Icon } from './Icon.jsx';
import { flowOf } from '../core/flow.js';
import { Advice } from './Insights.jsx';
import { Settings } from './Settings.jsx';
import { useRecording } from './useRecording.js';
import { PulseChart } from './PulseChart.jsx';
import { Timeline } from './Timeline.jsx';
import { ActionDetail } from './ActionDetail.jsx';
import { Requests } from './Requests.jsx';
import { Dashboard } from './Dashboard.jsx';
import { Detail } from './Detail.jsx';

export function App() {
  const tab = useInspectedTab();
  const [settings, save] = useSettings();
  const [inSettings, setInSettings] = useState(false);
  const rec = useRecording(settings);
  const [recordedTitle, setRecordedTitle] = useState('');
  // Keep naming the recorded tab correctly while the user looks at another one.
  if (tab && tab.id === rec.tabId && tab.title !== recordedTitle) setRecordedTitle(tab.title);

  const { session, recorder } = rec;
  if (!settings) return null;
  const excluded = !!tab && isBlocked(tab.url, settings);
  const start = (reload) => rec.start(tab, reload);
  return (
    <>
      <header id="bar">
        <Logo size={22} />
        <span className="where">{session ? <>{recorder && <Elapsed since={recorder.startedAt} />}{recorder ? 'Recording' : 'Stopped'}: <b>{recordedTitle || 'tab'}</b></> : <b>PulseView</b>}</span>
        <button className="icon" aria-label="Settings" title="Settings" aria-pressed={inSettings} onClick={() => setInSettings(!inSettings)}><Icon kind="settings" /></button>
        {session && (recorder
          ? <button className="btn" onClick={rec.stop}>Stop</button>
          : <button className="btn" disabled={!canInspect(tab) || excluded} onClick={() => start(true)}>Record again</button>)}
      </header>
      <Notice rec={rec} tab={tab} onSwitch={() => start(true)} />
      {inSettings && <Settings settings={settings} save={save} onClose={() => setInSettings(false)} />}
      {session ? <Recording key={session.id} session={session} last={rec.last} origin={rec.origin} pageTitle={recordedTitle} running={!!recorder} onClear={rec.clear} hidden={inSettings} />
        : !inSettings && <Start tab={tab} excluded={excluded} onStart={start} />}
    </>
  );
}

function Elapsed({ since }) {
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((Date.now() - (since ?? Date.now())) / 1000));
  return <span className="live num" aria-hidden="true"><i />{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}

function Notice({ rec, tab, onSwitch }) {
  const { message, recorder, session, tabId } = rec;
  let text = message, action = null;
  if (!text && recorder && tab && tab.id !== tabId) {
    text = 'You are on a different tab.';
    if (canInspect(tab)) action = <button className="btn" onClick={onSwitch}>Reload and record this one</button>;
  } else if (!text && recorder && !recorder.traced && session.requests.size + session.actions.size > 0) {
    text = 'Actions are matched by timing only until the page reloads.';
    action = <button className="btn" onClick={() => recorder.reload()}>Reload page</button>;
  }
  return <div id="notice" role="status">{text && <><span>{text}</span>{action}</>}</div>;
}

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

function Start({ tab, excluded, onStart }) {
  const ready = canInspect(tab) && !excluded;
  return (
    <main id="start">
      <h1>One click. Every request behind it, explained.</h1>
      <p>PulseView proves which action caused each GET, POST and PUT request, follows values from one response into the next request, and points out waits your users do not need.</p>
      <Example />
      <TabCard tab={tab} />
      {excluded && <p className="blocked">You excluded this site in Settings, so it is not recorded.</p>}
      <div className="choices">
        <button className="btn primary" disabled={!ready} onClick={() => onStart(true)}>Reload page and record</button>
        <button className="btn" disabled={!ready} onClick={() => onStart(false)}>Record without reloading</button>
      </div>
      <p className="fine">Reloading lets PulseView prove which action caused a request. Without it, requests are matched by timing.</p>
      <p className="fine">Chrome shows a debugging bar while recording. The recording stays in this panel and disappears when you close it. Passwords and tokens are hidden. You can hide more in Settings.</p>
    </main>
  );
}

const TABS = [['timeline', 'Timeline'], ['requests', 'Requests'], ['dashboard', 'Dashboard']];

function Vitals({ requests, steps }) {
  const t = totals(requests);
  return (
    <dl id="vitals">
      <div><dt>Actions</dt><dd>{steps.filter((s) => s.action.kind !== 'load').length}</dd></div>
      <div><dt>Requests</dt><dd>{t.count}</dd></div>
      <div><dt>Average</dt><dd>{t.average === null ? '–' : ms(t.average)}</dd></div>
      <div className={t.failed ? 'fail' : ''}><dt>Failed</dt><dd>{t.failed}</dd></div>
    </dl>
  );
}

/** True while the window has room for two columns. */
function useWide() {
  const query = matchMedia('(min-width: 860px)');
  return useSyncExternalStore((f) => { query.addEventListener('change', f); return () => query.removeEventListener('change', f); }, () => query.matches);
}

function Recording({ session, last, origin, pageTitle, running, onClear, hidden }) {
  const [view, setView] = useState('timeline');
  const [stack, setStack] = useState([]); // opened details, innermost last: {request} or {actionId}
  const [focusId, setFocusId] = useState(null);
  const [options, setOptions] = useState({ kind: '', newestFirst: true });
  const [assets, setAssets] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [slowMs, setSlowMs] = useState(1000);
  const [groupBy, setGroupBy] = useState('');
  const wide = useWide();
  const scroller = useRef(null);
  const tops = useRef([]); // scroll position of each level below the open one
  const following = useRef(true); // the timeline is scrolled to its end

  const show = (nextView, nextStack = []) => {
    setView(nextView); setStack(nextStack); setFocusId(null);
    scroller.current.scrollTop = 0;
  };
  const open = (item) => { tops.current[stack.length] = scroller.current.scrollTop; show(view, [...stack, item]); };
  const onSelect = (request) => open({ request });
  const onAction = (action) => open({ actionId: action.id });
  const back = () => { flushSync(() => setStack(stack.slice(0, -1))); scroller.current.scrollTop = tops.current[stack.length - 1] ?? 0; };
  const clear = () => { onClear(); show(view); };
  const toAction = (action) => { show('timeline'); setOptions({ ...options, kind: '' }); setFocusId(action.id); };
  const toFiltered = (change) => { setFilter({ ...NO_FILTER, ...change }); show('requests'); };
  const pick = (mark) => (mark.request ? onSelect(mark.request) : toAction(mark.action));

  const requests = session.list({ assets });
  // On the Requests tab the chart shows exactly what the list shows.
  const filtered = view === 'requests' ? filterRequests(requests, filter, session.actions) : requests;
  const { steps, background, strayErrors } = session.story({ assets });
  const top = stack.at(-1);
  const latest = wide && steps.find((s) => s.requests.length);
  const openStep = top?.actionId && steps.find((s) => s.action.id === top.actionId);

  // Oldest first reads like a log: stay at the end unless the user has scrolled up.
  const log = view === 'timeline' && !stack.length && !options.newestFirst;
  useLayoutEffect(() => { if (log && following.current) scroller.current.scrollTop = scroller.current.scrollHeight; });
  const onScroll = (e) => { const v = e.currentTarget; if (log) following.current = v.scrollHeight - v.scrollTop - v.clientHeight < 40; };
  return (
    <div id="work" hidden={hidden}>
      <div id="overview">
        <Vitals requests={requests} steps={steps} />
        <PulseChart requests={filtered} steps={steps} running={running} onPick={pick} />
        {latest && (
          <section id="latest">
            <h2>Latest action</h2>
            <Flow key={latest.action.id} step={latest} title={actionTitle(latest.action)} limit={8} onSelect={onSelect} />
            <button className="more" onClick={() => onAction(latest.action)}>Explain</button>
          </section>
        )}
      </div>
      <div id="main">
      <nav id="tabs" role="tablist">
        {TABS.map(([id, name]) => <button key={id} role="tab" aria-selected={view === id} onClick={() => show(id)}>{name}</button>)}
        <button className="clear" disabled={!session.requests.size && !session.actions.size} onClick={clear}>Clear</button>
        <label title="Images, scripts, styles and fonts"><input type="checkbox" checked={assets} onChange={(e) => setAssets(e.target.checked)} />Page assets</label>
      </nav>
      <div id="view" role="tabpanel" ref={scroller} onScroll={onScroll}>
        {top?.request ? <Detail key={top.request.id} r={top.request} session={session} onBack={back} onAction={onAction} />
          : openStep ? <ActionDetail key={top.actionId} step={openStep} earlier={earlierRun(openStep, steps, last)} origin={origin} pageTitle={pageTitle} onBack={back} onSelect={onSelect} />
          : view === 'timeline' ? <Timeline steps={steps} origin={origin} background={background} strayErrors={strayErrors} dropped={session.dropped} focusId={focusId}
            options={options} setOptions={(o) => { following.current = true; setOptions(o); }} onSelect={onSelect} onAction={onAction} />
            : view === 'requests' ? <Requests session={session} requests={filtered} total={requests.length} filter={filter} setFilter={setFilter} groupBy={groupBy} setGroupBy={setGroupBy} onSelect={onSelect} />
              : <Dashboard session={session} last={last} requests={requests} steps={steps} slowMs={slowMs} setSlowMs={setSlowMs}
                onSelect={onSelect} onFilter={toFiltered} onAction={toAction} />}
      </div>
      </div>
    </div>
  );
}
