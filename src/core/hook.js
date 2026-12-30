/**
 * Runs inside the inspected page (serialised with toString, so it must be
 * self-contained). It does two things:
 *
 * 1. Reports user actions. Field values are never read.
 * 2. Tags the call stack. Each listener for a user event is invoked through
 *    eight nested functions whose names spell the action id in hex
 *    (__pv_3 > __pv_a > ...). Chrome carries those names through await, timers
 *    and XHR callbacks, so the stack of a later request names its action.
 *    Spelling the id with fixed functions avoids eval, so CSP is no obstacle.
 *
 * `late` means the page was already running: only observe, because wrapping
 * now could register a listener twice.
 */
export function pageHook(bindingName, late) {
  const KEY = Symbol.for('pulseview.hook');
  const send = window[bindingName];
  if (typeof send !== 'function') return;
  delete window[bindingName];
  const hello = (traced) => send(JSON.stringify({ t: 'hello', traced, top: window === window.top }));
  if (window[KEY]) { window[KEY].send = send; hello(window[KEY].traced); return; }
  const state = { send, traced: !late };
  Object.defineProperty(window, KEY, { value: state });

  const proto = EventTarget.prototype;
  const add = proto.addEventListener;
  const remove = proto.removeEventListener;
  const eventIds = new WeakMap();
  const adopted = new WeakSet();
  let cur = null;

  const isText = (el) => !!el && (el.isContentEditable || el.tagName === 'TEXTAREA' ||
    (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color)$/.test(el.type)));

  function label(el, kind) {
    if (!el || el.nodeType !== 1) return '';
    if (kind === 'click' || kind === 'press') {
      el = el.closest('button,a,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],label,summary,input,select,textarea') || el;
    }
    const field = /^(INPUT|SELECT|TEXTAREA|FORM)$/.test(el.tagName) || el.isContentEditable;
    const button = el.tagName === 'INPUT' && /^(button|submit|reset)$/.test(el.type);
    const text = el.getAttribute('aria-label') ||
      (button && el.value) ||
      (field && ((el.labels && el.labels[0] && el.labels[0].textContent) || el.getAttribute('placeholder') || el.getAttribute('name'))) ||
      (!field && (el.textContent || '').slice(0, 300)) ||
      el.getAttribute('title') || el.getAttribute('id') || el.tagName.toLowerCase();
    const clean = String(text).replace(/\s+/g, ' ').trim();
    return clean.length > 48 ? clean.slice(0, 47) + '…' : clean || el.tagName.toLowerCase();
  }

  /** A short CSS-like path, up to the nearest id. */
  function whereIs(el) {
    if (!el || el.nodeType !== 1) return '';
    el = el.closest('button,a,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],label,summary,input,select,textarea,form') || el;
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 3; n = n.parentElement) {
      const id = n.getAttribute('id'), name = n.getAttribute('name'), cls = (n.getAttribute('class') || '').trim().split(/\s+/)[0];
      parts.unshift(n.tagName.toLowerCase() + (id ? '#' + id : name ? '[name=' + name + ']' : cls ? '.' + cls : ''));
      if (id) break;
    }
    return parts.join(' > ').slice(0, 120);
  }

  /** The form's name and the names of its visible fields. Never their values. */
  function describeForm(form) {
    const fields = [];
    for (const f of Array.from(form.elements)) {
      if (fields.length < 12 && /^(INPUT|SELECT|TEXTAREA)$/.test(f.tagName) && !/^(hidden|submit|button|reset|image)$/.test(f.type)) {
        const l = label(f, 'change');
        if (!fields.includes(l)) fields.push(l);
      }
    }
    return { label: label(form, 'submit'), fields };
  }

  function report(force) {
    const now = performance.now();
    if (!force && now - cur.sent < 150) return;
    cur.sent = now;
    try {
      state.send(JSON.stringify({ t: 'action', id: cur.id, kind: cur.kind, label: cur.label, at: cur.wall, last: Date.now(),
        where: cur.where, page: location.pathname.slice(0, 200), host: location.hostname, form: cur.form, invalid: cur.invalid }));
    } catch { /* recording stopped */ }
  }
  function begin(kind, el, text) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0];
    cur = {
      id: n.toString(16).padStart(8, '0'), kind, el, sent: 0, wall: Date.now(), seen: performance.now(),
      label: text === undefined ? label(el, kind) : text, where: whereIs(el),
    };
    report(true);
    return cur.id;
  }
  function again() { cur.seen = performance.now(); report(false); return cur.id; }
  function typing(el) {
    const gap = cur ? performance.now() - cur.seen : Infinity;
    if (cur && cur.el === el && ((cur.kind === 'type' && gap < 1500) || (cur.kind === 'paste' && gap < 300))) return again();
    return begin('type', el);
  }

  function resolve(e) {
    const el = e.composedPath()[0];
    const gap = cur ? performance.now() - cur.seen : Infinity;
    const recent = (ms) => gap < ms;
    switch (e.type) {
      case 'pointerdown': return begin('press', el);
      case 'mousedown': case 'touchstart': return cur && cur.kind === 'press' && recent(1000) ? again() : begin('press', el);
      case 'pointerup': case 'mouseup': case 'touchend': return cur && cur.kind === 'press' ? again() : null;
      case 'click':
        if (cur && cur.kind === 'press') {
          cur.kind = 'click'; cur.seen = performance.now(); cur.label = label(el, 'click'); cur.where = whereIs(el); report(true);
          return cur.id;
        }
        return recent(100) ? again() : begin('click', el);
      case 'dblclick': return recent(500) ? again() : null;
      case 'keydown': {
        const k = e.key;
        if (!k || /^(Tab|Shift|Control|Alt|Meta|CapsLock|Dead)$/.test(k)) return null;
        const combo = e.ctrlKey || e.metaKey;
        if (isText(el) && !combo && (k.length === 1 || /^(Backspace|Delete|Process|Unidentified)$/.test(k))) return typing(el);
        if (e.repeat && cur && cur.kind === 'key') return again();
        return begin('key', el, (combo ? 'Ctrl+' : '') + (k === ' ' ? 'Space' : k));
      }
      case 'keypress': case 'keyup': return cur && /^(type|key)$/.test(cur.kind) && recent(1500) ? again() : null;
      case 'input': return isText(el) ? typing(el) : recent(500) ? again() : begin('change', el);
      case 'change': return recent(500) ? again() : begin('change', el);
      case 'submit':
        if (!recent(500)) begin('submit', el);
        cur.form = describeForm(el); cur.seen = performance.now(); report(true);
        return cur.id;
      case 'invalid': // the browser refused to submit
        if (!cur || !recent(500)) return null;
        cur.invalid = (cur.invalid || []).concat(label(el, 'change')).slice(0, 12); report(true);
        return cur.id;
      case 'paste': return begin('paste', el);
      case 'drop': return begin('drop', el);
      case 'wheel': return cur && cur.kind === 'scroll' && recent(1000) ? again() : begin('scroll', el, '');
      case 'scroll': return cur && cur.kind === 'scroll' && recent(1500) ? again() : null;
      case 'popstate': return recent(1000) ? again() : begin('history', null, '');
    }
    return null;
  }

  const TYPES = ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click', 'dblclick',
    'keydown', 'keypress', 'keyup', 'input', 'change', 'submit', 'invalid', 'paste', 'drop', 'wheel', 'scroll', 'popstate'];
  const tracked = new Set(TYPES);
  for (const type of TYPES) {
    add.call(window, type, (e) => {
      if (!e.isTrusted) return;
      try { const id = resolve(e); if (id) { eventIds.set(e, id); if (!late) adoptInline(e); } } catch { /* never break the page */ }
    }, { capture: true, passive: true });
  }
  hello(!late);
  if (late) return;

  const next = (id, i, fn, self, args) => (i < 8 ? D[id[i]](id, i + 1, fn, self, args) : Reflect.apply(fn, self, args));
  const D = {
    0: function __pv_0(a, b, c, d, e) { return next(a, b, c, d, e); },
    1: function __pv_1(a, b, c, d, e) { return next(a, b, c, d, e); },
    2: function __pv_2(a, b, c, d, e) { return next(a, b, c, d, e); },
    3: function __pv_3(a, b, c, d, e) { return next(a, b, c, d, e); },
    4: function __pv_4(a, b, c, d, e) { return next(a, b, c, d, e); },
    5: function __pv_5(a, b, c, d, e) { return next(a, b, c, d, e); },
    6: function __pv_6(a, b, c, d, e) { return next(a, b, c, d, e); },
    7: function __pv_7(a, b, c, d, e) { return next(a, b, c, d, e); },
    8: function __pv_8(a, b, c, d, e) { return next(a, b, c, d, e); },
    9: function __pv_9(a, b, c, d, e) { return next(a, b, c, d, e); },
    a: function __pv_a(a, b, c, d, e) { return next(a, b, c, d, e); },
    b: function __pv_b(a, b, c, d, e) { return next(a, b, c, d, e); },
    c: function __pv_c(a, b, c, d, e) { return next(a, b, c, d, e); },
    d: function __pv_d(a, b, c, d, e) { return next(a, b, c, d, e); },
    e: function __pv_e(a, b, c, d, e) { return next(a, b, c, d, e); },
    f: function __pv_f(a, b, c, d, e) { return next(a, b, c, d, e); },
  };

  // One stable wrapper per listener keeps the browser's own de-duplication working.
  const wrappers = new WeakMap();
  function wrap(listener) {
    let w = wrappers.get(listener);
    if (!w) {
      w = function (event) {
        const isFn = typeof listener === 'function';
        const fn = isFn ? listener : listener.handleEvent;
        if (typeof fn !== 'function') return undefined;
        const self = isFn ? this : listener;
        const id = eventIds.get(event);
        return id ? next(id, 0, fn, self, [event]) : Reflect.apply(fn, self, [event]);
      };
      wrappers.set(listener, w);
    }
    return w;
  }
  const wrappable = (type, l) => tracked.has(type) && l !== null && (typeof l === 'function' || typeof l === 'object');

  proto.addEventListener = function addEventListener(type, listener, options) {
    return add.call(this, type, wrappable(type, listener) ? wrap(listener) : listener, options);
  };
  proto.removeEventListener = function removeEventListener(type, listener, options) {
    if (wrappable(type, listener) && wrappers.has(listener)) remove.call(this, type, wrappers.get(listener), options);
    return remove.call(this, type, listener, options);
  };

  // Chrome's stacks stop at queueMicrotask and MessageChannel, which React and others use to
  // schedule work. console.createTask carries the stack across them.
  const createTask = typeof console.createTask === 'function' ? console.createTask.bind(console) : null;
  if (createTask) {
    // The task whose stack explains the code running now, if it was started by one.
    let carrier = null;
    const runIn = (task, fn) => task.run(() => {
      const outer = carrier;
      carrier = task;
      try { return fn(); } finally { carrier = outer; }
    });
    // React's development build runs components inside tasks of its own. A stack shows only the
    // innermost task, so put ours back inside theirs, or the link to the action would be lost.
    console.createTask = function (name) {
      const theirs = createTask(name);
      return { run: (fn) => { const ours = carrier || createTask('pulseview'); return theirs.run(() => runIn(ours, fn)); } };
    };

    const nativeQueue = window.queueMicrotask;
    window.queueMicrotask = function queueMicrotask(fn) {
      if (typeof fn !== 'function') return nativeQueue.call(window, fn);
      const task = createTask('queueMicrotask');
      return nativeQueue.call(window, () => { runIn(task, fn); });
    };

    const NativeChannel = window.MessageChannel;
    const portProto = MessagePort.prototype;
    const nativePost = portProto.postMessage;
    const peers = new WeakMap(); // port -> the port that receives its messages
    const inbox = new WeakMap(); // port -> tasks of messages on their way, oldest first
    const delivered = new WeakMap(); // message event -> its task
    window.MessageChannel = new Proxy(NativeChannel, {
      construct(target, args, newTarget) {
        const ch = Reflect.construct(target, args, newTarget);
        peers.set(ch.port1, ch.port2); peers.set(ch.port2, ch.port1);
        for (const port of [ch.port1, ch.port2]) {
          inbox.set(port, []);
          // Registered first, so it sees each message before the page does. It does not start the port.
          add.call(port, 'message', (e) => { const task = inbox.get(port).shift(); if (task) delivered.set(e, task); });
        }
        return ch;
      },
    });
    portProto.postMessage = function postMessage(...args) {
      const box = inbox.get(peers.get(this));
      const task = box && box.length < 1000 ? createTask('postMessage') : null;
      const result = nativePost.apply(this, args); // may throw, and then nothing is on its way
      if (box) box.push(task);
      return result;
    };
    const onmessage = Object.getOwnPropertyDescriptor(portProto, 'onmessage');
    const handlers = new WeakMap();
    if (onmessage && onmessage.set) {
      Object.defineProperty(portProto, 'onmessage', {
        ...onmessage,
        get() { const v = onmessage.get.call(this); return (v && handlers.get(v)) || v; },
        set(fn) {
          if (typeof fn !== 'function') { onmessage.set.call(this, fn); return; }
          const w = function (e) {
            const task = delivered.get(e);
            return task ? runIn(task, () => fn.call(this, e)) : fn.call(this, e);
          };
          handlers.set(w, fn);
          onmessage.set.call(this, w);
        },
      });
    }
  }

  /** Turns onclick="..." on the event's path into a traced handler, just before it runs. */
  function adoptInline(e) {
    const prop = 'on' + e.type;
    for (const n of e.composedPath()) {
      if (n.nodeType !== 1 || !(n instanceof HTMLElement) || !n.hasAttribute(prop)) continue;
      const fn = n[prop];
      if (typeof fn === 'function' && !adopted.has(fn)) { adopted.add(fn); n[prop] = fn; }
    }
  }

  // element.onclick = fn
  const originals = new WeakMap();
  for (const target of [HTMLElement.prototype, Document.prototype, window]) {
    for (const type of TYPES) {
      const desc = Object.getOwnPropertyDescriptor(target, 'on' + type);
      if (!desc || !desc.set || !desc.configurable) continue;
      Object.defineProperty(target, 'on' + type, {
        ...desc,
        get() { const v = desc.get.call(this); return (v && originals.get(v)) || v; },
        set(fn) {
          if (typeof fn !== 'function') { desc.set.call(this, fn); return; }
          const w = wrap(fn);
          originals.set(w, fn);
          desc.set.call(this, w);
        },
      });
    }
  }
}
