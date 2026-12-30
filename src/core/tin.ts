// Surfaces from points and lines: triangles that follow every line exactly, contours of them, and heights on them.
import Constrainautor from '@kninnug/constrainautor';
import Delaunator from 'delaunator';
import { layerBounds } from './layers';
import { bbox, pointInPoly, polyArea, type Pt } from './mine';
import type { DemLayer, LinesLayer } from './types';

/** Corners (x y z each) and three corner numbers per triangle. */
export interface Tin { xyz: Float64Array; tri: Uint32Array }
/** Points and the lines between them, as pairs of point numbers. */
export interface Strings { xyz: number[]; seg: [number, number][] }

/** Points closer than this are the same point. */
const NEAR = 0.01;

/** Add a line to the strings. */
export function addLine(s: Strings, line: ArrayLike<number>, closed = false) {
  const a = s.xyz.length / 3, n = line.length / 3;
  for (let i = 0; i < line.length; i++) s.xyz.push(line[i]);
  for (let i = 0; i + 1 < n; i++) s.seg.push([a + i, a + i + 1]);
  if (closed && n > 2) s.seg.push([a + n - 1, a]);
}

/** Lines cut where they cross or touch, and points at the same place joined. `crossings` counts lines that cross at different heights. */
export function untangle(s: Strings, near = NEAR): Strings & { crossings: number } {
  const n0 = s.xyz.length / 3, ox = s.xyz[0] ?? 0, oy = s.xyz[1] ?? 0, xyz: number[] = [], cell = new Map<string, number[]>();
  let crossings = 0;
  const add = (x: number, y: number, z: number): number => {
    const i = Math.floor((x - ox) / near), j = Math.floor((y - oy) / near);
    for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) for (const k of cell.get(`${a},${b}`) ?? []) if (Math.hypot(xyz[3 * k] - x, xyz[3 * k + 1] - y) < near) return k;
    const k = xyz.push(x, y, z) / 3 - 1, key = `${i},${j}`, at = cell.get(key);
    if (at) at.push(k); else cell.set(key, [k]);
    return k;
  };
  const id = Array.from({ length: n0 }, (_, i) => add(s.xyz[3 * i], s.xyz[3 * i + 1], s.xyz[3 * i + 2]));
  let seg: [number, number][] = s.seg.map(([a, b]) => [id[a], id[b]]);
  const unique = () => { const had = new Set<string>(); seg = seg.filter(([a, b]) => { const k = a < b ? `${a},${b}` : `${b},${a}`; return a !== b && !had.has(k) && !!had.add(k); }); };
  unique();
  for (let pass = 0; pass < 6 && seg.length; pass++) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < xyz.length; i += 3) { x0 = Math.min(x0, xyz[i]); x1 = Math.max(x1, xyz[i]); y0 = Math.min(y0, xyz[i + 1]); y1 = Math.max(y1, xyz[i + 1]); }
    const n = Math.max(1, Math.min(300, Math.ceil(Math.sqrt(seg.length)))), d = Math.max(x1 - x0, y1 - y0, near) / n, at = (v: number, o: number) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / d)));
    /** Squares a line goes through, with a little room. */
    const over = (a: number, b: number, each: (c: number) => void) => {
      const ax = xyz[3 * a], ay = xyz[3 * a + 1], bx = xyz[3 * b], by = xyz[3 * b + 1];
      for (let j = at(Math.min(ay, by) - near, y0); j <= at(Math.max(ay, by) + near, y0); j++) {
        const lo = y0 + j * d - near, hi = lo + d + 2 * near, t0 = by === ay ? 0 : Math.max(0, Math.min(1, (lo - ay) / (by - ay))), t1 = by === ay ? 1 : Math.max(0, Math.min(1, (hi - ay) / (by - ay)));
        const p = ax + (bx - ax) * t0, q = ax + (bx - ax) * t1;
        for (let i = at(Math.min(p, q) - near, x0); i <= at(Math.max(p, q) + near, x0); i++) each(j * n + i);
      }
    };
    const inCell = new Map<number, number[]>(), pts = new Map<number, number[]>(), put = (m: Map<number, number[]>, k: number, v: number) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
    for (let i = 0; i < xyz.length / 3; i++) put(pts, at(xyz[3 * i + 1], y0) * n + at(xyz[3 * i], x0), i);
    seg.forEach(([a, b], k) => over(a, b, (c) => put(inCell, c, k)));
    const cuts = new Map<number, Map<number, number>>(), cut = (k: number, p: number, t: number) => { if (seg[k][0] === p || seg[k][1] === p) return; let m = cuts.get(k); if (!m) cuts.set(k, (m = new Map())); m.set(p, t); };
    const done = new Set<number>();
    for (const [c, list] of inCell) {
      for (const k of list) {
        const [a, b] = seg[k], ax = xyz[3 * a], ay = xyz[3 * a + 1], dx = xyz[3 * b] - ax, dy = xyz[3 * b + 1] - ay, l2 = dx * dx + dy * dy;
        for (const p of pts.get(c) ?? []) {
          if (p === a || p === b) continue;
          const px = xyz[3 * p] - ax, py = xyz[3 * p + 1] - ay, t = (px * dx + py * dy) / l2;
          if (t > 0 && t < 1 && Math.abs(px * dy - py * dx) < near * Math.sqrt(l2)) cut(k, p, t);
        }
      }
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
        const k = list[i], m = list[j], [a, b] = seg[k], [p, q] = seg[m];
        if (a === p || a === q || b === p || b === q) continue;
        const pair = k < m ? k * seg.length + m : m * seg.length + k;
        if (done.has(pair)) continue;
        done.add(pair);
        const ax = xyz[3 * a], ay = xyz[3 * a + 1], ux = xyz[3 * b] - ax, uy = xyz[3 * b + 1] - ay, px = xyz[3 * p], py = xyz[3 * p + 1], vx = xyz[3 * q] - px, vy = xyz[3 * q + 1] - py, w = ux * vy - uy * vx;
        if (Math.abs(w) < 1e-12) continue;
        const t = ((px - ax) * vy - (py - ay) * vx) / w, r = ((px - ax) * uy - (py - ay) * ux) / w;
        if (t <= 0 || t >= 1 || r <= 0 || r >= 1) continue;
        const z1 = xyz[3 * a + 2] + t * (xyz[3 * b + 2] - xyz[3 * a + 2]), z2 = xyz[3 * p + 2] + r * (xyz[3 * q + 2] - xyz[3 * p + 2]);
        const x = add(ax + ux * t, ay + uy * t, (z1 + z2) / 2);
        if (Math.abs(z1 - z2) > 0.05) crossings++;
        cut(k, x, t); cut(m, x, r);
      }
    }
    if (!cuts.size) break;
    const next: [number, number][] = [];
    seg.forEach((e, k) => { const m = cuts.get(k); if (!m) { next.push(e); return; } let from = e[0]; for (const [p] of [...m].sort((a, b) => a[1] - b[1])) { next.push([from, p]); from = p; } next.push([from, e[1]]); });
    seg = next;
    unique();
  }
  return { xyz, seg, crossings };
}

