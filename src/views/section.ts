import { structureColor } from './structures';
import { cutMesh } from './shells';
import { demSample, demTint, projectDem, traceLines } from '../core/layers';
import { PLAIN } from '../ui/samplesPanel';
import type { LinesLayer } from '../core/types';
import { itemsOfAll, pieceAt, type Piece } from '../io/parts';
import { offLine } from './plan';
import { cssVar, onThemeChange } from '../ui/theme';
import { gridBox } from '../core/grid';
import { positionAt } from '../core/desurvey';
import { onSection, shifted } from '../core/sections';
import { runsWithin } from '../core/inside';
import { rgbToHex } from '../core/color';
import { sectionSlice, sliceImage, type Slice } from './sectionSlice';
import { digColour, digSetup } from '../dig';
import { drawn } from '../models';
import { askName, askSeries, openSection, savedNow, savedSections, step, stepTo } from '../ui/sections';
import { removeTarget } from '../ui/remove';
import { cursor } from '../ui/cursor';
import { icon } from '../ui/icons';
import { bindPointer, boxTakes, moveKey } from '../ui/move';
import type { P3 } from '../core/ruler';
import { pen } from '../ui/pen';
import { Ruler } from '../ui/ruler';
import { tip } from '../ui/tip';
import { areaRange, lineInside, plannedToe, pointInPoly, polyArea, type Pt } from '../core/mine';
import { calcIntercepts, toNumber } from '../core/intervals';
import type { HolePath, Intercept, IntervalRow } from '../core/types';
import { state, type ModelEntry, type Target } from '../state';
import type { Looks } from '../core/savedView';
import type { Spot } from '../ui/viewMenu';
import { blockColour, gradeAt } from './blockDraw';
import { download, h, numInput, select } from '../ui/dom';
import { modelLegend, renderLegend } from '../ui/legend';
import { niceStep } from './three3d';
import { stepDecimals } from '../core/steps';
import { placeTags } from './labels';
import { covered, MIN_LENGTH, placeValues, textWidth, valuesNote, writeValues, type Taken, type ValueSpot } from './values';

type Mode = 'section' | 'level';

interface DrawnInterval { holeId: string; row: IntervalRow; ax: number; ay: number; bx: number; by: number }

export class SectionView {
  readonly el: HTMLElement;
  onDraw: () => void = () => {};
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private mode: Mode = 'section';
  private u0 = 0; private v0 = 0; private scale = 1; // view transform
  /** The shown models where they are cut, the leading one last. */
  private slices: { img: HTMLCanvasElement; u0: number; u1: number; v0: number; v1: number }[] = [];
  private showModel = true;
  private showIntercepts = true;
  private drawn: DrawnInterval[] = [];
  /** Lines, faces, samples, planned holes, areas and the ground as they were last drawn, in pixels, for a click. */
  private marks: { at: Target; line: Pt[]; item?: number; row?: number; dot?: boolean; inside?: boolean; ground?: boolean }[] = [];
  /** Names and intercepts written so far, which values must not cover. */
  private taken: Taken[] = [];
  /** Intercepts and planned holes whose label has no room yet. */
  private waiting = 0;
  private valueNote = h('div', { class: 'values-note hidden' });
  private tip: HTMLElement;
  private controls: HTMLElement;
  readonly ruler: Ruler;
  private dpr = 1;
  private fittedKey = '';
  private sized = false;
  private empty: HTMLElement;

