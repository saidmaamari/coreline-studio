// Drawing lines and outlines by clicking points, on sections and in 3D, and changing their corners afterwards.
// There is one pen for the whole app: with several views side by side, a line can be started in one and finished in another.
import { addCorner, dropCorner, fewest, isDrawn, lengthOf, linesOf, moveCorner, newDrawing, withLine } from '../core/drawn';
import { leg, metres, type P3 } from '../core/ruler';
import type { LinesLayer } from '../core/types';
import { state } from '../state';
import { newId } from '../store/db';
import { h, toast } from './dom';
import { rulerStarts, stopRuler } from './ruler';
import { cssVar } from './theme';
import { keepUndo } from './undo';

export type PenMode = 'line' | 'outline' | 'corners';
type Place = (p: P3) => [number, number] | null;
interface Pad { area: HTMLElement; banner: HTMLElement; redraw: () => void }
const COLOURS = ['#d6455d', '#2f7ed8', '#2e9e6b', '#b0692c', '#8a5cc2', '#c7962b'], NEAR = 9;

class Pen {
  mode: PenMode | null = null;
  points: P3[] = [];
  /** Drawing that new lines go into; null = a new one. */
  into: string | null = null;
  /** Name and colour of the next new drawing. */
  name = ''; colour = '';
  snap = true;
  /** The corner that is held: line k, corner i. */
  held: { k: number; i: number } | null = null;
  private to: P3 | null = null;
  private moving = false;
  private at: { px: [number, number]; pad: HTMLElement; exact: boolean } | null = null;
  private pads: Pad[] = [];
  onChange: () => void = () => {};

