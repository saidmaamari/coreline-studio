// Joins and cuts closed bodies with the Manifold library (Apache-2.0), whose results are always closed. It is loaded the first time it is needed.
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { heightOn, loose, makeSurface, weld, type Tin } from './tin';

let ready: Promise<ManifoldToplevel> | null = null;
export function kernel(): Promise<ManifoldToplevel> {
  return (ready ??= (async () => {
    const [{ default: start }, { default: url }] = await Promise.all([import('manifold-3d'), import('manifold-3d/manifold.wasm?url&inline')]);
    const wasmBinary = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
    const m = await start({ wasmBinary } as never);
    m.setup();
    return m;
  })().catch((e) => { ready = null; throw e; }));
}

/** Bodies made along the way, given back to the library at the end. */
class Bin { private all: { delete(): void }[] = []; keep<T extends { delete(): void }>(o: T): T { this.all.push(o); return o; } empty() { for (const o of this.all) o.delete(); } }
export async function using<T>(work: (k: ManifoldToplevel, keep: Bin['keep']) => T): Promise<T> {
  const k = await kernel(), bin = new Bin();
  try { return work(k, bin.keep.bind(bin)); } finally { bin.empty(); }
}

export class ShapeError extends Error {}

const side = (a: number, b: number) => a * 4294967296 + b;
/** Volume of the triangles seen from near their first corner. Positive when they face outwards. */
function signed(t: Tin, list?: number[]): number {
  const p = t.xyz, o = 3 * t.tri[0];
  let s = 0;
  const one = (k: number) => {
    const [a, b, c] = [3 * t.tri[k], 3 * t.tri[k + 1], 3 * t.tri[k + 2]], ax = p[a] - p[o], ay = p[a + 1] - p[o + 1], az = p[a + 2] - p[o + 2], bx = p[b] - p[o], by = p[b + 1] - p[o + 1], bz = p[b + 2] - p[o + 2], cx = p[c] - p[o], cy = p[c + 1] - p[o + 1], cz = p[c + 2] - p[o + 2];
    s += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
  };
  if (list) list.forEach(one); else for (let k = 0; k < t.tri.length; k += 3) one(k);
  return s / 6;
}

/** All faces turned to look the same way as their neighbours; `parts` are the separate pieces, as places in `tri`. Null when that cannot be done. */
function turnAlike(t: Tin, fixed?: (k: number) => boolean): { tin: Tin; parts: number[][] } | null {
  const tri = t.tri.slice(), by = new Map<number, number[]>(), n = tri.length / 3;
  for (let k = 0; k < n; k++) for (let e = 0; e < 3; e++) { const a = tri[3 * k + e], b = tri[3 * k + ((e + 1) % 3)], key = side(Math.min(a, b), Math.max(a, b)), l = by.get(key); if (l) l.push(k); else by.set(key, [k]); }
  const seen = new Uint8Array(n), parts: number[][] = [];
  const has = (k: number, a: number, b: number) => (tri[3 * k] === a && tri[3 * k + 1] === b) || (tri[3 * k + 1] === a && tri[3 * k + 2] === b) || (tri[3 * k + 2] === a && tri[3 * k] === b);
  const order = Array.from({ length: n }, (_, k) => k);
  if (fixed) order.sort((a, b) => Number(fixed(b)) - Number(fixed(a)));
  for (const first of order) {
    if (seen[first]) continue;
    const part: number[] = [], todo = [first];
    seen[first] = 1;
    while (todo.length) {
      const k = todo.pop()!;
      part.push(3 * k);
      for (let e = 0; e < 3; e++) {
        const a = tri[3 * k + e], b = tri[3 * k + ((e + 1) % 3)], l = by.get(side(Math.min(a, b), Math.max(a, b)))!;
        if (l.length !== 2) continue;
        const o = l[0] === k ? l[1] : l[0];
        if (seen[o]) { if (has(o, a, b)) return null; continue; }
        seen[o] = 1;
        if (has(o, a, b)) { if (fixed?.(o)) return null; const s = tri[3 * o + 1]; tri[3 * o + 1] = tri[3 * o + 2]; tri[3 * o + 2] = s; }
        todo.push(o);
      }
    }
    parts.push(part);
  }
  return { tin: { xyz: t.xyz, tri }, parts };
}
const even = (t: Tin) => { const m = new Map<number, number>(); for (let k = 0; k < t.tri.length; k += 3) for (let e = 0; e < 3; e++) { const a = t.tri[k + e], b = t.tri[k + ((e + 1) % 3)], key = side(Math.min(a, b), Math.max(a, b)); m.set(key, (m.get(key) ?? 0) + (a < b ? 1 : -1)); } for (const v of m.values()) if (v) return false; return true; };

