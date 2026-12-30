// Modelling engine: runs inside a Web Worker (falls back to main thread).
// All maths is on typed arrays to keep memory low; no GPU needed.
import { fromGrid, toGrid } from '../core/grid';
import { buildImplicit } from './implicit';
import { findSheets } from './sheets';

export interface GridDef {
  ox: number; // centre of first block
  oy: number;
  oz: number;
  nx: number;
  ny: number;
  nz: number;
  dx: number;
  dy: number;
  dz: number;
  /** Degrees the grid is turned clockwise from north about the centre of its first block (azimuth of its Y axis). Positions come from core/grid. */
  rot?: number;
}

export interface Aniso {
  azimuth: number; // bearing of major axis (deg)
  plunge: number; // plunge of major axis (deg, positive down)
  tilt: number; // rotation about major axis (deg)
  ratioSemi: number; // semi/major (0..1]
  ratioMinor: number; // minor/major (0..1]
}

export interface Variogram {
  nugget: number;
  sill: number; // partial sill
  range: number; // in major-axis metres
  lags: number[];
  gamma: number[];
  pairs: number[];
}

export interface ModelRequest {
  kind: 'grade' | 'geology';
  method: 'idw' | 'ok';
  xs: Float64Array;
  ys: Float64Array;
  zs: Float64Array;
  values: Float32Array; // grade value, or category index for geology
  categories: string[]; // geology only
  grid: GridDef;
  /** Direction of continuity; null = found from the samples (grade only). */
  aniso: Aniso | null;
  neighbours: number;
  /** Most samples one hole may give a block, so neighbouring holes always have a say. */
  perHole?: number;
  power: number;
  maxDist: number; // farthest a block may be from a sample, in true metres
  topCut: number | null;
  surface: Float32Array | null; // nx*ny topography heights (mask above)
  isoLevels: number[]; // grade shells
  smooth: number; // smoothing iterations for meshes
  /** Geology only: 'implicit' = smooth signed-distance surfaces (default), 'indicator' = classic probability model. */
  geoMethod?: 'implicit' | 'indicator';
  /** Hole index per sample, ordered down each hole: finds contacts, and limits samples per hole. */
  hole?: Int32Array;
  /** Geology: metres of hole each sample stands for, so contacts sit where they were logged. */
  len?: Float32Array;
  /** Implicit only: how much the contact surfaces may relax (0.02 tight to 0.3 very smooth). */
  contactSmoothing?: number;
  /** Implicit only: kernel support as a multiple of the max reach (bigger = smoother between holes). */
  implicitReach?: number;
}

export interface MeshData {
  label: string;
  /** A unit modelled as a sheet, usually thinner than the blocks: sections draw its walls as well. */
  thin?: boolean;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface ModelResult {
  kind: 'grade' | 'geology';
  grid: GridDef;
  values: Float32Array; // grade (NaN masked) or category index (-1 masked)
  meshes: MeshData[];
  variogram: Variogram | null;
  elapsedMs: number;
  categories: string[];
  proportions: number[]; // geology: block fraction per category
  /** Direction of continuity used. */
  aniso?: Aniso;
  /** What the user should know before trusting the model, in plain words. */
  notes?: string[];
}

type Progress = (pct: number, msg: string) => void;

const D2R = Math.PI / 180;

/** Rotation + scaling into isotropic "major-axis metres" space. */
export function makeTransform(a: Aniso): (x: number, y: number, z: number, out: Float64Array, o: number) => void {
  const sA = Math.sin(a.azimuth * D2R), cA = Math.cos(a.azimuth * D2R);
  const sP = Math.sin(a.plunge * D2R), cP = Math.cos(a.plunge * D2R);
  const sT = Math.sin(a.tilt * D2R), cT = Math.cos(a.tilt * D2R);
  const rs = 1 / Math.max(0.05, Math.min(1, a.ratioSemi));
  const rm = 1 / Math.max(0.02, Math.min(1, a.ratioMinor));
  return (x, y, z, out, o) => {
    const u1 = x * sA + y * cA;
    const v1 = x * cA - y * sA;
    const u2 = u1 * cP - z * sP;
    const w2 = u1 * sP + z * cP;
    const v3 = v1 * cT - w2 * sT;
    const w3 = v1 * sT + w2 * cT;
    out[o] = u2;
    out[o + 1] = v3 * rs;
    out[o + 2] = w3 * rm;
  };
}

/** Uniform-grid spatial index for k-nearest-neighbour queries. */
export class SpatialIndex {
  readonly pts: Float64Array;
  readonly n: number;
  private minX = 0; private minY = 0; private minZ = 0;
  private cs = 1; private bx = 1; private by = 1; private bz = 1;
  private start: Int32Array; private items: Int32Array;

  constructor(pts: Float64Array) {
    this.pts = pts;
    this.n = pts.length / 3;
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.n; i++) {
      const x = pts[i * 3], y = pts[i * 3 + 1], z = pts[i * 3 + 2];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const ex = maxX - minX + 1e-6, ey = maxY - minY + 1e-6, ez = maxZ - minZ + 1e-6;
    let cs = Math.cbrt((ex * ey * ez) / Math.max(1, this.n / 4));
    const [thin, mid, long] = [ex, ey, ez].sort((a, b) => a - b);
    if (thin < cs) cs = Math.max(cs, Math.sqrt((mid * long) / Math.max(1, this.n / 4))); // points on a plane
    cs = Math.max(cs, Math.max(ex, ey, ez) / 200);
    while ((ex / cs + 1) * (ey / cs + 1) * (ez / cs + 1) > 2e6) cs *= 1.3;
    this.cs = cs;
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.bx = Math.floor(ex / cs) + 1; this.by = Math.floor(ey / cs) + 1; this.bz = Math.floor(ez / cs) + 1;
    const nb = this.bx * this.by * this.bz;
    const count = new Int32Array(nb + 1);
    const bucketOf = new Int32Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const b = this.bucket(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
      bucketOf[i] = b;
      count[b + 1]++;
    }
    for (let b = 0; b < nb; b++) count[b + 1] += count[b];
    this.start = count;
    this.items = new Int32Array(this.n);
    const fill = count.slice(0, nb);
    for (let i = 0; i < this.n; i++) this.items[fill[bucketOf[i]]++] = i;
  }

