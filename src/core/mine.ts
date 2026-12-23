// Mine-side geometry and maths: benches and flitches, areas, exact volume comparison of block grids, hole patterns.
import type { GridDef } from '../model/engine';
import { fromGrid, toGrid } from './grid';
import type { Area, Benching, PlannedHole } from './types';

export type Pt = [number, number];
export const DEFAULT_BENCHING: Benching = { height: 10, flitches: 2, base: 0 };

export const flitchHeight = (b: Benching): number => b.height / b.flitches;

/** Floor of the flitch that contains rl. */
export function flitchFloor(b: Benching, rl: number): number {
  const f = flitchHeight(b);
  return round6(b.base + Math.floor((rl - b.base) / f + 1e-9) * f);
}

export interface Bench { lo: number; hi: number; flitches: { lo: number; hi: number }[] }

/** Benches (top first) that cover zmin..zmax, each with its flitches (top first). */
export function benchesFor(b: Benching, zmin: number, zmax: number, max = 200): Bench[] {
  const f = flitchHeight(b);
  if (!(f > 0) || !(zmax > zmin)) return [];
  const k0 = Math.floor((zmin - b.base) / b.height + 1e-9), k1 = Math.ceil((zmax - b.base) / b.height - 1e-9);
  const out: Bench[] = [];
  for (let k = k1 - 1; k >= k0 && out.length < max; k--) {
    const lo = b.base + k * b.height;
    const flitches = Array.from({ length: b.flitches }, (_, i) => ({ lo: round6(lo + (b.flitches - 1 - i) * f), hi: round6(lo + (b.flitches - i) * f) }));
    out.push({ lo: round6(lo), hi: round6(lo + b.height), flitches });
  }
  return out;
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

export function polyArea(p: Pt[]): number {
  let s = 0;
  // Relative to the first vertex: mine coordinates are large and would lose precision.
  const [ox, oy] = p[0] ?? [0, 0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    s += (a[0] - ox) * (b[1] - oy) - (b[0] - ox) * (a[1] - oy);
  }
  return Math.abs(s) / 2;
}

/** Part of an outline inside a convex one whose corners run anticlockwise. */
export function clipConvex(poly: Pt[], by: Pt[]): Pt[] {
  let p = poly;
  for (let k = 0; k < by.length && p.length; k++) {
    const [ax, ay] = by[k], [bx, bz] = by[(k + 1) % by.length], side = (q: Pt) => (bx - ax) * (q[1] - ay) - (bz - ay) * (q[0] - ax), out: Pt[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], sa = side(a), sb = side(b), t = sa / (sa - sb);
      if (sa >= 0) out.push(a);
      if (sa >= 0 !== sb >= 0) out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    p = out;
  }
  return p;
}
export const boxPts = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** Area of polygon ∩ axis-aligned rectangle (Sutherland-Hodgman; exact for any simple polygon). */
export function clipArea(poly: Pt[], x0: number, y0: number, x1: number, y1: number): number {
  let p = poly;
  const cut = (inside: (q: Pt) => boolean, cross: (a: Pt, b: Pt) => Pt) => {
    const out: Pt[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const ia = inside(a), ib = inside(b);
      if (ia) out.push(a);
      if (ia !== ib) out.push(cross(a, b));
    }
    p = out;
  };
  const atX = (x: number) => (a: Pt, b: Pt): Pt => [x, a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1])];
  const atY = (y: number) => (a: Pt, b: Pt): Pt => [a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), y];
  cut((q) => q[0] >= x0, atX(x0));
  if (p.length) cut((q) => q[0] <= x1, atX(x1));
  if (p.length) cut((q) => q[1] >= y0, atY(y0));
  if (p.length) cut((q) => q[1] <= y1, atY(y1));
  return p.length < 3 ? 0 : polyArea(p);
}

export function bbox(p: Pt[]): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const [x, y] of p) { a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y); }
  return [a, b, c, d];
}

export function pointInPoly(x: number, y: number, p: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Stretches of a line inside an outline, as distances from its centre. `azimuth` in degrees from north. */
export function lineInside(p: Pt[], c: Pt, azimuth: number, half: number): [number, number][] {
  const a = (azimuth * Math.PI) / 180, ux = Math.sin(a), uy = Math.cos(a), cuts = [-half, half];
  for (let i = 0; i < p.length; i++) {
    const [x0, y0] = p[i], [x1, y1] = p[(i + 1) % p.length];
    const d0 = (x0 - c[0]) * uy - (y0 - c[1]) * ux, d1 = (x1 - c[0]) * uy - (y1 - c[1]) * ux;
    if (d0 > 0 === d1 > 0) continue;
    const t = d0 / (d0 - d1), u = (x0 + (x1 - x0) * t - c[0]) * ux + (y0 + (y1 - y0) * t - c[1]) * uy;
    if (Math.abs(u) < half) cuts.push(u);
  }
  cuts.sort((m, n) => m - n);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < cuts.length; i++) { const m = (cuts[i] + cuts[i + 1]) / 2; if (cuts[i + 1] - cuts[i] > 1e-6 && pointInPoly(c[0] + m * ux, c[1] + m * uy, p)) out.push([cuts[i], cuts[i + 1]]); }
  return out;
}

