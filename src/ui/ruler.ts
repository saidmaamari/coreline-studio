// Measuring by clicking points, in 3D and on sections. The map has its own line.
import { corner, leg, metres, rulerText, type P3 } from '../core/ruler';
import { state } from '../state';
import { h } from './dom';
import { cssVar } from './theme';

let current: Ruler | null = null;
export const stopRuler = () => current?.stop();
/** Told when measuring starts, so other tools that take clicks can stop. */
export const rulerStarts: (() => void)[] = [];

export class Ruler {
  readonly banner = h('div', { class: 'map-banner hidden' });
  points: P3[] = [];
  /** Clicks add points. */
  on = false;
  /** Pointer on screen, for the line that follows it. */
  private at: [number, number] | null = null;
  onChange: () => void = () => {};

  /** `area` gets a cross for a pointer while measuring. `hint` is said before the first point. */
  constructor(private area: HTMLElement, private hint: () => string, private redraw: () => void) {
    document.addEventListener('keydown', (e) => {
      if (!this.on || document.querySelector('.modal-wrap, .menu')) return;
      if (e.key === 'Enter') this.finish(); else if (e.key === 'Escape') this.stop(); else if (e.key === 'Backspace' || e.key === 'Delete') { this.points.pop(); this.sync(); } else return;
      e.preventDefault(); e.stopPropagation();
    }, true);
    state.on('project', () => this.stop());
  }

  start() { for (const f of rulerStarts) f(); if (current !== this) current?.stop(); current = this; this.points = []; this.at = null; this.on = true; this.sync(); }
  stop() { if (!this.on && !this.points.length) return; this.on = false; this.points = []; this.sync(); }
  finish() { this.on = false; this.at = null; if (this.points.length < 2) this.points = []; this.sync(); }
  add(p: P3) {
    const last = this.points[this.points.length - 1];
    if (last && leg(last, p).length < 1e-3) { this.finish(); return; } // the second click of a double-click
    this.points.push(p); this.sync();
  }
  follow(x: number, y: number) { if (this.on && this.points.length) { this.at = [x, y]; this.redraw(); } }

  private sync() {
    const n = this.points.length, b = (label: string, fn: () => void) => h('button', { class: 'btn small', onclick: fn }, label);
    this.area.classList.toggle('placing', this.on);
    this.banner.classList.toggle('hidden', !this.on && !n);
    this.banner.replaceChildren(n > 1 ? rulerText(this.points) : n ? 'Click the next point.' : this.hint(), ...(this.on ? [b('Finish', () => this.finish()), b('Cancel', () => this.stop())] : [b('Measure again', () => this.start()), b('Close', () => this.stop())]));
    this.redraw(); this.onChange();
  }

  /** The line with its lengths, and the angle at each corner. `place` gives the pixels of a point, or null when it is behind the viewer. */
  draw(ctx: CanvasRenderingContext2D, place: (p: P3) => [number, number] | null) {
    if (!this.points.length) return;
    const px = this.points.map(place), line = cssVar('--c-hl'), back = cssVar('--bg-3d');
    ctx.save();
    ctx.lineJoin = ctx.lineCap = 'round'; ctx.font = '600 12px system-ui'; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const stroke = (dash: number[], pts: ([number, number] | null)[]) => { for (const [w, c] of [[5, back], [2, line]] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.setLineDash(dash); ctx.beginPath(); pts.forEach((q, i) => { if (q && i && pts[i - 1]) { ctx.moveTo(...pts[i - 1]!); ctx.lineTo(...q); } }); ctx.stroke(); } };
    stroke([], px);
    const last = px[px.length - 1];
    if (this.on && this.at && last) stroke([5, 5], [last, this.at]);
    ctx.setLineDash([]);
    for (const q of px) if (q) { ctx.beginPath(); ctx.arc(q[0], q[1], 4, 0, 7); ctx.fillStyle = back; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = line; ctx.stroke(); }
    const say = (t: string, x: number, y: number) => { ctx.lineWidth = 4; ctx.strokeStyle = back; ctx.strokeText(t, x, y); ctx.fillStyle = cssVar('--c-text'); ctx.fillText(t, x, y); };
    px.forEach((q, i) => {
      const p = px[i - 1], r = px[i + 1];
      if (q && p && Math.hypot(q[0] - p[0], q[1] - p[1]) > 50) say(metres(leg(this.points[i - 1], this.points[i]).length), (q[0] + p[0]) / 2, (q[1] + p[1]) / 2 - 12);
      if (q && p && r) say(`${corner(this.points[i - 1], this.points[i], this.points[i + 1]).toFixed(0)}°`, q[0], q[1] + 16);
    });
    ctx.restore();
  }
}