  private cellCoord(v: number, min: number, nmax: number): number {
    const c = Math.floor((v - min) / this.cs);
    return c < 0 ? 0 : c >= nmax ? nmax - 1 : c;
  }

  private bucket(x: number, y: number, z: number): number {
    return (this.cellCoord(z, this.minZ, this.bz) * this.by + this.cellCoord(y, this.minY, this.by)) * this.bx + this.cellCoord(x, this.minX, this.bx);
  }

  /** Fill idx/d2 with up to k nearest within maxD. Holes marked in `skip` are left out. Returns count found (sorted by distance). */
  knn(x: number, y: number, z: number, k: number, maxD: number, idx: Int32Array, d2: Float64Array, hole: Int32Array | null = null, perHole = 0, skip: Uint8Array | null = null): number {
    const cx = Math.floor((x - this.minX) / this.cs), cy = Math.floor((y - this.minY) / this.cs), cz = Math.floor((z - this.minZ) / this.cs);
    let found = 0;
    const maxD2 = maxD * maxD;
    const maxRing = Math.ceil(maxD / this.cs) + 1;
    const pts = this.pts;
    for (let r = 0; r <= maxRing; r++) {
      // Lower bound distance for ring r
      if (r > 1) {
        const lb = (r - 1) * this.cs;
        const lb2 = lb * lb;
        if (lb2 > maxD2) break;
        if (found >= k && lb2 > d2[found - 1]) break;
      }
      const z0 = Math.max(0, cz - r), z1 = Math.min(this.bz - 1, cz + r);
      const y0 = Math.max(0, cy - r), y1 = Math.min(this.by - 1, cy + r);
      const x0 = Math.max(0, cx - r), x1 = Math.min(this.bx - 1, cx + r);
      if (z0 > z1 || y0 > y1 || x0 > x1) {
        continue;
      }
      for (let iz = z0; iz <= z1; iz++) {
        const onZ = iz === cz - r || iz === cz + r;
        for (let iy = y0; iy <= y1; iy++) {
          const onY = onZ || iy === cy - r || iy === cy + r;
          for (let ix = x0; ix <= x1; ix++) {
            if (!onY && ix !== cx - r && ix !== cx + r) continue; // only the shell of the ring
            const b = (iz * this.by + iy) * this.bx + ix;
            for (let p = this.start[b]; p < this.start[b + 1]; p++) {
              const i = this.items[p];
              const dx = pts[i * 3] - x, dy = pts[i * 3 + 1] - y, dz = pts[i * 3 + 2] - z;
              const dd = dx * dx + dy * dy + dz * dz;
              if (dd > maxD2) continue;
              if (hole) {
                const h = hole[i];
                if (skip && skip[h]) continue;
                if (found === k && dd >= d2[k - 1]) continue;
                // A hole at its limit can only swap its own farthest sample for a nearer one.
                let same = 0, far = -1;
                for (let q = 0; q < found; q++) if (hole[idx[q]] === h) { same++; far = q; }
                if (same >= perHole) {
                  if (dd >= d2[far]) continue;
                  for (let q = far; q < found - 1; q++) { d2[q] = d2[q + 1]; idx[q] = idx[q + 1]; }
                  found--;
                }
              }
              if (found < k) {
                let j = found++;
                while (j > 0 && d2[j - 1] > dd) { d2[j] = d2[j - 1]; idx[j] = idx[j - 1]; j--; }
                d2[j] = dd; idx[j] = i;
              } else if (dd < d2[k - 1]) {
                let j = k - 1;
                while (j > 0 && d2[j - 1] > dd) { d2[j] = d2[j - 1]; idx[j] = idx[j - 1]; j--; }
                d2[j] = dd; idx[j] = i;
              }
            }
          }
        }
      }
    }
    return found;
  }
}

/** Direction in which grade carries on from hole to hole. */
export const fitContinuity = (...a: Parameters<typeof findContinuity>): Aniso => findContinuity(...a).aniso;

/**
 * Direction in which grade carries on from hole to hole, found by leaving each test sample's own hole out and
 * predicting it from the others. A direction is kept only when it predicts better than having none.
 *
 * On a regular grid the next hole along the strike repeats a dipping layer at exactly the same level, so any plane
 * through the strike, however steep, seems to predict it. Blocks between the rows have no such neighbour. So the
 * holes on one side line of the test sample are left out as well, a different line for each sample.
 *
 * `unsure`: the holes show no direction, or a clearly different one does nearly as well.
 */
export function findContinuity(xs: Float64Array, ys: Float64Array, zs: Float64Array, vals: Float32Array, hole: Int32Array, reach: number, progress: (f: number) => void = () => {}): { aniso: Aniso; unsure: boolean } {
  const NONE: Aniso = { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, n = vals.length;
  if (n < 60 || new Set(hole).size < 6) return { aniso: NONE, unsure: true };
  // Capped, so a few very rich samples do not decide the direction alone.
  const sorted = Array.from(vals).sort((a, b) => a - b), cap = sorted[Math.floor(n * 0.995)], v = Float32Array.from(vals, (q) => Math.min(q, cap));
  let mx = 0, my = 0, mz = 0;
  for (let i = 0; i < n; i++) { mx += xs[i] / n; my += ys[i] / n; mz += zs[i] / n; }
  // Half of the test samples come from the rich ground, a fifth of the samples or less: that is where direction shows.
  let av = 0, dev = 0;
  for (const q of v) av += q / n;
  for (const q of v) dev += (q - av) ** 2 / n;
  const rich = Math.max(sorted[Math.floor(n * 0.8)], Math.min(av + Math.sqrt(dev), sorted[Math.max(0, n - 40)])), pick = (list: number[], m: number) => (list.length <= m ? list : Array.from({ length: m }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / m)]));
  const hi: number[] = [], lo: number[] = [];
  for (let i = 0; i < n; i++) (v[i] >= rich ? hi : lo).push(i);
  const test = [...pick(hi, 450), ...pick(lo, 450)], pts = new Float64Array(n * 3), K = 12, idx = new Int32Array(K), d2 = new Float64Array(K);
  // Middle of each hole, and per test sample the holes it may not use: its own, and those in one of four directions.
  let H = 0;
  for (const q of hole) if (q >= H) H = q + 1;
  const hx = new Float64Array(H), hy = new Float64Array(H), hn = new Float64Array(H), masks = new Map<string, Uint8Array>();
  for (let i = 0; i < n; i++) { hx[hole[i]] += xs[i] - mx; hy[hole[i]] += ys[i] - my; hn[hole[i]]++; }
  const without = test.map((t, i) => {
    const own = hole[t], line = i % 4, key = `${own},${line}`;
    let m = masks.get(key);
    if (!m) {
      masks.set(key, (m = new Uint8Array(H)));
      for (let q = 0; q < H; q++) if (hn[q]) m[q] = q === own || (Math.round(Math.atan2(hx[q] / hn[q] - hx[own] / hn[own], hy[q] / hn[q] - hy[own] / hn[own]) / (Math.PI / 4)) + 4) % 4 === line ? 1 : 0;
    }
    return m;
  });
  const score = (a: Aniso, every = 1): number => {
    const T = makeTransform(a);
    for (let i = 0; i < n; i++) T(xs[i] - mx, ys[i] - my, zs[i] - mz, pts, i * 3);
    const index = new SpatialIndex(pts), far = reach * 2.5;
    let err = 0, m = 0;
    for (let q = 0; q < test.length; q += every, m++) {
      const t = test[q], f = index.knn(pts[t * 3], pts[t * 3 + 1], pts[t * 3 + 2], K, far, idx, d2, hole, 3, without[q]);
      let ws = 0, est = 0;
      for (let i = 0; i < f; i++) { const w = 1 / (d2[i] + 1); ws += w; est += w * v[idx[i]]; }
      err += (v[t] - (ws ? est / ws : sorted[n >> 1])) ** 2;
    }
    return err / m;
  };
  const base = score(NONE);
  // A plane by its dip direction and dip, then the long direction inside it. First a quick look all round, in steps small
  // enough to meet a thin layer from one hole to the next, then a closer look around the most promising planes.
  const R = 0.3, normal = (q: { dd: number; dip: number }) => [Math.sin(q.dd * D2R) * Math.sin(q.dip * D2R), Math.cos(q.dd * D2R) * Math.sin(q.dip * D2R), Math.cos(q.dip * D2R)];
  const apart = (a: { dd: number; dip: number }, b: { dd: number; dip: number }) => { const m = normal(b); return Math.acos(Math.min(1, Math.abs(normal(a).reduce((s, q, i) => s + q * m[i], 0)))) / D2R; };
  type Try = { e: number; a: Aniso; dd: number; dip: number; r: number };
  const tried = new Map<string, Try>();
  const look = (dd: number, dip: number, r: number): Try => {
    const key = `${((dd % 360) + 360) % 360},${dip},${r}`;
    let t = tried.get(key);
    if (!t) { const a = planeAniso(dd, dip, 0, 1, r); tried.set(key, (t = { e: score(a), a, dd, dip, r })); }
    return t;
  };
  const plan: { dd: number; dip: number; e: number }[] = [{ dd: 0, dip: 0, e: 0 }];
  for (let dip = 6; dip <= 90; dip += 6) { const step = dip < 15 ? 45 : dip < 40 ? 20 : 15; for (let dd = 0; dd < (dip === 90 ? 180 : 360); dd += step) plan.push({ dd, dip, e: 0 }); }
  plan.forEach((t, i) => { t.e = score(planeAniso(t.dd, t.dip, 0, 1, R), 3); if (i % 10 === 0) progress((i / plan.length) * 0.7); });
  plan.sort((a, b) => a.e - b.e);
  const top: typeof plan = [];
  for (const t of plan) if (top.length < 4 && top.every((q) => apart(q, t) > 15)) top.push(t);
  let best = look(top[0].dd, top[0].dip, R);
  for (const { dd, dip } of top) {
    let b = look(dd, dip, R);
    for (const step of [8, 4]) for (const [p, q] of [[step, 0], [-step, 0], [0, step], [0, -step], [step, step], [-step, -step], [step, -step], [-step, step]]) { const t = look(b.dd + p, Math.max(0, Math.min(90, b.dip + q)), R); if (t.e < b.e) b = t; }
    if (b.e < best.e) best = b;
  }
  const far = plan.find((t) => apart(t, best) >= 35), rival = Math.min(...[...tried.values(), ...(far ? [look(far.dd, far.dip, R)] : [])].filter((t) => apart(t, best) >= 35).map((t) => t.e)); // the best plane that is clearly another one
  progress(0.85);
  for (const r of [0.15, 0.2, 0.45, 0.65]) { const t = look(best.dd, best.dip, r); if (t.e < best.e) best = t; }
  let out = best.a, e = best.e;
  for (const semi of [0.6, 0.4]) for (let rake = 0; rake < 180; rake += 30) { const a = planeAniso(best.dd, best.dip, rake, semi, Math.min(best.r, semi)), q = score(a); if (q < e * 0.99) { e = q; out = a; } }
  progress(1);
  const kept = e < base * 0.92;
  const mean = test.reduce((s, t) => s + v[t], 0) / test.length, spread = test.reduce((s, t) => s + (v[t] - mean) ** 2, 0) / test.length;
  return { aniso: kept ? out : NONE, unsure: Math.min(e, base) > spread * 0.8 || (kept && rival < best.e * 1.1) };
}