/** True when two non-neighbouring edges cross; such an outline has no single correct area. */
export function selfIntersects(p: Pt[]): boolean {
  const o = (a: Pt, b: Pt, c: Pt) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
  const n = p.length;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = p[i], b = p[(i + 1) % n], c = p[j], d = p[(j + 1) % n];
    if (o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b)) return true;
  }
  return false;
}

/** A label position inside the polygon (centroid when it is inside, otherwise the middle of the widest scanline). */
export function labelPoint(p: Pt[]): Pt {
  const [x0, y0, x1, y1] = bbox(p);
  let sx = 0, sy = 0, s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const k = (a[0] - x0) * (b[1] - y0) - (b[0] - x0) * (a[1] - y0);
    s += k; sx += (a[0] + b[0] - 2 * x0) * k; sy += (a[1] + b[1] - 2 * y0) * k;
  }
  if (Math.abs(s) > 1e-9) {
    const c: Pt = [x0 + sx / (3 * s), y0 + sy / (3 * s)];
    if (pointInPoly(c[0], c[1], p)) return c;
  }
  let best: Pt = [(x0 + x1) / 2, (y0 + y1) / 2], w = -1;
  for (let k = 1; k < 20; k++) {
    const y = y0 + ((y1 - y0) * k) / 20;
    const xs: number[] = [];
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((m, n) => m - n);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = [(xs[i] + xs[i + 1]) / 2, y]; }
  }
  return best;
}

export interface BlockSource { grid: GridDef; values: Float32Array; density?: Float32Array | null }
export interface ClassTotal { volume: number; /** Σ grade × volume */ metal: number; /** Σ density × volume, only where density is known */ mass: number; massVolume: number; /** Σ grade × density × volume */ massMetal: number }
export interface VolumeReport {
  /** One entry per class: [below first cut-off, ≥ breaks[0], ≥ breaks[1], ...]. */
  classes: ClassTotal[];
  /** Volume of the outline itself × height. */
  total: number;
  /** Part of that volume where the model has no estimate. */
  missing: number;
}

export function classOf(breaks: number[], v: number): number {
  let i = 0;
  while (i < breaks.length && v >= breaks[i]) i++;
  return i;
}

/**
 * Exact volumes per class inside an outline between two elevations.
 * Blocks cut by the outline or by the level count only for the part inside; nothing is resampled.
 */
export function volumeByClass(m: BlockSource, outline: Pt[], lo: number, hi: number, breaks: number[]): VolumeReport {
  const g = m.grid, poly = outline.map(([x, y]) => toGrid(g, x, y));
  const classes: ClassTotal[] = Array.from({ length: breaks.length + 1 }, () => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 }));
  const total = polyArea(poly) * Math.max(0, hi - lo);
  const [bx0, by0, bx1, by1] = bbox(poly);
  const ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2, ez = g.oz - g.dz / 2;
  const range = (a: number, b: number, e: number, d: number, n: number): [number, number] => [Math.max(0, Math.floor((a - e) / d)), Math.min(n - 1, Math.floor((b - e) / d))];
  const [ix0, ix1] = range(bx0, bx1, ex, g.dx, g.nx), [iy0, iy1] = range(by0, by1, ey, g.dy, g.ny), [iz0, iz1] = range(lo, hi, ez, g.dz, g.nz);
  let covered = 0;
  for (let iy = iy0; iy <= iy1; iy++) for (let ix = ix0; ix <= ix1; ix++) {
    const a = clipArea(poly, ex + ix * g.dx, ey + iy * g.dy, ex + (ix + 1) * g.dx, ey + (iy + 1) * g.dy);
    if (a <= 0) continue;
    for (let iz = iz0; iz <= iz1; iz++) {
      const h = Math.min(hi, ez + (iz + 1) * g.dz) - Math.max(lo, ez + iz * g.dz);
      if (h <= 1e-9) continue;
      const i = (iz * g.ny + iy) * g.nx + ix;
      const v = m.values[i];
      if (Number.isNaN(v)) continue;
      const vol = a * h, c = classes[classOf(breaks, v)];
      c.volume += vol; c.metal += vol * v; covered += vol;
      const d = m.density?.[i];
      if (d !== undefined && d > 0) { c.mass += vol * d; c.massVolume += vol; c.massMetal += vol * d * v; }
    }
  }
  return { classes, total, missing: Math.max(0, total - covered) };
}

