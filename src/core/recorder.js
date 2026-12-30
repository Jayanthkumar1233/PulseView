/** Drives chrome.debugger for one tab and feeds a Session. */
import { pageHook } from './hook.js';
import { appFrames } from './explain.js';
import { readStack } from './session.js';
import { HIDDEN, endpointOf, maskHeaders, maskText, maskUrl, parseBody, parseJson, stringify, unmask } from './api.js';
import { ownHeaders } from './share.js';

const METHODS = new Set(['GET', 'POST', 'PUT']);
const MAX_BODY = 2_000_000;
const BODIES_OFF = 'Not recorded. Recording bodies is turned off in Settings.';
const MAX_RAW = 1000;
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
    this.paused = false;
    this.children = new Map(); // CDP session id -> target, for iframes and workers
    this.rules = []; // { key, url, status, body, delay }: answers to fake or hold back
    this.ruled = new Map(); // CDP request id -> rule, when Chrome held the request before announcing it
    this.raw = new Map(); // request id -> unmasked originals for sending again. Never shown, saved or exported.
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
    this.children.set(sessionId, to);
    const isPage = targetInfo.type === 'iframe';
    try {
      await this.instrument(to, isPage);
      if (this.rules.length) await this.applyRules(to);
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

  'Target.detachedFromTarget'({ sessionId }) { this.children.delete(sessionId); }

  reload() { return this.send('Page.reload'); }

  /** Fakes or delays answers from now on, until the recording stops. */
  async setRules(rules) {
    this.rules = rules;
    await this.applyRules(this.target);
    for (const to of this.children.values()) await this.applyRules(to).catch(() => {}); // the frame may be gone
  }

  applyRules(to) {
    if (!this.rules.length) return this.send('Fetch.disable', {}, to);
    // Only addresses with a rule are held, so nothing else gets slower. * and ? are wildcards here.
    const patterns = [...new Set(this.rules.map((x) => x.url))].map((url) => ({ urlPattern: `${url}*`, requestStage: 'Request' }));
    return this.send('Fetch.enable', { patterns }, to);
  }

  async 'Fetch.requestPaused'({ requestId, networkId, request }, source) {
    const to = source.sessionId ? { ...this.target, sessionId: source.sessionId } : this.target;
    let json = null;
    try { json = JSON.parse(request.postData); } catch { /* not JSON */ }
    const matches = (method) => this.rules.find((x) => x.key === endpointOf(method, request.url, json, '').key);
    const asked = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'access-control-request-method')?.[1];
    const rule = matches(request.method === 'OPTIONS' && asked ? asked : request.method);
    try {
      if (!rule) { await this.send('Fetch.continueRequest', { requestId }, to); return; }
      if (networkId) {
        const r = this.live.get(networkId);
        if (r) this.mark(r, rule); else this.ruled.set(networkId, rule);
      }
      if (rule.delay && request.method !== 'OPTIONS') await new Promise((done) => setTimeout(done, rule.delay));
      if (rule.status === null) { await this.send('Fetch.continueRequest', { requestId }, to); return; }
      const origin = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'origin')?.[1];
      const headers = { 'Content-Type': 'application/json', 'X-PulseView-Mock': '1',
        ...(origin && { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Methods': 'GET, POST, PUT', 'Access-Control-Allow-Headers': Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'access-control-request-headers')?.[1] ?? 'content-type' }) };
      const bytes = new TextEncoder().encode(request.method === 'OPTIONS' ? '' : rule.body);
      let binary = '';
      for (const b of bytes) binary += String.fromCharCode(b);
      await this.send('Fetch.fulfillRequest', {
        requestId, responseCode: request.method === 'OPTIONS' ? 204 : rule.status, body: btoa(binary),
        responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
      }, to);
    } catch { /* the page gave up on the request meanwhile */ }
  }

  mark(r, rule) { r.mocked = rule.status !== null; r.delayed = rule.delay || 0; }

  /**
   * Sends a recorded request again from the page, so it uses the page's own sign-in.
   * Text that still says [hidden] gets its real value back, which exists only in this panel's memory.
   */
  async replay(r, { url, body }) {
    const raw = this.raw.get(r.id);
    if (!this.active) throw new Error('The recording has stopped.');
    if (!raw) throw new Error('This request is too old to send again.');
    let target = raw.url;
    if (url !== r.url) {
      const next = new URL(url), before = new URL(raw.url);
      if (!/^https?:$/.test(next.protocol)) throw new Error('Only http and https addresses can be used.');
      // Never carry this request's sign-in or secrets to another server.
      if (next.origin !== before.origin) throw new Error(`The address must stay on ${before.origin}.`);
      for (const [k, v] of next.searchParams) if ((v === 'hidden' || v === HIDDEN) && before.searchParams.has(k)) next.searchParams.set(k, before.searchParams.get(k));
      target = next.href;
    }
    let data;
    if (r.method !== 'GET') {
      data = raw.body;
      if (body !== null) {
        let edited;
        try { edited = parseJson(body); } catch (e) { throw new Error(`The body is not valid JSON: ${e.message}`, { cause: e }); }
        let original;
        try { original = parseJson(raw.body); } catch { /* it was not JSON */ }
        data = stringify(unmask(edited, original));
        if (data.includes(`"${HIDDEN}"`)) throw new Error('A hidden value could not be put back. Type a value in its place.');
      }
    }
    if (this.options().blocked(target)) throw new Error('This site is excluded in Settings.');
    const id = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
    const at = Date.now();
    this.session.addAction({ id, kind: 'replay', label: `${r.method} ${r.endpoint.path}`, at, last: at, page: '' });
    const credentials = Object.entries(r.resHeaders ?? {}).some(([k, v]) => k.toLowerCase() === 'access-control-allow-credentials' && v === 'true') ? 'include' : 'same-origin';
    let code = `fetch(${JSON.stringify(target)}, ${JSON.stringify({ method: r.method, headers: Object.fromEntries(ownHeaders(raw.headers)), body: data, credentials })}).catch(() => {})`;
    for (const c of [...id].reverse()) code = `(function __pv_${c}() { return ${code}; })()`; // the same trace a click leaves
    this.replaying = id;
    const { exceptionDetails } = await this.send('Runtime.evaluate', { expression: `void ${code}` });
    if (exceptionDetails) throw new Error('The page could not send it.');
    this.on.change();
    return id;
  }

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
    this.raw.clear();
    this.ruled.clear();
    this.on.stop(reason);
  }

  // --- DevTools protocol events, dispatched by name ---

  'Runtime.bindingCalled'({ name, payload }) {
    if (name !== BINDING) return;
    const m = JSON.parse(payload); // from the page, so untrusted: check it
    if (m.t === 'hello') { if (m.top) this.traced = !!m.traced; }
    else if (m.t === 'action' && /^[0-9a-f]{8}$/.test(m.id) && Number.isFinite(m.at) && Number.isFinite(m.last)) {
      if (this.paused || this.options().blocked(`http://${m.host}`)) return;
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
    if (this.paused || timestamp < this.startedAt || this.options().blocked(this.pageUrl)) return;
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
    if (this.paused || this.options().blocked(url)) return;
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
    if (this.paused || !METHODS.has(request.method) || !/^https?:/.test(request.url)) return;
    const { bodies, blocked } = this.options();
    if (blocked(request.url) || blocked(e.documentURL) || blocked(this.pageUrl)) return;
    const type = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'content-type')?.[1] || '';
    const { traceId, frames, repeats } = readStack(e.initiator?.stack);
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
      traceId, frames, repeats,
    });
    this.live.set(e.requestId, r);
    const rule = this.ruled.get(e.requestId);
    if (rule) { this.mark(r, rule); this.ruled.delete(e.requestId); }
    if (traceId && traceId === this.replaying) r.replayed = true;
    if (/^(XHR|Fetch)$/.test(r.type)) {
      this.raw.set(r.id, { url: request.url, headers: request.headers, body: request.postData });
      if (this.raw.size > MAX_RAW) this.raw.delete(this.raw.keys().next().value);
    }
    if (bodies && request.hasPostData && !request.postData) this.loadRequestBody(r, e.requestId, type, source);
    this.on.change();
  }

  /** Chrome leaves large bodies out of the event, so ask for them. */
  async loadRequestBody(r, requestId, type, to) {
    if (/multipart/i.test(type)) { r.reqBodyNote = 'Multipart body, not shown.'; return; }
    try {
      const { postData } = await this.send('Network.getRequestPostData', { requestId }, to);
      if (postData.length <= MAX_BODY && this.raw.has(r.id)) this.raw.get(r.id).body = postData;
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

  // --- WebSockets ---

  'Network.webSocketCreated'({ requestId, url, initiator }) {
    if (this.paused || this.options().blocked(url.replace(/^ws/, 'http')) || this.options().blocked(this.pageUrl)) return;
    const { traceId, frames } = readStack(initiator?.stack);
    this.session.addSocket({ id: requestId, url: maskUrl(url), at: Date.now(), traceId, frames: [], code: appFrames(frames)[0] ?? null });
    this.on.change();
  }

  frame(out, { requestId, response }) {
    if (this.paused || !this.session.sockets.has(requestId)) return;
    const data = response.payloadData ?? '';
    const body = !this.options().bodies ? null : response.opcode !== 1 ? { text: 'Binary message, not shown.' } : parseBody(data.slice(0, 20000));
    this.session.addFrame(requestId, { at: Date.now(), out, size: data.length, body });
    this.on.change();
  }

  'Network.webSocketFrameSent'(e) { this.frame(true, e); }
  'Network.webSocketFrameReceived'(e) { this.frame(false, e); }
  'Network.webSocketFrameError'({ requestId, errorMessage }) { const s = this.session.sockets.get(requestId); if (s) { s.error = maskText(String(errorMessage).slice(0, 200)); this.on.change(); } }
  'Network.webSocketClosed'({ requestId }) { const s = this.session.sockets.get(requestId); if (s) { s.closed = Date.now(); this.on.change(); } }
}
