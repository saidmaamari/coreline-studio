// Thin rock units: veins, seams and marker beds.
//
// A signed distance fitted through all samples (implicit.ts) loses a unit that is thinner than its rise and fall from
// hole to hole: halfway between two holes every sample says "outside". A thin unit is therefore modelled as a sheet:
// a plane fitted to where the holes cross it, and over that plane two smooth maps, the middle of the unit and its true
// thickness. Both pass through every logged contact. Holes that pass the sheet without meeting it make it pinch out
// about halfway.
import { eigen3, solve, SpatialIndex, surfaceNets, type GridDef, type MeshData } from './engine';

export interface Sheet {
  unit: number;
  /** Usual true thickness, metres. */
  thickness: number;
  /** Samples that are now part of the sheet. */
  samples: number[];
  /** Metres inside the unit at (x, y, z), negative outside. */
  inside(x: number, y: number, z: number): number;
  /** The unit as a closed solid, where `room` (metres inside the model and below the ground) is above zero. */
  solid(room: (x: number, y: number, z: number) => number): Omit<MeshData, 'label'>;
}

const median = (a: number[]) => a.slice().sort((p, q) => p - q)[a.length >> 1];
const NEAR = 12;

/** Value at (u, v) of numbers known at points, by kriging with a straight-line variogram: exact at the points, level beyond them. */
function mapOver(at: Float64Array, columns: number[][], slack: number) {
  const index = new SpatialIndex(at), idx = new Int32Array(NEAR), d2 = new Float64Array(NEAR), A = new Float64Array((NEAR + 1) ** 2), b = new Float64Array(NEAR + 1);
  /** Fills out with one value per column; returns the distance to the nearest point, or Infinity beyond `reach`. */
  return (u: number, v: number, reach: number, out: number[]): number => {
    const f = index.knn(u, v, 0, NEAR, reach * 2, idx, d2), m = f + 1;
    if (!f || d2[0] > reach * reach) return Infinity;
    for (let i = 0; i < f; i++) {
      for (let j = 0; j < f; j++) A[i * m + j] = i === j ? 0 : -(slack + Math.hypot(at[idx[i] * 3] - at[idx[j] * 3], at[idx[i] * 3 + 1] - at[idx[j] * 3 + 1]));
      A[i * m + f] = A[f * m + i] = 1;
      b[i] = -Math.sqrt(d2[i]);
    }
    A[f * m + f] = 0; b[f] = 1;
    if (!solve(A, b, m)) { let s = 0; for (let i = 0; i < f; i++) s += b[i] = 1 / (d2[i] + 1e-6); for (let i = 0; i < f; i++) b[i] /= s; }
    columns.forEach((c, k) => { let s = 0; for (let i = 0; i < f; i++) s += b[i] * c[idx[i]]; out[k] = s; });
    return Math.sqrt(d2[0]);
  };
}