const mesh = (k: ManifoldToplevel, t: Tin, o: [number, number, number], runs?: { at: number[]; id: number[] }) => new k.Mesh64({ numProp: 3, vertProperties: t.xyz.map((v, i) => v - o[i % 3]), triVerts: t.tri, ...(runs ? { runIndex: Uint32Array.from(runs.at), runOriginalID: Uint32Array.from(runs.id) } : {}) });
type Origin = [number, number, number];
const flip = (t: Tin, k: number) => { const s = t.tri[k + 1]; t.tri[k + 1] = t.tri[k + 2]; t.tri[k + 2] = s; };

/** A closed solid, given as loose triangles, whichever way its faces look. */
export function bodyOf(k: ManifoldToplevel, tris: Float64Array, o: Origin): Manifold {
  const w = weld(tris), ok = even(w), a = turnAlike(w);
  let t = w;
  if (a) {
    t = a.tin;
    // A piece inside another one is a hollow in it; every other piece is solid.
    const box = a.parts.map((p) => { const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (const q of p) for (let e = 0; e < 3; e++) for (let d = 0; d < 3; d++) { const v = t.xyz[3 * t.tri[q + e] + d]; b[d] = Math.min(b[d], v); b[d + 3] = Math.max(b[d + 3], v); } return b; });
    a.parts.forEach((p, i) => { const depth = box.filter((b, j) => j !== i && b[0] < box[i][0] && b[1] < box[i][1] && b[2] < box[i][2] && b[3] > box[i][3] && b[4] > box[i][4] && b[5] > box[i][5] && within(t, a.parts[j], 3 * t.tri[p[0]])).length; if (signed(t, p) > 0 === (depth % 2 === 1)) p.forEach((q) => flip(t, q)); });
  } else if (!ok) throw new ShapeError('its faces do not fit together');
  if (ok && !even(t)) t = w; // pieces that share an edge cannot be turned one by one
  if (t === w && signed(t) < 0) for (let q = 0; q < t.tri.length; q += 3) flip(t, q);
  try { return new k.Manifold(mesh(k, t, o)); } catch { throw new ShapeError('its surface is not closed everywhere'); }
}
/** Is a corner inside a closed piece? Counts the faces above it. */
function within(t: Tin, part: number[], at: number): boolean {
  const x = t.xyz[at] + 1.23e-5, y = t.xyz[at + 1] + 2.34e-5, z = t.xyz[at + 2], p = t.xyz;
  let n = 0;
  for (const k of part) {
    const [a, b, c] = [3 * t.tri[k], 3 * t.tri[k + 1], 3 * t.tri[k + 2]], w = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1]);
    if (Math.abs(w) < 1e-12) continue;
    const u = ((x - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (y - p[a + 1])) / w, v = ((p[b] - p[a]) * (y - p[a + 1]) - (x - p[a]) * (p[b + 1] - p[a + 1])) / w;
    if (u >= 0 && v >= 0 && u + v <= 1 && p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[c + 2] - p[a + 2]) > z) n++;
  }
  return n % 2 === 1;
}

