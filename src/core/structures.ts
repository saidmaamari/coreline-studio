// Oriented core: convert alpha/beta to true dip / dip direction, stereonet maths.
import { positionAt } from './desurvey';
import { eigen3 } from '../model/engine';
import type { HolePath, StructureData, StructureRow, Vec3 } from './types';
import type { RawTable } from '../io/parse';
import { toNumber } from './intervals';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
type V = [number, number, number];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V): V => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/**
 * Core frame at a point of a hole: a = down-hole axis, b = bottom-of-hole reference line
 * (towards gravity, perpendicular to the axis), c = a x b. Beta is measured clockwise from b
 * looking down the hole, which is the rotation from b towards c. Null for near-vertical holes
 * (no bottom-of-hole line, so beta has no meaning).
 */
export function coreFrame(axis: V): { a: V; b: V; c: V } | null {
  const a = unit(axis);
  const g: V = [0, 0, -1];
  const ga = dot(g, a);
  const bRaw: V = [g[0] - ga * a[0], g[1] - ga * a[1], g[2] - ga * a[2]];
  if (Math.hypot(...bRaw) < Math.sin(1 * D2R)) return null;
  const b = unit(bRaw);
  return { a, b, c: cross(a, b) };
}

/** Upward-pointing plane normal -> dip and dip direction (degrees). */
export function normalToDip(n: V): { dip: number; dipDir: number } {
  const u = n[2] < 0 ? ([-n[0], -n[1], -n[2]] as V) : n;
  const dip = Math.acos(Math.min(1, Math.max(-1, u[2]))) * R2D;
  let dipDir = Math.atan2(u[0], u[1]) * R2D;
  if (dipDir < 0) dipDir += 360;
  return { dip, dipDir: dip < 1e-6 ? 0 : dipDir };
}

export function dipToNormal(dip: number, dipDir: number): V {
  const d = dip * D2R, a = dipDir * D2R;
  return [Math.sin(d) * Math.sin(a), Math.sin(d) * Math.cos(a), Math.cos(d)];
}

/** Alpha (angle core axis to plane) and beta (clockwise from bottom-of-hole) -> plane normal. */
export function alphaBetaToNormal(axis: V, alpha: number, beta: number): V | null {
  const f = coreFrame(axis);
  if (!f) return null;
  const sa = Math.sin(alpha * D2R), ca = Math.cos(alpha * D2R), cb = Math.cos(beta * D2R), sb = Math.sin(beta * D2R);
  // The ellipse's down-hole-most point lies at beta; the normal leans the opposite way.
  return unit([
    sa * f.a[0] - ca * (cb * f.b[0] + sb * f.c[0]),
    sa * f.a[1] - ca * (cb * f.b[1] + sb * f.c[1]),
    sa * f.a[2] - ca * (cb * f.b[2] + sb * f.c[2]),
  ]);
}

/** Inverse: a true plane seen in a hole -> alpha/beta (for demo data and tests). */
export function normalToAlphaBeta(axis: V, n: V): { alpha: number; beta: number } | null {
  const f = coreFrame(axis);
  if (!f) return null;
  let nn = unit(n);
  if (dot(nn, f.a) < 0) nn = [-nn[0], -nn[1], -nn[2]];
  const alpha = Math.asin(Math.min(1, dot(nn, f.a))) * R2D;
  // Down-hole-most point direction = minus the normal's part perpendicular to the axis.
  const pb = -dot(nn, f.b), pc = -dot(nn, f.c);
  let beta = Math.atan2(pc, pb) * R2D;
  if (beta < 0) beta += 360;
  return { alpha, beta };
}

function axisAt(path: HolePath, depth: number): V {
  const d0 = Math.max(0, depth - 1), d1 = depth + 1;
  const p0 = positionAt(path, d0), p1 = positionAt(path, d1);
  return [p1.x - p0.x, p1.y - p0.y, p1.z - p0.z];
}

