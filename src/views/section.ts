import { structureColor } from './structures';
import { demSample, demTint, projectDem, traceLines } from '../core/layers';
import type { LinesLayer } from '../core/types';
import { cssVar, onThemeChange } from '../ui/theme';
import { gridBox, toGrid } from '../core/grid';
import { positionAt, surveyWarning } from '../core/desurvey';
import { runsWithin } from '../core/inside';
import { hexToRgb, rgbToHex } from '../core/color';
import { blockColour } from './blockDraw';
import { removeTarget } from '../ui/remove';
import { cursor } from '../ui/cursor';
import { icon } from '../ui/icons';
import { bindPointer, boxTakes } from '../ui/move';
import { tip } from '../ui/tip';
import { areaRange, lineInside, plannedToe, type Pt } from '../core/mine';
import { calcIntercepts, toNumber } from '../core/intervals';
import type { HolePath, Intercept, IntervalRow } from '../core/types';
import { state } from '../state';
import { download, h, numInput } from '../ui/dom';
import { guessedNote, renderLegend } from '../ui/legend';
import { niceStep } from './three3d';
import { stepDecimals } from '../core/steps';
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
  private sliceImg: HTMLCanvasElement | null = null;
  private sliceRect: { u0: number; u1: number; v0: number; v1: number } | null = null;
  private showModel = true;
  private showIntercepts = true;
  private drawn: DrawnInterval[] = [];
  /** Names and intercepts written so far, which values must not cover. */
  private taken: Taken[] = [];
  private valueNote = h('div', { class: 'values-note hidden' });
  private tip: HTMLElement;
  private controls: HTMLElement;
  private dpr = 1;
  private fittedKey = '';
  private sized = false;
  private empty: HTMLElement;

  constructor() {
    this.canvas = h('canvas', { class: 'section-canvas' });
    this.ctx = this.canvas.getContext('2d')!;
    this.tip = h('div', { class: 'pick-info hidden' });
    this.controls = h('div', { class: 'view-toolbar wrap' });
    this.empty = h('div', { class: 'empty-state hidden' }, h('div', { class: 'box' },
      h('h3', null, 'No section drawn yet'),
      h('div', null, 'Draw a line across your holes on the map. You can also open a hole log and use “Section through this hole”.'),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn primary', onclick: () => this.onDraw() }, 'Draw a section on the map'),
        h('button', { class: 'btn', onclick: () => { this.mode = 'level'; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); } }, 'Show a level plan instead'),
      ),
    ));
    this.el = h('div', { class: 'view section-view' }, this.controls, h('div', { class: 'canvas-host' }, this.canvas, this.empty, this.valueNote, this.tip, h('div', { class: 'map-legend', id: 'section-legend' }), h('div', { class: 'map-legend second', id: 'section-legend2' })));
    new ResizeObserver(() => this.resize()).observe(this.canvas.parentElement!);
    this.bindPanZoom();
    state.on('project', () => { this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.draw(); });
    state.on('section', () => { this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); });
    state.on('model', () => { this.renderControls(); this.rebuildSlice(); this.draw(); });
    state.on('style', () => { this.rebuildSlice(); this.draw(); });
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

  activate() { this.resize(); }

  private renderControls() {
    const s = state.section;
    const c = this.controls;
    c.replaceChildren();
    const modeSel = h('select', { 'aria-label': 'Kind of section' }, h('option', { value: 'section', selected: this.mode === 'section' }, 'Cross-section'), h('option', { value: 'level', selected: this.mode === 'level' }, 'Level plan'));
    modeSel.addEventListener('change', () => { this.mode = modeSel.value as Mode; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); });
    c.append(modeSel);
    if (this.mode === 'section' && s) {
      const upd = (patch: Partial<typeof s>) => { state.section = { ...s, ...patch }; state.emit('section'); };
      const spacing = Math.max(5, Math.round(Math.max(0, ...state.holeSets.filter((q) => state.setCount(q.id) > 1).map((q) => state.holeSpacing(q.id))) || 50));
      const a = (s.azimuth * Math.PI) / 180;
      const step = (dir: number) => upd({ cx: s.cx + Math.cos(a) * spacing * dir, cy: s.cy - Math.sin(a) * spacing * dir });
      c.append(
        h('label', { class: 'inline' }, 'Azimuth', numInput(Math.round(s.azimuth), (v) => upd({ azimuth: ((v % 360) + 360) % 360 }), { style: 'width:64px' })),
        h('button', { class: 'btn small', title: 'Rotate 90°', onclick: () => upd({ azimuth: (s.azimuth + 90) % 360 }) }, icon('turn', 13), '90°'),
        h('label', { class: 'inline', title: 'Total width of the corridor; holes inside it are shown' }, 'Width', numInput(Math.round(s.halfWidth * 2), (v) => upd({ halfWidth: Math.max(1, v / 2) }), { style: 'width:60px' }), 'm'),
        h('button', { class: 'btn small square', title: `Step section ${spacing} m back`, 'aria-label': 'Step back', onclick: () => step(-1) }, icon('left', 13)),
        h('button', { class: 'btn small square', title: `Step section ${spacing} m forward`, 'aria-label': 'Step forward', onclick: () => step(1) }, icon('right', 13)),
      );
      c.append(h('button', { class: 'btn small', title: 'Remove this section', onclick: () => removeTarget({ kind: 'section' }) }, icon('trash', 13), 'Remove'));
    } else if (this.mode === 'level' && state.project) {
      c.append(h('span', { class: 'hint' }, 'Pick the level in the bar below.'));
    } else return;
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

  fit() { this.fittedKey = ''; this.fitIfNeeded(true); this.draw(); }

  /** Switch between the cross-section and the level plan. */
  show(mode: Mode) { if (this.mode === mode) return; this.mode = mode; this.fittedKey = ''; this.renderControls(); this.rebuildSlice(); this.fitIfNeeded(true); this.draw(); }
  /** True once the view has been drawn. */
  get ready(): boolean { return this.sized; }
  get shown(): Mode { return this.mode; }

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

  private rebuildSlice() {
    this.sliceImg = null;
    this.sliceRect = null;
    const r = state.model, meta = state.modelMeta, s = state.section;
    if (!r || !meta || (this.mode === 'section' && !s)) return;
    const g = r.grid;
    const blockAt = (x: number, y: number, z: number): number => {
      const [gx, gy] = toGrid(g, x, y), ix = Math.round((gx - g.ox) / g.dx), iy = Math.round((gy - g.oy) / g.dy), iz = Math.round((z - g.oz) / g.dz);
      if (ix < 0 || iy < 0 || iz < 0 || ix >= g.nx || iy >= g.ny || iz >= g.nz) return -1;
      return (iz * g.ny + iy) * g.nx + ix;
    };
    let nu: number, nv: number, u0: number, u1: number, v0: number, v1: number;
    let world: (i: number, j: number) => [number, number, number];
    if (this.mode === 'section' && s) {
      const a = (s.azimuth * Math.PI) / 180;
      const st = Math.min(g.dx, g.dy) / 2;
      u0 = -s.halfLength; u1 = s.halfLength; v0 = g.oz - g.dz / 2; v1 = g.oz + (g.nz - 0.5) * g.dz;
      nu = Math.min(1500, Math.ceil((u1 - u0) / st)); nv = Math.min(1000, Math.ceil((v1 - v0) / (g.dz / 2)));
      world = (i, j) => { const u = u0 + ((i + 0.5) / nu) * (u1 - u0); return [s.cx + u * Math.sin(a), s.cy + u * Math.cos(a), v1 - ((j + 0.5) / nv) * (v1 - v0)]; };
    } else {
      [u0, v0, u1, v1] = gridBox(g);
      nu = g.nx; nv = g.ny;
      if (g.rot) { const st = Math.max(Math.min(g.dx, g.dy) / 4, Math.max(u1 - u0, v1 - v0) / 2000); nu = Math.ceil((u1 - u0) / st); nv = Math.ceil((v1 - v0) / st); }
      world = (i, j) => [u0 + ((i + 0.5) / nu) * (u1 - u0), v1 - ((j + 0.5) / nv) * (v1 - v0), state.level.rl];
    }
    const cv = document.createElement('canvas');
    cv.width = nu; cv.height = nv;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(nu, nv);
    const colour = blockColour(state.activeModel()!), seen = new Map<string, [number, number, number]>();
    let any = false;
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const [x, y, z] = world(i, j);
      const b = blockAt(x, y, z);
      if (b < 0) continue;
      const v = r.values[b];
      const hex = colour(v);
      if (!hex) continue;
      let rgb = seen.get(hex);
      if (!rgb) seen.set(hex, (rgb = hexToRgb(hex)));
      const o = (j * nu + i) * 4;
      img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = 150;
      any = true;
    }
    if (!any) return;
    ctx.putImageData(img, 0, 0);
    this.sliceImg = cv;
    this.sliceRect = { u0, u1, v0, v1 };
  }

  draw() {
    const ctx = this.ctx;
    const W = this.W, H = this.H;
    if (!W) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.drawn = [];
    this.taken = [];
    this.valueNote.classList.add('hidden');
    const s = state.section;
    const p = state.project;
    const needSection = this.mode === 'section' && !s;
    this.empty.classList.toggle('hidden', !needSection || !p);
    const lg1 = document.getElementById('section-legend') ?? h('div'), lg2 = document.getElementById('section-legend2') ?? h('div');
    if (!p || needSection) { lg1.classList.add('hidden'); lg2.classList.add('hidden'); return; }
    const holesOn = state.holesVisible();
    const on = this.showModel ? state.modelMeta : null;
    if (on) renderLegend(lg1, on.field, `${state.activeModel()!.name}, ${on.label}`); else renderLegend(lg1, holesOn ? state.holeField : state.colorBy);
    guessedNote(lg1, this.mode === 'level');
    const strip = holesOn ? state.stripField : null;
    renderLegend(lg2, strip, state.field(strip)?.label ? `◂ ${state.field(strip)!.label}` : undefined);
    // Model slice
    if (this.showModel && this.sliceImg && this.sliceRect) {
      const r = this.sliceRect;
      ctx.imageSmoothingEnabled = false;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.sliceImg, this.sx(r.u0), this.sy(r.v1), (r.u1 - r.u0) * this.scale, (r.v1 - r.v0) * this.scale);
    }
    this.drawGrid();
    if (this.mode === 'section') { this.drawTopo(); this.drawPicked(); }
    this.drawCad();
    this.drawAreas();
    this.drawHoles();
    if (this.mode === 'section') this.drawValues();
    this.drawPlanned();
    this.drawStructures();
    // Title
    ctx.fillStyle = cssVar('--c-text');
    ctx.font = '600 12px system-ui';
    const title = this.mode === 'section'
      ? `Section A to A'  ·  az ${s!.azimuth.toFixed(0)}°  ·  centre ${s!.cx.toFixed(0)}E ${s!.cy.toFixed(0)}N  ·  ${(s!.halfWidth * 2).toFixed(0)} m wide`
      : `Level plan ${+(this.slab().mid - this.slab().half).toFixed(2)} to ${+(this.slab().mid + this.slab().half).toFixed(2)} m`;
    ctx.fillText(title, 12, 18);
    if (this.mode === 'section' && s) {
      ctx.fillStyle = cssVar('--c-section');
      ctx.font = '700 13px system-ui';
      ctx.fillText('A', this.sx(-s.halfLength) - 4, 36);
      ctx.fillText("A'", this.sx(s.halfLength) - 6, 36);
    }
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
    const a = (s.azimuth * Math.PI) / 180;
    const dem = projectDem(state.mapLayers), tint = dem && demTint(dem), own = (!dem && state.project!.style.ground) || cssVar('--c-topo');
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

  /** Areas: their outline on a level plan, and a box from top to bottom where the section line crosses them. */
  private drawAreas() {
    const ctx = this.ctx, s = state.section, full = state.fullRange(), slab = this.slab();
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.font = '600 11px system-ui';
    for (const a of state.shownAreas) {
      const col = cssVar(state.isTarget('area', a.id) ? '--c-hl' : '--c-area'), o = a.outline as Pt[], shapes: [number, number][][] = [];
      if (this.mode === 'level') { if (areaRange(a, { lo: slab.mid - slab.half, hi: slab.mid + slab.half })) shapes.push(o); }
      else if (s) {
        const z = areaRange(a, { lo: Math.min(full.lo, a.lo ?? full.lo), hi: Math.max(full.hi, a.hi ?? full.hi) });
        if (z) for (const [u0, u1] of lineInside(o, [s.cx, s.cy], s.azimuth, s.halfLength)) shapes.push([[u0, z.lo], [u1, z.lo], [u1, z.hi], [u0, z.hi]]);
      }
      for (const p of shapes) {
        ctx.beginPath(); p.forEach(([u, v], i) => (i ? ctx.lineTo(this.sx(u), this.sy(v)) : ctx.moveTo(this.sx(u), this.sy(v)))); ctx.closePath();
        ctx.fillStyle = col; ctx.globalAlpha = 0.08; ctx.fill();
        ctx.globalAlpha = 1; ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.stroke();
        const x = Math.min(...p.map((q) => this.sx(q[0]))), y = Math.min(...p.map((q) => this.sy(q[1])));
        ctx.lineWidth = 3; ctx.strokeStyle = cssVar('--bg-3d'); ctx.strokeText(a.name, x + 4, y - 5); ctx.fillText(a.name, x + 4, y - 5);
      }
    }
    ctx.restore();
  }

  /** Planned holes inside the corridor, dashed because they are not drilled. */
  private drawPlanned() {
    if (!state.showPlanned || !state.planned.length) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '600 10px system-ui';
    for (const p of state.planned) {
      const t = plannedToe(p), whole: HolePath = { holeId: p.name, md: Float64Array.of(0, p.depth), x: Float64Array.of(p.x, t[0]), y: Float64Array.of(p.y, t[1]), z: Float64Array.of(p.z, t[2]), depth: p.depth };
      const run = this.runs(whole)[0];
      if (!run) continue;
      const [a, b] = (this.mode === 'section' ? run : [0, p.depth]).map((d) => { const q = positionAt(whole, d); return this.project(q.x, q.y, q.z); });
      ctx.strokeStyle = p.color; ctx.lineWidth = 2.5; ctx.setLineDash([5, 3]);
      ctx.beginPath(); ctx.moveTo(this.sx(a[0]), this.sy(a[1])); ctx.lineTo(this.sx(b[0]), this.sy(b[1])); ctx.stroke();
      ctx.setLineDash([]);
      if (this.mode === 'level' || run[0] === 0) { ctx.beginPath(); ctx.arc(this.sx(a[0]), this.sy(a[1]), 3.5, 0, 7); ctx.fillStyle = p.color; ctx.fill(); } // the collar
      if (state.planned.length <= 80) { ctx.fillStyle = cssVar('--c-text'); ctx.fillText(p.name, this.sx(a[0]) + 5, this.sy(a[1]) - 5); }
    }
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
    const labels: { x: number; y: number; txt: string }[] = [];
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
      const guess = state.guessFrom(path), guessAt = guess < Infinity ? this.line(path, guess, guess)[0] : null;
      const trace = (from: number, to: number) => { for (const [a, b] of runs) if (Math.min(b, to) > Math.max(a, from)) this.line(path, Math.max(a, from), Math.min(b, to)).forEach(([X, Y], i) => { if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); first ??= [X, Y]; }); };
      trace(-Infinity, guess);
      if (this.mode === 'section') ctx.stroke();
      if (guessAt) {
        ctx.beginPath();
        trace(guess, Infinity);
        if (this.mode === 'section') { ctx.setLineDash([4, 4]); ctx.stroke(); ctx.setLineDash([]); }
      }
      if (!runs.length && this.mode === 'section') { ctx.globalAlpha = 1; continue; }
      const drawCol = (refX: string | null, fx: ReturnType<typeof state.field>, side: number) => {
        if (!refX || !fx) return;
        for (const row of state.rowsFor(refX, c.holeId)) {
          const rgb = state.colorOf(refX, row.values[fx.column]);
          if (!rgb) continue;
          // Only the part of the interval that is on this section or level, where the hole really is.
          const parts = row.to <= path.md[path.md.length - 1] ? runs.map(([p, q]) => [Math.max(p, row.from), Math.min(q, row.to)]).filter(([p, q]) => q - p > 1e-6) : this.runs(path, row.from, row.to);
          // On a section the interval is cut at the last survey; a level shows one dot, a ring when its position is a guess.
          for (const [from, to] of this.mode === 'section' ? parts.flatMap(([p, q]) => (p < guess && q > guess ? [[p, guess], [guess, q]] : [[p, q]])) : parts) {
            const guessed = (from + to) / 2 > guess;
            const a = positionAt(path, from), b = positionAt(path, to);
            const pa = this.project(a.x, a.y, a.z), pb = this.project(b.x, b.y, b.z);
            let ax = this.sx(pa[0]), ay = this.sy(pa[1]), bx = this.sx(pb[0]), by = this.sy(pb[1]);
            if (this.mode === 'level') {
              ctx.fillStyle = rgbToHex(rgb);
              ctx.beginPath();
              ctx.arc((ax + bx) / 2 + side * 5, (ay + by) / 2, guessed ? 3.75 : 5, 0, Math.PI * 2);
              if (guessed) { ctx.strokeStyle = rgbToHex(rgb); ctx.lineWidth = 2.5; ctx.stroke(); } else ctx.fill();
              this.drawn.push({ holeId: c.holeId, row, ax: (ax + bx) / 2, ay: (ay + by) / 2, bx: (ax + bx) / 2, by: (ay + by) / 2 });
              continue;
            }
            const dx = bx - ax, dy = by - ay;
            const len = Math.hypot(dx, dy) || 1;
            const along = guessed && guessAt ? Math.hypot(ax - guessAt[0], ay - guessAt[1]) : 0;
            const nx = (-dy / len) * side * 5, ny = (dx / len) * side * 5;
            ax += nx; ay += ny; bx += nx; by += ny;
            ctx.strokeStyle = rgbToHex(rgb);
            ctx.lineCap = 'butt';
            ctx.beginPath();
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by + (Math.abs(dy) < 0.5 ? 0.5 : 0));
            // Below the last survey: thin and thick by turns, in step from one interval to the next, so no interval is lost in a gap.
            for (const [width, shift] of guessed ? [[2.5, 0], [7, 7]] : [[7, 0]]) {
              ctx.lineWidth = width;
              if (guessed) { ctx.setLineDash([7, 7]); ctx.lineDashOffset = along + shift; }
              ctx.stroke();
            }
            ctx.setLineDash([]); ctx.lineDashOffset = 0;
            this.drawn.push({ holeId: c.holeId, row, ax, ay, bx, by });
          }
        }
      };
      drawCol(ref, f, 1);
      drawCol(ref2, f2, -1);
      if (this.mode === 'section' && ints.has(c.holeId) && fi) {
        for (const { it, run } of ints.get(c.holeId)!.flatMap((q) => { const r = this.runs(path, q.from, q.to)[0]; return r ? [{ it: q, run: r }] : []; }).slice(0, 4)) {
          const m = positionAt(path, (run[0] + run[1]) / 2);
          const [u, v] = this.project(m.x, m.y, m.z);
          labels.push({ x: this.sx(u) + 12, y: this.sy(v), txt: `${it.length.toFixed(0)}m @ ${it.grade.toFixed(2)}${fi.unit ? ' ' + fi.unit : ''}` });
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
    const put: { x: number; y: number; w: number }[] = [];
    ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.strokeStyle = cssVar('--bg-3d');
    for (const q of names.sort((m, k) => Number(k.sel) - Number(m.sel) || k.alpha - m.alpha)) {
      ctx.font = q.sel ? '700 12px system-ui' : '11px system-ui';
      const w = ctx.measureText(q.txt).width;
      if (put.some((r) => Math.abs(r.y - q.y) < 12 && q.x < r.x + r.w + 3 && r.x < q.x + w + 3)) continue;
      put.push({ x: q.x, y: q.y, w });
      this.taken.push({ x: q.x, y: q.y - 4, w });
      ctx.globalAlpha = q.alpha;
      ctx.strokeText(q.txt, q.x, q.y);
      ctx.fillStyle = cssVar(q.sel ? '--c-hl' : '--c-text');
      ctx.fillText(q.txt, q.x, q.y);
    }
    ctx.globalAlpha = 1;
    // Intercept annotations last so they sit on top
    ctx.font = '600 10px system-ui';
    for (const l of labels) {
      const w = ctx.measureText(l.txt).width;
      this.taken.push({ x: l.x - 3, y: l.y - 2, w: w + 6 });
      ctx.fillStyle = cssVar('--c-label-bg');
      ctx.fillRect(l.x - 3, l.y - 9, w + 6, 14);
      ctx.fillStyle = cssVar('--c-intercept');
      ctx.fillText(l.txt, l.x, l.y + 1);
    }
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
    const { shown, waiting } = placeValues(spots, [...this.taken, ...covered(this.canvas.parentElement!, '.map-legend')]);
    writeValues(ctx, shown, fields);
    valuesNote(this.valueNote, small + waiting);
  }

  private bindPanZoom() {
    bindPointer(this.canvas, {
      move: (dx, dy) => { this.u0 -= dx / this.scale; this.v0 += dy / this.scale; this.draw(); },
      box: (b) => {
        const by = new Map<string, [number, number][][]>();
        for (const d of this.drawn) { const l = by.get(d.holeId) ?? []; l.push([[d.ax, d.ay], [d.bx, d.by]]); by.set(d.holeId, l); }
        const ids = [...by].filter(([, l]) => (b.touch ? l.some((q) => boxTakes(b, q)) : l.every((q) => boxTakes(b, q)))).map(([id]) => ({ kind: 'hole' as const, id }));
        state.setTargets(b.add ? [...state.targets, ...ids.filter((t) => !state.isTarget('hole', t.id))] : ids);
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
    this.canvas.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') finger = { x: e.clientX, y: e.clientY }; });
    this.canvas.addEventListener('pointerup', () => { finger = null; });
    this.canvas.addEventListener('pointermove', (e) => {
      if (finger) { this.u0 -= (e.clientX - finger.x) / this.scale; this.v0 += (e.clientY - finger.y) / this.scale; finger = { x: e.clientX, y: e.clientY }; this.draw(); return; }
      this.hover(e);
      this.track(e);
    });
    this.canvas.addEventListener('click', (e) => { const q = this.hitTest(e); state.pick(q ? { kind: 'hole', id: q.holeId } : null, e.shiftKey); });
    this.canvas.addEventListener('pointerleave', () => { this.tip.classList.add('hidden'); cursor.set(null); });
  }

  /** Tell the bottom bar where the pointer is, in mine coordinates. */
  private track(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect(), u = this.iu(e.clientX - r.left), v = this.iv(e.clientY - r.top), s = state.section;
    if (this.mode === 'level') cursor.set({ x: u, y: v, z: state.picked?.lo ?? state.level.rl, at: state.level.rl });
    else if (s) { const a = (s.azimuth * Math.PI) / 180; cursor.set({ x: s.cx + u * Math.sin(a), y: s.cy + u * Math.cos(a), z: v }); }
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
    const parts: Node[] = [h('b', null, hit.holeId), h('div', null, `${hit.row.from}–${hit.row.to} m`)], warn = surveyWarning(state.paths.get(hit.holeId), hit.row.to);
    if (warn) parts.push(h('div', { class: 'guess-text' }, warn));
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