/** Triangles over all points that keep every line as an edge. Null when the points are too few or all on one line. */
export function triangulate(s: Strings): { tin: Tin; /** Lines that could not be kept. */ lost: number; crossings: number; /** For each triangle side, the triangle side it meets, or -1. */ half: Int32Array; lines: Set<string> } | null {
  const u = untangle(s), n = u.xyz.length / 3;
  if (n < 3) return null;
  const ox = u.xyz[0], oy = u.xyz[1], flat = new Float64Array(2 * n);
  for (let i = 0; i < n; i++) { flat[2 * i] = u.xyz[3 * i] - ox; flat[2 * i + 1] = u.xyz[3 * i + 1] - oy; }
  const del = new Delaunator(flat);
  if (!del.triangles.length) return null;
  let lost = 0;
  if (u.seg.length) { const con = new Constrainautor(del as never); for (const [a, b] of u.seg) { try { con.constrainOne(a, b); } catch { lost++; } } con.delaunify(); }
  return { tin: { xyz: Float64Array.from(u.xyz), tri: Uint32Array.from(del.triangles) }, lost, crossings: u.crossings, half: Int32Array.from(del.halfedges), lines: new Set(u.seg.map(([a, b]) => (a < b ? `${a},${b}` : `${b},${a}`))) };
}