export interface OrientedStructure {
  row: StructureRow;
  pos: Vec3;
  normal: V; // upward
  dip: number;
  dipDir: number;
}

/** Orient every measurement using the desurveyed hole paths. Rows that can't be oriented are skipped. */
export function orientAll(data: StructureData, paths: Map<string, HolePath>): { items: OrientedStructure[]; skipped: number } {
  const items: OrientedStructure[] = [];
  let skipped = 0;
  for (const r of data.rows) {
    const path = paths.get(r.holeId);
    if (!path) { skipped++; continue; }
    const pos = positionAt(path, r.depth);
    let n: V | null = null;
    if (r.dip !== null && r.dipDir !== null) n = dipToNormal(r.dip, r.dipDir);
    else if (r.alpha !== null && r.beta !== null) n = alphaBetaToNormal(axisAt(path, r.depth), r.alpha, r.beta);
    if (!n) { skipped++; continue; }
    const { dip, dipDir } = normalToDip(n);
    items.push({ row: r, pos, normal: dipToNormal(dip, dipDir), dip, dipDir });
  }
  return { items, skipped };
}

const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

/** Read a structure table, auto-detecting the columns. */
export function buildStructures(t: RawTable): StructureData {
  const hs = t.headers.map(norm);
  const used = new Set<number>();
  const find = (...res: RegExp[]) => { for (const re of res) for (let i = 0; i < hs.length; i++) if (!used.has(i) && re.test(hs[i])) { used.add(i); return i; } return -1; };
  const hole = find(/^(holeid|hole|bhid|dhid|holename|hole_id)$/, /hole/);
  const depth = find(/^(depth|at|md|mdepth|measdepth|measureddepth|depthm|from|downholedepth)$/, /depth/);
  const alpha = find(/^(alpha|alphaangle|alph|a)$/, /alpha/);
  const beta = find(/^(beta|betaangle|b)$/, /beta/);
  const dipDir = find(/^(dipdir|dipdirection|ddir|dipazimuth|dipaz|dd)$/, /dipdir/);
  const dip = find(/^(dip|truedip|dipangle)$/);
  const type = find(/^(type|structure|structuretype|struct|feature|code|class|structcode|kind)$/, /(type|struct)/);
  if (hole < 0 || depth < 0) throw new Error('Need a hole ID column and a depth column');
  if ((alpha < 0 || beta < 0) && (dip < 0 || dipDir < 0)) throw new Error('Need alpha and beta columns (oriented core) or dip and dip direction columns');
  const rows: StructureRow[] = [];
  for (const r of t.rows) {
    const holeId = r[hole] === null ? '' : String(r[hole]).trim();
    const d = toNumber(r[depth]);
    if (!holeId || d === null) continue;
    const num = (j: number) => (j < 0 ? null : toNumber(r[j]));
    rows.push({ holeId, depth: d, alpha: num(alpha), beta: num(beta), dip: num(dip), dipDir: num(dipDir), type: type < 0 || r[type] === null ? 'Structure' : String(r[type]).trim() || 'Structure' });
  }
  if (!rows.length) throw new Error('No usable rows found');
  return { source: t.source, rows };
}

/** Lower-hemisphere equal-area (Schmidt) position of a plane's pole, unit circle. */
export function poleXY(dip: number, dipDir: number): [number, number] {
  const trend = (dipDir + 180) * D2R, plunge = (90 - dip) * D2R;
  const r = Math.SQRT2 * Math.sin((Math.PI / 2 - plunge) / 2);
  return [r * Math.sin(trend), r * Math.cos(trend)];
}

