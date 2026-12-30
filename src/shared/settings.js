import { useEffect, useState } from 'react';

/** Kept in chrome.storage.local: on this computer only. Recordings are never stored. */
export const DEFAULTS = {
  theme: 'auto', // auto, light, dark
  bodies: true, // record request and response bodies
  personal: false, // also hide email addresses and card numbers
  hiddenFields: '', // extra field names to hide
  blockedSites: '', // sites never to record
};

export const words = (text) => String(text).split(/[\s,;]+/).map((w) => w.trim().toLowerCase()).filter(Boolean);

/** True when the address is on, or under, a site the user excluded. */
export function isBlocked(url, settings) {
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  return words(settings.blockedSites).some((entry) => {
    const site = entry.replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').replace(/[/:].*$/, '');
    return !!site && (host === site || host.endsWith(`.${site}`));
  });
}

/** Undefined until loaded, then live: a change in one PulseView window reaches the others. */
export function useSettings() {
  const [settings, setSettings] = useState(undefined);
  useEffect(() => {
    const apply = (s) => { document.documentElement.style.colorScheme = s.theme === 'auto' ? '' : s.theme; setSettings(s); };
    const load = () => chrome.storage.local.get(DEFAULTS).then(apply);
    load();
    chrome.storage.local.onChanged.addListener(load);
    return () => chrome.storage.local.onChanged.removeListener(load);
  }, []);
  return [settings, (change) => chrome.storage.local.set(change)];
}