export interface MadeSurface { tin: Tin; lost: number; crossings: number }
/** `longest`: outer triangles with a longer outer side are left out, from the outside in. `edge`: nothing outside this outline. */
export function makeSurface(s: Strings, o: { longest?: number; edge?: Pt[] | null } = {}): MadeSurface | null {
  const t = triangulate(s);
  if (!t) return null;
  const { xyz, tri } = t.tin, n = tri.length / 3, off = new Uint8Array(n);
  if (o.edge) for (let k = 0; k < n; k++) { const [a, b, c] = [tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]]; if (!pointInPoly((xyz[3 * a] + xyz[3 * b] + xyz[3 * c]) / 3, (xyz[3 * a + 1] + xyz[3 * b + 1] + xyz[3 * c + 1]) / 3, o.edge)) off[k] = 1; }
  if (o.longest && o.longest > 0) {
    const far = (e: number) => { const a = tri[e], b = tri[e % 3 === 2 ? e - 2 : e + 1]; return Math.hypot(xyz[3 * a] - xyz[3 * b], xyz[3 * a + 1] - xyz[3 * b + 1]) > o.longest! && !t.lines.has(a < b ? `${a},${b}` : `${b},${a}`); };
    const open = (e: number) => t.half[e] < 0 || !!off[Math.floor(t.half[e] / 3)], todo: number[] = [];
    for (let e = 0; e < tri.length; e++) if (open(e)) todo.push(e);
    while (todo.length) {
      const e = todo.pop()!, k = Math.floor(e / 3);
      if (off[k] || !far(e)) continue;
      off[k] = 1;
      for (let q = 3 * k; q < 3 * k + 3; q++) if (t.half[q] >= 0 && !off[Math.floor(t.half[q] / 3)]) todo.push(t.half[q]);
    }
  }
  const keep: number[] = [];
  for (let k = 0; k < n; k++) if (!off[k]) keep.push(tri[3 * k], tri[3 * k + 1], tri[3 * k + 2]);
  return keep.length ? { tin: compact({ xyz, tri: Uint32Array.from(keep) }), lost: t.lost, crossings: t.crossings } : null;
}

/** Only the corners that are used. */
export function compact(t: Tin): Tin {
  const to = new Int32Array(t.xyz.length / 3).fill(-1), xyz: number[] = [], tri = new Uint32Array(t.tri.length);
  t.tri.forEach((v, i) => { if (to[v] < 0) to[v] = xyz.push(t.xyz[3 * v], t.xyz[3 * v + 1], t.xyz[3 * v + 2]) / 3 - 1; tri[i] = to[v]; });
  return { xyz: Float64Array.from(xyz), tri };
}