/** Orientation from a plane (dip direction, dip) and the rake of its long axis, measured from strike. */
export function planeAniso(dipDir: number, dip: number, rake: number, ratioSemi: number, ratioMinor: number): Aniso {
  const D = dipDir * D2R, d = dip * D2R, r = rake * D2R;
  const strike = [-Math.cos(D), Math.sin(D), 0], down = [Math.sin(D) * Math.cos(d), Math.cos(D) * Math.cos(d), -Math.sin(d)], normal = [Math.sin(D) * Math.sin(d), Math.cos(D) * Math.sin(d), Math.cos(d)];
  let m = strike.map((s, i) => s * Math.cos(r) + down[i] * Math.sin(r));
  if (m[2] > 0) m = m.map((q) => -q);
  const azimuth = ((Math.atan2(m[0], m[1]) / D2R) + 360) % 360, plunge = Math.asin(Math.max(-1, Math.min(1, -m[2]))) / D2R;
  const A = azimuth * D2R, P = plunge * D2R, v1 = [Math.cos(A), -Math.sin(A), 0], w2 = [Math.sin(A) * Math.sin(P), Math.cos(A) * Math.sin(P), Math.cos(P)];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let tilt = Math.atan2(dot(normal, v1), dot(normal, w2)) / D2R;
  if (tilt > 90) tilt -= 180; if (tilt <= -90) tilt += 180;
  return { azimuth: Math.round(azimuth) % 360, plunge: Math.round(plunge), tilt: Math.round(tilt), ratioSemi, ratioMinor };
}

