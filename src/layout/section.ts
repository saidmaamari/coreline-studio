// A saved section on a layout page, at a true scale. Lengths and heights use the same scale, so slopes are right too.
import { demSample, projectDem, traceLines } from '../core/layers';
import { positionAt } from '../core/desurvey';
import { rgbToHex } from '../core/color';
import { runsWithin } from '../core/inside';
import { calcIntercepts } from '../core/intervals';
import { plannedToe } from '../core/mine';
import { alongSection, onSection, square } from '../core/sections';
import type { HolePath, LayoutSection, LinesLayer, SavedSection } from '../core/types';
import { state, type ModelEntry } from '../state';
import { placeTags, type Room } from '../views/labels';
import { sectionSlice, type Slice } from '../views/sectionSlice';
import { grey, INK, modelOf, SOFT, type Pen } from './draw';

export const sectionOf = (it: LayoutSection): SavedSection | null => state.project?.sections?.find((q) => q.id === it.section) ?? null;

/** Ground a section has to show: its whole length, and the heights of what is near it. */
export function sectionWindow(it: LayoutSection): [number, number, number, number] {
  const s = sectionOf(it), e = state.extent();
  if (!s) return [-50, 0, 50, 50];
  let lo = Infinity, hi = -Infinity;
  const see = (z: number) => { if (Number.isFinite(z)) { lo = Math.min(lo, z); hi = Math.max(hi, z); } };
  for (const c of state.shownCollars()) { const t = state.paths.get(c.holeId); if (t) for (const [a, b] of runsOf(t, s)) for (const d of [a, b]) see(positionAt(t, d).z); }
  if (it.show.ground) for (let i = 0; i <= 20; i++) { const [x, y] = alongSection(s, (i / 10 - 1) * s.halfLength); see(state.topoAt(x, y)); }
  if (it.show.blocks) { const q = sliceOf(it, s); if (q) { see(q.v0); see(q.v1); } }
  if (!Number.isFinite(lo)) { lo = e?.minZ ?? 0; hi = e?.maxZ ?? 50; }
  const pad = Math.max(2, (hi - lo) * 0.04);
  return [-s.halfLength, lo - pad, s.halfLength, hi + pad];
}

function runsOf(path: HolePath, s: SavedSection, from = 0, to = path.md[path.md.length - 1]): [number, number][] {
  const at = onSection(s);
  return runsWithin(path, from, to, [(x, y, z) => s.halfWidth - at(x, y, z)[2], (x, y, z) => s.halfWidth + at(x, y, z)[2], (x, y, z) => s.halfLength - at(x, y, z)[0], (x, y, z) => s.halfLength + at(x, y, z)[0]]);
}

const slices = new Map<string, Slice | null>(), ids = new WeakMap<object, number>();
let next = 0;
/** The blocks on this section, worked out once for as long as nothing changes. */
function sliceOf(it: LayoutSection, s: SavedSection): Slice | null {
  const m: ModelEntry | null = modelOf(it.model, it.attr);
  if (!m) return null;
  const v = m.result!.values as unknown as object;
  if (!ids.has(v)) ids.set(v, ++next);
  const ref = m.meta!.field, key = JSON.stringify([ids.get(v), s.cx, s.cy, s.azimuth, s.halfLength, m.kind === 'geology' ? state.project!.style.categoryColors[ref] : [state.materials(ref).breaks, state.materials(ref).colors]]);
  if (!slices.has(key)) { if (slices.size > 8) slices.delete(slices.keys().next().value!); slices.set(key, sectionSlice(m, s, 255, true, 2)); }
  return slices.get(key)!;
}