  constructor() {
    if (typeof document === 'undefined') return;
    document.addEventListener('keydown', (e) => {
      if (!this.mode || document.querySelector('.modal-wrap, .menu') || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
      if (e.key === 'Enter') { if (this.mode === 'corners') this.stop(); else this.finish(); }
      else if (e.key === 'Escape') { if (this.points.length) { this.points = []; this.sync(); } else this.stop(); }
      else if (e.key === 'Backspace' || e.key === 'Delete') { if (this.mode === 'corners') this.erase(); else { this.points.pop(); this.sync(); } } else return;
      e.preventDefault(); e.stopPropagation();
    }, true);
    state.on('project', () => { this.points = []; this.into = null; this.stop(); });
    // The next section: what was drawn on the last one is kept, and drawing goes on.
    state.on('section', () => { if (this.mode && this.mode !== 'corners' && this.points.length) { if (this.points.length >= this.least) this.finish(); else { this.points = []; this.sync(); } } this.held = null; });
    state.on('plane', () => { if (this.on) this.sync(); });
    state.on('layers', () => { if (this.into && !this.layer) { this.into = null; if (this.mode === 'corners') this.stop(); } this.held = null; this.redraw(); });
  }

  /** A view that can be drawn in. Returns the message shown over it. */
  attach(area: HTMLElement, redraw: () => void): HTMLElement { const banner = h('div', { class: 'map-banner pen hidden' }); this.pads.push({ area, banner, redraw }); return banner; }
  get on() { return this.mode !== null; }
  get drawing() { return this.mode === 'line' || this.mode === 'outline'; }
  get layer(): LinesLayer | null { const l = state.mapLayers.find((q) => q.id === this.into); return l && isDrawn(l) ? l : null; }
  private get least() { return fewest(this.mode === 'outline'); }

  start(mode: PenMode) { stopRuler(); this.points = []; this.held = null; this.mode = mode; if (mode === 'corners' && this.layer && !this.layer.visible) state.updateMapLayer(this.layer.id, { visible: true }); this.sync(); }
  stop() { if (!this.mode) return; if (this.drawing && this.points.length >= this.least) this.save(); this.mode = null; this.points = []; this.held = null; this.at = null; this.sync(); }
  /** Keep the line and be ready for the next one. */
  finish() {
    if (!this.drawing) return;
    if (this.points.length >= this.least) this.save(); else if (this.points.length) toast(this.mode === 'outline' ? 'An outline needs at least three points' : 'A line needs at least two points', 'info');
    this.points = []; this.at = null; this.sync();
  }
  freeName() { let i = 1; while (state.mapLayers.some((l) => l.name === `Drawing ${i}`)) i++; return `Drawing ${i}`; }
  freeColour() { return COLOURS[state.mapLayers.filter(isDrawn).length % COLOURS.length]; }
  private save() {
    const q = { pts: this.points.slice(), closed: this.mode === 'outline' }, l = this.layer, what = q.closed ? 'Outline' : 'Line';
    this.points = [];
    if (l) state.updateMapLayer(l.id, { ...withLine(l, q), visible: true });
    else { const made = newDrawing(newId(), this.name.trim() || this.freeName(), this.colour || this.freeColour(), [q]); this.into = made.id; this.name = this.colour = ''; state.addMapLayer(made); }
    keepUndo(`${what} in ${this.layer?.name ?? 'a drawing'}`);
  }

  add(p: P3) {
    const last = this.points[this.points.length - 1], first = this.points[0];
    if (last && leg(last, p).length < 1e-3) { this.finish(); return; } // the second click of a double-click
    if (this.mode === 'outline' && this.points.length > 2 && leg(first, p).length < 1e-3) { this.finish(); return; } // back at the start
    this.points.push(p); this.sync();
  }
  /** Where the pointer is; `exact` when it holds on to a hole or a corner. */
  follow(area: HTMLElement, px: [number, number], exact: boolean) { if (!this.on) return; this.at = { px, pad: area, exact }; this.redraw(); }
  leave() { if (this.at) { this.at = null; this.redraw(); } }

  // ---------- Corners ----------
  /** Take hold of the corner under the pointer, or make one on the line there. `where` = the ground under the pointer. */
  grab(x: number, y: number, place: Place, where: P3 | null): boolean {
    const l = this.layer;
    if (this.mode !== 'corners' || !l) return false;
    let best = NEAR, hit: { k: number; i: number } | null = null, side: { k: number; i: number } | null = null, close = NEAR - 2;
    linesOf(l).forEach((q, k) => {
      const px = q.pts.map(place);
      px.forEach((a, i) => { if (a && Math.hypot(a[0] - x, a[1] - y) < best) { best = Math.hypot(a[0] - x, a[1] - y); hit = { k, i }; } });
      for (let i = 0; i < px.length - (q.closed ? 0 : 1); i++) {
        const a = px[i], b = px[(i + 1) % px.length];
        if (!a || !b) continue;
        const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1))), d = Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y);
        if (d < close) { close = d; side = { k, i }; }
      }
    });
    if (hit) this.held = hit;
    else if (side && where) { const { k, i } = side as { k: number; i: number }; state.updateMapLayer(l.id, addCorner(l, k, i, where)); keepUndo(`Corner in ${l.name}`); this.held = { k, i: i + 1 }; }
    else { this.held = null; this.sync(); return false; }
    this.moving = true; this.to = null; this.sync();
    return true;
  }
  get dragging() { return this.moving; }
  drag(p: P3 | null) { if (this.moving && this.held && p) { this.to = p; this.redraw(); } }
  drop() {
    const l = this.layer, q = this.held;
    this.moving = false;
    if (l && q && this.to) { state.updateMapLayer(l.id, moveCorner(l, q.k, q.i, this.to)); keepUndo(`Corner in ${l.name}`); this.held = q; }
    this.to = null; this.redraw();
  }
  private erase() {
    const l = this.layer, q = this.held;
    if (!l || !q) return;
    const s = dropCorner(l, q.k, q.i);
    if (!s) { toast('This line has no corner to spare. Remove the whole line in the panel.', 'info'); return; }
    this.held = null; state.updateMapLayer(l.id, s); keepUndo(`Corner of ${l.name}`);
  }

  /** The line being drawn, or the corners that can be moved. `place` gives the pixels of a point, or null when it is not in this view. */
  draw(ctx: CanvasRenderingContext2D, area: HTMLElement, place: Place) {
    if (!this.mode) return;
    const back = cssVar('--bg-3d'), line = cssVar('--c-hl');
    ctx.save(); ctx.lineJoin = ctx.lineCap = 'round';
    const stroke = (dash: number[], pts: ([number, number] | null)[]) => { for (const [w, c] of [[5, back], [2.5, line]] as const) { ctx.lineWidth = w; ctx.strokeStyle = c; ctx.setLineDash(dash); ctx.beginPath(); pts.forEach((q, i) => { if (q && i && pts[i - 1]) { ctx.moveTo(...pts[i - 1]!); ctx.lineTo(...q); } }); ctx.stroke(); } ctx.setLineDash([]); };
    const dot = (q: [number, number], r: number, fill: string) => { ctx.beginPath(); ctx.arc(q[0], q[1], r, 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = line; ctx.stroke(); };
    if (this.drawing) {
      const px = this.points.map(place), here = this.at?.pad === area ? this.at.px : null, last = px[px.length - 1] ?? null;
      stroke([], px);
      if (here && last) stroke([5, 5], [last, here]);
      if (here && this.mode === 'outline' && px.length > 1 && px[0]) stroke([2, 6], [here, px[0]]);
      for (const q of px) if (q) dot(q, 4, back);
      if (here && this.at!.exact) { ctx.lineWidth = 4; ctx.strokeStyle = back; ctx.strokeRect(here[0] - 6, here[1] - 6, 12, 12); ctx.lineWidth = 2; ctx.strokeStyle = line; ctx.strokeRect(here[0] - 6, here[1] - 6, 12, 12); }
    } else if (this.layer) {
      linesOf(this.layer).forEach((q, k) => {
        const px = q.pts.map(place), h2 = this.held?.k === k ? this.held.i : -1;
        if (h2 >= 0 && this.to) { const n = px.length, to = place(this.to), a = h2 > 0 || q.closed ? px[(h2 + n - 1) % n] : null, b = h2 < n - 1 || q.closed ? px[(h2 + 1) % n] : null; if (to) { stroke([5, 5], [a, to, b]); dot(to, 6, line); } }
        px.forEach((p, i) => { if (p && !(i === h2 && this.to)) dot(p, i === h2 ? 6 : 4.5, i === h2 ? line : back); });
      });
    }
    ctx.restore();
  }

  redraw() { for (const p of this.pads) p.redraw(); }
  /** What to do next, with its buttons. */
  say(): (string | HTMLElement)[] {
    const n = this.points.length, b = (label: string, fn: () => void) => h('button', { class: 'btn small', onclick: fn }, label);
    const say = this.mode === 'corners' ? (this.held ? 'Drag the corner, or press Delete to remove it.' : 'Drag a corner to move it. Click on a line to add one.')
      : !n ? (this.mode === 'outline' ? 'Click around the shape.' : 'Click along the line.') + (state.workZ !== null ? ` In 3D and on a level plan it goes in at ${+state.workZ.toFixed(2)} m.` : this.snap ? ' Near a hole, the click takes the logged contact itself.' : '')
        : `${n} ${n === 1 ? 'point' : 'points'}${n > 1 ? `, ${metres(lengthOf({ pts: this.points, closed: false }))}` : ''}. ${n < this.least ? 'Click the next point.' : 'Press Enter, or click the last point again, to finish.'}`;
    return [say, ...(this.drawing && n >= this.least ? [b('Finish', () => this.finish())] : []), b(this.drawing && n ? 'Cancel this one' : 'Stop', () => { if (this.drawing && n) { this.points = []; this.sync(); } else this.stop(); })];
  }
  sync() {
    for (const p of this.pads) {
      p.area.classList.toggle('placing', this.on); p.banner.classList.toggle('hidden', !this.on);
      if (this.on) p.banner.replaceChildren(...this.say());
    }
    this.redraw(); this.onChange();
  }
}
export const pen = new Pen();
rulerStarts.push(() => pen.stop());
