import { startTransition, useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Recorder } from '../core/recorder.js';
import { setPrivacy } from '../core/api.js';
import { sampleSession } from '../core/demo.js';
import { MAX_FILE, fromFile, toFile } from '../core/file.js';
import { LightRecorder, accessFor } from '../core/light.js';
import { download } from './download.js';
import { deleteRecording, loadRecording, loadShapes, save } from '../core/store.js';
import { isBlocked, words } from '../shared/settings.js';
import { Session } from '../core/session.js';

const originOf = (url) => { try { return new URL(url).origin; } catch { return ''; } };
const NOTHING = { session: null, last: null, origin: '', title: '', kind: '', tabId: null, recorder: null, startedAt: 0, message: '' };
const outcome = (session) => ({ steps: session.story().steps, requests: session.list() });

const BATCH = 150;
/** Writes finished requests to the disk about once a second. */
class Saver {
  constructor(session, { origin, title, startedAt }, failed) { Object.assign(this, { session, origin, title, startedAt, failed, last: '', running: Promise.resolve() }); }

  flush() { this.running = this.running.then(() => this.write()).catch(this.failed); return this.running; }

  async write() {
    const { session } = this;
    const size = `${session.actions.size} ${session.errors.length} ${session.routes.length} ${session.sockets.size} ${[...session.sockets.values()].reduce((a, s) => a + s.sent + s.received, 0)} ${session.nextNumber}`;
    if (this.off || !session.requests.size || (!session.dirty.size && size === this.last)) return;
    this.last = size;
    const requests = [...session.dirty], keys = [...session.dirtyShapes];
    session.dirty.clear(); session.dirtyShapes.clear();
    const all = session.list();
    const recording = {
      id: session.id, origin: this.origin, title: this.title, startedAt: this.startedAt, savedAt: Date.now(),
      count: all.length, failed: all.filter((r) => r.state === 'failed').length, ...session.outline(),
    };
    // In small batches: copying thousands of requests at once would freeze the panel.
    for (let i = 0; i === 0 || i < requests.length; i += BATCH) {
      await save(recording, requests.slice(i, i + BATCH), i ? [] : keys.map((key) => ({ key, shape: session.shapes.get(key) })));
    }
  }
}

