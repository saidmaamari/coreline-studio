// Grade on blocks: kriging or inverse distance, for all the ground at once or for each part of it (rock type, solid) on its own.
import { SpatialIndex, findContinuity, fitVariogram, makeTransform, reachOf, solve, spherical, surfaceAt, surfaceNets, type Aniso, type DomainResult, type Fit, type MeshData, type ModelRequest, type ModelResult, type Variogram } from './engine';

type Progress = (pct: number, msg: string) => void;
const EVEN: Aniso = { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 };

/** One part of the ground, ready to be estimated. */
interface Part {
  name: string;
  code: number;
  /** Samples logged in this part, and those that may be used for it: with a soft contact also some from the other side. */
  own: number[];
  use: number[];
  aniso: Aniso;
  vario: Variogram | null;
  topCut: number | null;
  unsure: boolean;
  est: Estimator | null;
}

/** Estimates a point from the samples around it. */
export class Estimator {
  private T: ReturnType<typeof makeTransform>;
  private pts: Float64Array;
  private index: SpatialIndex;
  private hole: Int32Array | null;
  private c: [number, number, number] = [0, 0, 0];
  private q = new Float64Array(3);
  private idx: Int32Array;
  private d2: Float64Array;
  private A: Float64Array;
  private b: Float64Array;
  private k: number;
  private limit: number;
  private near: number;
  private far: number;
  private last = 0;

  constructor(private req: ModelRequest, private use: number[], private vals: Float32Array, aniso: Aniso, private vario: Variogram | null) {
    const n = use.length, hole = req.hole && req.hole.length === req.values.length ? req.hole : null;
    this.T = makeTransform(aniso);
    for (const i of use) { this.c[0] += req.xs[i] / n; this.c[1] += req.ys[i] / n; this.c[2] += req.zs[i] / n; }
    this.pts = new Float64Array(n * 3);
    use.forEach((i, j) => this.T(req.xs[i] - this.c[0], req.ys[i] - this.c[1], req.zs[i] - this.c[2], this.pts, j * 3));
    this.index = new SpatialIndex(this.pts);
    this.hole = hole && Int32Array.from(use, (i) => hole[i]);
    this.limit = hole && req.perHole ? req.perHole : 0;
    this.k = Math.max(1, Math.min(64, req.neighbours));
    this.idx = new Int32Array(this.k); this.d2 = new Float64Array(this.k);
    this.A = new Float64Array((this.k + 1) ** 2); this.b = new Float64Array(this.k + 1);
    this.far = req.maxDist / Math.max(0.02, Math.min(1, aniso.ratioSemi, aniso.ratioMinor));
    this.near = Math.min(this.far, req.maxDist * 1.5);
  }

  private find(x: number, y: number, z: number, k: number, skip: Uint8Array | null): number {
    this.T(x - this.c[0], y - this.c[1], z - this.c[2], this.q, 0);
    const [a, b, c] = this.q, by = this.limit || skip ? this.hole : null, limit = this.limit || k;
    let f = this.index.knn(a, b, c, k, this.near, this.idx, this.d2, by, limit, skip);
    if (f < Math.min(4, k) && this.far > this.near) f = this.index.knn(a, b, c, k, this.far, this.idx, this.d2, by, limit, skip); // few samples nearby: look farther
    return (this.last = f);
  }

  /** Value of the closest sample. */
  nearest(x: number, y: number, z: number): number { return this.find(x, y, z, 1, null) ? this.vals[this.use[this.idx[0]]] : NaN; }

  /** Is one of the samples just used within reach, in true metres? */
  reached(x: number, y: number, z: number): boolean {
    for (let i = 0; i < this.last; i++) { const s = this.use[this.idx[i]]; if (Math.hypot(this.req.xs[s] - x, this.req.ys[s] - y, this.req.zs[s] - z) <= this.req.maxDist) return true; }
    return false;
  }

