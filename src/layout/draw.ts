// Draws the things on a layout page. Always black on white, in both themes. Each item draws inside its own box, in millimetres.
import { change, chosenAreas, classesOf, compareNow, countAreas, int, levelText, mainClass, meanGrade, pickPair, r2, shortName, spanText, windowOf, type Comparison, type Pick } from '../compare';
import { densityPerClass, areaRange, bbox, boxPts, clipConvex, labelPoint, mergeTotals, polyArea, type Pt } from '../core/mine';
import { through } from '../models';
import type { Layout, LayoutItem, LayoutLegend, LayoutMap, LayoutNorth, LayoutScale, LayoutTable, LayoutText, LinesLayer, PaperSize } from '../core/types';
import { state, type ModelEntry } from '../state';
import { fmt } from '../ui/dom';
import { gridCorners } from '../core/grid';
import { drawBlocks } from '../views/blockDraw';

const INK = '#17202a', SOFT = '#4a5765', FONT = '"Helvetica Neue", Arial, sans-serif';
export const SCALES = [100, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000, 7500, 10000, 15000, 20000, 25000, 50000, 100000];
const PAPER: Record<PaperSize, [number, number]> = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594] };
export const paperOf = (l: Layout): [number, number] => (l.portrait ? [PAPER[l.paper][1], PAPER[l.paper][0]] : PAPER[l.paper]);

export const levelOf = (l: Layout) => l.level ?? state.picked;
/** A model seen through the column a map shows; without one, the column on screen. */
export const modelOf = (id: string, attr?: string): ModelEntry | null => { const m = state.models.find((q) => q.id === id && q.result && q.meta) ?? null; return m && attr ? through(m, attr) ?? m : m; };
const shownBy = (m: LayoutMap) => modelOf(m.model, m.attr);
const maps = (l: Layout) => l.items.filter((i): i is LayoutMap => i.type === 'map');
export const mapFor = (l: Layout, id: string): LayoutMap | null => maps(l).find((m) => m.id === id) ?? maps(l)[0] ?? null;

/** Ground a page covers: its area, or the models on it, or the holes. */
export function pageWindow(l: Layout): [number, number, number, number] {
  const one = state.areas.find((a) => a.id === l.area);
  if (one) return windowOf([one]);
  if (l.area === 'all' && state.areas.length) return windowOf(state.areas);
  if (l.view) return l.view;
  const boxes = maps(l).map(shownBy).filter((m): m is ModelEntry => !!m).map((m) => { return gridCorners(m.result!.grid); });
  if (boxes.length) { const b = bbox(boxes.flat()), pad = Math.max(b[2] - b[0], b[3] - b[1]) * 0.03; return [b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad]; }
  const e = state.extent();
  return e ? [e.minX - 20, e.minY - 20, e.maxX + 20, e.maxY + 20] : [0, 0, 100, 100];
}

/** Areas a page is about: the chosen ones, or by default everything on the ground its first map shows. */
export function pagePick(l: Layout, ...models: ModelEntry[]): Pick | null {
  if (l.area !== '*') { const p = chosenAreas(models[0], models[1] ?? models[0], l.area); if (p && !p.whole) return p; }
  const all = chosenAreas(models[0], models[1] ?? models[0], '*'), m = mapFor(l, '');
  if (!all || !m) return all;
  const v = viewOf(l, m), w = (m.w * v.scale) / 2000, q = (m.h * v.scale) / 2000;
  const outline = clipConvex(all.areas[0].outline as Pt[], boxPts(v.cx - w, v.cy - q, v.cx + w, v.cy + q));
  if (outline.length < 3 || polyArea(outline) < 1e-6) return null;
  return { areas: [{ id: '*', name: 'Ground on the map', outline, lo: all.areas[0].lo, hi: all.areas[0].hi }], whole: true, label: 'Ground on the map' };
}