/** Mean plane of a set (vector mean of upward normals) with a spread measure (R-bar, 1 = perfectly parallel). */
export function meanPlane(items: { normal: V }[]): { dip: number; dipDir: number; rbar: number } | null {
  if (!items.length) return null;
  // Axial data: flip normals to the side of the direction most of them share before averaging, so an odd one out cannot decide.
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const { normal: q } of items) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += q[i] * q[j];
  const top = eigen3(M).vectors[0], ref: V = [top[0], top[1], top[2]];
  let sx = 0, sy = 0, sz = 0;
  for (const it of items) {
    const s = dot(it.normal, ref) < 0 ? -1 : 1;
    sx += s * it.normal[0]; sy += s * it.normal[1]; sz += s * it.normal[2];
  }
  const len = Math.hypot(sx, sy, sz);
  return { ...normalToDip([sx / len, sy / len, sz / len]), rbar: len / items.length };
}

/** The plane whose pole is drawn at this place on the net. */
export function planeAt(x: number, y: number): { dip: number; dipDir: number } {
  const r = Math.min(Math.SQRT2, Math.hypot(x, y));
  return { dip: 2 * Math.asin(r / Math.SQRT2) * R2D, dipDir: r < 1e-9 ? 0 : (Math.atan2(-x, -y) * R2D + 360) % 360 };
}

/** The angle between two planes, 0 to 90 degrees. */
export function angleBetween(a: { dip: number; dipDir: number }, b: { dip: number; dipDir: number }): number {
  return Math.acos(Math.min(1, Math.abs(dot(dipToNormal(a.dip, a.dipDir), dipToNormal(b.dip, b.dipDir))))) * R2D;
}

/**
 * How crowded the poles are over the net, as multiples of an even spread, on n x n points from -1 to 1.
 * Each pole is spread over the sphere by exp(k(cos - 1)); k = 100 is about as wide as the usual 1 % circle.
 */
export function netDensity(items: { dip: number; dipDir: number }[], n = 49): Float64Array {
  const out = new Float64Array(n * n), N = items.length;
  if (!N) return out;
  const k = Math.min(100, 2 * (1 + N / 9)), even = (1 - Math.exp(-k)) / k, poles = items.map((i) => dipToNormal(i.dip, i.dipDir));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (2 * i) / (n - 1) - 1, y = (2 * j) / (n - 1) - 1;
    if (Math.hypot(x, y) > 1.1) continue;
    const g = planeAt(x, y), d = dipToNormal(g.dip, g.dipDir);
    let s = 0;
    for (const p of poles) { const e = k * (Math.abs(dot(d, p)) - 1); if (e > -14) s += Math.exp(e); }
    out[j * n + i] = s / N / even;
  }
  return out;
}

/** The line along a value, as pieces in grid steps. */
export function along(v: Float64Array, n: number, level: number): [[number, number], [number, number]][] {
  const out: [[number, number], [number, number]][] = [];
  for (const s of above(v, n, level)) s.forEach((a, i) => { const b = s[(i + 1) % s.length], cut = (q: [number, number]) => !Number.isInteger(q[0]) || !Number.isInteger(q[1]); if (cut(a) && cut(b) && !(a[0] === b[0] && Number.isInteger(a[0])) && !(a[1] === b[1] && Number.isInteger(a[1]))) out.push([a, b]); });
  return out;
}

/** The part of a grid above a value, as closed shapes in grid steps. */
export function above(v: Float64Array, n: number, level: number): [number, number][][] {
  const out: [number, number][][] = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const c: [number, number, number][] = [[i, j, v[j * n + i]], [i + 1, j, v[j * n + i + 1]], [i + 1, j + 1, v[(j + 1) * n + i + 1]], [i, j + 1, v[(j + 1) * n + i]]];
    const shape: [number, number][] = [];
    c.forEach((a, q) => {
      const b = c[(q + 1) % 4];
      if (a[2] >= level) shape.push([a[0], a[1]]);
      if (a[2] >= level !== b[2] >= level) { const t = (level - a[2]) / (b[2] - a[2]); shape.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]); }
    });
    if (shape.length > 2) out.push(shape);
  }
  return out;
}
