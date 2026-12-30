import { useEffect, useState } from 'react';

/** Chrome blocks extensions from its own pages, other extensions and the Web Store. */
export function canInspect(tab) {
  const url = tab?.url || '';
  return /^(https?|file):/.test(url) && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/.test(url);
}

/** The tab this panel can never leave: the one DevTools belongs to, or one named in the address (used by the tests). */
export const fixedTab = () => globalThis.chrome?.devtools?.inspectedWindow?.tabId ?? (Number(new URLSearchParams(location.search).get('tab')) || null);

/**
 * The tab PulseView is looking at, kept up to date.
 * - In DevTools: always the tab DevTools is attached to, whichever tab is in front.
 * - In the side panel and popup: the active tab of the same window.
 * `undefined` while loading, `null` if there is none.
 */
export function useInspectedTab() {
  const [tab, setTab] = useState(undefined);
  useEffect(() => {
    let alive = true, windowId, current;
    const fixed = fixedTab();
    const refresh = async () => {
      let next = null;
      try {
        next = fixed ? await chrome.tabs.get(fixed) : (await chrome.tabs.query({ active: true, windowId }))[0] ?? null;
      } catch { /* the tab has closed */ }
      if (alive) { current = next; setTab(next); }
    };
    const activated = (e) => { if (!fixed && e.windowId === windowId) refresh(); };
    const updated = (id, change) => { if (id === current?.id && (change.title || change.url || change.favIconUrl)) refresh(); };
    const replaced = (_added, removed) => { if (removed === current?.id) refresh(); };
    (async () => {
      windowId = (await chrome.windows.getCurrent()).id;
      if (!alive) return;
      chrome.tabs.onActivated.addListener(activated);
      chrome.tabs.onUpdated.addListener(updated);
      chrome.tabs.onReplaced.addListener(replaced);
      refresh();
    })();
    return () => {
      alive = false;
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onReplaced.removeListener(replaced);
    };
  }, []);
  return tab;
}