/** Finds the units that are thin sheets. Samples are ordered down each hole; `len` is the length each one stands for. */
export function findSheets(xs: Float64Array, ys: Float64Array, zs: Float64Array, cats: Float32Array, hole: Int32Array, len: Float32Array, ncat: number, reach: number, block: number): Sheet[] {
  const n = cats.length, out: Sheet[] = [];
  type P = [number, number, number];
  /** Where the unit changes between sample i and the next one. */
  const contact = (i: number): P => { const t = len[i] / (len[i] + len[i + 1] || 1); return [xs[i] + (xs[i + 1] - xs[i]) * t, ys[i] + (ys[i + 1] - ys[i]) * t, zs[i] + (zs[i + 1] - zs[i]) * t]; };
  type Run = { hole: number; a: number; b: number; closed: boolean };
  const runs: Run[][] = Array.from({ length: ncat }, () => []), holes: [number, number][] = [];
  for (let i = 0; i < n; ) {
    let e = i;
    while (e + 1 < n && hole[e + 1] === hole[i]) e++;
    holes.push([i, e]);
    for (let a = i; a <= e; ) { let b = a; while (b < e && cats[b + 1] === cats[a]) b++; runs[cats[a]].push({ hole: holes.length - 1, a, b, closed: a > i && b < e }); a = b + 1; }
    i = e + 1;
  }
  for (let c = 0; c < ncat; c++) {
    const by = new Map<number, Run[]>();
    for (const r of runs[c]) by.set(r.hole, [...(by.get(r.hole) ?? []), r]);
    // One crossing, seen from top to bottom, in nearly every hole that meets the unit.
    const used = [...by.values()].filter((q) => q.length === 1 && q[0].closed).map((q) => ({ ...q[0], p: contact(q[0].a - 1), q: contact(q[0].b) }));
    if (used.length < 4 || used.length < by.size * 0.8) continue;
    const mid = used.map((r) => r.p.map((v, k) => (v + r.q[k]) / 2)), o = [0, 1, 2].map((k) => mid.reduce((s, m) => s + m[k], 0) / mid.length);
    const { values, vectors } = eigen3([0, 1, 2].map((i) => [0, 1, 2].map((j) => mid.reduce((s, m) => s + (m[i] - o[i]) * (m[j] - o[j]), 0) / mid.length)));
    // Holes on one line do not fix a plane, and a cloud of crossings is not a sheet.
    if (values[1] < values[0] * 0.01 || values[2] > values[1] * 0.12) continue;
    const [U, V] = vectors, W = [U[1] * V[2] - U[2] * V[1], U[2] * V[0] - U[0] * V[2], U[0] * V[1] - U[1] * V[0]]; // right-handed, so solids face outwards
    const to = (p: number[]): P => { const x = p[0] - o[0], y = p[1] - o[1], z = p[2] - o[2]; return [x * U[0] + y * U[1] + z * U[2], x * V[0] + y * V[1] + z * V[2], x * W[0] + y * W[1] + z * W[2]]; };
    if (used.some((r) => { const d = r.p.map((v, k) => v - r.q[k]); return Math.abs(d[0] * W[0] + d[1] * W[1] + d[2] * W[2]) < 0.15 * Math.hypot(...d); })) continue; // drilled along the sheet
    const at = mid.map(to), level = at.map((q) => q[2]), thick = used.map((r) => Math.abs(to(r.p)[2] - to(r.q)[2])), usual = median(thick);
    const flat = Float64Array.from(at.flatMap((q) => [q[0], q[1], 0]));
    // The four nearest crossings of each: how far away, and at what level.
    const index = new SpatialIndex(flat), idx = new Int32Array(5), d2 = new Float64Array(5), across = Math.hypot(...[0, 1].map((k) => Math.max(...at.map((q) => q[k])) - Math.min(...at.map((q) => q[k])))) + 1;
    const near = at.map((q, i) => { const f = index.knn(q[0], q[1], 0, 5, across, idx, d2); return Array.from({ length: f }, (_, j) => ({ i: idx[j], d: Math.sqrt(d2[j]) })).filter((s) => s.i !== i).slice(0, 4); });
    const spacing = median(near.map((q) => q[0].d));
    if (!(usual < spacing * 0.25)) continue;
    // They must agree on where the unit is: spots at unrelated depths are not a sheet.
    const jump = near.map((q, i) => (level[i] - q.reduce((t, s) => t + level[s.i], 0) / q.length) ** 2);
    if (Math.sqrt(jump.reduce((t, q) => t + q, 0) / jump.length) > spacing * 0.2) continue;
    const hits = mapOver(flat, [level, thick], spacing * 1e-4), got = [0, 0];
    // Holes that pass through the sheet without meeting the unit.
    const pts = [...flat], T = thick.slice();
    let misses = 0;
    holes.forEach(([a, b], h) => {
      if (by.has(h)) return;
      let was = 0;
      for (let i = a; i <= b; i++) {
        const q = to([xs[i], ys[i], zs[i]]);
        if (hits(q[0], q[1], reach * 2, got) === Infinity) { was = 0; continue; }
        const side = Math.sign(q[2] - got[0]) || 1;
        if (was && side !== was) { pts.push(q[0], q[1], 0); T.push(-Math.max(got[1], usual * 0.25)); misses++; return; }
        was = side;
      }
    });
    if (misses > used.length) continue; // scattered patches, not a sheet
    const width = misses ? mapOver(Float64Array.from(pts), [T], spacing * 1e-4) : null;
    // Both maps on a grid over the plane, fine enough for the blocks.
    const lo = [0, 1].map((k) => Math.min(...at.map((q) => q[k])) - reach), hi = [0, 1].map((k) => Math.max(...at.map((q) => q[k])) + reach);
    const step = Math.max(Math.min(block, spacing / 8), Math.sqrt(((hi[0] - lo[0]) * (hi[1] - lo[1])) / 120000));
    const nu = Math.ceil((hi[0] - lo[0]) / step) + 2, nv = Math.ceil((hi[1] - lo[1]) / step) + 2, M = new Float32Array(nu * nv), H = new Float32Array(nu * nv).fill(-Infinity), one = [0];
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const u = lo[0] + i * step, v = lo[1] + j * step;
      if (hits(u, v, reach + step * 1.5, got) === Infinity) continue;
      M[j * nu + i] = got[0];
      H[j * nu + i] = width && width(u, v, reach * 2, one) < Infinity ? one[0] : got[1];
    }
    /** Middle and thickness over the plane, in grid steps. */
    const read = (fu: number, fv: number): [number, number] => {
      const i = Math.floor(fu), j = Math.floor(fv), a = fu - i, b = fv - j;
      if (i < 0 || j < 0 || i >= nu - 1 || j >= nv - 1) return [0, -Infinity];
      const k = j * nu + i, mix = (g: Float32Array) => (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + nu] * (1 - a) + g[k + nu + 1] * a) * b;
      return Math.min(H[k], H[k + 1], H[k + nu], H[k + nu + 1]) === -Infinity ? [0, -Infinity] : [mix(M), mix(H)];
    };
    const from = (fu: number, fv: number, w: number): P => { const u = lo[0] + fu * step, v = lo[1] + fv * step; return [0, 1, 2].map((k) => o[k] + u * U[k] + v * V[k] + w * W[k]) as P; };
    out.push({
      unit: c, thickness: usual, samples: used.flatMap((r) => Array.from({ length: r.b - r.a + 1 }, (_, i) => r.a + i)),
      inside(x, y, z) { const [u, v, w] = to([x, y, z]), [m, t] = read((u - lo[0]) / step, (v - lo[1]) / step); return t === -Infinity ? -reach : t / 2 - Math.abs(w - m); },
      solid: (room) => sheetSolid({ nu, nv, M, H, read, from }, room),
    });
  }
  return out;
}

