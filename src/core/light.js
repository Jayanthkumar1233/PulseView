/**
 * Records with chrome.webRequest in place of the debugger, so Chrome shows no debugging bar.
 * It sees the method, address, status and time of a request, but no bodies, headers, call stacks or clicks.
 * The rest of the panel uses it like a Recorder.
 */
import { maskUrl } from './api.js';
import { METHODS } from './filter.js';

export const NOT_SEEN = 'Not seen by a light recording. Record in the normal way to get it.';
const TYPES = { main_frame: 'Document', sub_frame: 'Document', xmlhttprequest: 'XHR', script: 'Script', stylesheet: 'Stylesheet', image: 'Image', font: 'Font', media: 'Media', ping: 'Ping' };

/** What Chrome has to allow for a page and the other hosts its API is on. Null if the page is not a website. */
export function accessFor(url, hosts = []) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  // Only plain host names, so that a typing mistake can never ask for every website.
  const others = hosts.map((h) => h.replace(/^[a-z]+:\/\//, '').replace(/[/:].*$/, '')).filter((h) => /^[a-z\d-]+(\.[a-z\d-]+)*$/.test(h));
  return { origins: [...new Set([u.hostname, ...others])].map((h) => `*://${h}/*`) };
}

export class LightRecorder {
  constructor(tabId, session, on, options, origins) {
    Object.assign(this, { session, on, options, origins, target: { tabId }, light: true, traced: false, paused: false, rules: [] });
    session.light = true;
    this.live = new Map(); // Chrome's request id -> request being recorded
    this.seq = 0;
    const events = chrome.webRequest;
    this.listeners = [
      [events.onBeforeRequest, (e) => this.began(e)],
      [events.onHeadersReceived, (e) => this.headers(e), ['responseHeaders']],
      [events.onBeforeRedirect, (e) => this.ended(e)],
      [events.onCompleted, (e) => this.ended(e)],
      [events.onErrorOccurred, (e) => this.ended(e, e.error)],
    ];
    this.onTab = (id, change) => { if (id === tabId && change.status === 'complete') { this.session.pageLoaded(Date.now()); this.on.change(); } };
    this.onClosed = (id) => { if (id === tabId) this.finish('target_closed'); };
  }

  async start({ reload }) {
    this.startedAt = Date.now();
    const tab = await chrome.tabs.get(this.target.tabId);
    this.pageUrl = tab.url;
    this.session.page = { actionId: null, origin: new URL(tab.url).origin, until: 0 };
    const filter = { urls: this.origins, tabId: this.target.tabId };
    for (const [event, listener, extra] of this.listeners) event.addListener(listener, filter, ...(extra ? [extra] : []));
    chrome.tabs.onUpdated.addListener(this.onTab);
    chrome.tabs.onRemoved.addListener(this.onClosed);
    this.active = true;
    if (reload) await this.reload();
  }

  reload() { return chrome.tabs.reload(this.target.tabId); }

  began({ requestId, url, method, type, timeStamp }) {
    const mainDocument = type === 'main_frame';
    if (mainDocument) this.pageUrl = url;
    if (this.paused || !METHODS.includes(method) || !/^https?:/.test(url)) return;
    const { blocked } = this.options();
    if (blocked(url) || blocked(this.pageUrl)) return;
    this.live.set(requestId, this.session.addRequest({
      id: `${++this.seq}`, method, url: maskUrl(url), type: TYPES[type] ?? 'Other', mainDocument, byBrowser: mainDocument,
      at: timeStamp, started: 0, status: null, duration: null, reqBody: null, reqBodyNote: method === 'GET' ? null : NOT_SEEN, resBodyNote: NOT_SEEN,
      traceId: null, frames: [],
    }));
    this.on.change();
  }

  /** Only the content type is read. It tells a stream, which stays open on purpose, from a slow answer. */
  headers({ requestId, statusCode, responseHeaders = [] }) {
    const r = this.live.get(requestId);
    if (!r) return;
    r.status = statusCode;
    r.mime = responseHeaders.find((h) => h.name.toLowerCase() === 'content-type')?.value?.split(';')[0].trim() ?? '';
    if (r.type === 'XHR' && r.mime === 'text/event-stream') r.type = 'EventSource';
    this.on.change();
  }

  ended({ requestId, timeStamp, statusCode, fromCache }, error) {
    const r = this.live.get(requestId);
    if (!r) return;
    this.live.delete(requestId);
    if (statusCode) r.status = statusCode;
    r.cached = !!fromCache;
    this.session.finish(r, { duration: Math.max(0, timeStamp - r.at), error: error === 'net::ERR_ABORTED' ? 'cancelled' : error });
    this.on.change();
  }

  async stop() { this.finish(null); }

  finish(reason) {
    if (!this.active) return;
    this.active = false;
    for (const [event, listener] of this.listeners) event.removeListener(listener);
    chrome.tabs.onUpdated.removeListener(this.onTab);
    chrome.tabs.onRemoved.removeListener(this.onClosed);
    for (const r of this.live.values()) {
      this.session.finish(r, { duration: null, error: 'recording stopped before it finished' });
      r.state = 'unknown';
    }
    this.live.clear();
    this.on.stop(reason);
  }
}