  /** Grade at a point, leaving out the holes marked in `skip`. NaN when there is nothing to go by. */
  at(x: number, y: number, z: number, skip: Uint8Array | null = null): number {
    const f = this.find(x, y, z, this.k, skip), { idx, d2, pts, A, b, vario: v, vals, use } = this;
    if (!f) return NaN;
    if (v && f >= 3) {
      const m = f + 1, tot = v.nugget + v.sill, cov = (h: number) => tot - spherical(h, v.nugget, v.sill, v.range);
      for (let i = 0; i < f; i++) {
        const pi = idx[i] * 3;
        for (let j = i; j < f; j++) {
          const pj = idx[j] * 3, c = i === j ? tot : cov(Math.sqrt((pts[pi] - pts[pj]) ** 2 + (pts[pi + 1] - pts[pj + 1]) ** 2 + (pts[pi + 2] - pts[pj + 2]) ** 2));
          A[i * m + j] = c; A[j * m + i] = c;
        }
        A[i * m + f] = 1; A[f * m + i] = 1;
        b[i] = cov(Math.sqrt(d2[i]));
      }
      A[f * m + f] = 0; b[f] = 1;
      if (solve(A, b, m)) {
        // Never beyond the samples used: negative weights can overshoot.
        let est = 0, lo = Infinity, hi = -Infinity;
        for (let i = 0; i < f; i++) { const s = vals[use[idx[i]]]; est += b[i] * s; if (s < lo) lo = s; if (s > hi) hi = s; }
        if (!Number.isNaN(est)) return Math.max(lo, Math.min(hi, est));
      }
    }
    if (d2[0] < 1e-9) return vals[use[idx[0]]];
    let ws = 0, vs = 0;
    for (let i = 0; i < f; i++) { const w = 1 / Math.pow(d2[i], this.req.power / 2); ws += w; vs += w * vals[use[idx[i]]]; }
    return vs / ws;
  }
}

/** Samples of other parts that lie within `d` metres of a block of part `code`. */
function acrossContact(req: ModelRequest, code: number, d: number): number[] {
  const g = req.grid, { blocks, of } = req.domains!, out: number[] = [];
  const span = (v: number, o: number, s: number, n: number): [number, number] => [Math.max(0, Math.ceil((v - d - o) / s - 0.5)), Math.min(n - 1, Math.floor((v + d - o) / s + 0.5))];
  const gap = (v: number, o: number, s: number) => Math.max(0, Math.abs(v - o) - s / 2);
  for (let i = 0; i < req.values.length; i++) {
    if (of[i] === code) continue;
    const x = req.xs[i], y = req.ys[i], z = req.zs[i], [i0, i1] = span(x, g.ox, g.dx, g.nx), [j0, j1] = span(y, g.oy, g.dy, g.ny), [k0, k1] = span(z, g.oz, g.dz, g.nz);
    let near = false;
    for (let c = k0; c <= k1 && !near; c++) for (let b = j0; b <= j1 && !near; b++) for (let a = i0; a <= i1 && !near; a++) {
      near = blocks[(c * g.ny + b) * g.nx + a] === code && gap(x, g.ox + a * g.dx, g.dx) ** 2 + gap(y, g.oy + b * g.dy, g.dy) ** 2 + gap(z, g.oz + c * g.dz, g.dz) ** 2 <= d * d;
    }
    if (near) out.push(i);
  }
  return out;
}

const quantile = (v: number[], q: number) => v.sort((a, b) => a - b)[Math.min(v.length - 1, Math.floor(v.length * q))];