function spherical(h: number, c0: number, c: number, a: number): number {
  if (h <= 0) return 0;
  if (h >= a) return c0 + c;
  const r = h / a;
  return c0 + c * (1.5 * r - 0.5 * r * r * r);
}

/** Experimental omnidirectional variogram (in transformed space) + spherical model fit. */
export function fitVariogram(pts: Float64Array, vals: Float32Array, maxLag: number): Variogram {
  const n = vals.length;
  const nb = 15;
  const lagW = maxLag / nb;
  const sum = new Float64Array(nb), cnt = new Float64Array(nb), hs = new Float64Array(nb);
  // Subsample to bound cost
  const m = Math.min(n, 2500);
  const step = n / m;
  const sel: number[] = [];
  for (let i = 0; i < m; i++) sel.push(Math.floor(i * step));
  for (let a = 0; a < sel.length; a++) {
    const i = sel[a];
    for (let b = a + 1; b < sel.length; b++) {
      const j = sel[b];
      const dx = pts[i * 3] - pts[j * 3], dy = pts[i * 3 + 1] - pts[j * 3 + 1], dz = pts[i * 3 + 2] - pts[j * 3 + 2];
      const h = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (h >= maxLag) continue;
      const bin = Math.floor(h / lagW);
      const d = vals[i] - vals[j];
      sum[bin] += 0.5 * d * d;
      cnt[bin]++;
      hs[bin] += h;
    }
  }
  const lags: number[] = [], gamma: number[] = [], pairs: number[] = [];
  for (let b = 0; b < nb; b++) if (cnt[b] > 10) { lags.push(hs[b] / cnt[b]); gamma.push(sum[b] / cnt[b]); pairs.push(cnt[b]); }
  let mean = 0;
  for (let i = 0; i < n; i++) mean += vals[i];
  mean /= Math.max(1, n);
  let variance = 0;
  for (let i = 0; i < n; i++) variance += (vals[i] - mean) ** 2;
  variance /= Math.max(1, n - 1);
  if (lags.length < 3) return { nugget: variance * 0.2, sill: variance * 0.8, range: maxLag / 2, lags, gamma, pairs };
  const gmax = Math.max(...gamma, variance);
  let best = { c0: 0, c: variance, a: maxLag / 2, err: Infinity };
  for (let ai = 1; ai <= 40; ai++) {
    const a = (maxLag * ai) / 40;
    for (let ni = 0; ni <= 20; ni++) {
      const c0 = (gmax * ni) / 20;
      for (let si = 1; si <= 25; si++) {
        const c = (gmax * 1.2 * si) / 25;
        let err = 0;
        for (let l = 0; l < lags.length; l++) {
          const e = spherical(lags[l], c0, c, a) - gamma[l];
          err += (pairs[l] / Math.max(1, lags[l])) * e * e;
        }
        if (err < best.err) best = { c0, c, a, err };
      }
    }
  }
  return { nugget: best.c0, sill: best.c, range: best.a, lags, gamma, pairs };
}

export function solve(A: Float64Array, b: Float64Array, n: number): boolean {
  for (let c = 0; c < n; c++) {
    let p = c;
    let mx = Math.abs(A[c * n + c]);
    for (let r = c + 1; r < n; r++) { const v = Math.abs(A[r * n + c]); if (v > mx) { mx = v; p = r; } }
    if (mx < 1e-12) return false;
    if (p !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[p * n + k]; A[p * n + k] = t; }
      const t = b[c]; b[c] = b[p]; b[p] = t;
    }
    const d = A[c * n + c];
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / d;
      if (f === 0) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r * n + k] * b[k];
    b[r] = s / A[r * n + r];
  }
  return true;
}

function surfaceAt(req: ModelRequest, ix: number, iy: number): number {
  return req.surface ? req.surface[iy * req.grid.nx + ix] : Infinity;
}

/** Blocks whose centre is within reach of a sample, in true metres whatever the direction of the grade. */
function reachOf(req: ModelRequest, g: GridDef): Uint8Array {
  const out = new Uint8Array(g.nx * g.ny * g.nz), R = req.maxDist;
  for (let i = 0; i < req.values.length; i++) {
    const a = (req.xs[i] - g.ox) / g.dx, b = (req.ys[i] - g.oy) / g.dy, c = (req.zs[i] - g.oz) / g.dz;
    for (let k = Math.max(0, Math.ceil(c - R / g.dz)); k <= Math.min(g.nz - 1, Math.floor(c + R / g.dz)); k++) for (let j = Math.max(0, Math.ceil(b - R / g.dy)); j <= Math.min(g.ny - 1, Math.floor(b + R / g.dy)); j++) {
      const rest = R * R - ((k - c) * g.dz) ** 2 - ((j - b) * g.dy) ** 2;
      if (rest < 0) continue;
      const w = Math.sqrt(rest) / g.dx, i0 = Math.max(0, Math.ceil(a - w)), i1 = Math.min(g.nx - 1, Math.floor(a + w)), row = (k * g.ny + j) * g.nx;
      if (i1 >= i0) out.fill(1, row + i0, row + i1 + 1);
    }
  }
  return out;
}

