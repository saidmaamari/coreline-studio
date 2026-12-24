// Solids made inside the app: an outline given a height, outlines joined from level to level, and the ground above a cut-off.
// Every solid is a list of triangles (x y z for each corner) whose edges all meet, so its volume is exact.
import type { LinesLayer } from './types';
import { polyArea, type Pt } from './mine';
import { fromGrid } from './grid';
import { surfaceNets, type ModelResult } from '../model/engine';

const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const winding = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + (a[0] - p[0][0]) * (b[1] - p[0][1]) - (b[0] - p[0][0]) * (a[1] - p[0][1]); }, 0);
/** The same outline running anticlockwise. */
const anticlockwise = (p: Pt[]): Pt[] => (winding(p) < 0 ? [...p].reverse() : p);

/**
 * Triangles that fill an anticlockwise outline, as corner numbers. Every corner is used, also those on a straight side:
 * the walls of a solid start at each of them, and a corner left out would leave a gap.
 */
export function fillOutline(p: Pt[]): [number, number, number][] {
  const left = p.map((_, i) => i), out: [number, number, number][] = [], eps = Math.max(1e-12, polyArea(p) * 1e-12);
  while (left.length > 3) {
    const n = left.length;
    let at = -1, spare = -1, most = -Infinity;
    for (let i = 0; i < n && at < 0; i++) {
      const [a, b, c] = [left[(i + n - 1) % n], left[i], left[(i + 1) % n]], area = cross(p[a], p[b], p[c]);
      if (area > most) { most = area; spare = i; }
      if (area <= eps) continue;
      if (!left.some((q) => q !== a && q !== b && q !== c && cross(p[a], p[b], p[q]) >= -eps && cross(p[b], p[c], p[q]) >= -eps && cross(p[c], p[a], p[q]) >= -eps)) at = i;
    }
    const i = at < 0 ? spare : at; // only an outline that touches itself has no clean ear
    out.push([left[(i + n - 1) % n], left[i], left[(i + 1) % n]]);
    left.splice(i, 1);
  }
  out.push([left[0], left[1], left[2]]);
  return out;
}

/** Walls between rings with the same number of corners, lowest first, closed at the bottom and at the top. */
function skin(rings: { p: Pt[]; z: number }[]): Float64Array {
  const t: number[] = [], at = (r: number, i: number) => t.push(rings[r].p[i][0], rings[r].p[i][1], rings[r].z), n = rings[0].p.length, top = rings.length - 1;
  for (const [a, b, c] of fillOutline(rings[0].p)) { at(0, a); at(0, c); at(0, b); }
  for (let r = 0; r < top; r++) for (let i = 0; i < n; i++) { const j = (i + 1) % n; at(r, i); at(r, j); at(r + 1, j); at(r, i); at(r + 1, j); at(r + 1, i); }
  for (const [a, b, c] of fillOutline(rings[top].p)) { at(top, a); at(top, b); at(top, c); }
  return Float64Array.from(t);
}

/** An outline raised from one level to another. */
export function raise(outline: Pt[], lo: number, hi: number): Float64Array {
  const p = anticlockwise(outline);
  return skin([{ p, z: lo }, { p, z: hi }]);
}