/** Owns the recorder. Session data is mutable, so changes are announced by a throttled re-render. */
export function useRecording(settings) {
  const current = useRef(settings);
  const saver = useRef(null);
  useEffect(() => {
    current.current = settings;
    if (saver.current && settings) saver.current.off = !settings.save;
    if (settings) setPrivacy({ hiddenFields: words(settings.hiddenFields), hidePersonal: settings.personal });
  }, [settings]);
  const [, bump] = useReducer((n) => n + 1, 0);
  const [state, setState] = useState(NOTHING);
  const live = useRef(null); // the running recorder
  const port = useRef(null);
  const timer = useRef(null);
  const shown = useRef(NOTHING); // the recording on screen

  const changed = useCallback(() => {
    // A transition can be interrupted, so clicks and scrolling stay quick while new requests are drawn.
    // Drawing a long recording takes longer, so do it less often. New rows still appear within half a second.
    const size = shown.current.session?.requests.size ?? 0;
    timer.current ??= setTimeout(() => { timer.current = null; startTransition(bump); }, size > 2500 ? 400 : size > 800 ? 200 : 80);
  }, []);
  const show = useCallback((next) => { shown.current = { ...NOTHING, ...next }; setState(shown.current); }, []);

  const claim = useCallback(function claim(tabId) {
    if (!port.current) {
      if (tabId === null) return;
      const p = chrome.runtime.connect();
      port.current = p;
      p.onMessage.addListener(({ taken }) => { if (live.current?.target.tabId === taken) live.current.finish('taken'); });
      // Chrome may recycle the service worker; reconnect so it still notices this panel closing.
      p.onDisconnect.addListener(() => { port.current = null; if (live.current) claim(live.current.target.tabId); });
    }
    port.current.postMessage({ tabId });
  }, []);

  /** Chrome asks the user once per site. Must be called straight from a click. */
  const allowed = useCallback(async (tab) => {
    const access = accessFor(tab.url, words(current.current.lightHosts));
    let ok = false;
    try { ok = !!access && await chrome.permissions.request(access); } catch (e) { console.warn('PulseView:', e.message); }
    if (!ok) setState((s) => ({ ...s, message: 'A light recording needs access to this site. Try again and choose Allow, or record in the normal way.' }));
    return ok && access.origins;
  }, []);

  const start = useCallback(async (tab, reload, light = false) => {
    const origins = light && await allowed(tab);
    if (light && !origins) return;
    await live.current?.stop();
    await saver.current?.flush();
    saver.current = null;
    const origin = originOf(tab.url), old = shown.current;
    // Kept in memory, so the same actions can be compared after a change to the code.
    const last = old.origin !== origin ? null : old.session.actions.size ? outcome(old.session) : old.last;
    const session = new Session(), startedAt = Date.now();
    const keep = current.current.save && !tab.incognito;
    if (keep) session.shapes = await loadShapes().catch(() => new Map());
    const Kind = light ? LightRecorder : Recorder;
    const recorder = new Kind(tab.id, session, {
      change: changed,
      stop: (reason) => {
        if (live.current !== recorder) return;
        live.current = null;
        saver.current?.flush();
        chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {});
        if (reason !== 'taken') claim(null);
        const message = {
          canceled_by_user: 'Recording stopped from Chrome’s debugging bar.',
          target_closed: 'The recorded tab was closed.',
          taken: 'Recording of this tab moved to another PulseView panel.',
        }[reason] || '';
        setState((s) => ({ ...s, recorder: null, message }));
      },
    }, () => ({ bodies: current.current.bodies, blocked: (url) => isBlocked(url, current.current) }), origins);
    live.current = recorder;
    if (keep) saver.current = new Saver(session, { origin, title: tab.title || origin, startedAt }, (e) => { saver.current = null; setState((s) => ({ ...s, message: `This recording is no longer being saved: ${e.message}` })); });
    show({ session, last, origin, title: tab.title, kind: 'live', tabId: tab.id, recorder, startedAt });
    claim(tab.id);
    try {
      await recorder.start({ reload });
    } catch (e) {
      if (live.current === recorder) { live.current = null; claim(null); }
      saver.current = null;
      show({
        message: /cannot (access|attach)|chrome:\/\/|gallery|extension/i.test(e.message)
          ? 'Chrome does not let extensions inspect this page. Open a normal website and try again.'
          : `Could not start: ${e.message}`,
      });
    }
  }, [allowed, changed, claim, show]);

  const leaveCurrent = useCallback(async () => { await live.current?.stop(); await saver.current?.flush(); saver.current = null; }, []);
  const stop = useCallback(() => live.current?.stop(), []);
  const pause = useCallback(() => { if (live.current) { live.current.paused = !live.current.paused; bump(); } }, []);
  const close = useCallback(async () => { await leaveCurrent(); show({}); }, [leaveCurrent, show]);

  /** Opens a saved recording to look at. */
  const openSaved = useCallback(async (id) => {
    await leaveCurrent();
    const data = await loadRecording(id);
    if (!data) { show({ message: 'That recording is no longer saved.' }); return; }
    const { origin, title, startedAt } = data.recording;
    show({ session: Session.restore(data), origin, title, startedAt, kind: 'saved' });
  }, [leaveCurrent, show]);

  const openSample = useCallback(async () => {
    await leaveCurrent();
    show({ ...sampleSession(), title: 'Sample shop', kind: 'sample', startedAt: Date.now() });
  }, [leaveCurrent, show]);

  /** Opens a recording that someone saved as a file. It is only shown, not saved. */
  const openFile = useCallback(async (file) => {
    try {
      if (file.size > MAX_FILE) throw new Error('This file is larger than 100 MB.');
      const data = fromFile(await file.text());
      await leaveCurrent();
      const { origin, title, startedAt } = data.recording;
      show({ session: Session.restore(data), origin, title, startedAt, kind: 'file' });
    } catch (e) { setState((s) => ({ ...s, message: e.message })); }
  }, [leaveCurrent, show]);

  const saveFile = useCallback((title) => {
    const { session, origin, startedAt } = shown.current;
    download(`${(title || 'recording').slice(0, 50)}.pulseview.json`, toFile(session, { origin, title, startedAt }));
    const message = 'Saved as a file. Passwords and tokens are hidden in it, but other data is not, so check who you send it to.';
    setState((s) => ({ ...s, message }));
    setTimeout(() => setState((s) => (s.message === message ? { ...s, message: '' } : s)), 10000);
  }, []);

  /** Chooses what to compare with: a saved recording. */
  const compareWith = useCallback(async (id) => {
    const data = await loadRecording(id);
    if (!data) return;
    shown.current.last = { ...outcome(Session.restore(data)), id };
    setState((s) => ({ ...s, last: shown.current.last }));
  }, []);

  const { session } = state;
  /** Removes what is on screen, and its saved copy. */
  const clear = useCallback(async () => {
    session?.clear();
    shown.current.last = null;
    setState((s) => ({ ...s, last: null }));
    if (!session || ['sample', 'file'].includes(shown.current.kind)) return;
    await saver.current?.running; // a save on its way must not bring it back
    await deleteRecording(session.id).catch(() => {});
    if (saver.current) saver.current.last = '';
  }, [session]);

  useEffect(() => {
    const every = setInterval(() => { if (live.current && current.current?.save) saver.current?.flush(); }, 1000);
    const leave = () => { live.current?.stop(); saver.current?.flush(); };
    addEventListener('pagehide', leave);
    return () => { clearInterval(every); removeEventListener('pagehide', leave); clearTimeout(timer.current); leave(); };
  }, []);

  return { ...state, start, stop, pause, close, clear, openSaved, openSample, openFile, saveFile, compareWith };
}
