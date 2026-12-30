import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { TabCard } from '../shared/TabCard.jsx';
import { canInspect, useInspectedTab } from '../shared/useInspectedTab.js';
import { NO_FILTER, filterRequests } from '../core/filter.js';
import { useRecording } from './useRecording.js';
import { PulseChart } from './PulseChart.jsx';
import { Story } from './Story.jsx';
import { Requests } from './Requests.jsx';
import { Dashboard } from './Dashboard.jsx';
import { Detail } from './Detail.jsx';

export function App() {
  const tab = useInspectedTab();
  const rec = useRecording();
  const [recordedTitle, setRecordedTitle] = useState('');
  // Keep naming the recorded tab correctly while the user looks at another one.
  if (tab && tab.id === rec.tabId && tab.title !== recordedTitle) setRecordedTitle(tab.title);

  const { session, recorder } = rec;
  const start = (reload) => rec.start(tab, reload);
  return (
    <>
      <header id="bar">
        <span className={`dot ${recorder ? 'on' : ''}`} />
        <span className="where">{session ? `${recorder ? 'Recording' : 'Stopped'}: ${recordedTitle || 'tab'}` : 'PulseView'}</span>
        {session && (recorder
          ? <button className="btn" onClick={rec.stop}>Stop</button>
          : <button className="btn" disabled={!canInspect(tab)} onClick={() => start(true)}>Record again</button>)}
      </header>
      <Notice rec={rec} tab={tab} onSwitch={() => start(true)} />
      {session ? <Recording key={session.id} session={session} running={!!recorder} onClear={rec.clear} /> : <Start tab={tab} onStart={start} />}
    </>
  );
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

function Start({ tab, onStart }) {
  const ready = canInspect(tab);
  return (
    <main id="start">
      <h1>Use the page. See what each click did to the API.</h1>
      <p>PulseView records GET, POST and PUT requests, links each one to the action that caused it, and shows what changed in the responses.</p>
      <TabCard tab={tab} />
      <div className="choices">
        <button className="btn primary" disabled={!ready} onClick={() => onStart(true)}>Reload page and record</button>
        <button className="btn" disabled={!ready} onClick={() => onStart(false)}>Record without reloading</button>
      </div>
      <p className="fine">Reloading lets PulseView prove which action caused a request. Without it, requests are matched by timing.</p>
      <p className="fine">Chrome shows a debugging bar while recording. The recording stays in this panel, disappears when you close it, and hides values in fields named like passwords and tokens.</p>
    </main>
  );
}

const TABS = [['story', 'Story'], ['requests', 'Requests'], ['dashboard', 'Dashboard']];

function Recording({ session, running, onClear }) {
  const [view, setView] = useState('story');
  const [selected, setSelected] = useState(null);
  const [focusId, setFocusId] = useState(null);
  const [assets, setAssets] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER);
  const [slowMs, setSlowMs] = useState(1000);
  const [groupBy, setGroupBy] = useState('');
  const scroller = useRef(null);
  const listTop = useRef(0);

  const show = (nextView, request = null) => {
    setView(nextView); setSelected(request); setFocusId(null);
    scroller.current.scrollTop = 0;
  };
  const onSelect = (r) => { if (!selected) listTop.current = scroller.current.scrollTop; show(view, r); };
  const back = () => { flushSync(() => setSelected(null)); scroller.current.scrollTop = listTop.current; };
  const clear = () => { onClear(); show(view); };
  const toAction = (action) => { show('story'); setFocusId(action.id); };
  const toFiltered = (change) => { setFilter({ ...NO_FILTER, ...change }); show('requests'); };
  const pick = (mark) => (mark.request ? onSelect(mark.request) : toAction(mark.action));

  const requests = session.list({ assets });
  // On the Requests tab the chart shows exactly what the list shows.
  const filtered = view === 'requests' ? filterRequests(requests, filter, session.actions) : requests;
  const { steps, background } = session.story({ assets });
  return (
    <div id="work">
      <PulseChart requests={filtered} steps={steps} running={running} onPick={pick} />
      <nav id="tabs" role="tablist">
        {TABS.map(([id, name]) => <button key={id} role="tab" aria-selected={view === id} onClick={() => show(id)}>{name}</button>)}
        <button className="clear" disabled={!session.requests.size && !session.actions.size} onClick={clear}>Clear</button>
        <label title="Images, scripts, styles and fonts"><input type="checkbox" checked={assets} onChange={(e) => setAssets(e.target.checked)} />Page assets</label>
      </nav>
      <div id="view" role="tabpanel" ref={scroller}>
        {selected ? <Detail key={selected.id} r={selected} session={session} onBack={back} />
          : view === 'story' ? <Story steps={steps} background={background} dropped={session.dropped} focusId={focusId} onSelect={onSelect} />
            : view === 'requests' ? <Requests session={session} requests={filtered} total={requests.length} filter={filter} setFilter={setFilter} groupBy={groupBy} setGroupBy={setGroupBy} onSelect={onSelect} />
              : <Dashboard session={session} requests={requests} steps={steps} slowMs={slowMs} setSlowMs={setSlowMs}
                onSelect={onSelect} onFilter={toFiltered} onAction={toAction} />}
      </div>
    </div>
  );
}