export function runModel(req: ModelRequest, progress: Progress): ModelResult {
  const g = req.grid;
  if (!g.rot) return estimate(req, progress);
  // On a turned grid the samples and directions are turned back instead, and the answer is turned again.
  const xs = new Float64Array(req.xs.length), ys = new Float64Array(req.xs.length), by = (a: Aniso, d: number): Aniso => ({ ...a, azimuth: (((a.azimuth + d) % 360) + 360) % 360 });
  for (let i = 0; i < xs.length; i++) [xs[i], ys[i]] = toGrid(g, req.xs[i], req.ys[i]);
  const r = estimate({ ...req, xs, ys, grid: { ...g, rot: undefined }, aniso: req.aniso && by(req.aniso, -g.rot) }, progress);
  for (const { positions: p } of r.meshes) for (let i = 0; i < p.length; i += 3) [p[i], p[i + 1]] = fromGrid(g, p[i], p[i + 1]);
  return { ...r, grid: g, aniso: r.aniso && by(r.aniso, g.rot) };
}

function estimate(req: ModelRequest, progress: Progress): ModelResult {
  const t0 = performance.now();
  const g = req.grid;
  const n = req.values.length;
  const hole = req.hole && req.hole.length === n ? req.hole : null;
  progress(1, 'Finding the direction of the grade');
  const looked = !req.aniso && req.kind === 'grade' && hole ? findContinuity(req.xs, req.ys, req.zs, req.values, hole, req.maxDist, (f) => progress(1 + Math.round(f * 3), 'Finding the direction of the grade')) : null;
  const aniso = req.aniso ?? (looked ? looked.aniso : { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 });
  const T = makeTransform(aniso);
  // Centre coordinates to keep precision
  const cx = g.ox + (g.nx * g.dx) / 2, cy = g.oy + (g.ny * g.dy) / 2, cz = g.oz + (g.nz * g.dz) / 2;
  const pts = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) T(req.xs[i] - cx, req.ys[i] - cy, req.zs[i] - cz, pts, i * 3);
  let vals = req.values;
  if (req.kind === 'grade' && req.topCut !== null) {
    vals = vals.slice();
    for (let i = 0; i < n; i++) if (vals[i] > req.topCut) vals[i] = req.topCut;
  }
  progress(2, 'Indexing samples');
  const index = new SpatialIndex(pts);
  const within = reachOf(req, g), search = req.maxDist / Math.max(0.02, Math.min(1, aniso.ratioSemi, aniso.ratioMinor));
  const limit = hole && req.perHole ? req.perHole : 0;
  const k = Math.max(1, Math.min(64, req.neighbours));
  const idx = new Int32Array(k), d2 = new Float64Array(k);
  const total = g.nx * g.ny * g.nz;
  const out = new Float32Array(total);
  const q = new Float64Array(3);
  const ncat = req.categories.length;
  const probs = req.kind === 'geology' ? new Float32Array(total * ncat) : null;
  let vario: Variogram | null = null;
  const useOK = req.kind === 'grade' && req.method === 'ok' && n >= 8;
  if (useOK) {
    progress(4, 'Fitting variogram');
    vario = fitVariogram(pts, vals, Math.max(req.maxDist * 1.5, 50));
  }
  const kk = k + 1;
  const A = new Float64Array(kk * kk), bvec = new Float64Array(kk);
  const covTot = vario ? vario.nugget + vario.sill : 0;
  const cov = (h: number) => (vario ? covTot - spherical(h, vario.nugget, vario.sill, vario.range) : 0);
  const pw = req.power;
  let lastPct = -1;
  // Short axes are stretched, so the fit must look farther to join holes along them. The square root does nearly all of it for a third of the time.
  const stretch = 1 / Math.sqrt(Math.max(0.02, Math.min(1, aniso.ratioSemi, aniso.ratioMinor)));
  const smoothGeology = req.kind === 'geology' && req.geoMethod !== 'indicator' && hole !== null;
  const len = req.len && req.len.length === n ? req.len : new Float32Array(n).fill(1);
  // Thin units are modelled as sheets, and laid over the smooth model of everything else.
  const sheets = smoothGeology ? findSheets(req.xs, req.ys, req.zs, vals, hole!, len, ncat, req.maxDist, Math.min(g.dx, g.dy, g.dz)) : [];
  const inSheet = new Uint8Array(n), more = new Uint8Array(ncat);
  for (const s of sheets) for (const i of s.samples) inSheet[i] = 1;
  for (let i = 0; i < n; i++) if (!inSheet[i]) more[vals[i]] = 1; // units with samples outside their sheet
  const rest = Array.from({ length: n }, (_, i) => i).filter((i) => !inSheet[i]);
  const bySheet = sheets.length ? new Uint8Array(total) : null, depth = new Float64Array(sheets.length);
  const implicit = smoothGeology
    ? buildImplicit(Float64Array.from({ length: rest.length * 3 }, (_, i) => pts[rest[Math.floor(i / 3)] * 3 + (i % 3)]), Float32Array.from(rest, (i) => vals[i]), Int32Array.from(rest, (i) => hole![i]), Float32Array.from(rest, (i) => len[i]), ncat, Math.max(req.maxDist * (req.implicitReach ?? 2.5), g.dx * 3) * stretch, req.contactSmoothing ?? 0.08, progress)
    : null;
  const sdv = new Float64Array(Math.max(1, ncat));
  // The implicit fields are smooth, so evaluate them on a lattice of every 2nd block and blend in between.
  const st = implicit && total > 40000 ? 2 : 1;
  const cnx = Math.floor((g.nx - 1) / st) + 2, cny = Math.floor((g.ny - 1) / st) + 2, cnz = Math.floor((g.nz - 1) / st) + 2;
  let lattice: Float32Array | null = null;
  if (implicit) {
    lattice = new Float32Array(cnx * cny * cnz * ncat);
    for (let kz = 0; kz < cnz; kz++) {
      progress(45 + Math.floor((kz / cnz) * 30), 'Evaluating contact surfaces');
      for (let ky = 0; ky < cny; ky++) for (let kx = 0; kx < cnx; kx++) {
        T(g.ox + kx * st * g.dx - cx, g.oy + ky * st * g.dy - cy, g.oz + kz * st * g.dz - cz, q, 0);
        implicit.evalAt(q[0], q[1], q[2], sdv);
        const o = ((kz * cny + ky) * cnx + kx) * ncat;
        for (let c = 0; c < ncat; c++) lattice[o + c] = sdv[c];
      }
    }
  }
  const latticeAt = (ix: number, iy: number, iz: number, out: Float64Array) => {
    const L = lattice!;
    const fx = ix / st, fy = iy / st, fz = iz / st;
    const x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
    const tx = fx - x0, ty = fy - y0, tz = fz - z0;
    for (let c = 0; c < ncat; c++) out[c] = 0;
    for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const w = (dx ? tx : 1 - tx) * (dy ? ty : 1 - ty) * (dz ? tz : 1 - tz);
      if (w === 0) continue;
      const o = (((z0 + dz) * cny + (y0 + dy)) * cnx + (x0 + dx)) * ncat;
      for (let c = 0; c < ncat; c++) out[c] += w * L[o + c];
    }
  };
  const loopFrom = implicit ? 75 : 5, loopSpan = implicit ? 10 : 80;

  for (let iz = 0; iz < g.nz; iz++) {
    const z = g.oz + iz * g.dz;
    const pct = loopFrom + Math.floor((iz / g.nz) * loopSpan);
    if (pct !== lastPct) { progress(pct, req.kind === 'grade' ? (useOK ? 'Kriging blocks' : 'Estimating blocks (IDW)') : implicit ? 'Evaluating contact surfaces' : 'Classifying geology'); lastPct = pct; }
    for (let iy = 0; iy < g.ny; iy++) {
      const y = g.oy + iy * g.dy;
      for (let ix = 0; ix < g.nx; ix++) {
        const x = g.ox + ix * g.dx;
        const b = (iz * g.ny + iy) * g.nx + ix;
        if (z > surfaceAt(req, ix, iy)) { out[b] = req.kind === 'grade' ? NaN : -1; continue; }
        T(x - cx, y - cy, z - cz, q, 0);
        const known = within[b] === 1;
        let f = !known ? 0 : implicit ? 1 : index.knn(q[0], q[1], q[2], k, Math.min(search, req.maxDist * 1.5), idx, d2, limit ? hole : null, limit);
        if (known && !implicit && f < 4 && search > req.maxDist * 1.5) f = index.knn(q[0], q[1], q[2], k, search, idx, d2, limit ? hole : null, limit); // few samples nearby: look farther
        if (f === 0) { out[b] = req.kind === 'grade' ? NaN : -1; continue; }
        if (req.kind === 'grade') {
          let est = NaN;
          if (useOK && f >= 3) {
            const m = f + 1;
            for (let i = 0; i < f; i++) {
              const pi = idx[i] * 3;
              for (let j = i; j < f; j++) {
                const pj = idx[j] * 3;
                const h = Math.sqrt((pts[pi] - pts[pj]) ** 2 + (pts[pi + 1] - pts[pj + 1]) ** 2 + (pts[pi + 2] - pts[pj + 2]) ** 2);
                const c = i === j ? covTot : cov(h);
                A[i * m + j] = c; A[j * m + i] = c;
              }
              A[i * m + f] = 1; A[f * m + i] = 1;
              bvec[i] = cov(Math.sqrt(d2[i]));
            }
            A[f * m + f] = 0; bvec[f] = 1;
            if (solve(A, bvec, m)) {
              est = 0;
              for (let i = 0; i < f; i++) est += bvec[i] * vals[idx[i]];
              // Guard against wild extrapolation from negative weights
              let lo = Infinity, hi = -Infinity;
              for (let i = 0; i < f; i++) { const v = vals[idx[i]]; if (v < lo) lo = v; if (v > hi) hi = v; }
              if (est < lo) est = lo; if (est > hi) est = hi;
            }
          }
          if (Number.isNaN(est)) {
            if (d2[0] < 1e-9) est = vals[idx[0]];
            else {
              let ws = 0, vs = 0;
              for (let i = 0; i < f; i++) { const w = 1 / Math.pow(d2[i], pw / 2); ws += w; vs += w * vals[idx[i]]; }
              est = vs / ws;
            }
          }
          out[b] = est;
        } else if (implicit) {
          const pb = b * ncat;
          latticeAt(ix, iy, iz, sdv);
          if (sheets.length) {
            let top = -Infinity;
            for (let c = 0; c < ncat; c++) if (more[c] && sdv[c] > top) top = sdv[c];
            for (let c = 0; c < ncat; c++) if (!more[c]) sdv[c] = top - 1e6;
            let on = -1;
            sheets.forEach((s, i) => { depth[i] = s.inside(x, y, z); if (depth[i] > 0 && (on < 0 || depth[i] > depth[on])) on = i; });
            // Twice the depth, so the difference to the rock around it is zero exactly on the wall.
            sheets.forEach((s, i) => { sdv[s.unit] = Math.max(sdv[s.unit], top + 2 * (on < 0 || i === on ? depth[i] : Math.min(depth[i], depth[on] * 0.5))); });
            if (on >= 0) bySheet![b] = on + 1;
          }
          let best = 0, bp = -Infinity;
          for (let c = 0; c < ncat; c++) { probs![pb + c] = sdv[c]; if (sdv[c] > bp) { bp = sdv[c]; best = c; } }
          out[b] = best;
        } else {
          const pb = b * ncat;
          let ws = 0;
          for (let i = 0; i < f; i++) {
            const w = len[idx[i]] / (Math.pow(d2[i], pw / 2) + 1e-6);
            ws += w;
            probs![pb + (vals[idx[i]] | 0)] += w;
          }
          let best = 0, bp = -1;
          for (let c = 0; c < ncat; c++) { probs![pb + c] /= ws; if (probs![pb + c] > bp) { bp = probs![pb + c]; best = c; } }
          out[b] = best;
        }
      }
    }
  }

  const meshes: MeshData[] = [];
  const proportions: number[] = [];
  const field = new Float32Array(total);
  if (req.kind === 'grade') {
    req.isoLevels.forEach((lvl, li) => {
      progress(86 + Math.floor((li / Math.max(1, req.isoLevels.length)) * 12), `Building ${lvl} shell`);
      for (let i = 0; i < total; i++) { const v = out[i]; field[i] = Number.isNaN(v) ? -Infinity : v - lvl; }
      const m = surfaceNets(field, g, req.smooth);
      meshes.push({ label: String(lvl), ...m });
    });
  } else {
    let valid = 0;
    const counts = new Float64Array(ncat);
    for (let i = 0; i < total; i++) if (out[i] >= 0) { valid++; counts[out[i]]++; }
    for (let c = 0; c < ncat; c++) proportions.push(valid ? counts[c] / valid : 0);
    const cell = (v: number, o: number, d: number, m: number) => Math.max(0, Math.min(m - 1, Math.round((v - o) / d)));
    const room = (x: number, y: number, z: number) => Math.min(x - g.ox + g.dx / 2, g.ox + (g.nx - 0.5) * g.dx - x, y - g.oy + g.dy / 2, g.oy + (g.ny - 0.5) * g.dy - y, z - g.oz + g.dz / 2, g.oz + (g.nz - 0.5) * g.dz - z, surfaceAt(req, cell(x, g.ox, g.dx, g.nx), cell(y, g.oy, g.dy, g.ny)) - z);
    for (let c = 0; c < ncat; c++) {
      progress(86 + Math.floor((c / ncat) * 12), `Building ${req.categories[c]} solid`);
      const own = sheets.findIndex((s) => s.unit === c), solid = own < 0 ? null : sheets[own].solid(room);
      if (solid && !more[c]) { meshes.push({ label: req.categories[c], thin: true, ...solid }); continue; }
      if (counts[c] === 0) { meshes.push({ label: req.categories[c], positions: new Float32Array(0), indices: new Uint32Array(0) }); continue; }
      for (let i = 0; i < total; i++) {
        if (out[i] < 0) { field[i] = -Infinity; continue; }
        if (solid && bySheet![i] === own + 1) { field[i] = -1e-3; continue; } // already in the sheet's own solid
        const pb = i * ncat;
        let other = ncat > 1 ? -Infinity : probs![pb + c] - 1; // signed distances can all be below zero
        for (let o = 0; o < ncat; o++) if (o !== c && probs![pb + o] > other) other = probs![pb + o];
        field[i] = probs![pb + c] - other;
      }
      const m = surfaceNets(field, g, req.smooth);
      meshes.push({ label: req.categories[c], ...(solid ? { thin: true, ...join(m, solid) } : m) });
    }
  }
  const notes: string[] = [];
  if (looked?.unsure) notes.push('The holes do not show clearly in which direction the grade carries on. If you know the dip of the ore, type it in under Advanced settings and build again.');
  const size = Math.max(g.dx, g.dy, g.dz), fewer = sheets.filter((s) => s.thickness < size).map((s) => `${req.categories[s.unit]} (about ${s.thickness.toFixed(1)} m)`);
  if (fewer.length) notes.push(`Thinner than the ${Math.round(size * 100) / 100} m blocks: ${fewer.join(', ')}. The solid is right, but volumes and tonnes counted from the blocks are rough. Use smaller blocks for those.`);
  if (req.kind === 'geology') {
    const logged = new Set(vals), gone = req.categories.filter((_, c) => logged.has(c) && !out.includes(c) && !sheets.some((s) => s.unit === c));
    if (gone.length) notes.push(`Logged, but too thin or too scattered to show in this model: ${gone.join(', ')}.`);
  }
  progress(100, 'Done');
  return { kind: req.kind, grid: g, values: out, meshes, variogram: vario, elapsedMs: performance.now() - t0, categories: req.categories, proportions, aniso, ...(notes.length ? { notes } : {}) };
}

