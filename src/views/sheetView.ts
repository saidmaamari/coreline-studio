// Layout: a print-ready map sheet that fills itself from the comparison. Always on white paper, in both themes.
import { labelPoint, volumeByClass, mergeTotals, type Pt } from '../core/mine';
import type { LinesLayer } from '../core/types';
import { change, compareNow, int, levelText, shortName, meanGrade, pickPair, source, windowOf, type Comparison } from '../compare';
import { state, type ModelEntry } from '../state';
import { fmt, h } from '../ui/dom';
import { drawBlocks } from './blockDraw';

export interface SheetSettings { title: string; by: string; paper: 'A4' | 'A3'; maps: 'both' | 'a' | 'b'; dig: boolean; table: boolean; holes: boolean; design: boolean }
export const sheet: SheetSettings = { title: '', by: '', paper: 'A3', maps: 'both', dig: true, table: true, holes: false, design: true };
export const paperMm = (p: SheetSettings['paper']): [number, number] => (p === 'A3' ? [420, 297] : [297, 210]);

const INK = '#17202a', FONT = '"Helvetica Neue", Arial, sans-serif';
const SCALES = [100, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 50000, 100000];

/** Grade and volume of every dig block for its label and the DXF. */
export function digBlocks(c: Comparison) {
  const br = state.materials(c.a.meta!.field).breaks;
  return state.areas.filter((a) => c.whole || c.areas.includes(a)).map((a) => {
    const t = [c.a, c.b].map((m) => mergeTotals(volumeByClass(source(m), a.outline as Pt[], c.lo, c.hi, br).classes));
    return { number: state.digName(state.areas.indexOf(a)), outline: a.outline as Pt[], label: labelPoint(a.outline), a: { volume: t[0].volume, grade: meanGrade(t[0]) }, b: { volume: t[1].volume, grade: meanGrade(t[1]) } };
  });
}

const short = (m: ModelEntry) => shortName(m.name, 12);