/** Loose triangles joined where their corners meet. */
export function weld(tris: ArrayLike<number>, per = 1000): Tin {
  const ids = new Map<string, number>(), xyz: number[] = [], tri: number[] = [];
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const v = [0, 3, 6].map((k) => { const x = tris[i + k], y = tris[i + k + 1], z = tris[i + k + 2], key = `${Math.round(x * per)},${Math.round(y * per)},${Math.round(z * per)}`; let q = ids.get(key); if (q === undefined) ids.set(key, (q = xyz.push(x, y, z) / 3 - 1)); return q; });
    if (v[0] !== v[1] && v[1] !== v[2] && v[0] !== v[2]) tri.push(...v);
  }
  return { xyz: Float64Array.from(xyz), tri: Uint32Array.from(tri) };
}
export function loose(t: Tin): Float64Array {
  const out = new Float64Array(t.tri.length * 3);
  t.tri.forEach((v, i) => { out[3 * i] = t.xyz[3 * v]; out[3 * i + 1] = t.xyz[3 * v + 1]; out[3 * i + 2] = t.xyz[3 * v + 2]; });
  return out;
}

export type Surface = DemLayer | LinesLayer;
type Box4 = [number, number, number, number];
/** An elevation grid as triangles, with at most `most` cells; `box` limits it to some ground. */
export function gridTin(d: DemLayer, box?: Box4 | null, most = 160_000): { tin: Tin; step: number } {
  const b = layerBounds(d), x0 = Math.max(b[0] + d.dx / 2, box ? box[0] - 2 * d.dx : -Infinity), y0 = Math.max(b[1] + d.dy / 2, box ? box[1] - 2 * d.dy : -Infinity), x1 = Math.min(b[2] - d.dx / 2, box ? box[2] + 2 * d.dx : Infinity), y1 = Math.min(b[3] - d.dy / 2, box ? box[3] + 2 * d.dy : Infinity);
  const i0 = Math.max(0, Math.floor((x0 - d.ox) / d.dx + 1e-6)), i1 = Math.min(d.nx - 1, Math.ceil((x1 - d.ox) / d.dx - 1e-6)), j0 = Math.max(0, Math.floor((y0 - d.oy) / d.dy + 1e-6)), j1 = Math.min(d.ny - 1, Math.ceil((y1 - d.oy) / d.dy - 1e-6));
  if (i1 <= i0 || j1 <= j0) return { tin: { xyz: new Float64Array(), tri: new Uint32Array() }, step: d.dx };
  const k = Math.max(1, Math.ceil(Math.sqrt(((i1 - i0) * (j1 - j0)) / most))), nx = Math.ceil((i1 - i0) / k) + 1, ny = Math.ceil((j1 - j0) / k) + 1, xyz = new Float64Array(3 * nx * ny), tri: number[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const gi = Math.min(i1, i0 + i * k), gj = Math.min(j1, j0 + j * k), o = 3 * (j * nx + i);
    let z = d.z[gj * d.nx + gi];
    if (k > 1 && Number.isFinite(z)) { // the middle of what this corner stands for, so that single cells do not decide
      let s = 0, n = 0;
      const h = k >> 1;
      for (let b2 = Math.max(0, gj - h); b2 <= Math.min(d.ny - 1, gj + h); b2++) for (let a = Math.max(0, gi - h); a <= Math.min(d.nx - 1, gi + h); a++) { const v = d.z[b2 * d.nx + a]; if (Number.isFinite(v)) { s += v; n++; } }
      z = s / n;
    }
    xyz[o] = d.ox + gi * d.dx; xyz[o + 1] = d.oy + gj * d.dy; xyz[o + 2] = z;
  }
  const ok = (v: number) => Number.isFinite(xyz[3 * v + 2]), put = (a: number, b2: number, c: number) => { if (ok(a) && ok(b2) && ok(c)) tri.push(a, b2, c); };
  for (let j = 0; j + 1 < ny; j++) for (let i = 0; i + 1 < nx; i++) { const a = j * nx + i, b2 = a + 1, c = a + nx, e = c + 1; if (ok(b2) && ok(c)) { put(a, b2, c); put(b2, e, c); } else { put(a, b2, e); put(a, e, c); } }
  return { tin: compact({ xyz, tri: Uint32Array.from(tri) }), step: k * d.dx };
}