/** Centre and scale a map is drawn with. */
export function viewOf(l: Layout, m: LayoutMap): { cx: number; cy: number; scale: number } {
  if (!m.fit) return { cx: m.cx, cy: m.cy, scale: m.scale };
  const w = pageWindow(l), need = Math.max(((w[2] - w[0]) * 1000) / m.w, ((w[3] - w[1]) * 1000) / m.h);
  return { cx: (w[0] + w[2]) / 2, cy: (w[1] + w[3]) / 2, scale: SCALES.find((s) => s >= need) ?? Math.ceil(need / 50000) * 50000 };
}

const mapName = (l: Layout, n: number) => { const m = maps(l)[n], q = m ? shownBy(m) : null; return q ? `${q.name}, ${q.meta!.label}` : m ? 'Drill holes' : ''; };
/** Words in curly brackets fill themselves, so a page stays right when the level or project changes. */
export const FIELDS: { key: string; label: string; get: (l: Layout) => string }[] = [
  { key: 'level', label: 'Level', get: (l) => { const v = levelOf(l), a = l.area === '*' ? [] : l.area === 'all' ? state.areas : state.areas.filter((q) => q.id === l.area); return a.length ? spanText(a, v, state.fullRange()) : v ? levelText(v.lo, v.hi, true) : 'all levels'; } },
  { key: 'map1', label: 'First map: model and data', get: (l) => mapName(l, 0) },
  { key: 'data1', label: 'First map: data', get: (l) => { const m = maps(l)[0]; return (m && shownBy(m)?.meta?.label) || ''; } },
  { key: 'map2', label: 'Second map: model and data', get: (l) => mapName(l, 1) },
  { key: 'bench', label: 'Bench or flitch name', get: (l) => { const v = levelOf(l); return v ? state.levelName(v.lo, v.hi) : 'all'; } },
  { key: 'area', label: 'Area name', get: (l) => state.areas.find((a) => a.id === l.area)?.name ?? (l.area === 'all' ? 'All areas' : '') },
  { key: 'scale', label: 'Scale of the first map', get: (l) => { const m = mapFor(l, ''); return m ? `1:${int(viewOf(l, m).scale)}` : ''; } },
  { key: 'models', label: 'Models on the page', get: (l) => [...new Set(maps(l).map((m) => shownBy(m)?.name).filter(Boolean))].join(', ') },
  { key: 'blocks', label: 'Block sizes', get: (l) => [...new Set(maps(l).map(shownBy).filter((m): m is ModelEntry => !!m).map((m) => { const g = m.result!.grid; return `${shortName(m.name, 14)} ${[g.dx, g.dy, g.dz].map((v) => r2(v)).join(' × ')} m`; }))].join(', ') },
  { key: 'project', label: 'Project name', get: () => state.project?.name ?? '' },
  { key: 'company', label: 'Company', get: () => state.project?.settings?.company ?? '' },
  { key: 'by', label: 'Prepared by', get: () => state.project?.settings?.preparedBy ?? '' },
  { key: 'grid', label: 'Coordinate system', get: () => state.project?.crs ?? 'local mine grid' },
  { key: 'paper', label: 'Paper size', get: (l) => l.paper },
  { key: 'date', label: 'Date today', get: () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) },
];
export function fillFields(l: Layout, s: string): string {
  return s.split('\n').flatMap((line) => {
    let known = 0, empty = 0;
    const out = line.replace(/\{(\w+)\}/g, (all, k: string) => { const f = FIELDS.find((q) => q.key === k); if (!f) return all; const v = f.get(l); known++; if (!v) empty++; return v; });
    return known && known === empty ? [] : [out]; // a line whose words are all missing is left out
  }).join('\n');
}

const pictures = new Map<string, HTMLImageElement>();
/** Decoded picture, or null while it loads; `ready` is called once it can be drawn. */
export function pictureOf(src: string, ready: () => void): HTMLImageElement | null {
  let i = pictures.get(src);
  if (!i) { i = new Image(); i.src = src; pictures.set(src, i); }
  if (i.complete && i.naturalWidth) return i;
  i.addEventListener('load', ready, { once: true });
  return null;
}

