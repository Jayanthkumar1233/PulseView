/** Drives chrome.debugger for one tab and feeds a Session. */
import { pageHook } from './hook.js';
import { appFrames } from './explain.js';
import { readStack } from './session.js';
import { maskHeaders, maskText, maskUrl, parseBody } from './api.js';

const METHODS = new Set(['GET', 'POST', 'PUT']);
const MAX_BODY = 2_000_000;
const BODIES_OFF = 'Not recorded. Recording bodies is turned off in Settings.';
const BINDING = '__pulseviewSend';

export class Recorder {
  /** on: { change(), stop(reason) }, options(): { bodies, blocked(url) }, read for every request */
  constructor(tabId, session, on, options = () => ({ bodies: true, blocked: () => false })) {
    this.options = options;
    this.target = { tabId };
    this.session = session;
    this.on = on;
    this.live = new Map(); // CDP request id -> request being recorded
    this.seq = 0;
    this.traced = false;
    this.onEvent = (source, method, params) => {
      if (source.tabId !== tabId) return;
      try { this[method]?.(params, source); } catch (e) { console.error('PulseView', method, e); }
    };
    this.onDetach = (source, reason) => { if (source.tabId === tabId) this.finish(reason); };
  }

  /** `to` is the tab, or one of its cross-origin iframes or workers. */
  send(method, params, to = this.target) { return chrome.debugger.sendCommand(to, method, params); }

  async start({ reload }) {
    this.startedAt = Date.now();
    try {
      await chrome.debugger.attach(this.target, '1.3');
    } catch (e) {
      // A previous panel may have closed without letting go.
      if (!/already attached/i.test(e.message)) throw e;
      await chrome.debugger.detach(this.target);
      await chrome.debugger.attach(this.target, '1.3');
    }
    chrome.debugger.onEvent.addListener(this.onEvent);
    chrome.debugger.onDetach.addListener(this.onDetach);
    this.active = true;
    try {
      await this.send('Page.enable');
      const { frame } = (await this.send('Page.getFrameTree')).frameTree;
      this.mainFrame = frame.id;
      this.pageUrl = frame.url;
      this.session.page = { actionId: null, origin: new URL(frame.url).origin, until: 0 };
      await this.instrument(this.target, true);
      if (reload) await this.send('Page.reload');
      else await this.send('Runtime.evaluate', { expression: `(${pageHook})('${BINDING}', true)` });
    } catch (e) {
      await this.stop();
      throw e;
    }
  }

