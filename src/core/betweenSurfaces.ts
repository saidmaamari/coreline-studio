// Ground between two surveys: what was mined and what was filled, bench by bench, and what a block model held in the mined part.
import type { GridDef } from '../model/engine';
import { toGrid } from './grid';
import { demSample, layerBounds } from './layers';
import { classOf, type BlockSource, type Range, type VolumeReport } from './mine';
import type { DemLayer, LinesLayer } from './types';

export type Surface = DemLayer | LinesLayer;
export type Box = [number, number, number, number];
/** Upright lines that measure the ground between the surfaces, one in the middle of each square. */
const LINES = 360_000;

/** Heights of a surface at the middle of every square; NaN where it is not. Of several faces above each other the highest counts. */
export function heights(s: Surface, g: { x0: number; y0: number; d: number; nx: number; ny: number }): Float64Array {
  const out = new Float64Array(g.nx * g.ny).fill(NaN);
  if (s.kind === 'dem') { for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) out[j * g.nx + i] = demSample(s, g.x0 + (i + 0.5) * g.d, g.y0 + (j + 0.5) * g.d); return out; }
  const p = s.xyz, face = (a: number, b: number, c: number) => {
    const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2], bx = p[3 * b], by = p[3 * b + 1], bz = p[3 * b + 2], cx = p[3 * c], cy = p[3 * c + 1], cz = p[3 * c + 2], area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-12) return;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - g.x0) / g.d - 0.5)), i1 = Math.min(g.nx - 1, Math.ceil((Math.max(ax, bx, cx) - g.x0) / g.d - 0.5));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - g.y0) / g.d - 0.5)), j1 = Math.min(g.ny - 1, Math.ceil((Math.max(ay, by, cy) - g.y0) / g.d - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = g.x0 + (i + 0.5) * g.d, y = g.y0 + (j + 0.5) * g.d, u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (u < -1e-9 || w < -1e-9 || u + w > 1 + 1e-9) continue;
      const z = az + u * (bz - az) + w * (cz - az), k = j * g.nx + i;
      if (!(out[k] >= z)) out[k] = z;
    }
  };
  for (let k = 0; k < s.starts.length - 1; k++) if (s.kinds[k] === 2) for (let q = s.starts[k] + 1; q + 1 < s.starts[k + 1]; q++) face(s.starts[k], q, q + 1);
  return out;
}

/** A flat surface at 20 is not to end up a hair below it, in a level of its own. */
const tidy = (v: number) => Math.round(v * 1e4) / 1e4;

export interface Between {
  /** Ground both surfaces cover, m². */
  area: number;
  /** Metres between the upright lines. */
  step: number;
  lo: number; hi: number;
  /** One entry for each level given. */
  levels: { cut: number; fill: number; report: VolumeReport | null }[];
  cut: number; fill: number;
  report: VolumeReport | null;
}

/**
 * `before` and `after` are compared only where both are known. `levels` must cover all the ground and not overlap (see spanOf).
 * Differences smaller than `ignore` metres are taken as no change.
 */
export function between(before: Surface, after: Surface, levelsFor: (lo: number, hi: number) => Range[], o: { ignore?: number; model?: BlockSource | null; breaks?: number[]; lines?: number } = {}): Between | null {
  const a = layerBounds(before) as Box, b = layerBounds(after) as Box, x0 = Math.max(a[0], b[0]), y0 = Math.max(a[1], b[1]), x1 = Math.min(a[2], b[2]), y1 = Math.min(a[3], b[3]);
  if (!(x1 > x0) || !(y1 > y0)) return null;
  const want = Math.sqrt(((x1 - x0) * (y1 - y0)) / (o.lines ?? LINES)), nx = Math.max(1, Math.round((x1 - x0) / want)), d = (x1 - x0) / nx, ny = Math.max(1, Math.ceil((y1 - y0) / d - 1e-6));
  const g = { x0, y0, d, nx, ny }, za = heights(before, g), zb = heights(after, g), ignore = o.ignore ?? 0;
  let lo = Infinity, hi = -Infinity, cells = 0;
  for (let i = 0; i < za.length; i++) if (!Number.isNaN(za[i] + zb[i])) { cells++; if (Math.abs(za[i] - zb[i]) > ignore) { lo = Math.min(lo, za[i], zb[i]); hi = Math.max(hi, za[i], zb[i]); } }
  if (!cells) return null;
  const sq = d * d, levels = hi - lo > 1e-6 ? levelsFor(tidy(lo), tidy(hi)) : [], m = o.model ?? null, n = (o.breaks?.length ?? 0) + 1;
  const blank = (): VolumeReport => ({ classes: Array.from({ length: n }, () => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 })), total: 0, missing: 0 });
  const out = levels.map(() => ({ cut: 0, fill: 0, report: m ? blank() : null }));
  for (let j = 0, i = 0; j < ny; j++) for (let k = 0; k < nx; k++, i++) {
    const t = za[i], u = zb[i];
    if (Number.isNaN(t + u) || Math.abs(t - u) <= ignore) continue;
    const mined = t > u, z0 = Math.min(t, u), z1 = Math.max(t, u);
    let col = -1;
    if (m && mined) { const q = toGrid(m.grid, x0 + (k + 0.5) * d, y0 + (j + 0.5) * d), ix = Math.floor((q[0] - m.grid.ox) / m.grid.dx + 0.5), iy = Math.floor((q[1] - m.grid.oy) / m.grid.dy + 0.5); if (ix >= 0 && iy >= 0 && ix < m.grid.nx && iy < m.grid.ny) col = iy * m.grid.nx + ix; }
    for (let l = 0; l < levels.length; l++) {
      const p = Math.max(z0, levels[l].lo), r = Math.min(z1, levels[l].hi);
      if (r <= p) continue;
      const v = (r - p) * sq, o1 = out[l];
      if (!mined) { o1.fill += v; continue; }
      o1.cut += v;
      if (o1.report) { o1.report.total += v; o1.report.missing += v - (col < 0 ? 0 : column(m!, col, p, r, sq, o.breaks ?? [], o1.report)); }
    }
  }
  const report = m ? blank() : null;
  if (report) for (const q of out) { report.total += q.report!.total; report.missing += q.report!.missing; q.report!.classes.forEach((c, i) => { const w = report.classes[i]; w.volume += c.volume; w.metal += c.metal; w.mass += c.mass; w.massVolume += c.massVolume; w.massMetal += c.massMetal; }); }
  return { area: cells * sq, step: d, lo, hi, levels: out, cut: out.reduce((s, q) => s + q.cut, 0), fill: out.reduce((s, q) => s + q.fill, 0), report };
}

/** Adds the blocks of one column between two heights; returns the volume that has a value. */
function column(m: BlockSource, col: number, lo: number, hi: number, sq: number, breaks: number[], r: VolumeReport): number {
  const g: GridDef = m.grid, ez = g.oz - g.dz / 2, n = g.nx * g.ny;
  let known = 0;
  for (let iz = Math.max(0, Math.floor((lo - ez) / g.dz)); iz < g.nz && ez + iz * g.dz < hi; iz++) {
    const h = Math.min(hi, ez + (iz + 1) * g.dz) - Math.max(lo, ez + iz * g.dz), i = iz * n + col, v = m.values[i];
    if (h <= 1e-9 || Number.isNaN(v)) continue;
    const vol = h * sq, c = r.classes[classOf(breaks, v)], d = m.density?.[i];
    c.volume += vol; c.metal += vol * v; known += vol;
    if (d !== undefined && d > 0) { c.mass += vol * d; c.massVolume += vol; c.massMetal += vol * d * v; }
  }
  return known;
}