/** Pen working in millimetres at `k` pixels per mm. */
class Pen {
  constructor(readonly c: CanvasRenderingContext2D, readonly k: number) { c.lineJoin = 'round'; c.textBaseline = 'alphabetic'; }
  font(size: number, bold = false) { this.c.font = `${bold ? 700 : 400} ${size * this.k}px ${FONT}`; }
  width(s: string, size: number, bold = false) { this.font(size, bold); return this.c.measureText(s).width / this.k; }
  text(s: string, x: number, y: number, size: number, o: { bold?: boolean; align?: CanvasTextAlign; color?: string; max?: number } = {}) {
    this.font(size, o.bold);
    this.c.fillStyle = o.color ?? INK; this.c.textAlign = o.align ?? 'left';
    let t = s;
    if (o.max !== undefined) while (t.length > 2 && this.c.measureText(t).width > o.max * this.k) t = `${t.replace(/…$/, '').slice(0, -1).trimEnd()}…`;
    this.c.fillText(t, x * this.k, y * this.k);
  }
  line(x0: number, y0: number, x1: number, y1: number, w = 0.25, color = INK) { const { c, k } = this; c.strokeStyle = color; c.lineWidth = Math.max(0.6, w * k); c.beginPath(); c.moveTo(x0 * k, y0 * k); c.lineTo(x1 * k, y1 * k); c.stroke(); }
  rect(x: number, y: number, w: number, h: number, o: { fill?: string; line?: number }) { const { c, k } = this; if (o.fill) { c.fillStyle = o.fill; c.fillRect(x * k, y * k, w * k, h * k); } if (o.line) { c.strokeStyle = INK; c.lineWidth = Math.max(0.6, o.line * k); c.strokeRect(x * k, y * k, w * k, h * k); } }
  shape(pts: [number, number][], fill: string, line = 0) { const { c, k } = this; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x * k, y * k) : c.moveTo(x * k, y * k))); c.closePath(); c.fillStyle = fill; c.fill(); if (line) { c.strokeStyle = INK; c.lineWidth = Math.max(0.6, line * k); c.stroke(); } }
}

/** Draw one item with its top left corner at the canvas origin. */
export function drawItem(ctx: CanvasRenderingContext2D, l: Layout, it: LayoutItem, k: number, ready: () => void) {
  const p = new Pen(ctx, k);
  if (it.type === 'map') drawMap(p, l, it);
  else if (it.type === 'text') drawText(p, l, it);
  else if (it.type === 'legend') drawLegend(p, l, it);
  else if (it.type === 'scale') drawScale(p, l, it);
  else if (it.type === 'north') drawNorth(p, it);
  else if (it.type === 'table') drawTable(p, l, it);
  else if (it.type === 'frame') p.rect(0, 0, it.w, it.h, { line: it.line });
  else {
    const img = pictureOf(it.src, ready);
    if (img) { const s = Math.min(it.w / img.naturalWidth, it.h / img.naturalHeight), w = img.naturalWidth * s, h = img.naturalHeight * s; ctx.drawImage(img, ((it.w - w) / 2) * k, ((it.h - h) / 2) * k, w * k, h * k); }
    if (it.frame) p.rect(0, 0, it.w, it.h, { line: 0.3 });
  }
}

// ---------- Map ----------
const grey = (v: number) => String(Math.round(v)).replace(/\B(?=(\d{3})+$)/g, ' ');
/** Space around a map frame that its coordinates need, mm. */
export const COORD_LEFT = 13, COORD_BELOW = 5;