/** Which faces of a body came from the surface itself, from its upright sides, and from the flat end. */
export interface Tags { top: number; sides: number; flat: number }
/** The ground between a surface and a flat level under it (`level` lower) or over it (`level` higher). */
export function groundBody(k: ManifoldToplevel, surface: Tin, level: number, o: Origin): { body: Manifold; tags: Tags } {
  const first = k.Manifold.reserveIDs(3), tags = { top: first, sides: first + 1, flat: first + 2 };
  const build = (s: Tin) => {
    const t = upward(s);
    if (!t) return null;
    const n = t.xyz.length / 3, xyz = new Float64Array(6 * n), tri: number[] = [], under = level < t.xyz[2], edge = new Set<number>();
    xyz.set(t.xyz); xyz.set(t.xyz, 3 * n);
    for (let i = 0; i < n; i++) xyz[3 * (n + i) + 2] = level;
    for (let q = 0; q < t.tri.length; q += 3) { const [a, b, c] = [t.tri[q], t.tri[q + 1], t.tri[q + 2]]; if (under) tri.push(a, b, c); else tri.push(a, c, b); edge.add(side(a, b)); edge.add(side(b, c)); edge.add(side(c, a)); }
    const at = [0, tri.length];
    for (const e of edge) { const a = Math.floor(e / 4294967296), b = e % 4294967296; if (edge.has(side(b, a))) continue; if (under) tri.push(b, a, n + a, b, n + a, n + b); else tri.push(a, b, n + a, b, n + b, n + a); }
    at.push(tri.length);
    for (let q = 0; q < t.tri.length; q += 3) { const [a, b, c] = [n + t.tri[q], n + t.tri[q + 1], n + t.tri[q + 2]]; if (under) tri.push(a, c, b); else tri.push(a, b, c); }
    at.push(tri.length);
    try { return new k.Manifold(mesh(k, { xyz, tri: Uint32Array.from(tri) }, o, { at, id: [tags.top, tags.sides, tags.flat] })); } catch { return null; }
  };
  // A surface that folds over itself or has faces lying double is laid again over the same corners and edges.
  const body = build(surface) ?? ((s) => s && build(s))(relaid(surface));
  if (!body) throw new ShapeError('its faces do not fit together');
  return { body, tags };
}
/** Every face looking up; null when two faces lie on the same side of an edge. */
function upward(t: Tin): Tin | null {
  const p = t.xyz, tri = t.tri.slice(), area = (k: number) => { const [a, b, c] = [3 * tri[k], 3 * tri[k + 1], 3 * tri[k + 2]]; return (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1]); };
  let upright = false;
  for (let k = 0; k < tri.length; k += 3) { const a = area(k); if (Math.abs(a) < 1e-9) upright = true; else if (a < 0) { const s = tri[k + 1]; tri[k + 1] = tri[k + 2]; tri[k + 2] = s; } }
  let out: Tin = { xyz: p, tri };
  if (upright) { const a = turnAlike(out, (k) => Math.abs(area(3 * k)) >= 1e-9); if (!a) return null; out = a.tin; }
  const had = new Set<number>();
  for (let k = 0; k < out.tri.length; k += 3) for (let e = 0; e < 3; e++) { const q = side(out.tri[k + e], out.tri[k + ((e + 1) % 3)]); if (had.has(q)) return null; had.add(q); }
  return out;
}
function relaid(t: Tin): Tin | null {
  const seg = new Map<number, [number, number]>(), at = heightOn(t);
  for (let k = 0; k < t.tri.length; k += 3) for (let e = 0; e < 3; e++) { const a = t.tri[k + e], b = t.tri[k + ((e + 1) % 3)]; seg.set(side(Math.min(a, b), Math.max(a, b)), [a, b]); }
  const m = makeSurface({ xyz: Array.from(t.xyz), seg: [...seg.values()] });
  if (!m) return null;
  const { xyz, tri } = m.tin, keep: number[] = [];
  for (let k = 0; k < tri.length; k += 3) { const v = [tri[k], tri[k + 1], tri[k + 2]], c = [0, 1].map((d) => v.reduce((s, q) => s + xyz[3 * q + d], 0) / 3); if (Number.isFinite(at(c[0], c[1]))) keep.push(...v); }
  return { xyz, tri: Uint32Array.from(keep) };
}

/** Faces of a body as loose triangles, or only those with one of the tags. */
export function trianglesOf(m: Manifold, o: Origin, only?: number[]): Float64Array {
  const q = m.getMesh64(), p = q.vertProperties, n = q.numProp, tri: number[] = [];
  if (!only) for (const v of q.triVerts) tri.push(v);
  else for (let r = 0; r < q.runOriginalID.length; r++) if (only.includes(q.runOriginalID[r])) for (let i = q.runIndex[r]; i < q.runIndex[r + 1]; i++) tri.push(q.triVerts[i]);
  const out = new Float64Array(3 * tri.length);
  tri.forEach((v, i) => { for (let d = 0; d < 3; d++) out[3 * i + d] = p[n * v + d] + o[d]; });
  return out;
}

export const originOf = (t: ArrayLike<number>): Origin => [Math.round(t[0]), Math.round(t[1]), Math.round(t[2])];