  /** Turns on capture for one target. Workers have no page, so no user actions to trace. */
  async instrument(to, isPage) {
    await this.send('Network.enable', { maxPostDataSize: 200_000, maxTotalBufferSize: 50_000_000, maxResourceBufferSize: 5_000_000 }, to);
    await this.send('Runtime.enable', {}, to);
    await this.send('Debugger.enable', {}, to);
    await this.send('Debugger.setSkipAllPauses', { skip: true }, to);
    await this.send('Debugger.setAsyncCallStackDepth', { maxDepth: 32 }, to);
    if (isPage) {
      await this.send('Page.enable', {}, to);
      await this.send('Runtime.addBinding', { name: BINDING }, to);
      await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${pageHook})('${BINDING}', false)` }, to);
    }
    // Cross-origin iframes and workers live in other targets. They wait until we are ready.
    await this.send('Target.setAutoAttach', {
      autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }, { type: 'worker' }],
    }, to);
  }

  async 'Target.attachedToTarget'({ sessionId, targetInfo, waitingForDebugger }) {
    const to = { ...this.target, sessionId };
    const isPage = targetInfo.type === 'iframe';
    try {
      await this.instrument(to, isPage);
      // Already running before we arrived: observe only, as for the main page.
      if (isPage && !waitingForDebugger) await this.send('Runtime.evaluate', { expression: `(${pageHook})('${BINDING}', true)` }, to);
    } catch (e) {
      const gone = /session with given id not found/i.test(e.message); // the frame closed meanwhile, e.g. on reload
      if (this.active && !gone) console.warn('PulseView: could not record', targetInfo.type, e.message);
    } finally {
      // Whatever happened above, never leave part of the page frozen.
      await this.send('Runtime.runIfWaitingForDebugger', {}, to).catch(() => {});
    }
  }

  reload() { return this.send('Page.reload'); }

  async stop() {
    if (!this.active) return;
    this.finish(null);
    await chrome.debugger.detach(this.target).catch(() => {});
  }

  finish(reason) {
    if (!this.active) return;
    this.active = false;
    chrome.debugger.onEvent.removeListener(this.onEvent);
    chrome.debugger.onDetach.removeListener(this.onDetach);
    for (const r of this.live.values()) {
      this.session.finish(r, { duration: null, error: 'recording stopped before it finished' });
      r.state = 'unknown';
    }
    this.live.clear();
    this.on.stop(reason);
  }

  // --- DevTools protocol events, dispatched by name ---

  'Runtime.bindingCalled'({ name, payload }) {
    if (name !== BINDING) return;
    const m = JSON.parse(payload); // from the page, so untrusted: check it
    if (m.t === 'hello') { if (m.top) this.traced = !!m.traced; }
    else if (m.t === 'action' && /^[0-9a-f]{8}$/.test(m.id) && Number.isFinite(m.at) && Number.isFinite(m.last)) {
      if (this.options().blocked(`http://${m.host}`)) return;
      const text = (v, max = 60) => (typeof v === 'string' ? maskText(v.slice(0, max)) : '');
      const names = (v) => (Array.isArray(v) ? v.slice(0, 12).map((x) => text(x)).filter(Boolean) : []);
      this.session.addAction({
        id: m.id, kind: text(m.kind), label: text(m.label), at: m.at, last: m.last, where: text(m.where, 120), page: text(m.page, 200),
        form: m.form && typeof m.form === 'object' ? { label: text(m.form.label), fields: names(m.form.fields) } : null, invalid: names(m.invalid),
      });
    }
    this.on.change();
  }

  // Fires when the page itself navigates (link, form, script), not for the reload button or address bar.
  'Page.frameRequestedNavigation'({ frameId }) { if (frameId === this.mainFrame) this.pageNavigates = true; }

  'Runtime.exceptionThrown'({ timestamp, exceptionDetails: d }) {
    // Chrome replays errors from before the recording
    if (timestamp < this.startedAt || this.options().blocked(this.pageUrl)) return;
    const { traceId, frames } = readStack(d.stackTrace);
    const place = appFrames(frames)[0] || (d.url ? { url: d.url, line: d.lineNumber + 1 } : null);
    this.session.addError({
      at: timestamp, traceId,
      message: maskText(String(d.exception?.description || d.exception?.value || d.text).split('\n')[0].slice(0, 200)),
      where: place ? `${place.url.split(/[?#]/)[0].split('/').pop() || 'page'}:${place.line}` : '',
    });
    this.on.change();
  }

  'Page.navigatedWithinDocument'({ frameId, url }) {
    if (frameId !== this.mainFrame) return;
    this.pageUrl = url;
    if (this.options().blocked(url)) return;
    const u = new URL(maskUrl(url));
    this.session.addRoute({ at: Date.now(), path: u.pathname + u.search + u.hash });
    this.on.change();
  }

  'Page.loadEventFired'(_e, source) { if (!source.sessionId) this.session.pageLoaded(Date.now()); }

  'Network.requestWillBeSent'(e, source) {
    const previous = this.live.get(e.requestId);
    if (previous && e.redirectResponse) {
      this.addResponse(previous, e.redirectResponse);
      this.close(e.requestId, e.timestamp);
    }
    const { request } = e;
    const mainDocument = e.type === 'Document' && e.frameId === this.mainFrame;
    if (mainDocument) this.pageUrl = request.url;
    if (!METHODS.has(request.method) || !/^https?:/.test(request.url)) return;
    const { bodies, blocked } = this.options();
    if (blocked(request.url) || blocked(e.documentURL) || blocked(this.pageUrl)) return;
    const type = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
    const { traceId, frames } = readStack(e.initiator?.stack);
    const byBrowser = mainDocument && !this.pageNavigates && !e.redirectResponse;
    if (mainDocument) this.pageNavigates = false;
    const r = this.session.addRequest({
      id: `${++this.seq}`,
      method: request.method,
      url: maskUrl(request.url + (request.urlFragment || '')),
      type: e.type,
      mainDocument, byBrowser,
      at: e.wallTime * 1000,
      started: e.timestamp,
      status: null, duration: null,
      reqHeaders: maskHeaders(request.headers),
      reqBody: bodies ? parseBody(request.postData, type) : null,
      reqBodyNote: !bodies && request.hasPostData ? BODIES_OFF : null,
      traceId, frames,
    });
    this.live.set(e.requestId, r);
    if (bodies && request.hasPostData && !request.postData) this.loadRequestBody(r, e.requestId, type, source);
    this.on.change();
  }

  /** Chrome leaves large bodies out of the event, so ask for them. */
  async loadRequestBody(r, requestId, type, to) {
    if (/multipart/i.test(type)) { r.reqBodyNote = 'Multipart body, not shown.'; return; }
    try {
      const { postData } = await this.send('Network.getRequestPostData', { requestId }, to);
      if (postData.length > MAX_BODY) r.reqBodyNote = 'Larger than 2 MB, not recorded.';
      else r.reqBody = parseBody(postData, type);
    } catch {
      r.reqBodyNote = 'Chrome did not provide this body.';
    }
    this.on.change();
  }

  addResponse(r, res) {
    r.status = res.status;
    r.statusText = res.statusText;
    r.mime = res.mimeType;
    r.resHeaders = maskHeaders(res.headers);
    r.cached = r.cached || res.fromDiskCache || res.fromPrefetchCache;
    r.fromServiceWorker = res.fromServiceWorker;
    const t = res.timing;
    if (t && t.receiveHeadersEnd > 0) {
      r.timing = {
        before: Math.max(0, (t.requestTime - r.started) * 1000 + t.sendStart),
        waiting: Math.max(0, t.receiveHeadersEnd - t.sendStart),
        headersAt: t.requestTime + t.receiveHeadersEnd / 1000,
      };
    }
  }

  'Network.requestServedFromCache'({ requestId }) {
    const r = this.live.get(requestId);
    if (r) r.cached = true;
  }

  'Network.responseReceived'({ requestId, response }) {
    const r = this.live.get(requestId);
    if (r) { this.addResponse(r, response); this.on.change(); }
  }

  close(requestId, timestamp, error) {
    const r = this.live.get(requestId);
    if (!r) return null;
    this.live.delete(requestId);
    if (r.timing) r.timing.download = Math.max(0, (timestamp - r.timing.headersAt) * 1000);
    this.session.finish(r, { duration: Math.max(0, (timestamp - r.started) * 1000), error });
    this.on.change();
    return r;
  }

  'Network.loadingFailed'({ requestId, timestamp, errorText, canceled, blockedReason, corsErrorStatus }) {
    this.close(requestId, timestamp, canceled ? 'cancelled'
      : corsErrorStatus ? `blocked by CORS (${corsErrorStatus.corsError})` : blockedReason ? `blocked (${blockedReason})` : errorText);
  }

  async 'Network.loadingFinished'({ requestId, timestamp, encodedDataLength }, source) {
    const r = this.close(requestId, timestamp);
    if (!r) return;
    r.size = encodedDataLength;
    if (!/^(XHR|Fetch)$/.test(r.type)) { r.resBodyNote = 'Response bodies are recorded for fetch and XHR requests only.'; return; }
    if (!this.options().bodies) { r.resBodyNote = BODIES_OFF; return; }
    if (!/json|text|xml|javascript/i.test(r.mime || '')) { r.resBodyNote = `Not shown (${r.mime || 'unknown type'}).`; return; }
    if (encodedDataLength > MAX_BODY) { r.resBodyNote = 'Larger than 2 MB, not recorded.'; return; }
    try {
      const res = await this.send('Network.getResponseBody', { requestId }, source);
      // Chrome encodes types it does not know as text, such as JSON lines. The type was checked above.
      const body = res.base64Encoded ? new TextDecoder().decode(Uint8Array.from(atob(res.body), (c) => c.charCodeAt(0))) : res.body;
      if (body.length > MAX_BODY) r.resBodyNote = 'Larger than 2 MB, not recorded.';
      else this.session.setResponse(r, parseBody(body, r.mime), body.length);
    } catch {
      r.resBodyNote = 'Chrome had already discarded this body.';
    }
    this.on.change();
  }
}