function join(a: Omit<MeshData, 'label'>, b: Omit<MeshData, 'label'>): Omit<MeshData, 'label'> {
  const positions = new Float32Array(a.positions.length + b.positions.length), indices = new Uint32Array(a.indices.length + b.indices.length), k = a.positions.length / 3;
  positions.set(a.positions); positions.set(b.positions, a.positions.length);
  indices.set(a.indices); b.indices.forEach((v, i) => { indices[a.indices.length + i] = v + k; });
  return { positions, indices };
}

/**
 * Naive surface nets on block-centred field (inside where f > 0). The grid is
 * padded with "nothing" (-Infinity) so solids are closed at the model boundary.
 */
export function surfaceNets(f: Float32Array, g: GridDef, smoothIters: number): { positions: Float32Array; indices: Uint32Array } {
  const { nx, ny, nz } = g;
  const val = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -Infinity : f[(k * ny + j) * nx + i]);
  // Cells span nodes (i..i+1) for i in [-1, nx-1]
  const cx = nx + 1, cy = ny + 1, cz = nz + 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos: number[] = [];
  const corner = new Float64Array(8);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const off = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  for (let k = -1; k < nz; k++) for (let j = -1; j < ny; j++) for (let i = -1; i < nx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { const v = val(i + off[c][0], j + off[c][1], k + off[c][2]); corner[c] = v; if (v > 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, ne = 0;
    for (const [a, b] of EDGES) {
      const va = corner[a], vb = corner[b];
      if ((va > 0) === (vb > 0)) continue;
      const t = va === -Infinity || vb === -Infinity ? 0.5 : va / (va - vb); // next to nothing, the surface is the side of the block
      sx += off[a][0] + (off[b][0] - off[a][0]) * t;
      sy += off[a][1] + (off[b][1] - off[a][1]) * t;
      sz += off[a][2] + (off[b][2] - off[a][2]) * t;
      ne++;
    }
    const vi = pos.length / 3;
    pos.push(...fromGrid(g, g.ox + (i + sx / ne) * g.dx, g.oy + (j + sy / ne) * g.dy), g.oz + (k + sz / ne) * g.dz);
    cellVert[((k + 1) * cy + (j + 1)) * cx + (i + 1)] = vi;
  }
  const cellAt = (i: number, j: number, k: number) => cellVert[((k + 1) * cy + (j + 1)) * cx + (i + 1)];
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) idx.push(a, c, b, a, d, c);
    else idx.push(a, b, c, a, c, d);
  };
  for (let k = -1; k < nz; k++) for (let j = -1; j < ny; j++) for (let i = -1; i < nx; i++) {
    const v0 = val(i, j, k) > 0;
    if (j >= 0 && k >= 0 && v0 !== val(i + 1, j, k) > 0) quad(cellAt(i, j - 1, k - 1), cellAt(i, j, k - 1), cellAt(i, j, k), cellAt(i, j - 1, k), !v0);
    if (i >= 0 && k >= 0 && v0 !== val(i, j + 1, k) > 0) quad(cellAt(i - 1, j, k - 1), cellAt(i, j, k - 1), cellAt(i, j, k), cellAt(i - 1, j, k), v0);
    if (i >= 0 && j >= 0 && v0 !== val(i, j, k + 1) > 0) quad(cellAt(i - 1, j - 1, k), cellAt(i, j - 1, k), cellAt(i, j, k), cellAt(i - 1, j, k), !v0);
  }
  const positions = Float32Array.from(pos);
  const indices = Uint32Array.from(idx);
  if (smoothIters > 0) laplacian(positions, indices, smoothIters);
  return { positions, indices };
}