/** Direction, variogram and top cut of every part, from what the user typed or else from its own samples. */
function partsOf(req: ModelRequest, progress: (f: number) => void): Part[] {
  const n = req.values.length, hole = req.hole && req.hole.length === n ? req.hole : null, all = Array.from({ length: n }, (_, i) => i);
  const find = (use: number[], report: (f: number) => void) => findContinuity(Float64Array.from(use, (i) => req.xs[i]), Float64Array.from(use, (i) => req.ys[i]), Float64Array.from(use, (i) => req.zs[i]), Float32Array.from(use, (i) => req.values[i]), Int32Array.from(use, (i) => hole![i]), req.maxDist, report);
  let whole: ReturnType<typeof find> | null = null;
  const list = req.domains?.list ?? [{ name: '', code: 0, fit: req.fit }];
  return list.map((d, at): Part => {
    const own = req.domains ? all.filter((i) => req.domains!.of[i] === d.code) : all, soft = req.domains?.soft ?? 0;
    const use = soft > 0 && req.domains ? [...own, ...acrossContact(req, d.code, soft)].sort((a, b) => a - b) : own;
    const cut = req.topCut ?? (req.topCutShare && own.length ? quantile(own.map((i) => req.values[i]), req.topCutShare) : null);
    const tell = (f: number) => progress((at + f) / list.length);
    let aniso = d.fit?.aniso ?? req.aniso, unsure = false;
    if (!aniso && hole && own.length) {
      const enough = own.length >= 60 && new Set(own.map((i) => hole[i])).size >= 6; // else the direction all samples share
      const seen = enough ? find(own, tell) : (whole ??= find(all, tell));
      aniso = seen.aniso; unsure = seen.unsure;
    }
    aniso ??= EVEN;
    let vario: Variogram | null = null, est: Estimator | null = null;
    if (use.length) {
      const vals = cut === null ? req.values : req.values.map((v) => Math.min(v, cut));
      if (req.method === 'ok' && (own.length >= 8 || d.fit)) {
        const T = makeTransform(aniso), pts = new Float64Array(own.length * 3), i0 = own[0] ?? 0;
        own.forEach((i, j) => T(req.xs[i] - req.xs[i0], req.ys[i] - req.ys[i0], req.zs[i] - req.zs[i0], pts, j * 3));
        const lag = Math.max(req.maxDist * 1.5, 50), v = Float32Array.from(own, (i) => vals[i]);
        const dirs = alongAxes(pts, v, aniso, lag);
        vario = { ...fitVariogram(pts, v, lag, dirs, [1, Math.max(0.05, Math.min(1, aniso.ratioSemi)), Math.max(0.02, Math.min(1, aniso.ratioMinor))]), dirs };
        if (d.fit && d.fit.nugget + d.fit.sill > 0) { vario.nugget = d.fit.nugget; vario.sill = d.fit.sill; vario.range = d.fit.range; }
      }
      est = new Estimator(req, use, vals, aniso, vario);
    }
    return { name: d.name, code: d.code, own, use, aniso, vario, topCut: cut, unsure, est };
  });
}

/** How different samples are with distance, along the long, middle and short direction, in true metres. */
function alongAxes(pts: Float64Array, vals: Float32Array, a: Aniso, maxLag: number): NonNullable<Variogram['dirs']> {
  const n = vals.length, m = Math.min(n, 2500), NB = 15, w = maxLag / NB, rs = Math.max(0.05, Math.min(1, a.ratioSemi)), rm = Math.max(0.02, Math.min(1, a.ratioMinor)), near = Math.cos((30 * Math.PI) / 180);
  const sum = new Float64Array(NB * 3), cnt = new Float64Array(NB * 3), hs = new Float64Array(NB * 3), sel = Array.from({ length: m }, (_, i) => Math.floor((i * n) / m));
  for (let p = 0; p < m; p++) for (let q = p + 1; q < m; q++) {
    const i = sel[p], j = sel[q], d = [pts[i * 3] - pts[j * 3], (pts[i * 3 + 1] - pts[j * 3 + 1]) * rs, (pts[i * 3 + 2] - pts[j * 3 + 2]) * rm], h = Math.hypot(d[0], d[1], d[2]);
    if (h >= maxLag || h < 1e-9) continue;
    for (let k = 0; k < 3; k++) if (Math.abs(d[k]) >= near * h) { const b = k * NB + Math.floor(h / w); sum[b] += 0.5 * (vals[i] - vals[j]) ** 2; cnt[b]++; hs[b] += h; }
  }
  return [0, 1, 2].map((k) => {
    const out = { lags: [] as number[], gamma: [] as number[], pairs: [] as number[] };
    for (let b = k * NB; b < (k + 1) * NB; b++) if (cnt[b] > 10) { out.lags.push(hs[b] / cnt[b]); out.gamma.push(sum[b] / cnt[b]); out.pairs.push(cnt[b]); }
    return out;
  });
}

const plain = (v: number) => String(Number(v.toPrecision(3)));

