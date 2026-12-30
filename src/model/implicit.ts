// Implicit geology modelling: one smooth signed-distance field per rock unit.
//
// 1. Contacts: wherever the logged unit changes down a hole, the point where one sample ends and
//    the next begins is a contact point of both units.
// 2. Signed distance: every sample gets, for every unit, its 3D distance to that unit's
//    nearest contact (positive inside the unit, negative outside), capped at `cap`.
// 3. Interpolation: a global radial basis function fit (compact Wendland C2 kernel, which is
//    equivalent to dual kriging with that covariance) through those values, solved with
//    conjugate gradients on a sparse matrix. A small ridge term (smoothing) lets the surface
//    relax instead of chasing every sample.
// 4. Each block takes the unit with the highest signed distance; the contact between two units
//    is where their fields are equal, so it comes out smooth instead of blocky.
// Coordinates are already anisotropy-transformed, so distances are "effective" distances.

export interface ImplicitFields {
  /** Writes the signed distance (metres, + inside) of every unit at (x, y, z) into out. Returns false if no data within reach. */
  evalAt(x: number, y: number, z: number, out: Float64Array): boolean;
  contacts: number;
  centres: number;
  iterations: number;
}

/** Wendland C2 kernel, support 1: (1 - r)^4 (4r + 1). */
function wendland(r: number): number {
  if (r >= 1) return 0;
  const t = 1 - r;
  const t2 = t * t;
  return t2 * t2 * (4 * r + 1);
}

/** Uniform grid over points for fixed-radius neighbour queries. */
class Buckets {
  private start: Int32Array;
  private items: Int32Array;
  private nx: number; private ny: number; private nz: number;
  private x0: number; private y0: number; private z0: number;
  constructor(readonly pts: Float64Array, readonly cell: number) {
    const n = pts.length / 3;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      const x = pts[3 * i], y = pts[3 * i + 1], z = pts[3 * i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    this.x0 = x0; this.y0 = y0; this.z0 = z0;
    this.nx = Math.max(1, Math.floor((x1 - x0) / cell) + 1);
    this.ny = Math.max(1, Math.floor((y1 - y0) / cell) + 1);
    this.nz = Math.max(1, Math.floor((z1 - z0) / cell) + 1);
    const nb = this.nx * this.ny * this.nz;
    const count = new Int32Array(nb + 1);
    const of = new Int32Array(n);
    for (let i = 0; i < n; i++) { of[i] = this.cellOf(pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]); count[of[i] + 1]++; }
    for (let b = 0; b < nb; b++) count[b + 1] += count[b];
    this.start = count;
    this.items = new Int32Array(n);
    const fill = count.slice(0, nb);
    for (let i = 0; i < n; i++) this.items[fill[of[i]]++] = i;
  }
  private cellOf(x: number, y: number, z: number): number {
    const cx = Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
    const cy = Math.min(this.ny - 1, Math.max(0, Math.floor((y - this.y0) / this.cell)));
    const cz = Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.z0) / this.cell)));
    return (cz * this.ny + cy) * this.nx + cx;
  }
  /** Calls fn(index, distance) for every point within `cell` of (x, y, z). */
  near(x: number, y: number, z: number, fn: (i: number, d: number) => void) {
    const r = this.cell, r2 = r * r, P = this.pts;
    const fx = Math.floor((x - this.x0) / r), fy = Math.floor((y - this.y0) / r), fz = Math.floor((z - this.z0) / r);
    for (let cz = Math.max(0, fz - 1); cz <= Math.min(this.nz - 1, fz + 1); cz++)
      for (let cy = Math.max(0, fy - 1); cy <= Math.min(this.ny - 1, fy + 1); cy++)
        for (let cx = Math.max(0, fx - 1); cx <= Math.min(this.nx - 1, fx + 1); cx++) {
          const b = (cz * this.ny + cy) * this.nx + cx;
          for (let p = this.start[b]; p < this.start[b + 1]; p++) {
            const i = this.items[p];
            const dx = P[3 * i] - x, dy = P[3 * i + 1] - y, dz = P[3 * i + 2] - z;
            const dd = dx * dx + dy * dy + dz * dz;
            if (dd < r2) fn(i, Math.sqrt(dd));
          }
        }
  }
}

