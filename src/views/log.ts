import { cssVar, onThemeChange } from '../ui/theme';
import { calcIntercepts, fmtIntercept } from '../core/intervals';
import { bindPointer } from '../ui/move';
import { state } from '../state';
import { h, fmt, modal, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { areaFilter } from '../ui/areaFilter';
import { drawLog, HEAD, tracksOf, usual, type Hit } from './logDraw';
import { openLogPrint, Pictures } from '../ui/logPrint';
import { pickPhotos, removePhotos, showPhoto } from '../ui/photoImport';
import { photosOf } from '../core/photos';

/** Downhole strip log for the selected hole. */
export class LogView {
  readonly el: HTMLElement;
  private canvas: HTMLCanvasElement;
  private side: HTMLElement;
  private d0 = 0; private d1 = 100;
  private dpr = 1;
  private tip: HTMLElement;
  private hits: Hit[] = [];
  private picker: HTMLSelectElement;
  private empty: HTMLElement;
  private none: HTMLElement;
  private noneTitle = h('h3');
  private noneText = h('div');
  private noneRow: HTMLElement;
  /** Set by the shell. */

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
      h('div', { class: 'view-toolbar' }, h('label', { class: 'inline' }, 'Hole', this.picker), h('button', { class: 'btn small', onclick: () => step(-1) }, icon('left', 12), 'Previous'), h('button', { class: 'btn small', onclick: () => step(1) }, 'Next', icon('right', 12)), h('button', { class: 'btn small', onclick: () => this.pickColumns() }, 'Columns'), h('button', { class: 'btn small', onclick: () => void pickPhotos(state.selectedHole) }, 'Add photos'), h('button', { class: 'btn small', onclick: () => this.print() }, icon('download', 12), 'Save or print'), h('span', { class: 'spacer' }), h('span', { class: 'hint mouse-hint' }, 'Scroll to zoom. Drag with the right button or the wheel to move.')),
      h('div', { class: 'log-main' }, h('div', { class: 'canvas-host' }, this.canvas, this.empty, this.none, this.tip), this.side));
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement!);
    state.on('selection', () => { this.resetDepth(); this.draw(); });
    state.on('project', () => { this.resetDepth(); this.draw(); });
    state.on('style', () => this.draw());
    state.on('scope', () => { this.keepInside(); this.draw(); });
    state.on('mine', () => { if (this.el.classList.contains('active')) this.draw(); });
    state.on('photos', () => { if (this.el.offsetParent) this.draw(); });
    onThemeChange(() => this.draw());
    this.canvas.addEventListener('click', (e) => { const p = this.at(e)?.photo; if (p) showPhoto(p); });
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
    this.noneText.textContent = any ? 'No hole fits your choice.' : 'The log of a hole shows here once this project has some.';
    this.noneRow.classList.toggle('hidden', !any);
    if (!id || !state.project) return;
    const all = tracksOf(id), on = this.chosen ?? usual(all), box = { x: 0, y: 0, w: W, h: H - 10 };
    this.hits = drawLog(ctx, id, all.filter((t) => on.has(t.key)), box, this.d0, this.d1, { text: cssVar('--c-text'), soft: cssVar('--c-text-2'), grid: cssVar('--c-grid'), frame: cssVar('--c-grid-2'), curve: cssVar('--accent-2') }, (p) => this.pictures.get(p, () => this.draw()));
    // The part of the hole inside the chosen area
    const dy = (d: number) => HEAD + ((d - this.d0) / (this.d1 - this.d0)) * (H - 10 - HEAD);
    ctx.save(); ctx.beginPath(); ctx.rect(0, HEAD, W, H - 10 - HEAD); ctx.clip();
    for (const [a, b] of state.scope()?.runs.get(id) ?? []) { ctx.fillStyle = cssVar('--c-area'); ctx.fillRect(43, dy(a), 4, Math.max(2, dy(b) - dy(a))); this.hits.push({ x0: 40, x1: 50, y0: dy(a), y1: dy(b), text: `Inside ${state.scope()!.area.name}: ${a.toFixed(1)} to ${b.toFixed(1)} m` }); }
    ctx.restore();
  }

  /** Columns someone switched on; null shows the usual ones. */
  private chosen: Set<string> | null = null;
  private pictures = new Pictures();
  private pickColumns() {
    const id = state.selectedHole;
    if (!id) { toast('Pick a hole first.', 'info'); return; }
    const all = tracksOf(id), on = new Set(this.chosen ?? usual(all)), what = { codes: 'Codes', bars: 'Grades and other numbers', curve: 'Geophysics curves', photos: 'Pictures' };
    const set = () => { this.chosen = on; this.draw(); };
    modal('Columns of the log', h('div', { class: 'log-columns' }, ...(['codes', 'photos', 'bars', 'curve'] as const).flatMap((k) => { const l = all.filter((t) => t.kind === k); return l.length ? [h('div', { class: 'sub-head' }, what[k]), ...l.map((t) => { const cb = h('input', { type: 'checkbox', checked: on.has(t.key) }) as HTMLInputElement; cb.addEventListener('change', () => { if (cb.checked) on.add(t.key); else on.delete(t.key); set(); }); return h('label', { class: 'inline' }, cb, t.title, t.f ? h('span', { class: 'hint' }, t.f.table.name) : null); })] : []; })),
      [{ label: 'Show the usual ones', onClick: () => { this.chosen = null; this.draw(); } }, { label: 'Done', primary: true, onClick: () => {} }]);
  }
  /** Set by the ribbon too. */
  print() { openLogPrint(this.ids(), state.selectedHole, this.chosen); }

  private at(e: MouseEvent): Hit | undefined {
    const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    return y < HEAD ? undefined : this.hits.find((q) => x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1);
  }

  private hover(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top, hit = this.at(e);
    this.canvas.style.cursor = hit?.photo ? 'pointer' : '';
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
    s.append(areaFilter('All holes'));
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
      state.section = { ...base, id: undefined, cx: (path.x[0] + path.x[n]) / 2, cy: (path.y[0] + path.y[n]) / 2, azimuth: ((az % 360) + 360) % 360 };
      state.emit('section');
      document.querySelector<HTMLButtonElement>('.tab[data-key="section"]')?.click();
    } }, 'Section through this hole'));
    const shots = photosOf(state.project.photos, c.holeId);
    if (shots.length) s.append(h('h4', null, 'Core photos'), h('div', { class: 'hint' }, `${shots.length} from ${shots[0].from} to ${shots.reduce((m, q) => Math.max(m, q.to), 0)} m. `, h('button', { class: 'btn link', onclick: () => void removePhotos(shots, `the photos of ${c.holeId}`) }, 'Remove')));
    const ip = state.intercept;
    const fi = state.field(ip.field);
    if (fi && fi.kind === 'numeric') {
      const table = { ...fi.table, rows: state.rowsFor(fi.ref, c.holeId) };
      const ints = calcIntercepts(table, fi.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: ip.includeCutoff }).sort((a, b) => a.from - b.from);
      s.append(h('h4', null, `Intercepts: ${fi.column} ≥ ${ip.cutoff}`));
      if (!ints.length) s.append(h('div', { class: 'hint' }, 'No significant intercepts at the current cutoff.'));
      for (const it of ints) s.append(h('div', { class: 'intercept-line' }, fmtIntercept(it, fi.unit, 2, state.trueWidth(it))));
    }
  }
}