export function drawSectionItem(p: Pen, it: LayoutSection, v: { cx: number; cy: number; scale: number }) {
  const { c, k } = p, s = sectionOf(it);
  if (!s) { p.rect(0, 0, it.w, it.h, { fill: '#fff', line: 0.3 }); p.text('This section was deleted. Choose another one on the right.', 3, 7, 3.2, { color: SOFT, max: it.w - 6 }); return; }
  const per = v.scale / 1000, W = it.w * per, H = it.h * per, u0 = v.cx - W / 2, v1 = v.cy + H / 2;
  // From metres on the section to millimetres on the page.
  const X = (u: number) => (u - u0) / per, Y = (z: number) => (v1 - z) / per, at = onSection(s);
  const raw = W / 9, p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map((q) => q * p10).find((q) => q >= raw)!;
  const each = (a: number, b: number, f: (v: number) => void) => { for (let q = Math.ceil(a / step - 1e-9) * step; q <= b + 1e-9; q += step) f(q); };
  // Along a line that runs exactly east or north the numbers are coordinates; on any other line they are metres from A.
  const way = square(s.azimuth), sign = way === 'E' ? Math.sign(Math.sin((s.azimuth * Math.PI) / 180)) : way === 'N' ? Math.sign(Math.cos((s.azimuth * Math.PI) / 180)) : 1, zero = way === 'E' ? s.cx : way === 'N' ? s.cy : s.halfLength;
  const ticks: { u: number; t: string }[] = [], ends = [u0, u0 + W].map((u) => zero + sign * u).sort((a, b) => a - b);
  each(way ? ends[0] : Math.max(0, ends[0]), way ? ends[1] : Math.min(2 * s.halfLength, ends[1]), (q) => ticks.push({ u: (q - zero) * sign, t: way ? `${grey(q)} ${way}` : `${+q.toFixed(2)} m` }));
  c.save();
  c.beginPath(); c.rect(0, 0, it.w * k, it.h * k); c.clip();
  c.fillStyle = '#fff'; c.fillRect(0, 0, it.w * k, it.h * k);
  const q = it.show.blocks ? sliceOf(it, s) : null;
  if (q) { c.imageSmoothingEnabled = false; c.drawImage(q.img, X(q.u0) * k, Y(q.v1) * k, ((q.u1 - q.u0) / per) * k, ((q.v1 - q.v0) / per) * k); }
  if (it.show.grid) { c.globalAlpha = 0.4; for (const t of ticks) p.line(X(t.u), 0, X(t.u), it.h, 0.15); each(v1 - H, v1, (z) => p.line(0, Y(z), it.w, Y(z), 0.15)); c.globalAlpha = 1; }
  c.save();
  c.beginPath(); c.rect(X(-s.halfLength) * k, 0, ((2 * s.halfLength) / per) * k, it.h * k); c.clip();
  if (it.show.design) for (const L of state.mapLayers) if (L.kind === 'lines' && L.visible) cad(p, L, s, at, X, Y);
  if (it.show.ground) {
    const dem = projectDem(state.mapLayers), n = 240;
    c.strokeStyle = '#6b5532'; c.lineWidth = Math.max(0.8, 0.4 * k); c.beginPath();
    for (let i = 0; i <= n; i++) { const u = (i / n * 2 - 1) * s.halfLength, [x, y] = alongSection(s, u), z = state.topoAt(x, y), known = dem ? Number.isFinite(demSample(dem, x, y)) : true; if (!Number.isFinite(z)) continue; if (!i || !known) c.moveTo(X(u) * k, Y(z) * k); else c.lineTo(X(u) * k, Y(z) * k); }
    c.stroke();
  }
  c.restore();
  const names: { txt: string; x: number; y: number }[] = [], cuts: { txt: string; x: number; y: number; rank: number }[] = [];
  const track = (path: HolePath, a: number, b: number) => [a, ...Array.from(path.md).filter((d) => d > a && d < b), b].map((d) => { const g = positionAt(path, d), [u, z] = at(g.x, g.y, g.z); return [X(u), Y(z)] as const; });
  const stroke = (pts: (readonly [number, number])[], w: number, colour: string, dash: number[] = []) => { c.strokeStyle = colour; c.lineWidth = Math.max(0.6, w * k); c.setLineDash(dash.map((d) => d * k)); c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x * k, y * k) : c.moveTo(x * k, y * k))); c.stroke(); c.setLineDash([]); };
  if (it.show.holes) {
    const ref = state.holeField, f = state.field(ref), ip = state.intercept, fi = it.show.intercepts ? state.field(ip.field) : undefined;
    const runs = new Map(state.shownCollars().flatMap((h) => { const t = state.paths.get(h.holeId), r = t ? runsOf(t, s) : []; return r.length ? [[h.holeId, { t: t!, r }] as const] : []; }));
    for (const [id, { t, r }] of runs) {
      for (const [a, b] of r) stroke(track(t, a, b), 1.5, INK);
      for (const [a, b] of r) stroke(track(t, a, b), 1.2, '#ffffff');
      if (ref && f) for (const row of state.rowsFor(ref, id)) { const rgb = state.colorOf(ref, row.values[f.column]); if (rgb) for (const [a, b] of r) { const lo = Math.max(a, row.from), hi = Math.min(b, row.to); if (hi - lo > 1e-6) stroke(track(t, lo, hi), 1.2, rgbToHex(rgb)); } }
      const top = track(t, r[0][0], r[0][0] + 1e-6)[0];
      if (it.show.holeNames) names.push({ txt: id, x: top[0], y: top[1] });
    }
    if (fi?.kind === 'numeric') for (const q of calcIntercepts(fi.table, fi.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: null })) {
      const h = runs.get(q.holeId), on = h && runsOf(h.t, s, q.from, q.to)[0];
      if (!h || !on) continue;
      const tw = state.trueWidth(q), g = positionAt(h.t, (on[0] + on[1]) / 2), [u, z] = at(g.x, g.y, g.z);
      cuts.push({ txt: `${q.length.toFixed(1)} m${tw === null ? '' : ` (true ${tw.toFixed(1)} m)`} at ${q.grade.toFixed(2)}${fi.unit ? ` ${fi.unit}` : ''}`, x: X(u), y: Y(z), rank: -q.length * q.grade });
    }
  }
  if (it.show.planned) for (const h of state.planned) {
    const t = plannedToe(h), path: HolePath = { holeId: h.name, md: Float64Array.of(0, h.depth), x: Float64Array.of(h.x, t[0]), y: Float64Array.of(h.y, t[1]), z: Float64Array.of(h.z, t[2]), depth: h.depth };
    for (const [a, b] of runsOf(path, s)) { const l = track(path, a, b); stroke(l, 0.6, h.color, [1.6, 1]); if (it.show.holeNames && a === 0) names.push({ txt: h.name, x: l[0][0], y: l[0][1] }); }
  }
  // Labels are placed as on the screen, in units in which a line of text is as high as it is there.
  const size = 2.2, one = 14 / (size * 1.25), taken: Room[] = [];
  const seen = (q: { x: number; y: number }) => q.x > -1 && q.x < it.w + 1 && q.y > -1 && q.y < it.h + 1;
  const write = (l: { txt: string; x: number; y: number; rank?: number }[], up: number, bold: boolean) => {
    const on = l.filter(seen), w = on.map((q) => p.width(q.txt, size, bold));
    placeTags(on.map((q, i) => ({ x: (q.x - (up ? 1.6 : 0)) * one, y: (q.y - up) * one, w: w[i] * one, rank: q.rank ?? 0 })), taken, it.w * one).forEach((q, i) => {
      if (!q) return;
      const x = q.x / one, y = q.y / one;
      taken.push({ x: q.x - 2, y: q.y, w: w[i] * one + 4 });
      if (q.moved && !up) p.line(on[i].x, on[i].y, x > on[i].x ? x - 0.5 : x + w[i] + 0.5, y, 0.15);
      p.rect(x - 0.5, y - size * 0.62, w[i] + 1, size * 1.25, { fill: 'rgba(255,255,255,0.85)' });
      p.text(on[i].txt, x, y + size * 0.36, size, { bold });
    });
  };
  write(names, 1.8, false);
  write(cuts, 0, true);
  c.restore();
  p.rect(0, 0, it.w, it.h, { line: 0.4 });
  // The ends of the line, where they are on the page.
  for (const [u, t] of [[-s.halfLength, 'A'], [s.halfLength, "A'"]] as const) if (X(u) > -0.5 && X(u) < it.w + 0.5) p.text(t, Math.max(2, Math.min(it.w - 2, X(u))), -1.2, 4, { bold: true, align: 'center' });
  if (it.show.coords) {
    let last = -Infinity;
    for (const t of [...ticks].sort((a, b) => a.u - b.u)) { const x = X(t.u), w = p.width(t.t, 2.6); if (x > 5 && x < it.w - 5 && x - w / 2 > last + 1) { p.text(t.t, x, it.h + 3.6, 2.6, { align: 'center' }); last = x + w / 2; } }
    each(v1 - H, v1, (z) => { const y = Y(z); if (y > 2 && y < it.h - 1) p.text(`${grey(z)} RL`, -1, y + 0.9, 2.6, { align: 'right' }); });
  }
}