/** Nearest-distance search by expanding a bucket grid (for distance-to-contact). */
function nearestDistances(src: Float64Array, targets: Float64Array, cap: number): Float32Array {
  const nt = targets.length / 3;
  const out = new Float32Array(nt).fill(cap);
  if (!src.length) return out;
  const B = new Buckets(src, cap);
  for (let t = 0; t < nt; t++) {
    let best = cap;
    B.near(targets[3 * t], targets[3 * t + 1], targets[3 * t + 2], (_i, d) => { if (d < best) best = d; });
    out[t] = best;
  }
  return out;
}

export function buildImplicit(
  pts: Float64Array, // transformed sample positions (n * 3)
  cats: Float32Array, // unit index per sample
  hole: Int32Array, // hole index per sample (samples ordered down each hole)
  len: Float32Array, // metres of hole each sample stands for
  ncat: number,
  radiusIn: number, // kernel support (transformed metres)
  smoothing: number, // ridge term, ~0.02 (tight) to 0.3 (very smooth)
  progress: (pct: number, msg: string) => void,
  maxCentres = 5000,
): ImplicitFields {
  const n = cats.length;
  let radius = radiusIn;
  // 1. Contact points per unit.
  const cps: number[][] = Array.from({ length: ncat }, () => []);
  const nearContact = new Uint8Array(n);
  let contacts = 0;
  for (let i = 0; i + 1 < n; i++) {
    if (hole[i] !== hole[i + 1] || cats[i] === cats[i + 1]) continue;
    const t = len[i] / (len[i] + len[i + 1] || 1), mx = pts[3 * i] + (pts[3 * i + 3] - pts[3 * i]) * t, my = pts[3 * i + 1] + (pts[3 * i + 4] - pts[3 * i + 1]) * t, mz = pts[3 * i + 2] + (pts[3 * i + 5] - pts[3 * i + 2]) * t;
    cps[cats[i] | 0].push(mx, my, mz);
    cps[cats[i + 1] | 0].push(mx, my, mz);
    nearContact[i] = nearContact[i + 1] = 1;
    contacts++;
  }
  // 2. Choose interpolation centres. Samples along a hole are very redundant, so keep every sample
  //    next to a contact plus one sample every `gap` metres down each hole, then cap the total.
  const gap = radius / 10;
  let keep: number[] = [];
  let lastKept = -1;
  for (let i = 0; i < n; i++) {
    const newHole = i === 0 || hole[i] !== hole[i - 1];
    if (newHole) lastKept = -1;
    let far = lastKept < 0;
    if (!far) {
      const dx = pts[3 * i] - pts[3 * lastKept], dy = pts[3 * i + 1] - pts[3 * lastKept + 1], dz = pts[3 * i + 2] - pts[3 * lastKept + 2];
      far = dx * dx + dy * dy + dz * dz >= gap * gap;
    }
    if (nearContact[i] || far) { keep.push(i); lastKept = i; }
  }
  if (keep.length > maxCentres) {
    const step = keep.length / maxCentres;
    keep = Array.from({ length: maxCentres }, (_, k) => keep[Math.floor(k * step)]);
  }
  const m = keep.length;
  const C = new Float64Array(m * 3);
  keep.forEach((s, j) => { C[3 * j] = pts[3 * s]; C[3 * j + 1] = pts[3 * s + 1]; C[3 * j + 2] = pts[3 * s + 2]; });
  // Signed distances at the centres.
  const cap = radius;
  progress(6, 'Measuring distances to contacts');
  const sd: Float32Array[] = [];
  for (let c = 0; c < ncat; c++) {
    const d = nearestDistances(Float64Array.from(cps[c]), C, cap);
    for (let j = 0; j < m; j++) if ((cats[keep[j]] | 0) !== c) d[j] = -d[j];
    sd.push(d);
  }
  // 3. Sparse kernel matrix (CSR) among centres. Keep it within a memory budget by shrinking the support if needed.
  progress(12, 'Building the implicit system');
  const budget = 3e6;
  for (let tries = 0; tries < 14; tries++) {
    const probe = new Buckets(C, radius);
    let cnt = 0;
    const sampleN = Math.min(m, 300);
    for (let s2 = 0; s2 < sampleN; s2++) { const i = Math.floor((s2 * m) / sampleN); probe.near(C[3 * i], C[3 * i + 1], C[3 * i + 2], () => { cnt++; }); }
    if ((cnt / sampleN) * m <= budget) break;
    radius *= 0.8;
  }
  const B = new Buckets(C, radius);
  const rowStart = new Int32Array(m + 1);
  const colsArr: number[] = [], valsArr: number[] = [];
  for (let i = 0; i < m; i++) {
    B.near(C[3 * i], C[3 * i + 1], C[3 * i + 2], (j, d) => {
      colsArr.push(j);
      valsArr.push(wendland(d / radius) + (i === j ? smoothing : 0));
    });
    rowStart[i + 1] = colsArr.length;
  }
  const cols = Int32Array.from(colsArr), vals = Float64Array.from(valsArr);
  const diag = new Float64Array(m);
  for (let i = 0; i < m; i++) for (let p = rowStart[i]; p < rowStart[i + 1]; p++) if (cols[p] === i) diag[i] = vals[p];
  const matvec = (x: Float64Array, y: Float64Array) => {
    for (let i = 0; i < m; i++) {
      let s = 0;
      for (let p = rowStart[i]; p < rowStart[i + 1]; p++) s += vals[p] * x[cols[p]];
      y[i] = s;
    }
  };
  // 4. Solve one right-hand side per unit with Jacobi-preconditioned conjugate gradients.
  // Far from data every field falls back to its mean. One mean for all units, so the commonest unit does not take over there.
  const weights: Float64Array[] = [], means: number[] = [];
  let mean = 0;
  for (const d of sd) for (let j = 0; j < m; j++) mean += d[j];
  mean /= Math.max(1, m * ncat);
  let iterations = 0;
  const r = new Float64Array(m), z = new Float64Array(m), p = new Float64Array(m), Ap = new Float64Array(m);
  for (let c = 0; c < ncat; c++) {
    progress(15 + Math.floor((c / ncat) * 30), `Solving the ${c + 1}/${ncat} unit surfaces`);
    means.push(mean);
    const x = new Float64Array(m);
    let bnorm = 0;
    for (let j = 0; j < m; j++) { r[j] = sd[c][j] - mean; bnorm += r[j] * r[j]; }
    bnorm = Math.sqrt(bnorm);
    if (bnorm < 1e-9) { weights.push(x); continue; }
    for (let j = 0; j < m; j++) { z[j] = r[j] / diag[j]; p[j] = z[j]; }
    let rz = 0;
    for (let j = 0; j < m; j++) rz += r[j] * z[j];
    for (let it = 0; it < 600; it++) {
      matvec(p, Ap);
      let pAp = 0;
      for (let j = 0; j < m; j++) pAp += p[j] * Ap[j];
      if (pAp <= 0) break;
      const a = rz / pAp;
      let rn = 0;
      for (let j = 0; j < m; j++) { x[j] += a * p[j]; r[j] -= a * Ap[j]; rn += r[j] * r[j]; }
      iterations++;
      if (Math.sqrt(rn) < 1e-4 * bnorm) break;
      for (let j = 0; j < m; j++) z[j] = r[j] / diag[j];
      let rz2 = 0;
      for (let j = 0; j < m; j++) rz2 += r[j] * z[j];
      const beta = rz2 / rz;
      rz = rz2;
      for (let j = 0; j < m; j++) p[j] = z[j] + beta * p[j];
    }
    weights.push(x);
  }
  // Pack weights per centre for a cache-friendly evaluation loop.
  const W = new Float64Array(m * ncat);
  for (let c = 0; c < ncat; c++) for (let j = 0; j < m; j++) W[j * ncat + c] = weights[c][j];
  let hit = false;
  let acc: Float64Array = new Float64Array(ncat);
  const add = (j: number, d: number) => {
    hit = true;
    const k = wendland(d / radius);
    const o = j * ncat;
    for (let c = 0; c < ncat; c++) acc[c] += k * W[o + c];
  };
  return {
    contacts,
    centres: m,
    iterations,
    evalAt(x, y, zz, out) {
      acc = out;
      for (let c = 0; c < ncat; c++) out[c] = means[c];
      hit = false;
      B.near(x, y, zz, add);
      return hit;
    },
  };
}