/**
 * Exact volumes per class of two models on the ground both of them have, whatever their block sizes.
 * The ground is cut along the sides of both sets of blocks, so every piece lies in exactly one block of each.
 */
export function volumePair(a: BlockSource, b: BlockSource, outline: Pt[], lo: number, hi: number, breaks: number[]): [VolumeReport, VolumeReport] {
  // Everything is measured in the frame of the first model, where its blocks are square to the axes.
  const poly = outline.map(([x, y]) => toGrid(a.grid, x, y)), same = Math.abs((a.grid.rot ?? 0) - (b.grid.rot ?? 0)) < 1e-9;
  if (same && a.grid.rot) { const [ox, oy] = toGrid(a.grid, b.grid.ox, b.grid.oy); b = { ...b, grid: { ...b.grid, ox, oy, rot: undefined } }; }
  const [bx0, by0, bx1, by1] = bbox(poly), empty = (): ClassTotal[] => Array.from({ length: breaks.length + 1 }, () => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 }));
  const cuts = (p0: number, p1: number, k: 0 | 1 | 2) => {
    const at: number[] = [p0, p1];
    for (const { grid: g } of [a, b]) { const o = [g.ox, g.oy, g.oz][k], d = [g.dx, g.dy, g.dz][k], n = [g.nx, g.ny, g.nz][k], e = o - d / 2; for (let i = Math.max(0, Math.floor((p0 - e) / d)); i <= n; i++) { const v = e + i * d; if (v >= p1) break; if (v > p0) at.push(v); } }
    at.sort((x, y) => x - y);
    const lines = at.filter((v, i) => !i || v - at[i - 1] > 1e-6);
    return lines.slice(1).map((v, i) => { const m = (v + lines[i]) / 2, find = (g: GridDef) => { const o = [g.ox, g.oy, g.oz][k], d = [g.dx, g.dy, g.dz][k], q = Math.floor((m - o) / d + 0.5); return q >= 0 && q < [g.nx, g.ny, g.nz][k] ? q : -1; }; return { lo: lines[i], hi: v, a: find(a.grid), b: find(b.grid) }; }).filter((q) => q.a >= 0 && q.b >= 0);
  };
  const Z = cuts(lo, hi, 2), out = [empty(), empty()], total = polyArea(poly) * Math.max(0, hi - lo);
  let both = 0;
  /** Count a piece of ground of one column of blocks in each model. */
  const count = (area: number, ca: number, cb: number) => {
    for (const z of Z) {
      const i = z.a * a.grid.nx * a.grid.ny + ca, j = z.b * b.grid.nx * b.grid.ny + cb, va = a.values[i], vb = b.values[j];
      if (Number.isNaN(va) || Number.isNaN(vb)) continue;
      const vol = area * (z.hi - z.lo);
      both += vol;
      for (const [k, v, d] of [[0, va, a.density?.[i]], [1, vb, b.density?.[j]]] as const) {
        const c = out[k][classOf(breaks, v)];
        c.volume += vol; c.metal += vol * v;
        if (d !== undefined && d > 0) { c.mass += vol * d; c.massVolume += vol; c.massMetal += vol * d * v; }
      }
    }
  };
  if (same) {
    const X = cuts(bx0, bx1, 0), Y = cuts(by0, by1, 1);
    for (const y of Y) for (const x of X) {
      const area = clipArea(poly, x.lo, y.lo, x.hi, y.hi);
      if (area > 0) count(area, y.a * a.grid.nx + x.a, y.b * b.grid.nx + x.b);
    }
  } else {
    // Turned against each other: each block of the first is cut by the blocks of the second that it touches.
    const g = a.grid, q = b.grid, ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2, fx = q.ox - q.dx / 2, fy = q.oy - q.dy / 2;
    const span = (p0: number, p1: number, e: number, d: number, n: number): [number, number] => [Math.max(0, Math.floor((p0 - e) / d)), Math.min(n - 1, Math.floor((p1 - e) / d))];
    const [i0, i1] = span(bx0, bx1, ex, g.dx, g.nx), [j0, j1] = span(by0, by1, ey, g.dy, g.ny);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const piece = clipConvex(poly, boxPts(ex + i * g.dx, ey + j * g.dy, ex + (i + 1) * g.dx, ey + (j + 1) * g.dy)).map(([x, y]) => toGrid(q, ...fromGrid(g, x, y)));
      if (piece.length < 3) continue;
      const w = bbox(piece), [k0, k1] = span(w[0], w[2], fx, q.dx, q.nx), [l0, l1] = span(w[1], w[3], fy, q.dy, q.ny);
      for (let l = l0; l <= l1; l++) for (let k = k0; k <= k1; k++) {
        const area = clipArea(piece, fx + k * q.dx, fy + l * q.dy, fx + (k + 1) * q.dx, fy + (l + 1) * q.dy);
        if (area > 0) count(area, j * g.nx + i, l * q.nx + k);
      }
    }
  }
  const missing = Math.max(0, total - both);
  return [{ classes: out[0], total, missing }, { classes: out[1], total, missing }];
}