/** Draws the sheet at `k` pixels per millimetre. */
export function drawSheet(ctx: CanvasRenderingContext2D, c: Comparison, k: number) {
  const [W, H] = paperMm(sheet.paper), u = W / 420; // everything is sized for A3 and shrinks with the paper
  const mm = (v: number) => v * k;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, mm(W), mm(H));
  ctx.lineJoin = 'round'; ctx.textBaseline = 'alphabetic';
  const text = (s: string, x: number, y: number, size: number, bold = false, align: CanvasTextAlign = 'left', color = INK, maxW?: number) => {
    ctx.font = `${bold ? '700' : '400'} ${mm(size * u)}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align;
    if (maxW === undefined) { ctx.fillText(s, mm(x), mm(y)); return; }
    let t = s;
    while (t.length > 3 && ctx.measureText(t).width > mm(maxW)) t = `${t.slice(0, -4).trimEnd()}...`;
    ctx.fillText(t, mm(x), mm(y));
  };
  const line = (x0: number, y0: number, x1: number, y1: number, w = 0.25, color = INK) => { ctx.strokeStyle = color; ctx.lineWidth = mm(w * u); ctx.beginPath(); ctx.moveTo(mm(x0), mm(y0)); ctx.lineTo(mm(x1), mm(y1)); ctx.stroke(); };
  const M = 10 * u, foot = 62 * u;
  const models = sheet.maps === 'both' ? [c.a, c.b] : [sheet.maps === 'a' ? c.a : c.b];
  const gapX = 8 * u, left = 21 * u, head = 9 * u, under = 7 * u;
  const cw = (W - 2 * M - gapX * (models.length - 1)) / models.length;
  const mw = cw - left, mh = H - 2 * M - foot - head - under;
  // One true scale for every map
  const win = windowOf(c.areas), need = Math.max(((win[2] - win[0]) * 1000) / mw, ((win[3] - win[1]) * 1000) / mh);
  const scale = SCALES.find((s) => s >= need) ?? Math.ceil(need / 50000) * 50000;
  const mPerMm = scale / 1000, gw = mw * mPerMm, gh = mh * mPerMm;
  const x0 = (win[0] + win[2]) / 2 - gw / 2, y1 = (win[1] + win[3]) / 2 + gh / 2, view: [number, number, number, number] = [x0, y1 - gh, x0 + gw, y1];
  const raw = gw / 5, p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((q) => q * p10).find((q) => q >= raw)!;
  const digs = sheet.dig ? digBlocks(c) : [];

  models.forEach((m, n) => {
    const fx = M + n * (cw + gapX) + left, fy = M + head;
    const sx = (x: number) => mm(fx + (x - x0) / mPerMm), sy = (y: number) => mm(fy + (y1 - y) / mPerMm);
    text(`${m.name}, ${levelText(c.lo, c.hi)}`, fx, M + 5.5 * u, 5, true, 'left', INK, mw);
    ctx.save();
    ctx.beginPath(); ctx.rect(mm(fx), mm(fy), mm(mw), mm(mh)); ctx.clip();
    drawBlocks(ctx, m, state.mapRl, sx, sy, view, k > 6, true);
    ctx.globalAlpha = 0.4;
    for (let x = Math.ceil(view[0] / step) * step; x < view[2]; x += step) line(sx(x) / k, fy, sx(x) / k, fy + mh, 0.15);
    for (let y = Math.ceil(view[1] / step) * step; y < view[3]; y += step) line(fx, sy(y) / k, fx + mw, sy(y) / k, 0.15);
    ctx.globalAlpha = 1;
    if (sheet.design) for (const L of state.mapLayers) if (L.kind === 'lines' && L.visible) design(ctx, L, c, sx, sy, mm(0.45 * u));
    const path = (o: Pt[]) => { ctx.beginPath(); o.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y)))); ctx.closePath(); };
    const edge = (o: Pt[], w: number) => { path(o); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = mm((w + 0.8) * u); ctx.stroke(); path(o); ctx.strokeStyle = INK; ctx.lineWidth = mm(w * u); ctx.stroke(); };
    if (digs.length) for (const d of digs) edge(d.outline, 0.7);
    else if (!c.whole) for (const a of c.areas) edge(a.outline as Pt[], 0.7);
    if (sheet.holes) {
      const dot = (x: number, y: number, fill: string) => { ctx.beginPath(); ctx.arc(sx(x), sy(y), mm(0.9 * u), 0, 7); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = mm(0.3 * u); ctx.stroke(); };
      for (const q of state.project!.collars) dot(q.x, q.y, '#ffffff');
      for (const q of state.planned) dot(q.x, q.y, q.color);
    }
    for (const d of digs) {
      const L = [d.number, `${short(c.b)} ${fmt(d.b.grade)}`, `${short(c.a)} ${fmt(d.a.grade)}`], s = 2.9 * u;
      ctx.font = `700 ${mm(s)}px ${FONT}`;
      const w = Math.max(...L.map((q) => ctx.measureText(q).width)) + mm(2 * u), hh = mm(s * 1.25 * 3 + 1.4 * u), X = sx(d.label[0]) - w / 2, Y = sy(d.label[1]) - hh / 2;
      ctx.fillStyle = 'rgba(255,255,255,0.93)'; ctx.fillRect(X, Y, w, hh); ctx.strokeStyle = INK; ctx.lineWidth = mm(0.2 * u); ctx.strokeRect(X, Y, w, hh);
      ctx.textAlign = 'left'; ctx.fillStyle = INK;
      L.forEach((q, i) => { ctx.font = `${i ? '400' : '700'} ${mm(s)}px ${FONT}`; ctx.fillText(q, X + mm(1 * u), Y + mm(s * 1.25 * (i + 1) - 0.1 * u)); });
    }
    ctx.restore();
    ctx.strokeStyle = INK; ctx.lineWidth = mm(0.4 * u); ctx.strokeRect(mm(fx), mm(fy), mm(mw), mm(mh));
    const lab = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ' ');
    for (let x = Math.ceil(view[0] / step) * step; x < view[2]; x += step) { const X = sx(x) / k; if (X > fx + 6 * u && X < fx + mw - 6 * u) text(lab(x), X, fy + mh + 4 * u, 2.9, false, 'center'); }
    for (let y = Math.ceil(view[1] / step) * step; y < view[3]; y += step) text(lab(y), fx - 1.5 * u, sy(y) / k + 1 * u, 2.9, false, 'right');
  });

  // Foot: legend and scale, table, title block
  const fy = H - M - foot + 5 * u;
  text('Material', M, fy + 3 * u, 4, true);
  const f = state.field(c.a.meta!.field), mat = state.materials(c.a.meta!.field), nC = mat.colors.length, lh = Math.min(6.5, 34 / nC) * u;
  for (let i = nC - 1, r = 0; i >= 0; i--, r++) {
    const y = fy + 6 * u + r * lh;
    ctx.fillStyle = mat.colors[i]; ctx.fillRect(mm(M), mm(y), mm(6 * u), mm(lh * 0.65)); ctx.strokeStyle = INK; ctx.lineWidth = mm(0.15 * u); ctx.strokeRect(mm(M), mm(y), mm(6 * u), mm(lh * 0.65));
    text(`${mat.names[i]}, ${f?.column ?? ''} ${i ? `${mat.breaks[i - 1]} and above` : `below ${mat.breaks[0]}`}`, M + 8 * u, y + lh * 0.55, 3.3, false, 'left', INK, 66 * u);
  }
  const barM = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000].filter((q) => q / mPerMm <= 42 * u).pop() ?? 1, bw = barM / mPerMm, by = H - M - 7 * u;
  for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#ffffff' : INK; ctx.fillRect(mm(M + (i * bw) / 4), mm(by), mm(bw / 4), mm(1.8 * u)); }
  ctx.strokeStyle = INK; ctx.lineWidth = mm(0.2 * u); ctx.strokeRect(mm(M), mm(by), mm(bw), mm(1.8 * u));
  text('0', M, by + 5.4 * u, 3); text(`${barM} m`, M + bw, by + 5.4 * u, 3, false, 'center');
  text(`1:${int(scale)} on ${sheet.paper}`, M, by - 2 * u, 3.3, true);
  const nx = M + 66 * u, ny = by + 1 * u;
  ctx.fillStyle = INK; ctx.beginPath(); ctx.moveTo(mm(nx), mm(ny - 13 * u)); ctx.lineTo(mm(nx + 3.4 * u), mm(ny - 3 * u)); ctx.lineTo(mm(nx), mm(ny - 5.4 * u)); ctx.lineTo(mm(nx - 3.4 * u), mm(ny - 3 * u)); ctx.fill();
  text('N', nx, ny + 2 * u, 4, true, 'center');

  const bw2 = 92 * u, bx = W - M - bw2, tx = M + 84 * u, tw = bx - tx - 8 * u;
  if (sheet.table) {
    const t = c.byTonnes, un = t ? 't' : 'm³', col = [0.38, 0.49, 0.67, 0.78, 1].map((q) => tx + tw * q);
    const missing = c.reports.some((r) => Math.round(r.missing) > 0), nR = c.rows.length + 1 + (missing ? 1 : 0), rh = Math.min(7.2, 45 / (nR + 1)) * u, fs = Math.min(3.6, rh / u / 1.75);
    const put = (cells: string[], y: number, bold = false) => { text(cells[0], tx, y, fs, bold, 'left', INK, tw * 0.25); cells.slice(1).forEach((s, i) => text(s, col[i], y, fs, bold, 'right')); };
    put([c.label, `${short(c.a)}, ${un}`, c.unit || 'grade', `${short(c.b)}, ${un}`, c.unit || 'grade', 'Change'], fy + 3 * u, true);
    line(tx, fy + 4.6 * u, tx + tw, fy + 4.6 * u, 0.4);
    let y = fy + 4.6 * u + rh * 0.72;
    for (const r of [...c.rows, c.ore]) {
      if (r === c.ore) line(tx, y - rh * 0.72, tx + tw, y - rh * 0.72, 0.4);
      const v = t ? [r.tonnes[0] ?? 0, r.tonnes[1] ?? 0] : r.volume;
      put([r.name, int(v[0]), fmt(r.grade[0]), int(v[1]), fmt(r.grade[1]), change(v[0], v[1])], y, r === c.ore);
      y += rh;
    }
    if (missing) put(['No blocks (air, no estimate), m³', int(c.reports[0].missing), '', int(c.reports[1].missing), '', ''], y);
    text(`Grades weighted by ${t ? 'tonnes' : 'volume'}. ${t && !(c.a.density && c.b.density) ? 'Density: average per material from the model that has it.' : t ? 'Density from the models.' : 'Volumes in place, no density applied.'}`, tx, H - M - 0.5 * u, 2.9, false, 'left', '#4a5765', tw);
  }
  ctx.strokeStyle = INK; ctx.lineWidth = mm(0.4 * u); ctx.strokeRect(mm(bx), mm(fy - 1 * u), mm(bw2), mm(foot - 4 * u));
  const g = c.a.result!.grid, g2 = c.b.result!.grid, sz = (q: typeof g) => `${fmt(q.dx, 1)} × ${fmt(q.dy, 1)} × ${fmt(q.dz, 1)} m`;
  text(sheet.title || defaultTitle(c), bx + 4 * u, fy + 7 * u, 4.9, true, 'left', INK, bw2 - 8 * u);
  [[state.project!.settings?.company, state.project!.name].filter(Boolean).join(', '), state.picked ? `Level ${levelText(c.lo, c.hi)}` : 'All levels, seen from above', `Blocks: ${short(c.a)} ${sz(g)}, ${short(c.b)} ${sz(g2)}`, `Grid: ${state.project!.crs ?? 'local mine grid'}`, `${sheet.by || state.project!.settings?.preparedBy ? `Prepared by ${sheet.by || state.project!.settings!.preparedBy}, ` : ''}${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}`]
    .forEach((s, i) => text(s, bx + 4 * u, fy + (14.5 + i * 6.3) * u, 3.4, false, 'left', INK, bw2 - 8 * u));
  text('Indicative comparison, not a Mineral Resource or Ore Reserve estimate.', bx + 4 * u, H - M - 5.5 * u, 2.5, false, 'left', '#4a5765', bw2 - 6 * u);
}

export const defaultTitle = (c: { lo: number; hi: number }) => `Model comparison, ${levelText(c.lo, c.hi)}`;

/** Design lines close to this level (or without elevations). */
function design(ctx: CanvasRenderingContext2D, L: LinesLayer, c: Comparison, sx: (x: number) => number, sy: (y: number) => number, w: number) {
  const pad = state.benching.height;
  ctx.strokeStyle = '#5b3a8c'; ctx.lineWidth = w;
  for (let n = 0; n < L.starts.length - 1; n++) {
    if (L.kinds[n] === 2 || L.hiddenGroups?.includes(L.group[n])) continue;
    const a = L.starts[n], b = L.starts[n + 1], z = L.xyz[3 * a + 2];
    if (!L.draped && Number.isFinite(z) && state.picked && (z < c.lo - pad || z > c.hi + pad)) continue;
    ctx.beginPath();
    for (let i = a; i < b; i++) { const X = sx(L.xyz[3 * i]), Y = sy(L.xyz[3 * i + 1]); if (i === a) ctx.moveTo(X, Y); else ctx.lineTo(X, Y); }
    if (L.kinds[n] === 1) ctx.closePath();
    ctx.stroke();
  }
}

export class SheetView {
  readonly el = h('div', { class: 'view sheet-view' });
  private cv = h('canvas', { role: 'img', 'aria-label': 'Preview of the map sheet' });
  actions = { compare: () => {} };

  constructor() {
    for (const e of ['project', 'model', 'level', 'mine', 'style', 'layers'] as const) state.on(e, () => { if (this.el.classList.contains('active')) this.render(); });
    new ResizeObserver(() => { if (this.el.classList.contains('active')) this.render(); }).observe(this.el);
  }

  activate() { this.render(); }

  render() {
    if (!state.project) return;
    const c = compareNow();
    if (typeof c === 'string') {
      this.el.replaceChildren(h('div', { class: 'empty-state' }, h('div', { class: 'box' }, h('h3', null, 'The sheet needs two models'), h('div', null, pickPair().a ? 'Build or import one more grade model, then the sheet fills itself.' : 'Import a block model and build a grade model first. The sheet then fills itself.'), h('button', { class: 'btn primary', onclick: () => this.actions.compare() }, 'Go to Compare'))));
      return;
    }
    if (this.cv.parentElement !== this.el) this.el.replaceChildren(this.cv);
    const [W, H] = paperMm(sheet.paper), w = Math.min(this.el.clientWidth - 40, ((this.el.clientHeight - 40) * W) / H);
    if (w < 50) return;
    const dpr = Math.min(2, devicePixelRatio || 1), k = (w * dpr) / W;
    this.cv.width = Math.round(W * k); this.cv.height = Math.round(H * k);
    this.cv.style.width = `${w}px`; this.cv.style.height = `${(w * H) / W}px`;
    drawSheet(this.cv.getContext('2d')!, c, k);
  }
}

/** Full-resolution picture of the sheet. */
export function sheetCanvas(c: Comparison, dpi: number): HTMLCanvasElement {
  const [W, H] = paperMm(sheet.paper), k = dpi / 25.4, cv = document.createElement('canvas');
  cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  drawSheet(cv.getContext('2d')!, c, k);
  return cv;
}