function drawMap(p: Pen, l: Layout, it: LayoutMap) {
  const { c, k } = p, v = viewOf(l, it), per = v.scale / 1000, W = it.w * per, H = it.h * per, x0 = v.cx - W / 2, y1 = v.cy + H / 2;
  const win: [number, number, number, number] = [x0, y1 - H, x0 + W, y1];
  const sx = (x: number) => ((x - x0) / per) * k, sy = (y: number) => ((y1 - y) / per) * k;
  const lv = levelOf(l), m = shownBy(it), rl = state.rlOf(lv), z = lv ?? state.fullRange();
  const raw = W / 5, p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((q) => q * p10).find((q) => q >= raw)!;
  const each = (a: number, b: number, f: (v: number) => void) => { for (let x = Math.ceil(a / step) * step; x < b; x += step) f(x); };
  c.save();
  c.beginPath(); c.rect(0, 0, it.w * k, it.h * k); c.clip();
  c.fillStyle = '#fff'; c.fillRect(0, 0, it.w * k, it.h * k);
  if (m && it.show.blocks) drawBlocks(c, m, rl, sx, sy, win, k > 6, true);
  if (it.show.grid) { c.globalAlpha = 0.4; each(win[0], win[2], (x) => p.line(sx(x) / k, 0, sx(x) / k, it.h, 0.15)); each(win[1], win[3], (y) => p.line(0, sy(y) / k, it.w, sy(y) / k, 0.15)); c.globalAlpha = 1; }
  if (it.show.design) for (const L of state.mapLayers) if (L.kind === 'lines' && L.visible) design(c, L, lv, sx, sy, Math.max(0.7, 0.35 * k));
  const path = (o: Pt[]) => { c.beginPath(); o.forEach(([x, y], i) => (i ? c.lineTo(sx(x), sy(y)) : c.moveTo(sx(x), sy(y)))); c.closePath(); };
  const shown = state.areas.filter((a) => (l.area === 'all' || a.id === l.area || (l.area === '*' && !a.hidden)) && areaRange(a, z));
  if (it.show.areas) for (const a of shown) { path(a.outline as Pt[]); c.strokeStyle = '#fff'; c.lineWidth = 1.4 * k; c.stroke(); path(a.outline as Pt[]); c.strokeStyle = INK; c.lineWidth = 0.65 * k; c.stroke(); }
  const dot = (x: number, y: number, fill: string, name: string) => {
    if (x < win[0] || x > win[2] || y < win[1] || y > win[3]) return;
    c.beginPath(); c.arc(sx(x), sy(y), 0.85 * k, 0, 7); c.fillStyle = fill; c.fill(); c.strokeStyle = INK; c.lineWidth = 0.25 * k; c.stroke();
    if (it.show.holeNames) p.text(name, sx(x) / k + 1.3, sy(y) / k + 0.8, 2.1);
  };
  if (it.show.holes) for (const q of state.shownCollars()) dot(q.x, q.y, '#ffffff', q.holeId);
  if (it.show.planned) for (const q of state.planned) dot(q.x, q.y, q.color, q.name);
  if (it.show.areas && it.show.labels) for (const a of shown) {
    const L = [state.digName(state.areas.indexOf(a), lv)], s = 2.7;
    if (m && it.show.blocks) {
      const c2 = classesOf(m), r = countAreas(m, [a], z, c2), t = r && mergeTotals(r.classes);
      if (r && t?.volume) L.push(m.kind === 'grade' ? `${fmt(meanGrade(t))} ${m.meta!.unit}` : c2.names[mainClass(r)], `${int(t.volume)} m³`);
    }
    const w = Math.max(...L.map((q, i) => p.width(q, s, !i))) + 2, h = s * 1.25 * L.length + 1.3, [X, Y] = labelPoint(a.outline as Pt[]), x = sx(X) / k - w / 2, y = sy(Y) / k - h / 2;
    p.rect(x, y, w, h, { fill: 'rgba(255,255,255,0.93)', line: 0.2 });
    L.forEach((q, i) => p.text(q, x + 1, y + s * 1.25 * (i + 1) - 0.1, s, { bold: !i }));
  }
  c.restore();
  p.rect(0, 0, it.w, it.h, { line: 0.4 });
  if (it.show.coords) {
    each(win[0], win[2], (x) => { const X = sx(x) / k; if (X > 6 && X < it.w - 6) p.text(grey(x), X, it.h + 3.6, 2.6, { align: 'center' }); });
    each(win[1], win[3], (y) => { const Y = sy(y) / k; if (Y > 2 && Y < it.h - 1) p.text(grey(y), -1, Y + 0.9, 2.6, { align: 'right' }); });
  }
}

