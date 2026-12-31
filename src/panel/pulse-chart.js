import { ms } from '../core/explain.js';
import { METHODS } from '../core/filter.js';

const MIN = 10, MAX = 10000; // durations share one log scale everywhere, so charts compare
export const scale = (d) => Math.min(1, Math.max(0, Math.log(Math.max(d, MIN) / MIN) / Math.log(MAX / MIN)));
export const TICKS = [10, 100, 1000, 10000];
export const tickText = (t) => (t < 1000 ? `${t} ms` : `${t / 1000} s`);

const WINDOW = 60000;
const FRAME = 66; // the chart moves about 8 pixels a second, so 15 frames a second look smooth
const COLORS = ['--axis', '--grid', '--ink', '--ink-2', '--surface', '--critical', '--get', '--post', '--put', '--patch', '--delete'];
const PAD = { left: 50, right: 14, top: 10, bottom: 24 };

/**
 * The pulse: the last 60 seconds. Every request is a stem as tall as it was
 * slow, every action a numbered tick, matching the numbers in the story.
 */
export class Pulse {
  constructor(canvas, tip, onPick) {
    this.canvas = canvas;
    this.tip = tip;
    this.marks = [];
    this.data = { requests: [], actions: [] };
    this.running = false;
    this.end = Date.now();
    const hit = (e) => {
      let best = null, dist = 14;
      for (const m of this.marks) {
        const d = Math.hypot(m.x - e.offsetX, m.y - e.offsetY);
        if (d < dist) { best = m; dist = d; }
      }
      return best;
    };
    canvas.addEventListener('pointermove', (e) => {
      const m = hit(e);
      canvas.style.cursor = m ? 'pointer' : '';
      tip.hidden = !m;
      if (!m) return;
      tip.textContent = m.text();
      const w = tip.offsetWidth;
      tip.style.left = `${Math.max(4, Math.min(canvas.clientWidth - w - 4, m.x - w / 2))}px`;
      tip.style.top = `${m.y > 60 ? m.y - tip.offsetHeight - 10 : m.y + 12}px`;
    });
    canvas.addEventListener('pointerleave', () => { tip.hidden = true; });
    canvas.addEventListener('click', (e) => { const m = hit(e); if (m) onPick(m); });
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(canvas);
    this.still = matchMedia('(prefers-reduced-motion: reduce)');
    this.theme = matchMedia('(prefers-color-scheme: dark)');
    this.redraw = () => this.draw();
    this.theme.addEventListener('change', this.redraw);
  }

  destroy() {
    this.running = false;
    clearTimeout(this.timer);
    this.resize.disconnect();
    this.theme.removeEventListener('change', this.redraw);
  }

  set(data, running) {
    this.data = data;
    const started = running && !this.running;
    this.running = running;
    if (started) { clearTimeout(this.timer); this.loop(); }
    else if (!running || this.still.matches) this.draw(); // otherwise the next frame shows it
  }

  loop() {
    if (!this.running) return;
    this.end = Date.now();
    const before = performance.now();
    this.draw();
    // On a slow computer, draw less often rather than take time from the rest of the panel.
    const rest = Math.min(1000, Math.max(FRAME, (performance.now() - before) * 8));
    this.timer = setTimeout(() => requestAnimationFrame(() => this.loop()), this.still.matches ? 1000 : rest);
  }