export function estimateGrade(req: ModelRequest, progress: Progress): ModelResult {
  const t0 = performance.now(), g = req.grid, total = g.nx * g.ny * g.nz, out = new Float32Array(total).fill(NaN);
  progress(1, 'Finding the direction of the grade');
  const parts = partsOf(req, (f) => progress(1 + Math.round(f * 9), 'Finding the direction of the grade'));
  const cells = req.domains?.blocks ?? null, held = new Map(parts.map((p) => [p.code, p])), within = new Map(parts.map((p) => [p.code, reachOf(req, g, p.use)]));
  const sums = new Map(parts.map((p) => [p.code, { n: 0, sum: 0 }]));
  let lastPct = -1;
  for (let iz = 0; iz < g.nz; iz++) {
    const z = g.oz + iz * g.dz, pct = 10 + Math.floor((iz / g.nz) * 75);
    if (pct !== lastPct) { progress(pct, req.method === 'ok' ? 'Kriging blocks' : 'Estimating blocks (IDW)'); lastPct = pct; }
    for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) {
      const b = (iz * g.ny + iy) * g.nx + ix, code = cells ? cells[b] : 0, p = held.get(code);
      if (!p?.est || !within.get(code)![b] || z > surfaceAt(req, ix, iy)) continue;
      const v = p.est.at(g.ox + ix * g.dx, g.oy + iy * g.dy, z);
      out[b] = v;
      if (!Number.isNaN(v)) { const s = sums.get(code)!; s.n++; s.sum += v; }
    }
  }
  const meshes: MeshData[] = [], field = new Float32Array(total);
  req.isoLevels.forEach((lvl, li) => {
    progress(86 + Math.floor((li / Math.max(1, req.isoLevels.length)) * 12), `Building ${lvl} shell`);
    for (let i = 0; i < total; i++) field[i] = Number.isNaN(out[i]) ? -Infinity : out[i] - lvl;
    meshes.push({ label: String(lvl), ...surfaceNets(field, g, req.smooth) });
  });
  const notes: string[] = [], list = (p: Part[]) => p.map((q) => q.name).join(', '), vague = parts.filter((p) => p.unsure && p.est), none = parts.filter((p) => !p.own.length), few = parts.filter((p) => p.own.length && p.own.length < 20);
  if (vague.length) notes.push(`The holes do not show clearly in which direction the grade carries on${req.domains ? ` in ${list(vague)}` : ''}. If you know the dip of the ore, type it in under Advanced settings and build again.`);
  if (none.length && req.domains) notes.push(`No samples of this grade in ${list(none)}${none.some((p) => p.est) ? '' : ', so it has no grade'}.`);
  if (few.length && req.domains) notes.push(`Fewer than 20 samples in ${list(few)}, so the grade there is a rough guess.`);
  const lead = parts.reduce((a, b) => (b.own.length > a.own.length ? b : a)); // the part with the most samples stands for the model
  const domains: DomainResult[] | undefined = req.domains && parts.map((p) => { const s = sums.get(p.code)!; return { name: p.name, samples: p.own.length, blocks: s.n, mean: s.n ? s.sum / s.n : NaN, topCut: p.topCut, aniso: p.aniso, variogram: p.vario }; });
  progress(100, 'Done');
  return { kind: 'grade', grid: g, values: out, meshes, variogram: lead.vario, elapsedMs: performance.now() - t0, categories: [], proportions: [], aniso: lead.aniso, ...(domains ? { domains } : {}), ...(notes.length ? { notes } : {}) };
}

/** Sums along one side of the model, one entry per row of blocks. */
export interface Rows { from: number; step: number; blocks: Float64Array; model: Float64Array; near: Float64Array; metres: Float64Array; sample: Float64Array }
export interface CheckRequest { req: ModelRequest; /** The model to check, on the blocks of `req`. */ values: Float32Array; /** Predict each hole from the others. */ cross: boolean }
export interface CheckResult {
  /** East, north and level, in the frame of the grid. */
  rows: Rows[];
  /** Samples whose own hole was hidden: what the lab said, and what the other holes say. */
  real: Float32Array; made: Float32Array; /** Index of the sample in the request, and of its part. */ sample: Int32Array; part: Int32Array;
  /** Samples with no other hole in reach. */
  alone: number;
  names: string[];
}