function cad(p: Pen, L: LinesLayer, s: SavedSection, at: ReturnType<typeof onSection>, X: (u: number) => number, Y: (z: number) => number) {
  const { c, k } = p, tr = traceLines(L, (x, y, z) => at(x, y, z)[2], s.halfWidth, (x, y, z) => { const q = at(x, y, z); return [q[0], q[1]]; }, (x, y, z) => (L.draped || !Number.isFinite(z) ? state.topoAt(x, y) : z));
  c.lineWidth = Math.max(0.7, 0.35 * k); c.lineCap = 'round';
  for (let i = 0; i < tr.segs.length; i += 5) { c.strokeStyle = L.groupColors[tr.segs[i + 4]]; c.beginPath(); c.moveTo(X(tr.segs[i]) * k, Y(tr.segs[i + 1]) * k); c.lineTo(X(tr.segs[i + 2]) * k, Y(tr.segs[i + 3]) * k); c.stroke(); }
  for (let i = 0; i < tr.pts.length; i += 3) { c.fillStyle = L.groupColors[tr.pts[i + 2]]; c.beginPath(); c.arc(X(tr.pts[i]) * k, Y(tr.pts[i + 1]) * k, 0.5 * k, 0, 7); c.fill(); }
  c.lineCap = 'butt';
}