export type SolidJoin = 'join' | 'inside' | 'minus';
/** One solid with, inside, or without the others. Null when nothing is left. */
export function combineSolids(first: Float64Array[], other: Float64Array[], how: SolidJoin): Promise<{ tris: Float64Array; volume: number } | null> {
  return using((k, keep) => {
    const o = originOf(first[0]), all = (l: Float64Array[]) => l.map((t) => keep(bodyOf(k, t, o))).reduce((a, b) => keep(a.add(b)));
    const a = all(first), b = all(other);
    return finish(keep(how === 'join' ? a.add(b) : how === 'inside' ? a.intersect(b) : a.subtract(b)), o, keep);
  });
}
const finish = (m: Manifold, o: Origin, keep: <T extends { delete(): void }>(q: T) => T) => {
  const s = keep(m.simplify(0.002));
  return s.isEmpty() || s.volume() < 1e-3 ? null : { tris: trianglesOf(s, o), volume: s.volume() };
};

/** The part of a solid above or below a surface. Ground outside the surface counts as below it. */
export function cutSolid(solid: Float64Array[], surface: Tin, part: 'above' | 'below'): Promise<{ tris: Float64Array; volume: number } | null> {
  return using((k, keep) => {
    const o = originOf(solid[0]), a = solid.map((t) => keep(bodyOf(k, t, o))).reduce((p, q) => keep(p.add(q)));
    const cap = Math.max(a.boundingBox().max[2] + o[2], highest(surface)) + 10, u = keep(groundBody(k, surface, cap, o).body);
    return finish(keep(part === 'above' ? a.intersect(u) : a.subtract(u)), o, keep);
  });
}
const highest = (t: Tin) => { let v = -Infinity; for (let i = 2; i < t.xyz.length; i += 3) v = Math.max(v, t.xyz[i]); return v; };
const lowest = (t: Tin) => { let v = Infinity; for (let i = 2; i < t.xyz.length; i += 3) v = Math.min(v, t.xyz[i]); return v; };

export type SurfaceCut = 'below' | 'above' | 'lowest' | 'highest' | 'between';
export interface CutResult { tris: Float64Array; /** The first surface ends before it reaches the second one, so an upright wall joins them. */ walls: boolean; /** Only of a solid. */ volume: number | null }
/**
 * Two surfaces: the first where it is below or above the second, the lowest or highest of both as one surface,
 * or the solid between them where the first is below the second.
 */
export function cutSurfaces(first: Tin, second: Tin, how: SurfaceCut): Promise<CutResult | null> {
  return using((k, keep) => {
    const o = originOf(first.xyz), lo = Math.min(lowest(first), lowest(second)) - 10, hi = Math.max(highest(first), highest(second)) + 10;
    const under = (t: Tin) => { const g = groundBody(k, t, lo, o); keep(g.body); return g; }, over = (t: Tin) => { const g = groundBody(k, t, hi, o); keep(g.body); return g; };
    const a = how === 'above' || how === 'highest' ? under(first) : over(first), b = how === 'above' ? over(second) : under(second);
    const m = keep(how === 'lowest' ? b.body.subtract(a.body) : how === 'highest' ? b.body.add(a.body) : a.body.intersect(b.body));
    // An upright wall where the first surface ends, unless it goes all the way to the flat end.
    const far = how === 'highest' ? lo : hi, w = trianglesOf(m, o, [a.tags.sides]), wall: number[] = [];
    for (let i = 0; i < w.length; i += 9) if (Math.abs(w[i + 2] - far) > 1 && Math.abs(w[i + 5] - far) > 1 && Math.abs(w[i + 8] - far) > 1) for (let j = 0; j < 9; j++) wall.push(w[i + j]);
    const size = (l: number[]) => { let s = 0; for (let i = 0; i < l.length; i += 9) { const u = [0, 1, 2].map((d) => l[i + 3 + d] - l[i + d]), v = [0, 1, 2].map((d) => l[i + 6 + d] - l[i + d]); s += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; } return s; };
    const walls = size(wall) > 1;
    if (how === 'between') { const r = finish(m, o, keep); return r && { ...r, walls }; }
    const tris = how === 'below' || how === 'above' ? trianglesOf(m, o, [a.tags.top]) : Float64Array.from([...trianglesOf(m, o, [a.tags.top, b.tags.top]), ...wall]);
    if (!tris.length) return null;
    // Faces look up whichever body they came from.
    const t = weld(tris), p = t.xyz;
    for (let q = 0; q < t.tri.length; q += 3) { const [x, y, z] = [3 * t.tri[q], 3 * t.tri[q + 1], 3 * t.tri[q + 2]]; if ((p[y] - p[x]) * (p[z + 1] - p[x + 1]) - (p[z] - p[x]) * (p[y + 1] - p[x + 1]) < 0) flip(t, q); }
    return { tris: loose(t), walls, volume: null };
  });
}