/** Design lines close to the level (or without elevations). */
function design(c: CanvasRenderingContext2D, L: LinesLayer, lv: { lo: number; hi: number } | null, sx: (x: number) => number, sy: (y: number) => number, w: number) {
  const pad = state.benching.height;
  c.lineWidth = w;
  for (let n = 0; n < L.starts.length - 1; n++) {
    if (L.kinds[n] === 2 || L.hiddenGroups?.includes(L.group[n])) continue;
    const a = L.starts[n], b = L.starts[n + 1], z = L.xyz[3 * a + 2];
    if (!L.draped && Number.isFinite(z) && lv && (z < lv.lo - pad || z > lv.hi + pad)) continue;
    c.strokeStyle = '#5b3a8c';
    c.beginPath();
    for (let i = a; i < b; i++) { const X = sx(L.xyz[3 * i]), Y = sy(L.xyz[3 * i + 1]); if (i === a) c.moveTo(X, Y); else c.lineTo(X, Y); }
    if (L.kinds[n] === 1) c.closePath();
    c.stroke();
  }
}

// ---------- Text ----------
let measure: CanvasRenderingContext2D | null = null;
/** Height the words need at this width, mm. */
export function textHeight(l: Layout, it: LayoutText): number {
  measure ??= document.createElement('canvas').getContext('2d')!;
  return wrap(new Pen(measure, 4), l, it).length * it.size * 1.4 + (it.frame ? 5 : 0);
}
function wrap(p: Pen, l: Layout, it: LayoutText): string[] {
  const max = it.w - (it.frame ? 5 : 0), lines: string[] = [];
  for (const para of fillFields(l, it.text).split('\n')) {
    let cur = '';
    for (const w of para.split(' ')) { const next = cur ? `${cur} ${w}` : w; if (cur && p.width(next, it.size, it.bold) > max) { lines.push(cur); cur = w; } else cur = next; }
    lines.push(cur);
  }
  return lines;
}
function drawText(p: Pen, l: Layout, it: LayoutText) {
  const pad = it.frame ? 2.5 : 0, max = it.w - 2 * pad, lines = wrap(p, l, it);
  if (it.frame) p.rect(0, 0, it.w, it.h, { fill: '#fff', line: 0.35 });
  const x = it.align === 'left' ? pad : it.align === 'right' ? it.w - pad : it.w / 2;
  lines.forEach((s, i) => p.text(s, x, pad + it.size * (0.8 + i * 1.4), it.size, { bold: it.bold, align: it.align, max }));
}

// ---------- Legend ----------
export interface LegendRow { key: string; color: string; name: string; range: string }
export function legendRows(l: Layout, it: LayoutLegend): LegendRow[] {
  const map = mapFor(l, it.map), src = map ? shownBy(map) : pickPair().a ?? state.builtModels()[0];
  if (!src?.meta) return [];
  const ref = src.meta.field, named = (k: string, d: string) => it.names[k] ?? d;
  if (src.kind === 'geology') return src.result!.categories.map((c) => ({ key: c, color: state.project!.style.categoryColors[ref]?.[c] ?? '#999999', name: named(c, c), range: '' }));
  const mat = state.materials(ref), u = src.meta.unit;
  return mat.colors.map((color, i) => ({ key: String(i), color, name: named(String(i), mat.names[i]), range: i ? (i < mat.breaks.length ? `${mat.breaks[i - 1]} to ${mat.breaks[i]} ${u}` : `${mat.breaks[i - 1]} ${u} and above`) : `below ${mat.breaks[0]} ${u}` })).reverse();
}
function drawLegend(p: Pen, l: Layout, it: LayoutLegend) {
  const rows = legendRows(l, it), pad = it.frame ? 2.5 : 0, head = it.title ? 1.5 : 0;
  if (it.frame) p.rect(0, 0, it.w, it.h, { fill: '#fff', line: 0.35 });
  if (!rows.length) { p.text('No model on the map', pad, pad + 3, 3, { color: SOFT }); return; }
  // Letters grow with the box, but never so wide that the words are cut.
  const text = (r: LegendRow) => (it.ranges && r.range ? `${r.name}, ${r.range}` : r.name);
  let s = Math.min((it.h - 2 * pad) / ((rows.length + head) * 1.7), 12);
  const wide = Math.max(...rows.map((r) => p.width(text(r), 1))) + 2.6;
  s = Math.min(s, (it.w - 2 * pad) / wide);
  let y = pad;
  if (it.title) { p.text(fillFields(l, it.title), pad, y + s * 1.05, s * 1.15, { bold: true, max: it.w - 2 * pad }); y += s * 1.7 * head; }
  for (const r of rows) { p.rect(pad, y + s * 0.2, s * 1.8, s * 1.05, { fill: r.color, line: 0.15 }); p.text(text(r), pad + s * 2.5, y + s * 1.08, s, { max: it.w - 2 * pad - s * 2.5 }); y += s * 1.7; }
}