/** How far round the outline each corner is, from 0 to 1. */
function rounds(p: Pt[]): number[] {
  const d = [0];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]; d.push(d[i] + Math.hypot(b[0] - a[0], b[1] - a[1])); });
  return d.slice(0, -1).map((v) => v / d[p.length]);
}
function pointAt(p: Pt[], r: number[], t: number): Pt {
  let i = r.length - 1;
  while (i > 0 && r[i] > t + 1e-12) i--;
  const end = i + 1 < r.length ? r[i + 1] : 1, k = end > r[i] ? (t - r[i]) / (end - r[i]) : 0, a = p[i], b = p[(i + 1) % p.length];
  return k < 1e-9 ? a : [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}

/** Outlines at different levels joined into one solid. Every corner of every outline is kept. */
export function link(list: { outline: Pt[]; z: number }[]): Float64Array {
  const sorted = [...list].sort((a, b) => a.z - b.z);
  const mid = (p: Pt[]): Pt => [p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length];
  // Each outline starts at the corner that lies in the same direction from its middle, so the walls do not twist.
  let way: Pt | null = null;
  const rings = sorted.map(({ outline, z }) => {
    const p = anticlockwise(outline), m = mid(p);
    const off = (q: Pt) => { const l = Math.hypot(q[0] - m[0], q[1] - m[1]) || 1; return [(q[0] - m[0]) / l, (q[1] - m[1]) / l] as Pt; };
    let first = 0;
    if (way) { let best = -Infinity; p.forEach((q, i) => { const o = off(q), s = o[0] * way![0] + o[1] * way![1]; if (s > best + 1e-9) { best = s; first = i; } }); }
    way = off(p[first]);
    return { p: [...p.slice(first), ...p.slice(0, first)], z };
  });
  const r = rings.map((q) => rounds(q.p)), all = r.flat().sort((a, b) => a - b), stops = all.filter((v, i) => !i || v - all[i - 1] > 1e-9);
  return skin(rings.map((q, i) => ({ z: q.z, p: stops.map((t) => pointAt(q.p, r[i], t)) })));
}

/** Surface around blocks: those at or above a grade, or those of one code. Null when no block is inside. */
export function aroundBlocks(r: ModelResult, pick: { from: number } | { code: number }): Float64Array | null {
  let any = false;
  const f = Float32Array.from(r.values, (v) => {
    if (Number.isNaN(v) || ('code' in pick && v < 0)) return -Infinity;
    const q = 'code' in pick ? (v === pick.code ? 1 : -1) : v >= pick.from ? Math.max(1e-9, v - pick.from) : v - pick.from;
    if (q > 0) any = true;
    return q;
  });
  if (!any) return null;
  // Worked out close to zero and then put in place, because mine coordinates are too large for the short numbers of a surface.
  const g = r.grid, m = surfaceNets(f, { ...g, ox: 0, oy: 0, oz: 0, rot: undefined }, 1), out = new Float64Array(m.indices.length * 3);
  m.indices.forEach((v, i) => { const [x, y] = fromGrid(g, g.ox + m.positions[3 * v], g.oy + m.positions[3 * v + 1]); out[3 * i] = x; out[3 * i + 1] = y; out[3 * i + 2] = g.oz + m.positions[3 * v + 2]; });
  return out;
}

export function boxOf(xyz: Float64Array): LinesLayer['bbox'] {
  const b: LinesLayer['bbox'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < xyz.length; i++) { const d = i % 3, v = xyz[i]; if (v < b[d]) b[d] = v; if (v > b[d + 3]) b[d + 3] = v; }
  return b;
}

/** Triangles as a dataset, the same kind a DXF of faces gives, so earlier versions of the app can open it too. */
export function solidLayer(id: string, name: string, tris: Float64Array, color: string, source: string): LinesLayer {
  const n = tris.length / 9;
  return { id, kind: 'lines', name, source, visible: true, opacity: 1, xyz: tris, starts: Uint32Array.from({ length: n + 1 }, (_, i) => i * 3), kinds: new Uint8Array(n).fill(2), group: new Uint16Array(n), groupNames: [name], groupColors: [color], draped: false, bbox: boxOf(tris) };
}

export interface Shift { dx: number; dy: number; dz: number; /** Degrees, clockwise seen from above. */ turn: number; /** Middle of the turn. */ at: Pt }
export function shifted(s: Shift, x: number, y: number): Pt {
  const a = (s.turn * Math.PI) / 180, c = Math.cos(a), q = Math.sin(a), u = x - s.at[0], v = y - s.at[1];
  return s.turn ? [s.at[0] + u * c + v * q + s.dx, s.at[1] - u * q + v * c + s.dy] : [x + s.dx, y + s.dy];
}
/** CAD lines or solids in another place. What sits on the ground stays on the ground. */
export function shiftLines(l: LinesLayer, s: Shift): Pick<LinesLayer, 'xyz' | 'bbox'> {
  const xyz = l.xyz.slice();
  for (let i = 0; i < xyz.length; i += 3) { [xyz[i], xyz[i + 1]] = shifted(s, xyz[i], xyz[i + 1]); if (!l.draped) xyz[i + 2] += s.dz; }
  return { xyz, bbox: boxOf(xyz) };
}