/** Smooths a surface without shrinking it: every step inwards is followed by a slightly larger one outwards (Taubin). */
function laplacian(p: Float32Array, ind: Uint32Array, iters: number) {
  const nv = p.length / 3;
  const sum = new Float64Array(nv * 3);
  const cnt = new Uint16Array(nv);
  for (let it = 0; it < iters * 2; it++) {
    const k = it % 2 ? -0.53 : 0.5;
    sum.fill(0);
    cnt.fill(0);
    for (let t = 0; t < ind.length; t += 3) {
      for (let e = 0; e < 3; e++) {
        const a = ind[t + e], b = ind[t + ((e + 1) % 3)];
        sum[a * 3] += p[b * 3]; sum[a * 3 + 1] += p[b * 3 + 1]; sum[a * 3 + 2] += p[b * 3 + 2]; cnt[a]++;
        sum[b * 3] += p[a * 3]; sum[b * 3 + 1] += p[a * 3 + 1]; sum[b * 3 + 2] += p[a * 3 + 2]; cnt[b]++;
      }
    }
    for (let v = 0; v < nv; v++) {
      if (!cnt[v]) continue;
      for (let c = 0; c < 3; c++) p[v * 3 + c] += k * (sum[v * 3 + c] / cnt[v] - p[v * 3 + c]);
    }
  }
}