// ---------- Scale and north ----------
function drawScale(p: Pen, l: Layout, it: LayoutScale) {
  const m = mapFor(l, it.map);
  if (!m) { p.text('No map on the page', 0, 3, 3, { color: SOFT }); return; }
  const scale = viewOf(l, m).scale, per = scale / 1000, words = `1:${int(scale)}`;
  if (it.style === 'text') { const s = Math.min(it.h * 0.75, it.w / Math.max(1, p.width(words, 1, true))); p.text(words, 0, s, s, { bold: true }); return; }
  const top = it.style === 'both' ? it.h * 0.4 : 0, room = it.h - top, s = Math.min(room * 0.42, 5), bar = Math.min(room * 0.3, 3);
  const len = it.length > 0 ? it.length : [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000].filter((q) => q / per <= it.w - s * 2.2).pop() ?? 1, w = len / per, x = s * 0.3;
  if (it.style === 'both') p.text(words, x, top * 0.72, Math.min(top * 0.72, 5), { bold: true });
  for (let i = 0; i < 4; i++) p.rect(x + (i * w) / 4, top, w / 4, bar, { fill: i % 2 ? '#fff' : INK });
  p.rect(x, top, w, bar, { line: 0.2 });
  const y = top + bar + s * 1.05;
  p.text('0', x, y, s, { align: 'center' });
  if (w > s * 7) p.text(r2(len / 2), x + w / 2, y, s, { align: 'center' });
  p.text(`${r2(len)} m`, x + w, y, s, { align: 'center' });
}

function drawNorth(p: Pen, it: LayoutNorth) {
  const s = Math.min(it.w / 0.7, it.h), cx = it.w / 2, y = (it.h - s) / 2;
  const P2 = (x: number, v: number): [number, number] => [cx + x * s, y + v * s];
  if (it.style === 'simple') { p.line(cx, y + s * 0.3, cx, y + s, 0.05 * s); p.shape([P2(0, 0.24), P2(0.12, 0.48), P2(-0.12, 0.48)], INK); p.text('N', cx, y + s * 0.2, s * 0.26, { bold: true, align: 'center' }); return; }
  if (it.style === 'arrow') { p.shape([P2(0, 0.24), P2(0.22, 1), P2(0, 0.84)], '#fff', 0.03 * s); p.shape([P2(0, 0.24), P2(-0.22, 1), P2(0, 0.84)], INK, 0.03 * s); p.text('N', cx, y + s * 0.2, s * 0.26, { bold: true, align: 'center' }); return; }
  const q = 0.36, C: [number, number] = [cx, y + s * 0.58];
  p.c.beginPath(); p.c.arc(C[0] * p.k, C[1] * p.k, 0.27 * s * p.k, 0, 7); p.c.strokeStyle = INK; p.c.lineWidth = Math.max(0.6, 0.015 * s * p.k); p.c.stroke();
  for (const [a, r] of [[45, 0.6], [135, 0.6], [225, 0.6], [315, 0.6], [0, 1], [90, 1], [180, 1], [270, 1]]) {
    const at = (d: number, t: number): [number, number] => [C[0] + Math.sin((t * Math.PI) / 180) * d * s, C[1] - Math.cos((t * Math.PI) / 180) * d * s];
    p.shape([C, at(0.1, a - 45), at(q * r, a)], INK, 0.008 * s); p.shape([C, at(0.1, a + 45), at(q * r, a)], '#fff', 0.008 * s);
  }
  p.text('N', cx, y + s * 0.18, s * 0.2, { bold: true, align: 'center' });
}