/** Three standard checks of a grade model against the samples it was built from. */
export function checkGrade({ req, values, cross }: CheckRequest, progress: Progress): CheckResult {
  const g = req.grid, parts = partsOf(req, (f) => progress(Math.round(f * 10), 'Preparing the samples')), held = new Map(parts.map((p) => [p.code, p])), cells = req.domains?.blocks ?? null;
  const rows: Rows[] = ([[g.ox, g.dx, g.nx], [g.oy, g.dy, g.ny], [g.oz, g.dz, g.nz]] as const).map(([o, d, n]) => ({ from: o - d / 2, step: d, blocks: new Float64Array(n), model: new Float64Array(n), near: new Float64Array(n), metres: new Float64Array(n), sample: new Float64Array(n) }));
  // The model against the ground given to its closest sample, on the same blocks. That evens out places that are drilled more closely.
  const within = new Map(parts.map((p) => [p.code, reachOf(req, g, p.use)])), total = values.length, row = g.nx * g.ny, gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  let stride = Math.max(1, Math.floor(total / 400_000));
  while (gcd(stride, g.nx) !== 1 || gcd(stride, row) !== 1) stride++;
  for (let b = 0, k = 0; b < total; b += stride, k++) {
    if (k % 20000 === 0) progress(10 + Math.round((b / total) * 45), 'Comparing the blocks with the samples');
    const p = held.get(cells ? cells[b] : 0);
    if (Number.isNaN(values[b]) || !p?.est || !within.get(p.code)![b]) continue;
    const iz = Math.floor(b / row), iy = Math.floor((b % row) / g.nx), ix = b % g.nx, near = p.est.nearest(g.ox + ix * g.dx, g.oy + iy * g.dy, g.oz + iz * g.dz);
    if (Number.isNaN(near)) continue;
    [ix, iy, iz].forEach((i, a) => { rows[a].blocks[i]++; rows[a].model[i] += values[b]; rows[a].near[i] += near; });
  }
  const cutOf = (p: Part, i: number) => (p.topCut === null ? req.values[i] : Math.min(req.values[i], p.topCut));
  for (const p of parts) for (const i of p.own) {
    const w = req.len?.[i] ?? 1;
    [req.xs[i], req.ys[i], req.zs[i]].forEach((v, a) => { const r = rows[a], q = Math.floor((v - r.from) / r.step); if (q >= 0 && q < r.metres.length) { r.metres[q] += w; r.sample[q] += w * cutOf(p, i); } });
  }
  const real: number[] = [], made: number[] = [], sample: number[] = [], part: number[] = [];
  let alone = 0;
  if (cross && req.hole) {
    const skip = new Uint8Array(req.hole.reduce((a, b) => Math.max(a, b), 0) + 1), todo = parts.flatMap((p, k) => p.own.map((i) => ({ p, k, i }))), every = Math.max(1, todo.length / 20000);
    for (let q = 0, c = 0; q < todo.length; q += every, c++) {
      if (c % 500 === 0) progress(55 + Math.round((q / todo.length) * 44), 'Predicting each hole from the others');
      const { p, k, i } = todo[Math.floor(q)], h = req.hole[i], x = req.xs[i], y = req.ys[i], z = req.zs[i];
      skip[h] = 1;
      const v = p.est!.at(x, y, z, skip);
      skip[h] = 0;
      if (Number.isNaN(v) || !p.est!.reached(x, y, z)) { alone++; continue; }
      real.push(cutOf(p, i)); made.push(v); sample.push(i); part.push(k);
    }
  }
  progress(100, 'Done');
  return { rows, real: Float32Array.from(real), made: Float32Array.from(made), sample: Int32Array.from(sample), part: Int32Array.from(part), alone, names: parts.map((p) => p.name) };
}

/** What a build found, to be used again as if the user had typed it. */
export const fitOf = (a: Aniso, v: Variogram | null): Fit => ({ aniso: a, nugget: v?.nugget ?? 0, sill: v?.sill ?? 0, range: v?.range ?? 0 });