/** All faces of a dataset as one set of triangles. */
export function facesOf(l: LinesLayer): Tin {
  const out: number[] = [];
  for (let k = 0; k < l.starts.length - 1; k++) {
    if (l.kinds[k] !== 2 || l.hiddenGroups?.includes(l.group[k])) continue;
    const a = l.starts[k];
    for (let i = a + 1; i + 1 < l.starts[k + 1]; i++) for (const q of [a, i, i + 1]) out.push(l.xyz[3 * q], l.xyz[3 * q + 1], l.xyz[3 * q + 2]);
  }
  return weld(out);
}
export const tinOf = (s: Surface, box?: Box4 | null, most?: number): Tin => (s.kind === 'dem' ? gridTin(s, box, most).tin : facesOf(s));

/** Height of the highest triangle at any place; NaN where there is none. Triangles are sorted by place first, so many questions are quick. */
export function heightOn(t: Tin): (x: number, y: number) => number {
  const { xyz, tri } = t;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < xyz.length; i += 3) { x0 = Math.min(x0, xyz[i]); x1 = Math.max(x1, xyz[i]); y0 = Math.min(y0, xyz[i + 1]); y1 = Math.max(y1, xyz[i + 1]); }
  const n = Math.max(1, Math.min(400, Math.ceil(Math.sqrt(tri.length / 6)))), dx = (x1 - x0) / n || 1, dy = (y1 - y0) / n || 1, cells: number[][] = Array.from({ length: n * n }, () => []), at = (v: number, o: number, d: number) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / d)));
  for (let k = 0; k < tri.length; k += 3) {
    const [a, b, c] = [3 * tri[k], 3 * tri[k + 1], 3 * tri[k + 2]];
    for (let j = at(Math.min(xyz[a + 1], xyz[b + 1], xyz[c + 1]), y0, dy); j <= at(Math.max(xyz[a + 1], xyz[b + 1], xyz[c + 1]), y0, dy); j++) for (let i = at(Math.min(xyz[a], xyz[b], xyz[c]), x0, dx); i <= at(Math.max(xyz[a], xyz[b], xyz[c]), x0, dx); i++) cells[j * n + i].push(k);
  }
  return (x, y) => {
    if (!(x >= x0 && x <= x1 && y >= y0 && y <= y1)) return NaN;
    let best = NaN;
    for (const k of cells[at(y, y0, dy) * n + at(x, x0, dx)]) {
      const a = 3 * tri[k], b = 3 * tri[k + 1], c = 3 * tri[k + 2], ux = xyz[b] - xyz[a], uy = xyz[b + 1] - xyz[a + 1], vx = xyz[c] - xyz[a], vy = xyz[c + 1] - xyz[a + 1], w = ux * vy - vx * uy;
      if (Math.abs(w) < 1e-12) continue;
      const px = x - xyz[a], py = y - xyz[a + 1], p = (px * vy - vx * py) / w, q = (ux * py - px * uy) / w;
      if (p < -1e-7 || q < -1e-7 || p + q > 1 + 1e-7) continue;
      const z = xyz[a + 2] + p * (xyz[b + 2] - xyz[a + 2]) + q * (xyz[c + 2] - xyz[a + 2]);
      if (!(best >= z)) best = z;
    }
    return best;
  };
}