// ---------- Table ----------
interface Grid { head: string[]; rows: { c: string[]; color?: string | null; bold?: boolean }[]; note: string; /** Relative column widths. */ w: number[] }
/** Column a table counts: its own choice, else what the first map shows. */
const tableField = (l: Layout, it: LayoutTable) => it.attr ?? (() => { const m = mapFor(l, ''); return m ? shownBy(m)?.meta?.field : undefined; })();
export function tableOf(l: Layout, it: LayoutTable): Grid | string {
  const lv = levelOf(l), want = tableField(l, it), pair = pickPair(want), b = pair.b, a = pair.a ?? (it.models === 'a' ? state.builtModels()[0] ?? null : null);
  if (it.models === 'both' && !it.model) {
    if (!a || !b) return 'Choose the two models in Compare';
    const pick = pagePick(l, a, b);
    if (!pick) return 'Both models have no ground here';
    const c = compareNow({ pick, level: lv, tonnes: it.tonnes, field: want });
    if (c === 'nothing-shared') return `${a.name} does not have ${(want && state.field(want)?.label) || 'this data'}`;
    if (typeof c === 'string') return 'No ground at this level';
    return both(c);
  }
  const base = it.model ? state.models.find((q) => q.id === it.model) : it.models === 'a' ? a : b, m = base && want ? through(base, want) : base;
  if (!base) return it.model ? 'The model of this table was removed' : 'This table needs a block model';
  if (!m) return `${base.name} does not have ${(want && state.field(want)?.label) || 'this data'}`;
  const pick = pagePick(l, m), full = state.fullRange(), k = classesOf(m), r = pick && countAreas(m, pick.areas, lv ?? full, k);
  if (!pick || !r) return pick ? 'No ground at this level' : 'No ground here';
  const graded = m.kind === 'grade', t = it.tonnes && mergeTotals(r.classes).massVolume > 0;
  const total = r.classes.reduce((s, q) => s + q.volume, 0), dens = densityPerClass(r), tonnes = r.classes.map((q, i) => q.volume * (dens[i] ?? 0));
  const cells = (name: string, q: (typeof r.classes)[number], w: number) => [name, int(q.volume), ...(t ? [int(w)] : []), ...(graded ? [fmt(meanGrade(q))] : []), total ? `${((q.volume / total) * 100).toFixed(1)}%` : ''];
  const rows: Grid['rows'] = k.order.map((i) => ({ c: cells(k.names[i], r.classes[i], tonnes[i]), color: k.colors[i] }));
  rows.push({ c: cells(k.total, mergeTotals(r.classes.slice(k.from)), tonnes.slice(k.from).reduce((s, q) => s + q, 0)), bold: true });
  return { head: [m.name, 'Volume, m³', ...(t ? ['Tonnes'] : []), ...(graded ? [m.meta!.unit || 'Grade'] : []), 'Share'], rows, w: [1.7, 1.2, ...(t ? [1.2] : []), ...(graded ? [0.7] : []), 0.8], note: `${m.meta!.label}. ${pick.label}, ${spanText(pick.areas, lv, full)}.${graded ? ' Grades weighted by volume.' : ''}${t ? ' Density from the model.' : ''}` };
}
function both(c: Comparison): Grid {
  const t = c.byTonnes, un = t ? 't' : 'm³', g = c.unit || 'Grade', graded = c.kind === 'grade', only = <T,>(v: T): T[] => (graded ? [v] : []);
  const v = (r: Comparison['ore']) => (t ? [r.tonnes[0] ?? 0, r.tonnes[1] ?? 0] : r.volume), cells = (r: Comparison['ore']) => { const q = v(r); if (r.only !== undefined) return [r.name, r.only ? '–' : int(q[0]), r.only ? int(q[1]) : '–', '–']; return [r.name, int(q[0]), ...only(fmt(r.grade[0])), int(q[1]), ...only(fmt(r.grade[1])), change(q[0], q[1])]; };
  const rows: Grid['rows'] = c.rows.map((r) => ({ c: cells(r), color: r.color }));
  rows.push({ c: cells(c.ore), bold: true });
  const [ma, mb] = c.reports.map((r) => Math.round(r.missing));
  if (ma || mb) rows.push({ c: [c.fair ? 'Left out, m³' : 'No blocks, m³', int(ma), ...only(''), int(mb), ...only(''), ''] });
  return { head: [c.field, `${shortName(c.a.name, 14)}, ${un}`, ...only(g), `${shortName(c.b.name, 14)}, ${un}`, ...only(g), 'Change'], rows, w: [1.7, 1.5, ...only(0.6), 1.5, ...only(0.6), 0.8], note: `${c.note ? `${c.note} ` : ''}${c.label}, ${c.span}${c.fair ? ', ground in both models' : ''}. ${graded ? `Grades weighted by ${t ? 'tonnes' : 'volume'}. ` : ''}${t ? 'Density from the models.' : 'Volumes in place.'}` };
}
function drawTable(p: Pen, l: Layout, it: LayoutTable) {
  const t = tableOf(l, it), pad = it.frame ? 2.5 : 0, W = it.w - 2 * pad;
  if (it.frame) p.rect(0, 0, it.w, it.h, { fill: '#fff', line: 0.35 });
  if (typeof t === 'string') { p.text(t, pad, pad + 4, 3.2, { color: SOFT, max: W }); return; }
  const n = t.rows.length + 1.8, rh = Math.min((it.h - 2 * pad) / n, 10), sum = t.w.reduce((a, b) => a + b, 0);
  // Fit both ways: row height, and the widest cell of every column.
  let s = rh / 1.75;
  t.w.forEach((q, i) => { const room = (q / sum) * W - (i ? 1.2 : 0) - (i ? 0 : 0), need = Math.max(p.width(t.head[i], 1, true), ...t.rows.map((r) => p.width(r.c[i], 1, r.bold) + (i ? 0 : 1.6))); if (i) s = Math.min(s, room / need); else s = Math.min(s, (room * 1.25) / need); });
  const right: number[] = []; let x = 0;
  for (const q of t.w) { x += (q / sum) * W; right.push(pad + x); }
  const put = (cells: string[], y: number, bold = false, color?: string | null) => {
    if (color) p.rect(pad, y - s * 0.85, s, s, { fill: color, line: 0.12 });
    cells.forEach((q, i) => (i ? p.text(q, right[i], y, s, { bold, align: 'right' }) : p.text(q, pad + (color ? s * 1.6 : 0), y, s, { bold, max: right[0] - pad - (color ? s * 1.6 : 0) })));
  };
  put(t.head, pad + rh * 0.7, true);
  p.line(pad, pad + rh, pad + W, pad + rh, 0.35);
  t.rows.forEach((r, i) => { const y = pad + rh * (i + 1); if (r.bold) p.line(pad, y, pad + W, y, 0.35); put(r.c, y + rh * 0.7, r.bold, r.color); });
  p.text(t.note, pad, pad + rh * (t.rows.length + 1) + s * 1.2, s * 0.82, { color: SOFT, max: W });
}

/** The whole page at `dpi`, ready to save. */
export async function pageCanvas(l: Layout, dpi: number): Promise<HTMLCanvasElement> {
  await Promise.all(l.items.map((i) => (i.type === 'picture' ? new Promise<void>((ok) => { const im = new Image(); im.onload = () => ok(); im.onerror = () => ok(); im.src = i.src; pictures.set(i.src, im); }) : null)));
  const [W, H] = paperOf(l), k = Math.min(dpi / 25.4, Math.sqrt(60e6 / (W * H))), cv = document.createElement('canvas');
  cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  const c = cv.getContext('2d')!;
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  for (const i of l.items) { c.save(); c.translate(i.x * k, i.y * k); drawItem(c, l, i, k, () => {}); c.restore(); }
  return cv;
}