/** Symmetric 3x3 eigen-decomposition (Jacobi). Returns eigenvalues desc + vectors (columns). */
export function eigen3(m: number[][]): { values: number[]; vectors: number[][] } {
  const a = m.map((r) => r.slice());
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += a[i][j] ** 2;
    if (off < 1e-18) break;
    for (let p = 0; p < 3; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(a[p][q]) < 1e-15) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const order = [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]);
  return { values: order.map((i) => a[i][i]), vectors: order.map((i) => [v[0][i], v[1][i], v[2][i]]) };
}

/**
 * "Auto-fit" anisotropy: PCA of declustered high-value sample positions gives
 * the main orientation and shape of the mineralised body.
 */
export function autoAnisotropy(xs: Float64Array, ys: Float64Array, zs: Float64Array, w: Float32Array, cell: number): Aniso {
  const n = w.length;
  if (n < 10) return { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 0.5 };
  const sorted = Array.from(w).sort((a, b) => a - b);
  const thr = sorted[Math.floor(sorted.length * 0.75)];
  // Decluster into cells
  const cells = new Map<string, [number, number, number, number]>();
  for (let i = 0; i < n; i++) {
    if (w[i] < thr || !(w[i] > 0)) continue; // no weight, no say: else the drill pattern itself is measured
    const key = `${Math.floor(xs[i] / cell)},${Math.floor(ys[i] / cell)},${Math.floor(zs[i] / cell)}`;
    const c = cells.get(key) ?? [0, 0, 0, 0];
    c[0] += xs[i]; c[1] += ys[i]; c[2] += zs[i]; c[3]++;
    cells.set(key, c);
  }
  const P = [...cells.values()].map((c) => [c[0] / c[3], c[1] / c[3], c[2] / c[3]]);
  if (P.length < 6) return { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 0.5 };
  const mean = [0, 1, 2].map((d) => P.reduce((s, p) => s + p[d], 0) / P.length);
  const C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of P) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (p[i] - mean[i]) * (p[j] - mean[j]);
  const { values, vectors } = eigen3(C);
  let [mx, my, mz] = vectors[0];
  if (mz > 0) { mx = -mx; my = -my; mz = -mz; } // point downward
  const azimuth = ((Math.atan2(mx, my) / D2R) + 360) % 360;
  const plunge = Math.asin(Math.min(1, Math.max(-1, -mz))) / D2R;
  // Tilt: express semi axis in the az/plunge frame
  const T = makeTransform({ azimuth, plunge, tilt: 0, ratioSemi: 1, ratioMinor: 1 });
  const o = new Float64Array(3);
  const s = vectors[1];
  T(s[0], s[1], s[2], o, 0);
  const tilt = -Math.atan2(o[2], o[1]) / D2R;
  const l0 = Math.max(values[0], 1e-9);
  const clamp = (r: number) => Math.min(1, Math.max(0.15, r));
  return {
    azimuth: Math.round(azimuth),
    plunge: Math.round(plunge),
    tilt: Math.round(tilt),
    ratioSemi: Math.round(clamp(Math.sqrt(Math.max(0, values[1]) / l0)) * 100) / 100,
    ratioMinor: Math.round(clamp(Math.sqrt(Math.max(0, values[2]) / l0)) * 100) / 100,
  };
}