export interface Contour { z: number; line: Float64Array; closed: boolean }
/** Lines of equal height, exact on the triangles. `tidy` metres: corners that move a line by less are left out. */
export function contours(t: Tin, every: number, base = 0, tidy = 0): Contour[] {
  const { xyz, tri } = t, out: Contour[] = [], byLevel = new Map<number, Map<string, { p: [number, number]; to: string[] }>>();
  if (!(every > 0)) return out;
  for (let k = 0; k < tri.length; k += 3) {
    const v = [tri[k], tri[k + 1], tri[k + 2]], z = v.map((q) => xyz[3 * q + 2]), lo = Math.min(...z), hi = Math.max(...z);
    for (let l = Math.floor((lo - base) / every) + 1; base + l * every <= hi; l++) {
      const c = base + l * every, ends: string[] = [];
      let m = byLevel.get(l);
      if (!m) byLevel.set(l, (m = new Map()));
      for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
        if (z[i] >= c === z[j] >= c) continue;
        const a = Math.min(v[i], v[j]), b = Math.max(v[i], v[j]), key = `${a},${b}`, f = (c - xyz[3 * a + 2]) / (xyz[3 * b + 2] - xyz[3 * a + 2]);
        if (!m.has(key)) m.set(key, { p: [xyz[3 * a] + f * (xyz[3 * b] - xyz[3 * a]), xyz[3 * a + 1] + f * (xyz[3 * b + 1] - xyz[3 * a + 1])], to: [] });
        ends.push(key);
      }
      if (ends.length === 2) { m.get(ends[0])!.to.push(ends[1]); m.get(ends[1])!.to.push(ends[0]); }
    }
  }
  for (const [l, m] of [...byLevel].sort((a, b) => a[0] - b[0])) {
    const z = Math.round((base + l * every) * 1e6) / 1e6, used = new Set<string>();
    const walk = (from: string) => {
      const pts: Pt[] = [], first = from;
      let at: string | undefined = from, closed = false;
      while (at) { used.add(at); const q: { p: [number, number]; to: string[] } = m.get(at)!; pts.push(q.p); const next: string | undefined = q.to.find((k) => !used.has(k)); if (!next && pts.length > 2 && q.to.includes(first)) closed = true; at = next; }
      let p = pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 1e-4);
      if (tidy > 0) p = closed && p.length > 3 ? [...thin(p.slice(0, (p.length >> 1) + 1), tidy), ...thin([...p.slice(p.length >> 1), p[0]], tidy).slice(1, -1)] : thin(p, tidy);
      if (p.length > (closed ? 2 : 1)) out.push({ z, closed, line: Float64Array.from(p.flatMap((q) => [q[0], q[1], z])) });
    };
    for (const [k, q] of m) if (q.to.length === 1 && !used.has(k)) walk(k); // lines that end at the edge of the surface first
    for (const k of m.keys()) if (!used.has(k)) walk(k);
  }
  return out;
}
/** Fewer corners, never further than `d` from where the line was. */
export function thin(p: Pt[], d: number): Pt[] {
  const keep = new Uint8Array(p.length), todo: [number, number][] = [[0, p.length - 1]];
  keep[0] = keep[p.length - 1] = 1;
  while (todo.length) {
    const [a, b] = todo.pop()!, dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], l = Math.hypot(dx, dy);
    let far = d, at = -1;
    for (let i = a + 1; i < b; i++) { const px = p[i][0] - p[a][0], py = p[i][1] - p[a][1], e = l > 1e-9 ? Math.abs(px * dy - py * dx) / l : Math.hypot(px, py); if (e > far) { far = e; at = i; } }
    if (at > 0) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return p.filter((_, i) => keep[i]);
}

/** The largest closed line, when every other point lies inside it or on it: the natural edge of the surface. */
export function outerLine(closed: Pt[][], all: ArrayLike<number>): Pt[] | null {
  const big = closed.reduce<Pt[] | null>((a, b) => (!a || polyArea(b) > polyArea(a) ? b : a), null);
  if (!big) return null;
  const b = bbox(big), near = Math.max(0.05, Math.max(b[2] - b[0], b[3] - b[1]) * 1e-4);
  const on = (x: number, y: number) => big.some((p, i) => { const q = big[(i + 1) % big.length], dx = q[0] - p[0], dy = q[1] - p[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / l)) : 0; return Math.hypot(p[0] + t * dx - x, p[1] + t * dy - y) < near; });
  for (let i = 0; i < all.length; i += 3) if (!pointInPoly(all[i], all[i + 1], big) && !on(all[i], all[i + 1])) return null;
  return big;
}
