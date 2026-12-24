import { cssVar, onThemeChange } from '../ui/theme';
import { rgbToHex, normalise } from '../core/color';
import { calcIntercepts, fmtIntercept, toNumber } from '../core/intervals';
import { bindPointer } from '../ui/move';
import { state } from '../state';
import { h, fmt } from '../ui/dom';
import { icon } from '../ui/icons';
import { areaFilter } from '../ui/areaFilter';
import { niceStep } from './three3d';
import { stepDecimals } from '../core/steps';

/** Downhole strip log for the selected hole. */
export class LogView {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private side: HTMLElement;
  private d0 = 0; private d1 = 100;
  private dpr = 1;
  private tip: HTMLElement;
  private hits: { x0: number; x1: number; y0: number; y1: number; text: string }[] = [];
  private picker: HTMLSelectElement;
  private empty: HTMLElement;
  private none: HTMLElement;
  private noneTitle = h('h3');
  private noneText = h('div');
  private noneRow: HTMLElement;
  /** Set by the shell. */
  onDrawArea: () => void = () => {};

  constructor() {
    this.canvas = h('canvas', { class: 'log-canvas' });
    this.side = h('div', { class: 'log-side' });
    this.tip = h('div', { class: 'pick-info hidden' });
    this.picker = h('select', { 'aria-label': 'Hole' });
    this.picker.addEventListener('change', () => state.select(this.picker.value || null));
    const step = (d: number) => {
      const ids = this.ids();
      if (!ids.length) return;
      const i = state.selectedHole ? ids.indexOf(state.selectedHole) : -1;
      state.select(ids[(i + d + ids.length) % ids.length]);
    };
    this.none = h('div', { class: 'empty-state hidden' }, h('div', { class: 'box' }, icon('log', 48),
      this.noneTitle, this.noneText,
      this.noneRow = h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => { if (state.inSet) state.setInSet(null); if (state.inArea) state.setInArea(null); } }, 'Show all holes'))));
    this.empty = h('div', { class: 'empty-state' }, h('div', { class: 'box' }, icon('log', 48),
      h('h3', null, 'Pick a hole to see its log'),
      h('div', null, 'Every column of the hole, drawn down its length. Choose one from the list above, or click a hole on the map, in 3D or on a section.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => step(1) }, 'Open the first hole'))));
    this.el = h('div', { class: 'view log-view' },
      h('div', { class: 'view-toolbar' }, h('label', { class: 'inline' }, 'Hole', this.picker), h('button', { class: 'btn small', onclick: () => step(-1) }, icon('left', 12), 'Previous'), h('button', { class: 'btn small', onclick: () => step(1) }, 'Next', icon('right', 12)), h('span', { class: 'spacer' }), h('span', { class: 'hint mouse-hint' }, 'Scroll to zoom. Drag with the right button or the wheel to move.')),
      h('div', { class: 'log-main' }, h('div', { class: 'canvas-host' }, this.canvas, this.empty, this.none, this.tip), this.side));
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement!);
    state.on('selection', () => { this.resetDepth(); this.draw(); });
    state.on('project', () => { this.resetDepth(); this.draw(); });
    state.on('style', () => this.draw());
    state.on('scope', () => { this.keepInside(); this.draw(); });
    state.on('mine', () => { if (this.el.classList.contains('active')) this.draw(); });
    onThemeChange(() => this.draw());
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const top = 46, H = rect.height - top - 10;
      const d = this.d0 + ((e.clientY - rect.top - top) / H) * (this.d1 - this.d0);
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const sh = (e.deltaY + e.deltaX) * 0.002 * (this.d1 - this.d0);
        this.d0 += sh; this.d1 += sh;
      } else {
        const f = Math.exp(e.deltaY * 0.0015);
        this.d0 = d - (d - this.d0) * f;
        this.d1 = d + (this.d1 - d) * f;
      }
      this.draw();
    }, { passive: false });
    bindPointer(this.canvas, { move: (_dx, dy) => { const sh = (dy / Math.max(1, this.canvas.clientHeight - 56)) * (this.d1 - this.d0); this.d0 -= sh; this.d1 -= sh; this.draw(); } });
    this.canvas.addEventListener('pointermove', (e) => this.hover(e));
    this.canvas.addEventListener('pointerleave', () => this.tip.classList.add('hidden'));
  }

  activate() { this.resize(); }

  /** Holes to choose from: all, or those that pass through the chosen area. */
  private ids(): string[] { const s = state.scope(); return (state.project?.collars.map((c) => c.holeId) ?? []).filter((id) => state.inShownSet(id) && (!s || s.holes.has(id))); }
  /** When the open hole is outside the area just chosen, open the first one inside. */
  private keepInside() { const ok = new Set(this.ids()); if ((state.scope() || state.inSet) && !(state.selectedHole && ok.has(state.selectedHole)) && this.el.classList.contains('active')) state.select(this.ids()[0] ?? null); }

  private resetDepth() {
    const c = state.project?.collars.find((x) => x.holeId === state.selectedHole);
    const path = state.selectedHole ? state.paths.get(state.selectedHole) : undefined;
    this.d0 = 0;
    this.d1 = Math.max(10, c?.depth || path?.depth || 100);
  }

  private resize() {
    const host = this.canvas.parentElement!;
    const w = host.clientWidth, hh = host.clientHeight;
    if (!w || !hh) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = w * this.dpr; this.canvas.height = hh * this.dpr;
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${hh}px`;
    this.draw();
  }

  private picked = '';
  private syncPicker() {
    const ids = this.ids(), key = ids.join('|');
    if (this.picked !== key) {
      this.picked = key;
      this.picker.replaceChildren(h('option', { value: '' }, 'Select a hole'), ...ids.map((id) => h('option', { value: id }, id)));
    }
    this.picker.value = state.selectedHole ?? '';
  }

  draw() {
    this.syncPicker();
    const ctx = this.canvas.getContext('2d')!;
    const W = this.canvas.width / this.dpr, H = this.canvas.height / this.dpr;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.hits = [];
    this.renderSide();
    const id = state.selectedHole;
    const bare = !this.ids().length;
    this.empty.classList.toggle('hidden', bare || (!!id && !!state.project)); this.none.classList.toggle('hidden', !bare || !!id);
    const any = !!state.project?.collars.length;
    this.noneTitle.textContent = any ? 'No holes to show' : 'No drill holes yet';
    this.noneText.textContent = any ? 'No hole fits the choice of holes and area.' : 'The log of a hole shows here once this project has some.';
    this.noneRow.classList.toggle('hidden', !any);
    if (!id || !state.project) return;
    const top = 46, bottom = H - 10;
    const dy = (d: number) => top + ((d - this.d0) / (this.d1 - this.d0)) * (bottom - top);
    // Only what was measured in this hole: datasets are not all assayed for the same things.
    const fields = state.fields().filter((f) => state.rowsFor(f.ref, id).some((r) => { const v = r.values[f.column]; return v !== null && v !== undefined && v !== ''; }));
    const cats = fields.filter((f) => f.kind === 'categorical').slice(0, 4);
    const nums = fields.filter((f) => f.kind === 'numeric').slice(0, 8);
    let x = 52;
    // Depth axis
    ctx.font = '10px system-ui';
    ctx.fillStyle = cssVar('--c-text-2');
    ctx.strokeStyle = cssVar('--c-grid');
    const st = niceStep((this.d1 - this.d0) / 12);
    ctx.beginPath();
    for (let d = Math.ceil(this.d0 / st) * st; d <= this.d1; d += st) {
      const y = Math.round(dy(d)) + 0.5;
      ctx.moveTo(44, y); ctx.lineTo(W, y);
      ctx.fillText(`${d.toFixed(stepDecimals(st))} m`, 4, y + 3);
    }
    ctx.stroke();
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, W, bottom - top);
    ctx.clip();
    // The part of the hole inside the chosen area
    for (const [a, b] of state.scope()?.runs.get(id) ?? []) { ctx.fillStyle = cssVar('--c-area'); ctx.fillRect(43, dy(a), 4, Math.max(2, dy(b) - dy(a))); this.hits.push({ x0: 40, x1: 50, y0: dy(a), y1: dy(b), text: `Inside ${state.scope()!.area.name}: ${a.toFixed(1)} to ${b.toFixed(1)} m` }); }
    for (const f of cats) {
      const w = 74;
      // Merge consecutive intervals with the same value for a cleaner log
      const merged: { from: number; to: number; v: string }[] = [];
      for (const r of state.rowsFor(f.ref, id)) {
        const v = r.values[f.column];
        if (v === null || v === undefined || v === '') continue;
        const last = merged[merged.length - 1];
        if (last && last.v === String(v) && Math.abs(last.to - r.from) < 0.01) last.to = r.to;
        else merged.push({ from: r.from, to: r.to, v: String(v) });
      }
      for (const r of merged) {
        const v = r.v;
        const rgb = state.colorOf(f.ref, v);
        const y0 = dy(r.from), y1 = dy(r.to);
        ctx.fillStyle = rgb ? rgbToHex(rgb) : '#555';
        ctx.fillRect(x, y0, w, Math.max(1, y1 - y0));
        if (y1 - y0 > 13) {
          ctx.fillStyle = rgb && rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11 > 140 ? '#111' : '#fff';
          ctx.font = '600 10px system-ui';
          ctx.fillText(String(v).slice(0, 10), x + 4, (y0 + y1) / 2 + 3);
        }
        this.hits.push({ x0: x, x1: x + w, y0, y1, text: `${f.column}: ${v}  (${r.from}–${r.to} m)` });
      }
      x += w + 8;
    }
    const numW = Math.max(90, Math.min(160, (W - (52 + cats.length * 82) - 10) / Math.max(1, nums.length) - 8));
    for (const f of nums) {
      const w = numW;
      const sty = state.numericStyle(f.ref);
      ctx.strokeStyle = cssVar('--c-grid-2');
      ctx.strokeRect(x + 0.5, top + 0.5, w, bottom - top);
      for (const r of state.rowsFor(f.ref, id)) {
        const v = toNumber(r.values[f.column]);
        if (v === null) continue;
        const t = Math.max(0.02, Math.min(1, normalise(v, sty.min * (sty.log ? 0.5 : 1), sty.max, sty.log)));
        const rgb = state.colorOf(f.ref, v);
        const y0 = dy(r.from), y1 = dy(r.to);
        ctx.fillStyle = rgb ? rgbToHex(rgb) : '#777';
        ctx.fillRect(x + 1, y0, t * (w - 2), Math.max(1, y1 - y0 - 0.3));
        this.hits.push({ x0: x, x1: x + w, y0, y1, text: `${f.column}: ${v}${f.unit ? ' ' + f.unit : ''}  (${r.from}–${r.to} m)` });
      }
      x += w + 8;
    }
    ctx.restore();
    // Headers
    ctx.fillStyle = cssVar('--c-text');
    ctx.font = '600 11px system-ui';
    x = 52;
    for (const f of cats) { ctx.fillText(f.column.slice(0, 12), x, top - 22); x += 82; }
    for (const f of nums) {
      const w = numW;
      const sty = state.numericStyle(f.ref);
      ctx.fillStyle = cssVar('--c-text');
      ctx.fillText(f.label.slice(0, 22), x, top - 22);
      ctx.fillStyle = cssVar('--c-text-2');
      ctx.font = '10px system-ui';
      ctx.fillText(`${sty.log ? 'log ' : ''}${sty.min}–${sty.max}`, x, top - 8);
      ctx.font = '600 11px system-ui';
      x += w + 8;
    }
  }

  private hover(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect();
    const px = e.clientX - r.left, py = e.clientY - r.top;
    const hit = this.hits.find((hh) => px >= hh.x0 && px <= hh.x1 && py >= hh.y0 && py <= hh.y1);
    if (!hit) { this.tip.classList.add('hidden'); return; }
    this.tip.textContent = hit.text;
    this.tip.style.left = `${px + 14}px`;
    this.tip.style.top = `${py + 8}px`;
    this.tip.classList.remove('hidden');
  }

  private renderSide() {
    const s = this.side;
    s.replaceChildren();
    if (!state.project) return;
    const id = state.selectedHole, ids = this.ids(), sc = state.scope();
    s.append(areaFilter('All holes', () => this.onDrawArea()));
    if (sc) s.append(h('div', { class: 'hint' }, `${ids.length} of ${state.project.collars.length} holes pass through ${sc.area.name}. The bar beside the depths marks the part inside.`),
      h('div', { class: 'hole-list' }, ...ids.map((x) => h('button', { class: `hole-item ${x === id ? 'sel' : ''}`, onclick: () => state.select(x) }, h('span', { class: 'hole-name' }, x), h('span', { class: 'hint' }, `${sc.runs.get(x)!.reduce((t, [a, b]) => t + b - a, 0).toFixed(1)} m inside`)))));
    const c = state.project.collars.find((x) => x.holeId === id);
    if (!c) return;
    s.append(
      h('h3', null, c.holeId),
      h('table', { class: 'kv' },
        h('tr', null, h('td', null, 'Easting'), h('td', null, fmt(c.x, 1))),
        h('tr', null, h('td', null, 'Northing'), h('td', null, fmt(c.y, 1))),
        h('tr', null, h('td', null, 'RL'), h('td', null, fmt(c.z, 1))),
        h('tr', null, h('td', null, 'Depth (EOH)'), h('td', null, `${fmt(c.depth, 1)} m`)),
        h('tr', null, h('td', null, 'Azimuth / Dip'), h('td', null, `${c.azimuth ?? '–'} / ${c.dip ?? '–'}`)),
        ...Object.entries(c.extra).slice(0, 8).map(([k, v]) => h('tr', null, h('td', null, k), h('td', null, v === null ? '–' : String(v)))),
      ),
    );
    s.append(h('button', { class: 'btn small', style: 'margin-top:10px', title: 'Cross-section in the plane of this hole', onclick: () => {
      const path = state.paths.get(c.holeId);
      const base = state.section ?? state.defaultSection();
      if (!path || !base) return;
      const n = path.md.length - 1;
      const dx = path.x[n] - path.x[0], dy = path.y[n] - path.y[0];
      const az = Math.hypot(dx, dy) > 5 ? (Math.atan2(dx, dy) * 180) / Math.PI : (c.azimuth ?? base.azimuth);
      state.section = { ...base, cx: (path.x[0] + path.x[n]) / 2, cy: (path.y[0] + path.y[n]) / 2, azimuth: ((az % 360) + 360) % 360 };
      state.emit('section');
      document.querySelector<HTMLButtonElement>('.tab[data-key="section"]')?.click();
    } }, 'Section through this hole'));
    const ip = state.intercept;
    const fi = state.field(ip.field);
    if (fi && fi.kind === 'numeric') {
      const table = { ...fi.table, rows: state.rowsFor(fi.ref, c.holeId) };
      const ints = calcIntercepts(table, fi.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: ip.includeCutoff }).sort((a, b) => a.from - b.from);
      s.append(h('h4', null, `Intercepts: ${fi.column} ≥ ${ip.cutoff}`));
      if (!ints.length) s.append(h('div', { class: 'hint' }, 'No significant intercepts at the current cutoff.'));
      for (const it of ints) s.append(h('div', { class: 'intercept-line' }, fmtIntercept(it, fi.unit)));
    }
  }
}