export interface Range { lo: number; hi: number }
/** Part of a level that an area covers: null when the area has no ground there. */
export function areaRange(a: { lo?: number; hi?: number }, level: Range): Range | null {
  const lo = Math.max(level.lo, a.lo ?? -Infinity), hi = Math.min(level.hi, a.hi ?? Infinity);
  return hi - lo > 1e-6 ? { lo, hi } : null;
}
export const hasDepth = (a: { lo?: number; hi?: number }): a is { lo: number; hi: number } => a.lo !== undefined && a.hi !== undefined;

export function sumReports(rs: VolumeReport[]): VolumeReport {
  const out: VolumeReport = { classes: rs[0].classes.map(() => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 })), total: 0, missing: 0 };
  for (const r of rs) {
    out.total += r.total; out.missing += r.missing;
    r.classes.forEach((c, i) => { const o = out.classes[i]; o.volume += c.volume; o.metal += c.metal; o.mass += c.mass; o.massVolume += c.massVolume; o.massMetal += c.massMetal; });
  }
  return out;
}

export function mergeTotals(cs: ClassTotal[]): ClassTotal {
  return cs.reduce((a, c) => ({ volume: a.volume + c.volume, metal: a.metal + c.metal, mass: a.mass + c.mass, massVolume: a.massVolume + c.massVolume, massMetal: a.massMetal + c.massMetal }), { volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 });
}

/**
 * Density per class to turn the volumes of a model without density into tonnes: the reserve model's average for
 * the same class in the same place, or its overall average there when that class is absent. null = no density known.
 */
export function densityPerClass(r: VolumeReport): (number | null)[] {
  const all = mergeTotals(r.classes);
  const mean = all.massVolume > 0 ? all.mass / all.massVolume : null;
  return r.classes.map((c) => (c.massVolume > 0 ? c.mass / c.massVolume : mean));
}

/** Regular drill pattern inside an outline, centred on it. */
export function patternPoints(poly: Pt[], dx: number, dy: number, azimuth = 0): Pt[] {
  if (!(dx > 0) || !(dy > 0)) return [];
  const a = (azimuth * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const [x0, y0, x1, y1] = bbox(poly), cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const rot = poly.map(([x, y]): Pt => [(x - cx) * c - (y - cy) * s, (x - cx) * s + (y - cy) * c]);
  const [u0, v0, u1, v1] = bbox(rot);
  const nu = Math.floor((u1 - u0) / dx), nv = Math.floor((v1 - v0) / dy);
  if ((nu + 1) * (nv + 1) > 20000) return [];
  const su = (u0 + u1 - nu * dx) / 2, sv = (v0 + v1 + nv * dy) / 2;
  const out: Pt[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const u = su + i * dx, v = sv - j * dy;
    if (pointInPoly(u, v, rot)) out.push([cx + u * c + v * s, cy - u * s + v * c]);
  }
  return out;
}

/** Next free name for a prefix: GC-0001, GC-0002, ... */
export function nextNumber(prefix: string, names: Iterable<string>): number {
  let n = 0;
  for (const s of names) if (s.startsWith(prefix)) { const k = parseInt(s.slice(prefix.length), 10); if (Number.isFinite(k)) n = Math.max(n, k); }
  return n + 1;
}
export const holeName = (prefix: string, n: number): string => `${prefix}${String(n).padStart(4, '0')}`;

/** Toe of a straight planned hole (dip negative = down). */
export function plannedToe(p: PlannedHole): [number, number, number] {
  const d = (p.dip * Math.PI) / 180, a = (p.azimuth * Math.PI) / 180, h = p.depth * Math.cos(d);
  return [p.x + h * Math.sin(a), p.y + h * Math.cos(a), p.z + p.depth * Math.sin(d)];
}


export type { Area };