  draw() {
    const { canvas } = this;
    const w = canvas.clientWidth, h = canvas.clientHeight, dpr = devicePixelRatio || 1;
    if (!w) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    const css = getComputedStyle(canvas);
    // Looked up once per frame: reading a style for every dot is slow with many requests.
    const colors = Object.fromEntries(COLORS.map((n) => [n, css.getPropertyValue(n).trim()]));
    const color = (n) => colors[n];
    const c = canvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    c.font = `500 11px ${css.fontFamily}`;
    const base = h - PAD.bottom, height = base - PAD.top;
    const x = (t) => w - PAD.right - ((this.end - t) / WINDOW) * (w - PAD.left - PAD.right);
    const y = (d) => base - scale(d) * height;
    this.marks = [];

    c.lineWidth = 1;
    c.textAlign = 'right';
    c.textBaseline = 'middle';
    for (const t of TICKS) {
      c.strokeStyle = color(t === MIN ? '--axis' : '--grid');
      c.beginPath(); c.moveTo(PAD.left, Math.round(y(t)) + 0.5); c.lineTo(w - PAD.right, Math.round(y(t)) + 0.5); c.stroke();
      c.fillStyle = color('--ink-2');
      c.fillText(tickText(t), PAD.left - 6, y(t));
    }

    let lastTag = -Infinity;
    for (const { action, title, count } of this.data.actions) {
      const px = x(action.at);
      if (px < PAD.left || px > w - PAD.right + 2) continue;
      c.strokeStyle = color('--axis');
      c.beginPath(); c.moveTo(px, base); c.lineTo(px, base + 5); c.stroke();
      if (px - lastTag < 16) continue;
      lastTag = px;
      c.fillStyle = color('--ink');
      c.textAlign = 'center';
      c.fillText(action.number, px, base + 14);
      this.marks.push({ x: px, y: base + 12, action, text: () => `${action.number}. ${title}\n${count}` });
    }

    // Dots that would cover each other are drawn once, the latest one. The spot depends on time, not on pixels, so nothing flickers.
    const spots = new Map(), spot = (WINDOW / (w - PAD.left - PAD.right)) * 2;
    for (const r of this.data.requests) {
      const px = x(r.at);
      if (px < PAD.left) continue;
      const py = y(r.duration ?? (r.state === 'pending' ? this.end - r.at : MIN));
      spots.set(`${Math.floor(r.at / spot)} ${Math.round(py / 3)} ${r.method}${r.state}${r.confidence === 'background'}`, { r, px, py });
    }
    // Stems fade towards the base, so the eye lands on the dots.
    const inks = Object.fromEntries(METHODS.map((m) => m.toLowerCase()).map((m) => {
      const g = c.createLinearGradient(0, base, 0, PAD.top);
      g.addColorStop(0, `color-mix(in srgb, ${color(`--${m}`)} 28%, transparent)`); g.addColorStop(0.45, color(`--${m}`));
      return [m, g];
    }));
    const tops = [...spots.values()]; // stems first, so no dot's halo cuts a neighbour's stem
    for (const { r, px, py } of tops) {
      c.strokeStyle = inks[r.method.toLowerCase()];
      c.globalAlpha = r.confidence === 'background' ? 0.45 : 1;
      c.lineWidth = 2;
      c.beginPath(); c.moveTo(px, base); c.lineTo(px, py); c.stroke();
      c.globalAlpha = 1;
    }
    for (const { r, px, py } of tops) {
      const failed = r.state === 'failed';
      c.lineWidth = 2;
      c.strokeStyle = color(`--${r.method.toLowerCase()}`);
      c.fillStyle = color('--surface');
      c.beginPath(); c.arc(px, py, 6, 0, 7); c.fill();
      if (failed) {
        c.strokeStyle = color('--critical');
        c.beginPath(); c.moveTo(px - 4, py - 4); c.lineTo(px + 4, py + 4); c.moveTo(px + 4, py - 4); c.lineTo(px - 4, py + 4); c.stroke();
      } else {
        c.beginPath(); c.arc(px, py, r.state === 'pending' ? 3 : 4, 0, 7);
        c.fillStyle = color(`--${r.method.toLowerCase()}`);
        if (r.state === 'pending') c.stroke(); else c.fill();
      }
      this.marks.push({ x: px, y: py, request: r, text: () => `${r.method} ${r.endpoint.path}\n${r.status ?? (r.error || 'waiting')}, ${ms(r.duration)}` });
    }
  }
}