  constructor() {
    this.canvas = h('canvas', { class: 'section-canvas' });
    this.ctx = this.canvas.getContext('2d')!;
    this.tip = h('div', { class: 'pick-info hidden' });
    this.controls = h('div', { class: 'view-toolbar wrap' });
    this.ruler = new Ruler(this.canvas, () => (this.mode === 'section' ? 'Click two or more points. Lengths, slopes and angles are measured on the section itself. Press Enter to finish.' : 'Click two or more points on this level. Press Enter to finish.'), () => this.draw());
    this.empty = h('div', { class: 'empty-state hidden' }, h('div', { class: 'box' },
      h('h3', null, 'No section drawn yet'),
      h('div', null, 'Draw a line across your holes on the map. You can also open a hole log and use “Section through this hole”.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', onclick: () => this.onDraw() }, 'Draw a section on the map'),
        h('button', { class: 'btn', onclick: () => askSeries() }, 'Make a series across the data'),
        h('button', { class: 'btn', onclick: () => { this.mode = 'level'; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); } }, 'Show a level plan instead'),
      ),
    ));
    this.el = h('div', { class: 'view section-view' }, this.controls, h('div', { class: 'canvas-host' }, this.canvas, this.empty, this.valueNote, this.tip, this.ruler.banner, pen.attach(this.canvas, () => this.draw()), cursor.twin('section', (p) => { if (p.z === null || (this.mode === 'section' && !state.section)) return null; const [u, v] = this.project(p.x, p.y, p.z); return [this.sx(u), this.sy(v)]; }), h('div', { class: 'map-legend', id: 'section-legend' }), h('div', { class: 'map-legend second', id: 'section-legend2' })));
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement!);
    this.bindPanZoom();
    state.on('project', () => { this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.draw(); });
    state.on('section', () => { this.ruler.stop(); this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); });
    state.on('model', () => { this.renderControls(); this.rebuildSlice(); this.draw(); });
    state.on('style', () => { this.rebuildSlice(); this.draw(); });
    state.on('plane', () => this.draw());
    state.on('level', () => { if (this.mode === 'level') this.rebuildSlice(); this.draw(); });
    state.on('selection', () => this.draw());
    state.on('view', () => this.draw());
    state.on('layers', () => this.draw());
    state.on('structures', () => this.draw());
    state.on('mine', () => this.draw());
    state.on('target', () => this.draw());
    onThemeChange(() => this.draw());
    this.renderControls();
  }

  activate() {
    this.resize();
    const w = this.wanted;
    if (!w || !this.W || (this.mode === 'level') !== w.level) return;
    this.wanted = undefined;
    this.scale = Math.min(this.W / w.w, this.H / w.h); this.u0 = w.u; this.v0 = w.v; this.draw();
  }

  /** Show a hole that was picked in another view: a section that misses it moves sideways until it passes through. */
  reveal(holeId: string) {
    const path = state.paths.get(holeId);
    if (!path) return;
    const n = path.md.length - 1, m = positionAt(path, path.depth / 2);
    if (this.mode === 'section') {
      const s = state.section ?? state.defaultSection();
      if (!s) return;
      if (!state.section || !this.runs(path).length) {
        const [u, , w] = onSection(s)(m.x, m.y, m.z);
        // Longer when the hole is beyond its end. It is no longer the saved section it came from.
        const next = shifted({ ...s, id: undefined, halfLength: Math.max(s.halfLength, Math.abs(u) + s.halfWidth) }, w);
        state.section = next; state.emit('section');
      }
    }
    const [u0, v0] = this.project(path.x[0], path.y[0], path.z[0]), [u1, v1] = this.project(path.x[n], path.y[n], path.z[n]), x = this.sx((u0 + u1) / 2), y = this.sy((v0 + v1) / 2);
    if (x < 0 || y < 0 || x > this.W || y > this.H) { this.u0 = (u0 + u1) / 2; this.v0 = (v0 + v1) / 2; }
    this.draw();
  }

  private renderControls() {
    const s = state.section;
    const c = this.controls;
    c.replaceChildren();
    const modeSel = h('select', { 'aria-label': 'Kind of section' }, h('option', { value: 'section', selected: this.mode === 'section' }, 'Cross-section'), h('option', { value: 'level', selected: this.mode === 'level' }, 'Level plan'));
    modeSel.addEventListener('change', () => { this.ruler.stop(); this.mode = modeSel.value as Mode; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); });
    c.append(modeSel);
    if (this.mode === 'section' && s) {
      const upd = (patch: Partial<typeof s>) => { state.section = { ...s, ...patch }; state.emit('section'); };
      const saved = savedNow(), arrow = (dir: 1 | -1, name: 'left' | 'right') => { const t = stepTo(dir), say = t ? `Go to ${t.name}` : 'This is the last one of the series'; return h('button', { class: 'btn small square', title: say, 'aria-label': say, disabled: !t, onclick: () => step(dir) }, icon(name, 13)); };
      c.append(arrow(-1, 'left'), this.picker(saved?.id ?? ''), arrow(1, 'right'));
      if (!saved) c.append(tip(h('button', { class: 'btn small', onclick: () => askName() }, icon('save', 14), 'Save'), 'Save this section', 'Give it a name, to come back to it and to put it on a layout.'));
      c.append(tip(h('button', { class: 'btn small', onclick: () => askSeries() }, icon('benches', 14), 'Series'), 'Sections at a fixed spacing', 'Makes a set of sections beside this one and names them.'));
      c.append(
        h('label', { class: 'inline' }, 'Azimuth', numInput(Math.round(s.azimuth), (v) => upd({ azimuth: ((v % 360) + 360) % 360 }), { style: 'width:64px' })),
        h('button', { class: 'btn small', title: 'Rotate 90°', onclick: () => upd({ azimuth: (s.azimuth + 90) % 360 }) }, icon('turn', 13), '90°'),
        h('label', { class: 'inline', title: 'Total width of the corridor; holes inside it are shown' }, 'Width', numInput(Math.round(s.halfWidth * 2), (v) => upd({ halfWidth: Math.max(1, v / 2) }), { style: 'width:60px' }), 'm'),
      );
      c.append(h('button', { class: 'btn small', title: savedNow() ? 'Delete this section' : 'Remove this section', onclick: () => removeTarget({ kind: 'section' }) }, icon('trash', 13), 'Remove'));
    } else if (this.mode === 'level' && state.project) {
      c.append(h('span', { class: 'hint' }, 'Pick the level in the bar below.'));
    } else { if (this.mode === 'section' && savedSections().length) c.append(this.picker('')); return; }
    const mdl = h('input', { type: 'checkbox', checked: this.showModel });
    mdl.addEventListener('change', () => { this.showModel = mdl.checked; this.draw(); });
    const ints = h('input', { type: 'checkbox', checked: this.showIntercepts });
    ints.addEventListener('change', () => { this.showIntercepts = ints.checked; this.draw(); });
    c.append(
      h('label', { class: 'inline' }, mdl, 'Model'),
      h('label', { class: 'inline' }, ints, 'Intercepts'),
      h('span', { class: 'spacer' }),
      tip(h('button', { class: 'btn small ib', onclick: () => this.fit() }, icon('fit', 16)), 'Fit', 'Show the whole section. To move it, drag with the right button or the wheel.'),
    );
  }

  /** The saved sections by name. */
  private picker(now: string): HTMLSelectElement {
    return select([...(now ? [] : [{ value: '', label: state.section ? 'Not saved' : 'Open a saved section' }]), ...savedSections().map((q) => ({ value: q.id, label: q.name }))], now, (v) => { if (v) openSection(v); }, { 'aria-label': 'Saved sections', class: 'section-pick' });
  }

  fit() { this.fittedKey = ''; this.fitIfNeeded(true); this.draw(); }

  /** What is on screen: the middle, and how many metres fit across and up. */
  get look(): NonNullable<Looks['section']> | undefined { return this.W ? { level: this.mode === 'level', u: this.u0, v: this.v0, w: this.W / this.scale, h: this.H / this.scale } : undefined; }
  private wanted: Looks['section'];
  /** Show this the next time the view is drawn. */
  aim(q: NonNullable<Looks['section']>) { this.wanted = q; }

  /** Switch between the cross-section and the level plan. */
  show(mode: Mode) { if (this.mode === mode) return; this.ruler.stop(); this.mode = mode; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); }
  /** True once the view has been drawn. */
  get ready(): boolean { return this.sized; }
  get shown(): Mode { return this.mode; }
  /** True when there is something on screen to measure. */
  get measurable(): boolean { return this.mode === 'level' || !!state.section; }

  private resize() {
    const host = this.canvas.parentElement!;
    const w = host.clientWidth, hgt = host.clientHeight;
    if (!w || !hgt) return;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = w * this.dpr;
    this.canvas.height = hgt * this.dpr;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${hgt}px`;
    const first = !this.sized;
    this.sized = true;
    this.fitIfNeeded(first);
    this.draw();
  }

  private get W() { return this.sized ? this.canvas.width / this.dpr : 0; }
  private get H() { return this.canvas.height / this.dpr; }

  private fitIfNeeded(force: boolean) {
    const s = state.section;
    const e = state.extent();
    if (!e || !this.W || (this.mode === 'section' && !s)) return;
    const key = `${this.mode}`;
    if (!force && this.fittedKey === key) return;
    this.fittedKey = key;
    let u0: number, u1: number, v0: number, v1: number;
    if (this.mode === 'section' && s) { u0 = -s.halfLength; u1 = s.halfLength; v0 = e.minZ - 10; v1 = e.maxZ + 20; }
    else { u0 = e.minX - 20; u1 = e.maxX + 20; v0 = e.minY - 20; v1 = e.maxY + 20; }
    this.scale = Math.min((this.W - 90) / (u1 - u0), (this.H - 70) / (v1 - v0));
    this.u0 = (u0 + u1) / 2;
    this.v0 = (v0 + v1) / 2;
  }

  private sx(u: number) { return (u - this.u0) * this.scale + this.W / 2; }
  private sy(v: number) { return this.H / 2 - (v - this.v0) * this.scale; }
  private iu(px: number) { return (px - this.W / 2) / this.scale + this.u0; }
  private iv(py: number) { return (this.H / 2 - py) / this.scale + this.v0; }

  /** Middle and half thickness of the ground a level plan covers. */
  private slab(): { mid: number; half: number } {
    const p = state.picked;
    return p ? { mid: (p.lo + p.hi) / 2, half: (p.hi - p.lo) / 2 } : { mid: state.level.rl, half: state.level.thickness / 2 };
  }

  /** Project world → (u, v, across). */
  private project(x: number, y: number, z: number): [number, number, number] {
    if (this.mode === 'level') return [x, y, z - this.slab().mid];
    const s = state.section!;
    const a = (s.azimuth * Math.PI) / 180;
    const dx = x - s.cx, dy = y - s.cy;
    return [dx * Math.sin(a) + dy * Math.cos(a), z, dx * Math.cos(a) - dy * Math.sin(a)];
  }

  /** Depths of a hole that are on this section (inside the corridor and between A and A') or level. */
  private runs(path: HolePath, from = 0, to = path.md[path.md.length - 1]): [number, number][] {
    const w = this.mode === 'section' ? state.section!.halfWidth : this.slab().half, L = state.section?.halfLength ?? 0;
    const across = [(x: number, y: number, z: number) => w - this.project(x, y, z)[2], (x: number, y: number, z: number) => w + this.project(x, y, z)[2]];
    const along = [(x: number, y: number, z: number) => L - this.project(x, y, z)[0], (x: number, y: number, z: number) => L + this.project(x, y, z)[0]];
    return runsWithin(path, from, to, this.mode === 'section' ? [...across, ...along] : across);
  }
  /** Screen points of a stretch of a hole, following its bends. */
  private line(path: HolePath, d0: number, d1: number): [number, number][] {
    return [d0, ...Array.from(path.md).filter((d) => d > d0 && d < d1), d1].map((d) => { const p = positionAt(path, d), [u, v] = this.project(p.x, p.y, p.z); return [this.sx(u), this.sy(v)]; });
  }

  /** Cuts of the thin units on this section, made when first drawn. */
  private thinCuts = new Map<string, ReturnType<typeof cutMesh>>();

  private rebuildSlice() {
    this.thinCuts.clear();
    this.slices = state.shownModels.flatMap((m) => this.sliceOf(drawn(m)) ?? []);
  }

  private sliceOf(m: ModelEntry): Slice | null {
    const s = state.section;
    if (this.mode === 'section') return s && sectionSlice(m, s, 150);
    const g = m.result!.grid, [u0, v0, u1, v1] = gridBox(g);
    let nu = g.nx, nv = g.ny;
    if (g.rot) { const st = Math.max(Math.min(g.dx, g.dy) / 4, Math.max(u1 - u0, v1 - v0) / 2000); nu = Math.ceil((u1 - u0) / st); nv = Math.ceil((v1 - v0) / st); }
    const img = sliceImage(m, nu, nv, (i, j) => [u0 + ((i + 0.5) / nu) * (u1 - u0), v1 - ((j + 0.5) / nv) * (v1 - v0), state.level.rl], 150);
    return img && { img, u0, u1, v0, v1 };
  }

  /** Walls of the thin units, which the blocks show only as scattered squares: exact, and never thinner than a visible line. */
  private drawThin(m: ModelEntry) {
    const ctx = this.ctx;
    if (!m.result || !m.meta || m.result.kind !== 'geology') return;
    for (const q of m.result.meshes) {
      if (!q.thin || !state.classShown(m.meta.field, q.label)) continue;
      const path = new Path2D(), L = this.mode === 'section' ? state.section!.halfLength : Infinity;
      const off = this.mode === 'level' ? state.level.rl - this.slab().mid : 0;
      let cut = this.thinCuts.get(`${m.id}|${q.label}`);
      if (!cut) this.thinCuts.set(`${m.id}|${q.label}`, (cut = cutMesh(q, (x, y, z) => { const p = this.project(x, y, z); p[2] -= off; return p; })));
      for (const [a, b] of cut) {
        if (Math.max(Math.abs(a[0]), Math.abs(b[0])) > L) continue;
        path.moveTo(this.sx(a[0]), this.sy(a[1])); path.lineTo(this.sx(b[0]), this.sy(b[1]));
      }
      ctx.lineCap = 'round';
      ctx.strokeStyle = cssVar('--c-text'); ctx.lineWidth = 3.5; ctx.stroke(path); // a dark edge, so pale colours show too
      ctx.strokeStyle = state.project!.style.categoryColors[m.meta.field]?.[q.label] ?? '#999999'; ctx.lineWidth = 2; ctx.stroke(path);
      ctx.lineCap = 'butt';
    }
  }

  draw() {
    const ctx = this.ctx;
    const W = this.W, H = this.H;
    if (!W) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.drawn = []; this.marks = [];
    this.taken = [];
    this.valueNote.classList.add('hidden');
    const s = state.section;
    const p = state.project;
    const needSection = this.mode === 'section' && !s;
    this.empty.classList.toggle('hidden', !needSection || !p);
    const lg1 = document.getElementById('section-legend') ?? h('div'), lg2 = document.getElementById('section-legend2') ?? h('div');
    if (!p || needSection) { lg1.classList.add('hidden'); lg2.classList.add('hidden'); return; }
    const holesOn = state.holesVisible();
    if (this.showModel && state.model) modelLegend(lg1); else renderLegend(lg1, holesOn ? state.holeField : state.colorBy);
    const strip = holesOn ? state.stripField : null;
    renderLegend(lg2, strip, state.field(strip)?.label ? `◂ ${state.field(strip)!.label}` : undefined);
    // Model slice
    if (this.showModel) for (const r of this.slices) {
      ctx.imageSmoothingEnabled = false;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(r.img, this.sx(r.u0), this.sy(r.v1), (r.u1 - r.u0) * this.scale, (r.v1 - r.v0) * this.scale);
    }
    this.drawGrid();
    if (this.showModel) for (const m of state.shownModels) this.drawThin(drawn(m));
    if (this.mode === 'section') { this.drawTopo(); this.drawPicked(); this.drawPlane(); }
    this.drawCad();
    this.drawSamples();
    const names = this.drawAreas();
    this.waiting = 0;
    this.taken.push(...covered(this.canvas.parentElement!, '.map-legend'));
    this.drawHoles();
    names();
    this.drawPlanned();
    if (this.mode === 'section') this.drawValues();
    if (this.waiting && this.valueNote.classList.contains('hidden')) { this.valueNote.classList.remove('hidden'); this.valueNote.dataset.key = ''; this.valueNote.replaceChildren(h('span', null, `Zoom in to see ${this.waiting} more ${this.waiting === 1 ? 'label' : 'labels'}`)); }
    this.drawStructures();
    // Title
    ctx.fillStyle = cssVar('--c-text');
    ctx.font = '600 12px system-ui';
    const title = this.mode === 'section'
      ? `${savedNow()?.name ?? 'Section'}, A to A'  ·  az ${s!.azimuth.toFixed(0)}°  ·  centre ${s!.cx.toFixed(0)}E ${s!.cy.toFixed(0)}N  ·  ${(s!.halfWidth * 2).toFixed(0)} m wide`
      : `Level plan ${+(this.slab().mid - this.slab().half).toFixed(2)} to ${+(this.slab().mid + this.slab().half).toFixed(2)} m${state.workZ === null ? '' : `  ·  working plane ${+state.workZ.toFixed(2)} m${Math.abs(state.workZ - this.slab().mid) > this.slab().half + 1e-6 ? ', not on this plan' : ''}`}`;
    ctx.fillText(title, 12, 18);
    if (this.mode === 'section' && s) {
      ctx.fillStyle = cssVar('--c-section');
      ctx.font = '700 13px system-ui';
      ctx.fillText('A', this.sx(-s.halfLength) - 4, 36);
      ctx.fillText("A'", this.sx(s.halfLength) - 6, 36);
    }
    this.ruler.draw(ctx, ([x, y, z]) => { const [u, v] = this.project(x, y, z); return [this.sx(u), this.sy(v)]; });
    pen.draw(ctx, this.canvas, this.onPaper);
  }

  private drawGrid() {
    const ctx = this.ctx;
    const W = this.W, H = this.H;
    const uA = this.iu(0), uB = this.iu(W), vA = this.iv(H), vB = this.iv(0);
    const su = niceStep((uB - uA) / 8), svv = niceStep((vB - vA) / 6);
    ctx.strokeStyle = cssVar('--c-grid');
    ctx.fillStyle = cssVar('--c-text-2');
    ctx.font = '10px system-ui';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let u = Math.ceil(uA / su) * su; u <= uB; u += su) { const x = Math.round(this.sx(u)) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (let v = Math.ceil(vA / svv) * svv; v <= vB; v += svv) { const y = Math.round(this.sy(v)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
    for (let u = Math.ceil(uA / su) * su; u <= uB; u += su) ctx.fillText(this.mode === 'section' ? `${u.toFixed(stepDecimals(su))} m` : `${u.toFixed(stepDecimals(su))}E`, this.sx(u) + 3, H - 6);
    for (let v = Math.ceil(vA / svv) * svv; v <= vB; v += svv) if (this.sy(v) > 36) ctx.fillText(this.mode === 'section' ? `${v.toFixed(stepDecimals(svv))} RL` : `${v.toFixed(stepDecimals(svv))}N`, 4, this.sy(v) - 3);
  }

  private drawTopo() {
    const s = state.section!;
    const ctx = this.ctx;
    const a = (s.azimuth * Math.PI) / 180, trace: Pt[] = [];
    for (let i = 0; i <= 120; i++) { const u = (i / 60 - 1) * s.halfLength; trace.push([this.sx(u), this.sy(state.topoAt(s.cx + u * Math.sin(a), s.cy + u * Math.cos(a)))]); }
    const top = projectDem(state.mapLayers);
    if (top?.visible) this.marks.push({ at: { kind: 'layer', id: top.id }, line: trace, ground: true });
    if (top && state.isTarget('layer', top.id)) this.stroke(trace, 6, 0.6);
    const dem = top, tint = dem && demTint(dem), own = (!dem && state.project!.style.ground) || cssVar('--c-topo');
    ctx.strokeStyle = own;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    const n = 120;
    if (tint) { // each piece in the colour the surface has there; past its edge the ground is only estimated
      let px = 0, py = 0;
      for (let i = 0; i <= n; i++) {
        const u = -s.halfLength + (i / n) * 2 * s.halfLength, x = s.cx + u * Math.sin(a), y = s.cy + u * Math.cos(a), z = state.topoAt(x, y), qx = this.sx(u), qy = this.sy(z);
        if (i) { ctx.strokeStyle = Number.isFinite(demSample(dem, x, y)) ? rgbToHex(tint(z)) : own; ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(qx, qy); ctx.stroke(); }
        px = qx; py = qy;
      }
      return;
    }
    for (let i = 0; i <= n; i++) {
      const u = -s.halfLength + (i / n) * 2 * s.halfLength;
      const z = state.topoAt(s.cx + u * Math.sin(a), s.cy + u * Math.cos(a));
      if (i === 0) ctx.moveTo(this.sx(u), this.sy(z)); else ctx.lineTo(this.sx(u), this.sy(z));
    }
    ctx.stroke();
  }

  /** A line in the colour of what is selected. */
  private stroke(line: Pt[], width: number, alpha = 1) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalAlpha = alpha; ctx.strokeStyle = cssVar('--c-hl'); ctx.lineWidth = width; ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath(); line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
    ctx.restore();
  }

  /** The picked level as a band across the section. */
  private drawPicked() {
    const p = state.picked;
    if (!p) return;
    const ctx = this.ctx, y1 = this.sy(p.hi), y0 = this.sy(p.lo);
    ctx.save();
    ctx.fillStyle = cssVar('--c-section'); ctx.globalAlpha = 0.12; ctx.fillRect(0, y1, this.W, y0 - y1);
    ctx.globalAlpha = 0.9; ctx.strokeStyle = cssVar('--c-section'); ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(0, y1); ctx.lineTo(this.W, y1); ctx.moveTo(0, y0); ctx.lineTo(this.W, y0); ctx.stroke();
    ctx.restore();
  }

  /** The working plane as a line across the section. */
  private drawPlane() {
    const z = state.workZ;
    if (z === null) return;
    const ctx = this.ctx, y = Math.round(this.sy(z)) + 0.5, text = `Working plane ${+z.toFixed(2)} m`;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = cssVar('--accent-2'); ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.W, y); ctx.stroke();
    ctx.font = '600 11px system-ui'; ctx.textAlign = 'right'; ctx.fillText(text, this.W - 10, y - 5);
    ctx.restore();
  }

  /** Areas: their outline on a level plan, and a box from top to bottom where the section line crosses them. */
  /** Draws the outlines, and returns what writes their names once the holes are drawn. */
  private drawAreas(): () => void {
    const names: { txt: string; x: number; y: number; w: number; col: string }[] = [];
    const ctx = this.ctx, s = state.section, full = state.fullRange(), slab = this.slab();
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.font = '600 11px system-ui';
    const set = state.areas.some((a) => a.dig) ? digSetup() : undefined;
    for (const a of state.shownAreas) {
      const own = digColour(a, set), sel = state.isTarget('area', a.id), col = own && !sel ? own : cssVar(sel ? '--c-hl' : '--c-area'), o = a.outline as Pt[], shapes: [number, number][][] = [];
      if (this.mode === 'level') { if (areaRange(a, { lo: slab.mid - slab.half, hi: slab.mid + slab.half })) shapes.push(o); }
      else if (s) {
        const z = areaRange(a, { lo: Math.min(full.lo, a.lo ?? full.lo), hi: Math.max(full.hi, a.hi ?? full.hi) });
        if (z) for (const [u0, u1] of lineInside(o, [s.cx, s.cy], s.azimuth, s.halfLength)) shapes.push([[u0, z.lo], [u1, z.lo], [u1, z.hi], [u0, z.hi]]);
      }
      for (const p of shapes) {
        this.marks.push({ at: { kind: 'area', id: a.id }, line: [...p, p[0]].map(([u, v]): Pt => [this.sx(u), this.sy(v)]), inside: true });
        ctx.beginPath(); p.forEach(([u, v], i) => (i ? ctx.lineTo(this.sx(u), this.sy(v)) : ctx.moveTo(this.sx(u), this.sy(v)))); ctx.closePath();
        ctx.fillStyle = col; ctx.globalAlpha = 0.08; ctx.fill();
        ctx.globalAlpha = 1;
        if (own) { ctx.strokeStyle = cssVar('--c-area'); ctx.lineWidth = 5; ctx.stroke(); }
        ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.stroke();
        const x = Math.min(...p.map((q) => this.sx(q[0]))), y = Math.min(...p.map((q) => this.sy(q[1])));
        const w = ctx.measureText(a.name).width;
        if (names.some((q) => Math.abs(q.y - y) < 14 && x < q.x + q.w + 8 && q.x < x + w + 8)) continue; // blocks side by side on a small screen
        names.push({ txt: a.name, x, y, w, col: own && !sel ? cssVar('--c-text') : col });
        this.taken.push({ x: x + 4, y: y - 9, w });
      }
    }
    ctx.restore();
    return () => {
      ctx.save();
      ctx.lineJoin = 'round'; ctx.font = '600 11px system-ui'; ctx.lineWidth = 3; ctx.strokeStyle = cssVar('--bg-3d');
      for (const q of names) { ctx.fillStyle = q.col; ctx.strokeText(q.txt, q.x + 4, q.y - 5); ctx.fillText(q.txt, q.x + 4, q.y - 5); }
      ctx.restore();
    };
  }

  /** Planned holes inside the corridor, dashed because they are not drilled. */
  private drawPlanned() {
    if (!state.showPlanned || !state.planned.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '600 10px system-ui';
    const names: { txt: string; x: number; y: number; w: number; rank: number }[] = [];
    for (const p of state.planned) {
      const t = plannedToe(p), whole: HolePath = { holeId: p.name, md: Float64Array.of(0, p.depth), x: Float64Array.of(p.x, t[0]), y: Float64Array.of(p.y, t[1]), z: Float64Array.of(p.z, t[2]), depth: p.depth };
      const run = this.runs(whole)[0];
      if (!run) continue;
      const [a, b] = (this.mode === 'section' ? run : [0, p.depth]).map((d) => { const q = positionAt(whole, d); return this.project(q.x, q.y, q.z); });
      const seen: Pt[] = [[this.sx(a[0]), this.sy(a[1])], [this.sx(b[0]), this.sy(b[1])]];
      this.marks.push({ at: { kind: 'planned', id: p.id }, line: seen });
      if (state.isTarget('planned', p.id)) this.stroke(seen, 7, 0.7);
      ctx.strokeStyle = p.color; ctx.lineWidth = 2.5; ctx.setLineDash([5, 3]);
      ctx.beginPath(); ctx.moveTo(this.sx(a[0]), this.sy(a[1])); ctx.lineTo(this.sx(b[0]), this.sy(b[1])); ctx.stroke();
      ctx.setLineDash([]);
      if (this.mode === 'level' || run[0] === 0) { ctx.beginPath(); ctx.arc(this.sx(a[0]), this.sy(a[1]), 3.5, 0, 7); ctx.fillStyle = p.color; ctx.fill(); } // the collar
      names.push({ txt: p.name, x: this.sx(a[0]) - 6, y: this.sy(a[1]) - 9, w: ctx.measureText(p.name).width, rank: state.isTarget('planned', p.id) ? -1 : 0 });
    }
    this.write(names, '--c-text', null);
    ctx.restore();
  }

  /** Labels on their own patch, each where it covers nothing. One that had to move gets a line to its point; the rest wait for a closer look. */
  private write(tags: { txt: string; x: number; y: number; w: number; rank: number }[], colour: string, patch: string | null) {
    const ctx = this.ctx, seen = tags.filter((t) => t.x > -20 && t.x < this.W + 20 && t.y > -5 && t.y < this.H + 5), at = placeTags(seen, this.taken, this.W);
    ctx.save();
    ctx.lineWidth = 1; ctx.strokeStyle = cssVar(colour); ctx.globalAlpha = 0.6;
    ctx.beginPath();
    if (patch) at.forEach((q, i) => { if (q?.moved) { ctx.moveTo(seen[i].x, seen[i].y); ctx.lineTo(q.x > seen[i].x ? q.x - 3 : q.x + seen[i].w + 3, q.y); } });
    ctx.stroke();
    ctx.globalAlpha = 1; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    at.forEach((q, i) => {
      if (!q) { this.waiting++; return; }
      this.taken.push({ x: q.x - 3, y: q.y, w: seen[i].w + 6 });
      if (patch) { ctx.fillStyle = cssVar(patch); ctx.fillRect(q.x - 3, q.y - 7, seen[i].w + 6, 14); } else { ctx.lineWidth = 3; ctx.strokeStyle = cssVar('--bg-3d'); ctx.strokeText(seen[i].txt, q.x, q.y); }
      ctx.fillStyle = cssVar(colour); ctx.fillText(seen[i].txt, q.x, q.y);
    });
    ctx.restore();
  }

  /** Structures as short ticks showing the plane's trace (apparent dip on sections, strike on level plans). */
  private drawStructures() {
    if (!state.showStructures) return;
    const { items } = state.orientedStructures();
    if (!items.length) return;
    const ctx = this.ctx;
    const s = state.section;
    const half = 11;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    for (const it of items) {
      if (state.hiddenStructureTypes.has(it.row.type)) continue;
      const n = it.normal;
      let u: number, v: number, du: number, dv: number;
      if (this.mode === 'section' && s) {
        const a = (s.azimuth * Math.PI) / 180, sa = Math.sin(a), ca = Math.cos(a);
        const across = (it.pos.x - s.cx) * ca - (it.pos.y - s.cy) * sa;
        if (Math.abs(across) > s.halfWidth) continue;
        u = (it.pos.x - s.cx) * sa + (it.pos.y - s.cy) * ca; v = it.pos.z;
        if (Math.abs(u) > s.halfLength) continue;
        // Trace of the plane in the section = plane normal x section normal.
        const sn = [ca, -sa, 0];
        const d = [n[1] * sn[2] - n[2] * sn[1], n[2] * sn[0] - n[0] * sn[2], n[0] * sn[1] - n[1] * sn[0]];
        du = d[0] * sa + d[1] * ca; dv = d[2];
      } else if (this.mode === 'level') {
        if (Math.abs(it.pos.z - this.slab().mid) > this.slab().half) continue;
        u = it.pos.x; v = it.pos.y;
        du = -n[1]; dv = n[0]; // strike direction
      } else continue;
      const L = Math.hypot(du, dv);
      if (L < 1e-6) continue;
      const kx = (du / L) * half, ky = (dv / L) * half;
      const X = this.sx(u), Y = this.sy(v);
      ctx.strokeStyle = structureColor(it.row.type);
      ctx.beginPath();
      ctx.moveTo(X - kx, Y + ky);
      ctx.lineTo(X + kx, Y - ky);
      ctx.stroke();
      if (this.mode === 'level') { // small dip tick toward the dip direction
        const tx = n[0], ty = n[1], tl = Math.hypot(tx, ty) || 1;
        ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X + (tx / tl) * 5, Y - (ty / tl) * 5); ctx.stroke();
      }
    }
  }

  /** DXF lines and 3D faces cut by the section (or level slab). */
  private drawCad() {
    const layers = state.mapLayers.filter((l): l is LinesLayer => l.kind === 'lines' && l.visible);
    if (!layers.length) return;
    const ctx = this.ctx;
    const s = state.section;
    ctx.save();
    if (this.mode === 'section' && s) { ctx.beginPath(); ctx.rect(this.sx(-s.halfLength), 0, 2 * s.halfLength * this.scale, this.H); ctx.clip(); } // the section ends at A and A'
    for (const L of layers) {
      let tr;
      if (this.mode === 'section' && s) {
        const a = (s.azimuth * Math.PI) / 180, sa = Math.sin(a), ca = Math.cos(a);
        tr = traceLines(L, (x, y) => (x - s.cx) * ca - (y - s.cy) * sa, s.halfWidth,
          (x, y, z) => [(x - s.cx) * sa + (y - s.cy) * ca, z],
          (x, y, z) => (L.draped || !Number.isFinite(z) ? state.topoAt(x, y) : z));
      } else if (this.mode === 'level') {
        const rl = this.slab().mid;
        tr = traceLines(L, (_x, _y, z) => z - rl, this.slab().half, (x, y) => [x, y], (_x, _y, z) => (L.draped || !Number.isFinite(z) ? rl : z));
      } else continue;
      const chosen = state.isTarget('layer', L.id) ? new Set(itemsOfAll(L, state.partsOf(L.id))) : null, at: Target = { kind: 'layer', id: L.id };
      tr.segItems.forEach((item, i) => {
        const o = 5 * i, line: Pt[] = [[this.sx(tr.segs[o]), this.sy(tr.segs[o + 1])], [this.sx(tr.segs[o + 2]), this.sy(tr.segs[o + 3])]];
        this.marks.push({ at, line, item });
        if (chosen?.has(item)) this.stroke(line, 6);
      });
      tr.ptItems.forEach((item, i) => {
        const x = this.sx(tr.pts[3 * i]), y = this.sy(tr.pts[3 * i + 1]);
        this.marks.push({ at, line: [[x, y]], item, dot: true });
        if (chosen?.has(item)) this.stroke([[x, y], [x, y]], 11);
      });
      ctx.globalAlpha = L.opacity;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      for (let i = 0; i < tr.segs.length; i += 5) {
        ctx.strokeStyle = L.groupColors[tr.segs[i + 4]];
        ctx.beginPath();
        ctx.moveTo(this.sx(tr.segs[i]), this.sy(tr.segs[i + 1]));
        ctx.lineTo(this.sx(tr.segs[i + 2]), this.sy(tr.segs[i + 3]));
        ctx.stroke();
      }
      for (let i = 0; i < tr.pts.length; i += 3) {
        ctx.fillStyle = L.groupColors[tr.pts[i + 2]];
        ctx.beginPath();
        ctx.arc(this.sx(tr.pts[i]), this.sy(tr.pts[i + 1]), 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /** Surface samples within the width of the section, or in the level. */
  private drawSamples() {
    const ctx = this.ctx, s = state.section, half = this.mode === 'section' && s ? s.halfWidth : this.slab().half;
    for (const l of state.mapLayers) {
      if (l.kind !== 'points' || !l.visible) continue;
      const colour = state.sampleColour(l), r = 3.5 * (l.size ?? 1);
      ctx.globalAlpha = l.opacity; ctx.lineWidth = 0.8; ctx.strokeStyle = cssVar('--c-collar-edge');
      const all = state.isTarget('layer', l.id), picked = new Set(state.partsOf(l.id).map((p) => p.row));
      for (const [row, q] of l.rows.entries()) {
        let [u, v, off] = this.project(q.x, q.y, q.z ?? 0);
        if (this.mode === 'section' && s) { if (Math.abs(off) > half || Math.abs(u) > s.halfLength) continue; if (q.z === null) v = state.topoAt(q.x, q.y); } else { if (q.z === null) off = state.topoAt(q.x, q.y) - this.slab().mid; if (Math.abs(off) > half) continue; }
        const x = this.sx(u), y = this.sy(v);
        this.marks.push({ at: { kind: 'layer', id: l.id }, line: [[x, y]], row, dot: true });
        if (all && (!picked.size || picked.has(row))) this.stroke([[x, y], [x, y]], 2 * r + 6);
        ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = colour(q) ?? PLAIN; ctx.fill(); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
  }

  private drawHoles() {
    const ctx = this.ctx;
    if (!state.holesVisible()) return;
    const ref = state.holeField, f = state.field(ref);
    const ref2 = state.stripField, f2 = state.field(ref2);
    const ints = new Map<string, Intercept[]>();
    const ip = state.intercept;
    const fi = state.field(ip.field);
    if (this.showIntercepts && fi && fi.kind === 'numeric') {
      for (const it of calcIntercepts(fi.table, fi.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: null })) {
        let a = ints.get(it.holeId);
        if (!a) ints.set(it.holeId, (a = []));
        a.push(it);
      }
    }
    const labels: { x: number; y: number; w: number; rank: number; txt: string }[] = [];
    const names: { x: number; y: number; txt: string; sel: boolean; alpha: number }[] = [];
    // Distance of each hole from the section plane: far holes are drawn first and faded,
    // so holes on the line stand out and neighbours projected from the corridor read as "behind".
    const halfW = this.mode === 'section' && state.section ? state.section.halfWidth : 1;
    const seen = new Set<string>();
    const order = state.shownCollars()
      .filter((c) => { if (seen.has(c.holeId)) return false; seen.add(c.holeId); return state.paths.has(c.holeId); })
      .map((c) => {
        const path = state.paths.get(c.holeId)!;
        let dmin = Infinity, side = 0;
        for (let i = 0; i < path.md.length; i++) { const q = this.project(path.x[i], path.y[i], path.z[i])[2]; if (side && Math.sign(q) !== side) dmin = 0; side = Math.sign(q); dmin = Math.min(dmin, Math.abs(q)); }
        return { c, d: dmin };
      })
      .sort((x, y) => y.d - x.d);
    for (const { c, d: dist } of order) {
      const path = state.paths.get(c.holeId)!;
      const sel = state.holeSel(c.holeId), runs = this.runs(path);
      ctx.globalAlpha = this.mode === 'section' && !sel ? Math.max(0.3, 1 - 0.7 * Math.min(1, dist / Math.max(1, halfW))) : 1;
      // Trace
      let first: [number, number] | null = null;
      if (sel) {
        // highlight halo behind the selected hole
        ctx.save();
        ctx.strokeStyle = cssVar('--c-hl');
        ctx.globalAlpha = 0.35;
        ctx.lineWidth = 22;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const halo = this.mode === 'level' ? [this.line(path, 0, 1e-6)] : runs.map(([a, b]) => this.line(path, a, b));
        for (const l of halo) l.forEach(([X, Y], i) => { if (!i) { ctx.moveTo(X, Y); ctx.lineTo(X + 0.1, Y); } else ctx.lineTo(X, Y); });
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = sel ? cssVar('--c-hl') : cssVar('--c-trace');
      ctx.lineWidth = sel ? 2 : 1;
      ctx.beginPath();
      for (const [a, b] of runs) this.line(path, a, b).forEach(([X, Y], i) => { if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); first ??= [X, Y]; });
      if (this.mode === 'section') ctx.stroke();
      if (!runs.length && this.mode === 'section') { ctx.globalAlpha = 1; continue; }
      const drawCol = (refX: string | null, fx: ReturnType<typeof state.field>, side: number) => {
        if (!refX || !fx) return;
        for (const row of state.rowsFor(refX, c.holeId)) {
          const rgb = state.colorOf(refX, row.values[fx.column]);
          if (!rgb) continue;
          // Only the part of the interval that is on this section or level, where the hole really is.
          const parts = row.to <= path.md[path.md.length - 1] ? runs.map(([p, q]) => [Math.max(p, row.from), Math.min(q, row.to)]).filter(([p, q]) => q - p > 1e-6) : this.runs(path, row.from, row.to);
          for (const [from, to] of parts) {
            const a = positionAt(path, from), b = positionAt(path, to);
            const pa = this.project(a.x, a.y, a.z), pb = this.project(b.x, b.y, b.z);
            let ax = this.sx(pa[0]), ay = this.sy(pa[1]), bx = this.sx(pb[0]), by = this.sy(pb[1]);
            if (this.mode === 'level') {
              ctx.fillStyle = rgbToHex(rgb);
              ctx.beginPath();
              ctx.arc((ax + bx) / 2 + side * 5, (ay + by) / 2, 5, 0, Math.PI * 2);
              ctx.fill();
              this.drawn.push({ holeId: c.holeId, row, ax: (ax + bx) / 2, ay: (ay + by) / 2, bx: (ax + bx) / 2, by: (ay + by) / 2 });
              continue;
            }
            const dx = bx - ax, dy = by - ay;
            const len = Math.hypot(dx, dy) || 1;
            const nx = (-dy / len) * side * 5, ny = (dx / len) * side * 5;
            ax += nx; ay += ny; bx += nx; by += ny;
            ctx.strokeStyle = rgbToHex(rgb);
            ctx.lineWidth = 7;
            ctx.lineCap = 'butt';
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by + (Math.abs(dy) < 0.5 ? 0.5 : 0));
            ctx.stroke();
            this.drawn.push({ holeId: c.holeId, row, ax, ay, bx, by });
          }
        }
      };
      drawCol(ref, f, 1);
      drawCol(ref2, f2, -1);
      if (this.mode === 'section' && ints.has(c.holeId) && fi) {
        for (const { it, run } of ints.get(c.holeId)!.flatMap((q) => { const r = this.runs(path, q.from, q.to)[0]; return r ? [{ it: q, run: r }] : []; })) {
          const m = positionAt(path, (run[0] + run[1]) / 2);
          const [u, v] = this.project(m.x, m.y, m.z);
          const tw = state.trueWidth(it);
          labels.push({ x: this.sx(u), y: this.sy(v), w: 0, rank: -it.length * it.grade * (sel ? 1e6 : 1), txt: `${it.length.toFixed(0)}m${tw === null ? '' : ` (true ${tw.toFixed(0)}m)`} @ ${it.grade.toFixed(2)}${fi.unit ? ' ' + fi.unit : ''}` });
        }
      }
      // Label
      const lab = this.mode === 'level' ? (() => { const [u, v] = this.project(c.x, c.y, c.z); return [this.sx(u), this.sy(v)] as [number, number]; })() : first;
      if (lab && state.showLabels) {
        names.push({ txt: c.holeId, x: lab[0] + 4, y: lab[1] - 6, sel, alpha: ctx.globalAlpha });
      }
      if (this.mode === 'level') {
        const [u, v] = this.project(c.x, c.y, c.z);
        ctx.strokeStyle = cssVar('--c-trace-2');
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(this.sx(u), this.sy(v), 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    // Names after every hole, so no dot covers them; one that would cover another waits. The selected hole goes first.
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = cssVar('--bg-3d');
    for (const q of names.sort((m, k) => Number(k.sel) - Number(m.sel) || k.alpha - m.alpha)) {
      ctx.font = q.sel ? '700 12px system-ui' : '11px system-ui';
      const w = ctx.measureText(q.txt).width;
      if (this.taken.some((r) => Math.abs(r.y - q.y + 4) < 12 && q.x < r.x + r.w + 3 && r.x < q.x + w + 3)) continue;
      this.taken.push({ x: q.x, y: q.y - 4, w });
      ctx.globalAlpha = q.alpha;
      ctx.strokeText(q.txt, q.x, q.y);
      ctx.fillStyle = cssVar(q.sel ? '--c-hl' : '--c-text');
      ctx.fillText(q.txt, q.x, q.y);
    }
    ctx.globalAlpha = 1;
    // Intercept annotations last so they sit on top
    ctx.font = '600 10px system-ui';
    for (const l of labels) l.w = ctx.measureText(l.txt).width;
    this.write(labels, '--c-intercept', '--c-label-bg');
  }

  /** The data of each interval beside it, holes nearest the section first. */
  private drawValues() {
    if (!state.showValues || !state.holesVisible()) return;
    const ctx = this.ctx, fields = state.valueFields(), on = (q: number[]) => q[0] >= 0 && q[0] <= this.W && q[1] >= 0 && q[1] <= this.H, half = Math.max(1, state.section?.halfWidth ?? 1), spots: ValueSpot[] = [];
    let small = 0;
    for (const c of state.shownCollars()) {
      const path = state.paths.get(c.holeId);
      const runs = path ? this.runs(path) : [];
      if (!path || !runs.length) continue;
      const sel = state.holeSel(c.holeId);
      for (const v of state.valuesOf(c.holeId, fields)) for (const [p0, p1] of runs) {
        const from = Math.max(p0, v.a), to = Math.min(p1, v.b);
        if (to - from < 1e-6) continue;
        const at = (d: number) => { const p = positionAt(path, d), [u, w, far] = this.project(p.x, p.y, p.z); return [this.sx(u), this.sy(w), Math.abs(far)]; };
        if ((to - from) * this.scale < MIN_LENGTH) { if (!small && on(at((from + to) / 2))) small++; continue; }
        const a = at(from), b = at(to), long = Math.hypot(b[0] - a[0], b[1] - a[1]);
        // A long interval whose middle is off the screen is named where it can be seen.
        const q = (long > 60 ? [0.5, 0.375, 0.625, 0.25, 0.75, 0.125, 0.875, 0.05, 0.95] : [0.5]).map((t) => at(from + (to - from) * t)).find(on);
        if (!q) continue;
        if (long < MIN_LENGTH) { small++; continue; }
        const flat = Math.abs(b[0] - a[0]) > 1.5 * Math.abs(b[1] - a[1]), w = textWidth(ctx, v.text);
        spots.push({ x: flat ? q[0] - w / 2 : q[0] + 13, y: flat ? q[1] - 15 : q[1], w, parts: v.parts, sel, rank: q[2] - (sel ? 1e9 : 0), alpha: sel ? 1 : Math.max(0.45, 1 - 0.55 * Math.min(1, q[2] / half)) });
      }
    }
    const { shown, waiting } = placeValues(spots, this.taken);
    writeValues(ctx, shown, fields);
    valuesNote(this.valueNote, small + waiting + this.waiting);
  }

  private bindPanZoom() {
    bindPointer(this.canvas, {
      busy: () => this.ruler.on || pen.on,
      menu: (e) => { const p = this.measurable ? this.groundAt(e) : null; if (p) this.onMenu({ x: e.clientX, y: e.clientY, ...this.under(e, p), p }); },
      move: (dx, dy) => { this.u0 -= dx / this.scale; this.v0 += dy / this.scale; this.draw(); },
      box: (b) => {
        const by = new Map<string, [number, number][][]>();
        for (const d of this.drawn) { const l = by.get(d.holeId) ?? []; l.push([[d.ax, d.ay], [d.bx, d.by]]); by.set(d.holeId, l); }
        const ids = [...by].filter(([, l]) => (b.touch ? l.some((q) => boxTakes(b, q)) : l.every((q) => boxTakes(b, q)))).map(([id]) => ({ kind: 'hole' as const, id }));
        if (b.add) state.setTargets([...state.targets, ...ids.filter((t) => !state.isTarget('hole', t.id))], state.parts); else state.setTargets(ids);
      },
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      const u = this.iu(px), v = this.iv(py);
      this.scale *= Math.exp(-e.deltaY * 0.0015);
      this.u0 = u - (px - this.W / 2) / this.scale;
      this.v0 = v - (this.H / 2 - py) / this.scale;
      this.draw();
    }, { passive: false });
    let finger: { x: number; y: number } | null = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (pen.mode !== 'corners' || e.button !== 0 || moveKey(e)) return;
      const r = this.canvas.getBoundingClientRect();
      if (!pen.grab(e.clientX - r.left, e.clientY - r.top, this.onPaper, this.groundAt(e))) return;
      e.stopImmediatePropagation(); this.canvas.setPointerCapture(e.pointerId);
    });
    const drop = () => { if (pen.dragging) pen.drop(); };
    this.canvas.addEventListener('pointerup', drop); this.canvas.addEventListener('pointercancel', drop);
    this.canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') finger = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', () => { finger = null; });
    this.canvas.addEventListener('pointermove', (e) => {
      if (finger) { this.u0 -= (e.clientX - finger.x) / this.scale; this.v0 += (e.clientY - finger.y) / this.scale; finger = { x: e.clientX, y: e.clientY }; this.draw(); return; }
      if (pen.dragging) { pen.drag(this.snapAt(e, true)?.p ?? this.groundAt(e)); this.track(e); return; }
      if (pen.on) { const r = this.canvas.getBoundingClientRect(), q = this.snapAt(e); this.tip.classList.add('hidden'); pen.follow(this.canvas, q?.px ?? [e.clientX - r.left, e.clientY - r.top], !!q); }
      else if (this.ruler.on) { const r = this.canvas.getBoundingClientRect(); this.tip.classList.add('hidden'); this.ruler.follow(e.clientX - r.left, e.clientY - r.top); } else this.hover(e);
      this.track(e);
    });
    this.canvas.addEventListener('click', (e) => { if (pen.on) { const p = this.snapAt(e)?.p ?? this.groundAt(e); if (pen.drawing && p) pen.add(p); return; } if (this.ruler.on) { const p = this.groundAt(e); if (p) this.ruler.add(p); return; } this.choose(e); });
    this.canvas.addEventListener('pointerleave', () => { this.tip.classList.add('hidden'); cursor.set(null); pen.leave(); });
  }

  /** Tell the bottom bar where the pointer is, in mine coordinates. */
  private track(e: PointerEvent) {
    const p = this.groundAt(e);
    if (p) cursor.set(this.mode === 'level' ? { x: p[0], y: p[1], z: state.picked?.lo ?? state.level.rl, at: state.level.rl } : { x: p[0], y: p[1], z: p[2] }, 'section');
  }
  /** The place in the ground under the pointer: on the section itself, or on the level. */
  private groundAt(e: MouseEvent): [number, number, number] | null {
    const r = this.canvas.getBoundingClientRect(), u = this.iu(e.clientX - r.left), v = this.iv(e.clientY - r.top), s = state.section;
    if (this.mode === 'level') return [u, v, (pen.on ? state.workZ : null) ?? state.level.rl];
    if (!s) return null;
    const a = (s.azimuth * Math.PI) / 180;
    return [s.cx + u * Math.sin(a), s.cy + u * Math.cos(a), v];
  }

  /** Pixels of a point, or null when it is not on this section or level. */
  private onPaper = ([x, y, z]: P3): [number, number] | null => {
    if (this.mode === 'section' && !state.section) return null;
    const [u, v, w] = this.project(x, y, z);
    return Math.abs(w) > (this.mode === 'section' ? state.section!.halfWidth : this.slab().half) + 0.01 && !(this.mode === 'level' && pen.on && this.onPlane(z)) ? null : [this.sx(u), this.sy(v)];
  };
  /** At the height of the working plane. Always false without one. */
  private onPlane(z: number): boolean { return state.workZ !== null && Math.abs(z - state.workZ) < 0.005; }
  /** The logged contact, hole end or line corner next to the pointer, at its true place in the ground. `moving`: the corner that is held does not count. */
  private snapAt(e: MouseEvent, moving = false): { p: P3; px: [number, number] } | null {
    if (!pen.snap) return null;
    const r = this.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = 10, out: { p: P3; px: [number, number] } | null = null;
    const consider = (p: P3) => { if (this.mode === 'level' && state.workZ !== null && !this.onPlane(p[2])) return; const px = this.onPaper(p); if (!px) return; const d = Math.hypot(px[0] - x, px[1] - y); if (d < best) { best = d; out = { p, px }; } };
    for (const p of pen.points.slice(0, 1)) if (pen.points.length > 2 && pen.mode === 'outline') consider(p);
    for (const d of this.drawn) {
      if (Math.min(d.ax, d.bx) > x + 10 || Math.max(d.ax, d.bx) < x - 10 || Math.min(d.ay, d.by) > y + 10 || Math.max(d.ay, d.by) < y - 10) continue;
      const path = state.paths.get(d.holeId);
      if (path) for (const m of [d.row.from, d.row.to]) { const q = positionAt(path, m); consider([q.x, q.y, q.z]); }
    }
    for (const l of state.mapLayers) if (l.kind === 'lines' && l.visible && !l.draped && l.xyz.length < 60000) {
      const own = moving && l.id === pen.into && pen.held ? l.starts[pen.held.k] + pen.held.i : -1;
      for (let i = 0; i < l.xyz.length / 3; i++) if (i !== own && Number.isFinite(l.xyz[i * 3 + 2])) consider([l.xyz[i * 3], l.xyz[i * 3 + 1], l.xyz[i * 3 + 2]]);
    }
    return out;
  }

  /** A click: select what is there, or nothing. */
  private choose(e: MouseEvent) {
    const p = this.measurable ? this.groundAt(e) : null, t = p && this.under(e, p, e.shiftKey);
    const again = t?.ground && t.hit && 'id' in t.hit && state.isTarget(t.hit.kind, t.hit.id);
    state.pick(again ? null : t?.hit ?? null, e.shiftKey, t?.piece);
  }

  /** Set by the shell: a right-click that did not move. */
  onMenu: (s: Spot) => void = () => {};
  /** What is meant by a click here: a hole, then the nearest sample, line or face, then what lies under the pointer. `only`: leave out blocks and the ground, as with Shift. */
  private under(e: MouseEvent, [x, y, z]: P3, only = false): { hit: Target | null; piece?: Piece; ground?: boolean } {
    const hole = this.hitTest(e);
    if (hole) return { hit: { kind: 'hole', id: hole.holeId } };
    const r = this.canvas.getBoundingClientRect(), px: Pt = [e.clientX - r.left, e.clientY - r.top], s = state.section;
    const past = this.mode === 'section' && !!s && Math.abs(this.iu(px[0])) > s.halfLength; // nothing is drawn beyond A and A'
    const nearest = (reach: number, fits: (m: SectionView['marks'][number]) => boolean) => {
      let best: SectionView['marks'][number] | null = null;
      for (const m of past ? [] : this.marks) {
        if (!fits(m)) continue;
        const [a, b] = [m.line[0], m.line[1] ?? m.line[0]];
        if (m.line.length < 3 && (Math.min(a[0], b[0]) > px[0] + reach || Math.max(a[0], b[0]) < px[0] - reach || Math.min(a[1], b[1]) > px[1] + reach || Math.max(a[1], b[1]) < px[1] - reach)) continue;
        const d = m.line.length > 1 ? offLine(px, m.line) : Math.hypot(a[0] - px[0], a[1] - px[1]);
        if (d < reach) { reach = d; best = m; }
      }
      return best;
    };
    const m = nearest(9, (q) => q.row !== undefined) ?? nearest(7, (q) => !q.ground);
    if (m) {
      const l = m.at.kind === 'layer' ? state.mapLayers.find((q) => 'id' in m.at && q.id === m.at.id) : undefined;
      return { hit: m.at, piece: l?.kind === 'points' ? { id: l.id, row: m.row } : l?.kind === 'lines' && m.item !== undefined ? pieceAt(l, m.item) : undefined };
    }
    const area = past ? undefined : [...this.marks].reverse().find((q) => q.inside && pointInPoly(px[0], px[1], q.line)), dig = area && state.areas.some((a) => a.dig && 'id' in area.at && a.id === area.at.id);
    if (area && dig) return { hit: area.at };
    const ground = only ? null : nearest(6, (q) => !!q.ground);
    if (ground) return { hit: ground.at, ground: true };
    if (this.showModel && !only) for (const m of [...state.shownModels].reverse()) { const colour = blockColour(drawn(m)); if (gradeAt(drawn(m), x, y, z, (v) => colour(v) !== null) !== null) return { hit: { kind: 'model', id: m.id }, piece: { id: m.id, at: [x, y, z] } }; }
    if (area) return { hit: area.at };
    let small = Infinity, hit: Target | null = null, piece: Piece | undefined;
    if (this.mode === 'level') for (const l of state.mapLayers) { // inside a closed line that is drawn on this level: the smallest one
      if (l.kind !== 'lines' || !l.visible || x < l.bbox[0] || x > l.bbox[3] || y < l.bbox[1] || y > l.bbox[4]) continue;
      for (const k of new Set(this.marks.flatMap((q) => ('id' in q.at && q.at.id === l.id && !q.dot && q.item !== undefined && l.kinds[q.item] === 1 ? [q.item] : [])))) {
        const pts: Pt[] = [];
        for (let i = l.starts[k]; i < l.starts[k + 1]; i++) pts.push([l.xyz[3 * i], l.xyz[3 * i + 1]]);
        if (pointInPoly(x, y, pts) && polyArea(pts) < small) { small = polyArea(pts); hit = { kind: 'layer', id: l.id }; piece = pieceAt(l, k); }
      }
    }
    return { hit, piece };
  }

  private hitTest(e: MouseEvent): DrawnInterval | null {
    const rect = this.canvas.getBoundingClientRect();
    const px = e.clientX - rect.left, py = e.clientY - rect.top;
    let best: DrawnInterval | null = null, bd = 7;
    for (const d of this.drawn) {
      const dx = d.bx - d.ax, dy = d.by - d.ay;
      const l2 = dx * dx + dy * dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px - d.ax) * dx + (py - d.ay) * dy) / l2)) : 0;
      const dd = Math.hypot(px - (d.ax + t * dx), py - (d.ay + t * dy));
      if (dd < bd) { bd = dd; best = d; }
    }
    return best;
  }

  private hover(e: PointerEvent) {
    const hit = this.hitTest(e);
    if (!hit) { this.tip.classList.add('hidden'); return; }
    const rect = this.canvas.getBoundingClientRect();
    const parts: Node[] = [h('b', null, hit.holeId), h('div', null, `${hit.row.from}–${hit.row.to} m`)];
    for (const [k, v] of Object.entries(hit.row.values)) if (v !== null && v !== undefined) { const n = toNumber(v); parts.push(h('div', null, `${k}: ${typeof v === 'number' && n !== null ? n : v}`)); }
    this.tip.replaceChildren(...parts);
    this.tip.style.left = `${e.clientX - rect.left + 14}px`;
    this.tip.style.top = `${e.clientY - rect.top + 10}px`;
    this.tip.classList.remove('hidden');
  }

  exportPng() { this.picture().toBlob((b) => b && download(`${this.mode}-${Date.now()}.png`, b)); }

  picture(): HTMLCanvasElement {
    const out = document.createElement('canvas');
    out.width = this.canvas.width; out.height = this.canvas.height;
    const c = out.getContext('2d')!;
    c.fillStyle = cssVar('--bg-3d');
    c.fillRect(0, 0, out.width, out.height);
    c.drawImage(this.canvas, 0, 0);
    return out;
  }
}
