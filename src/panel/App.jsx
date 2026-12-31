import { useEffect, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { canInspect, fixedTab, useInspectedTab } from '../shared/useInspectedTab.js';
import { NO_FILTER, filterRequests } from '../core/filter.js';
import { actionTitle, ms, plural } from '../core/explain.js';
import { stringify } from '../core/api.js';
import { earlierRun } from '../core/repeat.js';
import { har } from '../core/share.js';
import { totals } from '../core/stats.js';
import { Logo } from '../shared/Logo.jsx';
import { isBlocked, useSettings } from '../shared/settings.js';
import { Flow } from './Flow.jsx';
import { Icon } from './Icon.jsx';
import { Settings } from './Settings.jsx';
import { Start } from './Start.jsx';
import { useRecording } from './useRecording.js';
import { PulseChart } from './PulseChart.jsx';
import { Timeline } from './Timeline.jsx';
import { ActionDetail } from './ActionDetail.jsx';
import { Requests } from './Requests.jsx';
import { Graphs } from './Graphs.jsx';
import { Speed } from './Speed.jsx';
import { Api } from './Api.jsx';
import { Dashboard } from './Dashboard.jsx';
import { Detail } from './Detail.jsx';
import { Palette, useShortcuts } from './Palette.jsx';
import { download } from './download.js';

const TABS = [['timeline', 'Timeline'], ['requests', 'Requests'], ['speed', 'Speed'], ['graphs', 'Graphs'], ['api', 'API'], ['dashboard', 'Dashboard']];
const KIND = { live: 'Stopped', saved: 'Saved', sample: 'Sample', file: 'File' };

export function App() {
  const tab = useInspectedTab();
  const [settings, save] = useSettings();
  const [inSettings, setInSettings] = useState(false);
  const [palette, setPalette] = useState(false);
  const [view, setView] = useState('timeline');
  const inside = useRef(null); // what the open recording offers to commands
  const rec = useRecording(settings);
  const [recordedTitle, setRecordedTitle] = useState('');
  // Keep naming the recorded tab correctly while the user looks at another one.
  if (rec.kind === 'live' && tab && tab.id === rec.tabId && tab.title !== recordedTitle) setRecordedTitle(tab.title);

  const { session, recorder } = rec;
  const title = rec.kind === 'live' ? recordedTitle : rec.title;
  const excluded = !!tab && !!settings && isBlocked(tab.url, settings);
  const ready = canInspect(tab) && !excluded;
  // A light recording has no actions to show, so it opens on the list.
  const start = (reload, light = false) => { setInSettings(false); if (light) setView('requests'); return rec.start(tab, reload, light); };
  const lightReady = ready && /^https?:/.test(tab.url);
  const picker = useRef(null);
  const pickFile = () => picker.current.click();

  // Following is off unless the user asks for it: it attaches the debugger to each tab they open.
  const follow = !!settings?.follow && !fixedTab() && !!recorder && !recorder.light && ready && tab.id !== rec.tabId;
  const moveTo = useRef(null);
  useEffect(() => { moveTo.current = () => rec.start(tab, false); });
  useEffect(() => {
    if (!follow) return undefined;
    const t = setTimeout(() => moveTo.current(), 500); // not for every tab passed on the way
    return () => clearTimeout(t);
  }, [follow, tab?.id]);

  // The number on the toolbar button. Chrome removes it when the page changes, so set it again as requests arrive.
  const count = session?.requests.size ?? 0;
  const failed = recorder ? session.list().filter((r) => r.state === 'failed').length : 0;
  useEffect(() => {
    if (!recorder) return;
    chrome.action.setBadgeBackgroundColor({ color: '#b3261e' }).catch(() => {});
    chrome.action.setBadgeText({ tabId: rec.tabId, text: failed ? (failed > 999 ? '999+' : String(failed)) : '' }).catch(() => {}); // the tab may be gone
  }, [recorder, rec.tabId, failed, count]);

  const go = (id) => { setInSettings(false); inside.current?.show(id); };
  const commands = [
    ...TABS.map(([id, name], i) => ({ name: `Go to ${name}`, keys: String(i + 1), disabled: !session, run: () => go(id) })),
    { name: 'Filter requests', keys: '/', disabled: !session, run: () => { go('requests'); setTimeout(() => dispatchEvent(new Event('pulseview:filter')), 50); } },
    { name: 'Go back', keys: 'Escape', disabled: !inSettings && !session, run: () => (inSettings ? setInSettings(false) : inside.current?.back()) },
    { name: recorder?.paused ? 'Resume recording' : 'Pause recording', keys: 'p', disabled: !recorder, run: rec.pause },
    { name: 'Stop recording', disabled: !recorder, run: rec.stop },
    { name: 'Reload page and record', disabled: !ready || !!recorder, run: () => start(true) },
    { name: 'Record lightly, without the debugging bar', disabled: !lightReady || !!recorder, run: () => start(true, true) },
    { name: 'Open a recording file', disabled: !!recorder, run: pickFile },
    { name: 'Save this recording as a file', disabled: !count, run: () => rec.saveFile(title) },
    { name: 'Open the sample recording', disabled: !!recorder, run: rec.openSample },
    { name: 'Close this recording', disabled: !session || !!recorder, run: rec.close },
    { name: 'Download all requests as HAR', disabled: !count, run: () => download(`${title || 'pulseview'}.har`, stringify(har(session.list(), title), 1)) },
    { name: 'Settings', keys: ',', run: () => setInSettings(!inSettings) },
    { name: 'Use the dark theme', disabled: settings?.theme === 'dark', run: () => save({ theme: 'dark' }) },
    { name: 'Use the light theme', disabled: settings?.theme === 'light', run: () => save({ theme: 'light' }) },
  ];
  useShortcuts(commands, () => setPalette(true));

  if (!settings) return null;
  const state = recorder ? (recorder.paused ? 'Paused' : recorder.light ? 'Light' : 'Recording') : KIND[rec.kind];
  return (
    <>
      <header id="bar">
        <Logo size={22} />
        <span className="where">{session ? <>{recorder && <Elapsed since={recorder.startedAt} paused={recorder.paused} />}{state}: <b>{title || 'tab'}</b></> : <b>PulseView</b>}</span>
        <button className="icon" aria-label="Commands" title="Commands (Ctrl+K)" onClick={() => setPalette(true)}><Icon kind="commands" /></button>
        <button className="icon" aria-label="Settings" title="Settings" aria-pressed={inSettings} onClick={() => setInSettings(!inSettings)}><Icon kind="settings" /></button>
        {recorder && !recorder.light && !fixedTab() && (
          <button className="icon" aria-label="Pin to this tab" aria-pressed={!settings.follow} onClick={() => save({ follow: !settings.follow })}
            title={settings.follow ? 'Following the tab you are on. Press to stay on this one' : 'Pinned to this tab. Press to follow the tab you are on'}><Icon kind="pin" /></button>
        )}
        {recorder && <button className="icon" aria-label={recorder.paused ? 'Resume' : 'Pause'} title={`${recorder.paused ? 'Resume' : 'Pause'} (P)`} onClick={rec.pause}><Icon kind={recorder.paused ? 'resume' : 'pause'} /></button>}
        {session && (recorder
          ? <button className="btn" onClick={rec.stop}>Stop</button>
          : <><button className="btn" disabled={!ready} onClick={() => start(true, rec.kind === 'live' && session.light && lightReady)}>{rec.kind === 'live' ? 'Record again' : 'Record'}</button><button className="btn" onClick={rec.close}>Close</button></>)}
      </header>
      <Notice rec={rec} tab={tab} moving={follow} onSwitch={() => start(true, session.light && lightReady)} onFull={() => start(true)} />
      <input ref={picker} type="file" accept=".json,application/json" hidden aria-label="Recording file" onChange={(e) => { const [file] = e.target.files; e.target.value = ''; if (file) rec.openFile(file); }} />
      {inSettings && <Settings settings={settings} save={save} onClose={() => setInSettings(false)} />}
      {session ? <Recording key={session.id} ref={inside} rec={rec} view={view} setView={setView} settings={settings} save={save} pageTitle={title} hidden={inSettings} />
        : !inSettings && <Start tab={tab} excluded={excluded} saving={settings.save} onStart={start} onOpen={rec.openSaved} onSample={rec.openSample} lightReady={lightReady} onFile={pickFile} />}
      {palette && <Palette commands={commands} onClose={() => setPalette(false)} />}
    </>
  );
}

function Elapsed({ since, paused }) {
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => { const t = setInterval(tick, 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((Date.now() - (since ?? Date.now())) / 1000));
  return <span className={`live num ${paused ? 'paused' : ''}`} aria-hidden="true"><i />{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>;
}

function Notice({ rec, tab, moving, onSwitch, onFull }) {
  const { message, recorder, session, tabId, kind } = rec;
  let text = message, action = null;
  if (!text && kind === 'sample') text = 'This is made-up data, to show what PulseView does.';
  else if (!text && recorder && tab && tab.id !== tabId) {
    if (moving) text = 'Moving to this tab.';
    else {
      text = 'You are on a different tab.';
      if (canInspect(tab)) action = <button className="btn" onClick={onSwitch}>Reload and record this one</button>;
    }
  } else if (!text && recorder && recorder.paused) {
    text = 'Paused. Requests and actions are not recorded now.';
  } else if (!text && session?.light) {
    text = 'Light recording: no clicks, bodies or headers.';
    if (recorder) action = <button className="btn" onClick={onFull}>Record everything</button>;
  } else if (!text && recorder && !recorder.traced && session.requests.size + session.actions.size > 0) {
    text = 'Actions are matched by timing only until the page reloads.';
    action = <button className="btn" onClick={() => recorder.reload()}>Reload page</button>;
  }
  return <div id="notice" className={!message && (kind === 'sample' || (session?.light && !recorder?.paused && !action)) ? 'plain' : ''} role="status">{text && <><span>{text}</span>{action}</>}</div>;
}

function Vitals({ t, steps, light }) {
  return (
    <dl id="vitals">
      <div><dt>Actions</dt><dd>{light ? '–' : steps.filter((s) => s.action.kind !== 'load').length}</dd></div>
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

function Recording({ ref, rec, view, setView, settings, save, pageTitle, hidden }) {
  const { session, last, origin, recorder } = rec;
  const [stack, setStack] = useState([]); // opened details, innermost last: {request} or {actionId}
  const [focusId, setFocusId] = useState(null);
  const [options, setOptions] = useState({ kind: '', newestFirst: true });
  const [assets, setAssets] = useState(false);
  const [filter, setFilter] = useState(NO_FILTER); // one selection for the list and the graphs
  const { fastMs, slowMs } = settings;
  const [groupBy, setGroupBy] = useState('');
  const [, redraw] = useReducer((n) => n + 1, 0);
  const wide = useWide();
  const scroller = useRef(null);
  const tops = useRef([]); // scroll position of each level below the open one
  const following = useRef(true); // the timeline is scrolled to its end

  const top = stack.at(-1);
  const beside = wide && view === 'requests'; // room to open a request next to the list
  const drawer = beside && stack.length === 1 && top.request;

  const show = (nextView, nextStack = []) => {
    setView(nextView); setStack(nextStack); setFocusId(null);
    scroller.current.scrollTop = 0;
  };
  const open = (item) => {
    if (beside && item.request && (!stack.length || drawer)) { setStack([item]); return; }
    tops.current[stack.length] = scroller.current.scrollTop;
    show(view, [...stack, item]);
  };
  const onSelect = (request) => open({ request });
  const onAction = (action) => open({ actionId: action.id });
  const back = () => {
    if (!stack.length) return;
    if (drawer) { setStack([]); return; }
    flushSync(() => setStack(stack.slice(0, -1)));
    scroller.current.scrollTop = tops.current[stack.length - 1] ?? 0;
  };
  const clear = () => { rec.clear(); setFilter(NO_FILTER); show(view); };
  const toAction = (action) => { show('timeline'); setOptions({ ...options, kind: '' }); setFocusId(action.id); };
  const toFiltered = (change) => { setFilter({ ...NO_FILTER, ...change }); show('requests'); };
  const pick = (mark) => (mark.request ? onSelect(mark.request) : toAction(mark.action));
  useLayoutEffect(() => { ref.current = { show, back }; });

  const rules = recorder?.rules ?? [];
  const setRules = async (next) => { await recorder.setRules(next); redraw(); };

  const requests = session.list({ assets });
  const selecting = view === 'requests' || view === 'graphs';
  // On these tabs the chart shows exactly what the list shows.
  const filtered = selecting ? filterRequests(requests, filter, session.actions) : requests;
  const { steps, background, strayErrors } = session.story({ assets });
  const latest = wide && steps.find((s) => s.requests.length);
  const openStep = top?.actionId && steps.find((s) => s.action.id === top.actionId);

  // Oldest first reads like a log: stay at the end unless the user has scrolled up.
  const log = view === 'timeline' && !stack.length && !options.newestFirst;
  useLayoutEffect(() => { if (log && following.current) scroller.current.scrollTop = scroller.current.scrollHeight; });
  const onScroll = (e) => { const v = e.currentTarget; if (log) following.current = v.scrollHeight - v.scrollTop - v.clientHeight < 40; };

  const detail = top?.request && (
    <Detail key={top.request.id} r={top.request} session={session} recorder={recorder} rules={rules} setRules={setRules} settings={settings}
      onBack={back} onAction={onAction} onReplayed={(id) => toAction({ id })} />
  );
  const views = {
    timeline: () => <Timeline light={session.light} steps={steps} origin={origin} background={background} strayErrors={strayErrors} dropped={session.dropped} focusId={focusId}
      options={options} setOptions={(o) => { following.current = true; setOptions(o); }} onSelect={onSelect} onAction={onAction} />,
    requests: () => <Requests session={session} requests={filtered} all={requests} filter={filter} setFilter={setFilter} groupBy={groupBy} setGroupBy={setGroupBy}
      budgets={settings.budgets} onSelect={onSelect} selected={top?.request} />,
    graphs: () => <Graphs requests={filtered} wider={filter.from === null ? filtered : filterRequests(requests, { ...filter, from: null, to: null }, session.actions)} total={requests.length}
      filter={filter} setFilter={setFilter} onSelect={onSelect} onList={() => show('requests')} />,
    speed: () => <Speed requests={requests} last={last} limits={{ fast: fastMs, slow: slowMs }} setLimits={save} budgets={settings.budgets} title={pageTitle}
      onSelect={onSelect} onRoute={(route) => toFiltered({ route })} />,
    api: () => <Api session={session} requests={requests} budgets={settings.budgets} saveBudgets={(budgets) => save({ budgets })} rules={rules} setRules={setRules} title={pageTitle}
      onSelect={onSelect} onRoute={(route) => toFiltered({ route })} />,
    dashboard: () => <Dashboard session={session} last={last} requests={requests} steps={steps} slowMs={slowMs} setSlowMs={(ms) => save({ slowMs: ms })} budgets={settings.budgets}
      origin={origin} onCompare={rec.compareWith} onSelect={onSelect} onFilter={toFiltered} onAction={toAction} />,
  };
  return (
    <div id="work" hidden={hidden} className={drawer ? 'withdrawer' : ''}>
      <div id="overview">
        <div id="vitalcard">
          <Vitals t={totals(requests)} steps={steps} light={session.light} />
          <PulseChart light={session.light} requests={filtered} steps={steps} running={!!recorder} onPick={pick} />
        </div>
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
          {TABS.map(([id, name]) => <button key={id} role="tab" aria-selected={view === id} onClick={() => show(id)}><Icon kind={id} />{name}</button>)}
          <span className="side">
            <button className="clear" aria-label="Save file" disabled={!session.requests.size} title="Save as a file that a colleague can open in PulseView" onClick={() => rec.saveFile(pageTitle)}><Icon kind="save" /><span>Save file</span></button>
            <button className="clear" disabled={!session.requests.size && !session.actions.size} title="Remove this recording, also from this computer" onClick={clear}><Icon kind="trash" /><span>Clear</span></button>
            <label title="Also show page assets: images, scripts, styles and fonts"><input type="checkbox" checked={assets} onChange={(e) => setAssets(e.target.checked)} /><Icon kind="assets" /><span>Assets</span></label>
          </span>
        </nav>
        {rules.length > 0 && <p id="mocks"><span>{plural(rules.length, 'endpoint')} mocked or delayed by PulseView.</span><button className="more" onClick={() => setRules([])}>Remove</button></p>}
        <div id="columns">
          <div id="view" key={view} data-view={(detail && !drawer) || openStep ? 'detail' : view} role="tabpanel" ref={scroller} onScroll={onScroll}>
            {detail && !drawer ? detail
              : openStep ? <ActionDetail key={top.actionId} step={openStep} earlier={earlierRun(openStep, steps, last)} origin={origin} pageTitle={pageTitle} onBack={back} onSelect={onSelect} />
                : views[view]()}
          </div>
          {drawer && <aside id="drawer" aria-label="Request details">{detail}</aside>}
        </div>
      </div>
    </div>
  );
}