/** Middle and thickness of a sheet over a plane, on nu × nv points. */
export interface SheetMap {
  nu: number; nv: number; M: Float32Array; H: Float32Array;
  read(fu: number, fv: number): [number, number];
  /** Project coordinates of a place on the plane, `w` metres off it. */
  from(fu: number, fv: number, w: number): number[];
}
/** The sheet as a closed solid, where `room` is above zero. Four layers across it, two of them inside, so both walls fall exactly on the maps whatever the block size. */
export function sheetSolid({ nu, nv, M, H, read, from }: SheetMap, room: (x: number, y: number, z: number) => number): Omit<MeshData, 'label'> {
  const g: GridDef = { ox: 0, oy: 0, oz: -1.5, nx: nu, ny: nv, nz: 4, dx: 1, dy: 1, dz: 1 }, f = new Float32Array(nu * nv * 4);
  for (let k = 0; k < 4; k++) for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const q = j * nu + i, t = H[q], s = k - 1.5, p = t > 0 ? from(i, j, M[q] + (s * t) / 2) : null;
    f[k * nu * nv + q] = t === -Infinity ? -Infinity : Math.min((1 - Math.abs(s)) * Math.abs(t) * (t > 0 || Math.abs(s) > 1 ? 1 : -1), p ? room(p[0], p[1], p[2]) : Infinity);
  }
  const m = surfaceNets(f, g, 0), P = m.positions;
  for (let i = 0; i < P.length; i += 3) {
    const a = Math.max(0, Math.min(nu - 1.001, P[i])), b = Math.max(0, Math.min(nv - 1.001, P[i + 1])), k = Math.round(b) * nu + Math.round(a);
    let [l, t] = read(a, b);
    if (t === -Infinity) { const near = [k, k + 1, k - 1, k + nu, k - nu].find((q) => H[q] > -Infinity) ?? k; l = M[near]; t = H[near]; }
    const p = from(P[i], P[i + 1], l + (P[i + 2] * Math.max(0, t)) / 2);
    P[i] = p[0]; P[i + 1] = p[1]; P[i + 2] = p[2];
  }
  return m;
}
