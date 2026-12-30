import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Recorder } from '../core/recorder.js';
import { setPrivacy } from '../core/api.js';
import { isBlocked, words } from '../shared/settings.js';
import { Session } from '../core/session.js';

/** Owns the recorder. Session data is mutable, so changes are announced by a throttled re-render. */
export function useRecording(settings) {
  const current = useRef(settings);
  useEffect(() => {
    current.current = settings;
    if (settings) setPrivacy({ hiddenFields: words(settings.hiddenFields), hidePersonal: settings.personal });
  }, [settings]);
  const [, bump] = useReducer((n) => n + 1, 0);
  const [state, setState] = useState({ session: null, tabId: null, recorder: null, message: '' });
  const live = useRef(null); // the running recorder
  const port = useRef(null);
  const timer = useRef(null);

  const changed = useCallback(() => {
    timer.current ??= setTimeout(() => { timer.current = null; bump(); }, 80);
  }, []);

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

  const start = useCallback(async (tab, reload) => {
    await live.current?.stop();
    const session = new Session();
    const recorder = new Recorder(tab.id, session, {
      change: changed,
      stop: (reason) => {
        if (live.current !== recorder) return;
        live.current = null;
        if (reason !== 'taken') claim(null);
        const message = {
          canceled_by_user: 'Recording stopped from Chrome’s debugging bar.',
          target_closed: 'The recorded tab was closed.',
          taken: 'Recording of this tab moved to another PulseView panel.',
        }[reason] || '';
        setState((s) => ({ ...s, recorder: null, message }));
      },
    }, () => ({ bodies: current.current.bodies, blocked: (url) => isBlocked(url, current.current) }));
    live.current = recorder;
    setState({ session, tabId: tab.id, recorder, message: '' });
    claim(tab.id);
    try {
      await recorder.start({ reload });
    } catch (e) {
      if (live.current === recorder) { live.current = null; claim(null); }
      setState({
        session: null, tabId: null, recorder: null,
        message: /cannot (access|attach)|chrome:\/\/|gallery|extension/i.test(e.message)
          ? 'Chrome does not let extensions inspect this page. Open a normal website and try again.'
          : `Could not start: ${e.message}`,
      });
    }
  }, [changed, claim]);

  const stop = useCallback(() => live.current?.stop(), []);

  const { session } = state;
  const clear = useCallback(() => { session?.clear(); bump(); }, [session]);

  useEffect(() => {
    const leave = () => { live.current?.stop(); };
    addEventListener('pagehide', leave);
    return () => { removeEventListener('pagehide', leave); clearTimeout(timer.current); leave(); };
  }, []);

  return { ...state, start, stop, clear };
}
