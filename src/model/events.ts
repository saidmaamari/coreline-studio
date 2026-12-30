// A geological model built from an order of events.
//
// The user lists what happened, youngest first: layers laid down, erosion, intrusions, veins and faults. Each event gets
// one surface from the logging (and from lines the user drew), and the events are then played back from the oldest to the youngest:
//   layer      fills the ground above its base, without cutting anything older
//   erosion    fills the ground above its base, and takes away whatever was there
//   intrusion  replaces everything older inside its body
//   vein       replaces everything older between its two walls
//   fault      splits the ground: everything older is fitted with a step across it, or on each side by itself where there are enough contacts
// Bases, veins and faults are smooth surfaces over a fitted plane, exact at every logged contact. Holes that end before a base, or
// start below it, keep it from passing on the wrong side of them. Intrusions use the signed distances of implicit.ts.
import { eigen3, reachOf, solve, SpatialIndex, surfaceAt, surfaceNets, type GridDef, type MeshData, type ModelRequest, type ModelResult } from './engine';
import { buildImplicit } from './implicit';
import { sheetSolid } from './sheets';

export type EventKind = 'layer' | 'erosion' | 'intrusion' | 'vein' | 'fault' | 'base';
export interface GeoEvent {
  kind: EventKind;
  name: string;
  /** Number of its rock in `categories`; -1 for a fault. */
  unit: number;
  /** Lines drawn by the user, x, y, z after each other. */
  lines?: { xyz: ArrayLike<number>; closed: boolean }[];
  /** Fault: where holes met it. */
  points?: number[];
  /** Degrees below level, and the direction it goes down to. Not set = found from the points. */
  dip?: number;
  dipDir?: number;
}
export interface EventPlan {
  /** Youngest first; the last one is the oldest rock, which fills what is left. */
  list: GeoEvent[];
  /** Both ends of every sample, six numbers each. A sample of -1 says nothing. */
  ends: Float64Array;
}

type P = [number, number, number];
type Known = { p: P; mask: number };
/** `up`: the point is on the younger side; false: on the older side. */
type Bound = Known & { up: boolean };
type Frame = { o: P; U: P; V: P; W: P };
const dot = (a: P, b: P) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: P, b: P): P => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: P): P => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
const median = (a: number[]) => a.slice().sort((p, q) => p - q)[a.length >> 1] ?? 0;
const D2R = Math.PI / 180, MOST = 1200;
const local = (f: Frame, p: P): P => { const d: P = [p[0] - f.o[0], p[1] - f.o[1], p[2] - f.o[2]]; return [dot(d, f.U), dot(d, f.V), dot(d, f.W)]; };
/** Upwards normal of a plane with this dip. */
export const dipNormal = (dip: number, dir: number): P => [Math.sin(dip * D2R) * Math.sin(dir * D2R), Math.sin(dip * D2R) * Math.cos(dir * D2R), Math.cos(dip * D2R)];
const frameOf = (o: P, W: P): Frame => { const U = unit(cross(Math.abs(W[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1], W)); return { o, U, V: cross(W, U), W }; };

/** The plane through points, or null when they are on one line or not on a plane at all. `flat`: how much they may leave it. */
function planeOf(pts: P[], flat: number): P | null {
  if (pts.length < 3) return null;
  const o = [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / pts.length);
  const { values, vectors } = eigen3([0, 1, 2].map((i) => [0, 1, 2].map((j) => pts.reduce((s, p) => s + (p[i] - o[i]) * (p[j] - o[j]), 0) / pts.length)));
  return values[1] < values[0] * 0.003 || values[2] > values[1] * flat ? null : unit(vectors[2] as P);
}
const middle = (pts: P[]): P => [0, 1, 2].map((k) => pts.reduce((s, p) => s + p[k], 0) / Math.max(1, pts.length)) as P;

/** Points along drawn lines, close enough together to hold a surface to them. */
export function along(line: { xyz: ArrayLike<number>; closed: boolean }, step: number): P[] {
  const n = line.xyz.length / 3, v = Array.from({ length: n }, (_, i): P => [line.xyz[i * 3], line.xyz[i * 3 + 1], line.xyz[i * 3 + 2]]), out: P[] = [];
  if (n < 2) return v;
  if (line.closed) v.push(v[0]);
  const all = v.reduce((s, p, i) => s + (i ? Math.hypot(p[0] - v[i - 1][0], p[1] - v[i - 1][1], p[2] - v[i - 1][2]) : 0), 0), by = Math.max(step, all / 40);
  for (let i = 1; i < v.length; i++) {
    const a = v[i - 1], b = v[i], k = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) / by));
    for (let j = 0; j < k; j++) out.push([0, 1, 2].map((c) => a[c] + ((b[c] - a[c]) * j) / k) as P);
  }
  if (!line.closed) out.push(v[v.length - 1]);
  return out;
}

/** A smooth surface over a plane. `at` gives metres above it, on the side of W. */
interface Surface { frame: Frame; at(x: number, y: number, z: number, mask: number): number }
/** Values over the plane at (u, v); exact at the points, level far away from them, with one step for every fault that has points on both sides. */
function fit(uv: [number, number][], w: number[], masks: number[], faults: number[]): { at: (u: number, v: number) => number; step: (mask: number) => number; split: number[] } {
  const n = uv.length;
  if (!n) return { at: () => 0, step: () => 0, split: [] };
  // A step can only be told from points on both sides, and two faults that part the points the same way cannot be told apart.
  const split: number[] = [], seen = new Set<string>();
  for (const f of faults) { const key = masks.map((m) => (m >> f) & 1).join(''), other = key.replace(/./g, (c) => (c === '1' ? '0' : '1')); if (!key.includes('1') || !key.includes('0') || seen.has(key) || seen.has(other)) continue; seen.add(key); split.push(f); }
  const near = uv.map((p, i) => { let d = Infinity; uv.forEach((q, j) => { if (j !== i) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1])); }); return d; }).filter((d) => d < Infinity), soft = Math.max(1e-3, median(near) * 0.3);
  const build = (drift: number[]) => {
    const m = n + 1 + drift.length, A = new Float64Array(m * m), b = new Float64Array(m);
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) A[i * m + j] = -Math.sqrt((uv[i][0] - uv[j][0]) ** 2 + (uv[i][1] - uv[j][1]) ** 2 + soft * soft);
      A[i * m + i] += soft * 1e-6;
      A[i * m + n] = A[n * m + i] = 1;
      drift.forEach((f, k) => { A[i * m + n + 1 + k] = A[(n + 1 + k) * m + i] = (masks[i] >> f) & 1; });
      b[i] = w[i];
    }
    return solve(A, b, m) && b.every(Number.isFinite) ? b : null;
  };
  let used = split, k = build(split);
  if (!k && split.length) k = build(used = []);
  if (!k) { const mean = w.reduce((s, v) => s + v, 0) / n; return { at: () => mean, step: () => 0, split: [] }; }
  const c = k;
  return {
    at: (u, v) => { let s = c[n]; for (let i = 0; i < n; i++) { const p = uv[i][0] - u, q = uv[i][1] - v; s -= c[i] * Math.sqrt(p * p + q * q + soft * soft); } return s; },
    step: (mask) => used.reduce((s, f, i) => s + ((mask >> f) & 1) * c[n + 1 + i], 0), split: used,
  };
}

/** Keeps points apart, so the fit stays solvable, and no more of them than it can take. */
function thinned(l: Known[], frame: Frame, least: number): Known[] {
  const cells = new Set<string>(), keep = (step: number) => l.filter(({ p, mask }) => { const [u, v] = local(frame, p), key = `${Math.floor(u / step)},${Math.floor(v / step)},${mask}`; if (cells.has(key)) return false; cells.add(key); return true; });
  let step = least, out = keep(step);
  while (out.length > MOST) { cells.clear(); step *= 1.4; out = keep(step); }
  return out;
}

/** The part of a plane that covers the model, and points on it. */
class Cover {
  lo: [number, number]; nu: number; nv: number; step: number;
  constructor(readonly frame: Frame, g: GridDef, points: [number, number][]) {
    const c = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => local(frame, [g.ox + (k & 1 ? g.nx : -1) * g.dx, g.oy + (k & 2 ? g.ny : -1) * g.dy, g.oz + (k & 4 ? g.nz : -1) * g.dz]));
    const lo = [0, 1].map((k) => Math.min(...c.map((q) => q[k]))), hi = [0, 1].map((k) => Math.max(...c.map((q) => q[k])));
    const near = points.length > 1 ? median(points.map((p, i) => Math.min(...points.map((q, j) => (i === j ? Infinity : Math.hypot(p[0] - q[0], p[1] - q[1])))))) : Infinity;
    this.step = Math.max(Math.min(g.dx, g.dy, Math.max(near / 6, 1e-3)), Math.sqrt(((hi[0] - lo[0]) * (hi[1] - lo[1])) / 50000));
    this.lo = [lo[0], lo[1]]; this.nu = Math.ceil((hi[0] - lo[0]) / this.step) + 2; this.nv = Math.ceil((hi[1] - lo[1]) / this.step) + 2;
  }
  map(f: (u: number, v: number) => number): Float32Array {
    const out = new Float32Array(this.nu * this.nv);
    for (let j = 0; j < this.nv; j++) for (let i = 0; i < this.nu; i++) out[j * this.nu + i] = f(this.lo[0] + i * this.step, this.lo[1] + j * this.step);
    return out;
  }
  read(m: Float32Array, u: number, v: number): number { return this.mix(m, (u - this.lo[0]) / this.step, (v - this.lo[1]) / this.step); }
  mix(m: Float32Array, fu: number, fv: number): number {
    const x = Math.max(0, Math.min(this.nu - 1.001, fu)), y = Math.max(0, Math.min(this.nv - 1.001, fv)), i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j, k = j * this.nu + i;
    return (m[k] * (1 - a) + m[k + 1] * a) * (1 - b) + (m[k + this.nu] * (1 - a) + m[k + this.nu + 1] * a) * b;
  }
  place(fu: number, fv: number, w: number): P { const f = this.frame, u = this.lo[0] + fu * this.step, v = this.lo[1] + fv * this.step; return [0, 1, 2].map((k) => f.o[k] + u * f.U[k] + v * f.V[k] + w * f.W[k]) as P; }
}

/** A surface through `eq` that leaves every bound on its own side. Each side of the faults with enough points gets a fit of its own. */
function surfaceThrough(frame: Frame, eq: Known[], bounds: Bound[], faults: number[], g: GridDef): Surface & { cover: Cover; level: (mask: number) => { map: Float32Array; add: number }; tied: number[] } {
  const flat = (l: Known[]) => { const q = l.map((k) => local(frame, k.p)); return { uv: q.map((p): [number, number] => [p[0], p[1]]), w: q.map((p) => p[2]), masks: l.map((k) => k.mask) }; };
  const least = Math.max(1e-3, Math.min(g.dx, g.dy, g.dz) * 0.05), cover = new Cover(frame, g, flat(thinned(eq, frame, least)).uv);
  const run = (known: Known[], limits: Bound[], split: number[]) => {
    let pts = thinned(known, frame, least);
    const lim = limits.map((b) => ({ b, q: local(frame, b.p) })), added = new Set<number>();
    // Nothing touched it: put it just clear of the deepest rock above it, or the highest rock below.
    if (!pts.length && lim.length) { const ups = lim.filter((l) => l.b.up), from = ups.length ? ups : lim, best = from.reduce((a, l) => ((ups.length ? l.q[2] < a.q[2] : l.q[2] > a.q[2]) ? l : a)); pts = [best.b]; added.add(lim.indexOf(best)); }
    let f = fit(...tuple(flat(pts), split));
    for (let round = 0; round < (pts.length > 500 ? 3 : 7) && pts.length; round++) {
      // The worst broken bound of each patch of ground is held to the surface, then the fit is made again.
      const worst = new Map<string, { i: number; by: number }>(), patch = cover.step * 4;
      lim.forEach(({ b, q }, i) => {
        if (added.has(i)) return;
        const off = q[2] - f.at(q[0], q[1]) - f.step(b.mask), by = b.up ? -off : off;
        if (by < least * 0.5) return;
        const key = `${Math.floor(q[0] / patch)},${Math.floor(q[1] / patch)},${b.mask}`;
        if ((worst.get(key)?.by ?? 0) < by) worst.set(key, { i, by });
      });
      if (!worst.size) break;
      const next = [...worst.values()].sort((a, b) => b.by - a.by).slice(0, 200);
      for (const { i } of next) added.add(i);
      const more = next.map(({ i }) => lim[i].b).filter((b) => !pts.some((k) => { const [u, v] = local(frame, k.p), q = local(frame, b.p); return Math.hypot(u - q[0], v - q[1]) < least; }));
      if (!more.length) break;
      pts = [...pts, ...more];
      f = fit(...tuple(flat(pts), split));
    }
    return f;
  };
  const all = run(eq, bounds, faults), whole = cover.map(all.at), own = new Map<number, { map: Float32Array; add: number }>();
  if (faults.length) {
    const count = new Map<number, number>();
    for (const k of eq) count.set(k.mask, (count.get(k.mask) ?? 0) + 1);
    for (const [mask, n] of count) if (n >= 8 && planeOf(eq.filter((k) => k.mask === mask).map((k) => { const q = local(frame, k.p); return [q[0], q[1], 0] as P; }), 1)) own.set(mask, { map: cover.map(run(eq.filter((k) => k.mask === mask), bounds.filter((b) => b.mask === mask), []).at), add: 0 });
  }
  const level = (mask: number) => own.get(mask) ?? { map: whole, add: all.step(mask) }, by = new Map<number, { map: Float32Array; add: number }>();
  return {
    frame, cover, level, tied: faults.filter((f) => !all.split.includes(f)),
    at(x, y, z, mask) { let l = by.get(mask); if (!l) by.set(mask, (l = level(mask))); const [u, v, w] = local(frame, [x, y, z]); return w - cover.read(l.map, u, v) - l.add; },
  };
}
const tuple = (q: { uv: [number, number][]; w: number[]; masks: number[] }, faults: number[]): [[number, number][], number[], number[], number[]] => [q.uv, q.w, q.masks, faults];

/** A fault from where holes met it and from drawn lines. One line on a section goes on level, straight through the section; one line on the map stands upright. */
export function faultFrame(e: GeoEvent, pts: P[]): Frame | null {
  if (!pts.length) return null;
  const o = middle(pts);
  if (e.dip !== undefined && e.dipDir !== undefined) return frameOf(o, dipNormal(e.dip, e.dipDir));
  const lone = (e.lines?.length ?? 0) === 1 && !(e.points?.length);
  const n = lone ? null : planeOf(pts, 0.5);
  if (n) return frameOf(o, n[2] < 0 ? [-n[0], -n[1], -n[2]] : n);
  let a = pts[0], b = pts[0], far = 0;
  for (const p of pts) for (const q of [pts[0], a]) { const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d > far) { far = d; a = q; b = p; } }
  if (!far) return null;
  const d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), flat = Math.hypot(d[0], d[1]);
  if (flat < 0.02) return null; // straight down: any direction would do
  const strike: P = [-d[1] / flat, d[0] / flat, 0];
  if (Math.abs(d[2]) > 0.17) { const w = unit(cross(d, strike)); return frameOf(o, w[2] < 0 ? [-w[0], -w[1], -w[2]] : w); }
  const dip = e.dip ?? 90, toward = e.dipDir ?? 0, side = strike[0] * Math.sin(toward * D2R) + strike[1] * Math.cos(toward * D2R) < 0 ? -1 : 1;
  return frameOf(o, unit([strike[0] * side * Math.sin(dip * D2R), strike[1] * side * Math.sin(dip * D2R), Math.cos(dip * D2R)]));
}

const isBase = (k: EventKind) => k === 'layer' || k === 'erosion';
const FAR = 1e6;

export function estimateEvents(req: ModelRequest, progress: (pct: number, msg: string) => void): ModelResult {
  const t0 = performance.now(), g = req.grid, plan = req.events!, list = plan.list, n = req.values.length, codes = req.values, hole = req.hole!, len = req.len ?? new Float32Array(n).fill(1), notes: string[] = [];
  const top = (i: number): P => [plan.ends[i * 6], plan.ends[i * 6 + 1], plan.ends[i * 6 + 2]], end = (i: number): P => [plan.ends[i * 6 + 3], plan.ends[i * 6 + 4], plan.ends[i * 6 + 5]];
  const eventOf = new Map(list.map((e, i) => [e.unit, i])), base = list.length - 1, size = Math.min(g.dx, g.dy, g.dz);
  const at = Int32Array.from(codes, (c) => (c < 0 ? -1 : eventOf.get(c) ?? -1)); // event of each sample
  const holes: [number, number][] = [];
  for (let i = 0; i < n; ) { let e = i; while (e + 1 < n && hole[e + 1] === hole[i]) e++; holes.push([i, e]); i = e + 1; }

  // Faults first: everything older is seen from its own side of them.
  progress(3, 'Fitting the faults');
  const faults: { event: number; s: Surface }[] = [];
  list.forEach((e, i) => {
    if (e.kind !== 'fault') return;
    const drawn = (e.lines ?? []).flatMap((l) => along(l, size)), pts: P[] = [...drawn];
    for (let k = 0; k + 2 < (e.points?.length ?? 0); k += 3) pts.push([e.points![k], e.points![k + 1], e.points![k + 2]]);
    const frame = faultFrame(e, pts);
    if (!frame) { notes.push(`${e.name} was left out: ${pts.length ? 'its points do not show which way it runs. Give its dip and direction, or draw it on a second section' : 'nothing shows where it is. Draw it on a section, or choose the code it was logged with'}.`); return; }
    faults.push({ event: i, s: surfaceThrough(frame, pts.map((p) => ({ p, mask: 0 })), [], [], g) });
  });
  /** One bit per fault younger than event i, set on the upper side. */
  const younger = list.map((_, i) => faults.flatMap((f, k) => (f.event < i ? [k] : [])));
  const sideOf = (p: P): number => faults.reduce((m, f, k) => (f.s.at(p[0], p[1], p[2], 0) > 0 ? m | (1 << k) : m), 0);
  const only = list.map((_, i) => younger[i].reduce((m, k) => m | (1 << k), 0));

  const s: ((x: number, y: number, z: number, mask: number) => number)[] = list.map(() => () => -FAR);
  type Sheet = { cover: Cover; level: (mask: number) => { map: Float32Array; add: number }; thick?: Float32Array; frame: Frame };
  const sheets: (Sheet | null)[] = list.map(() => null);
  const guide: P[] = [];
  const say = (e: GeoEvent, tied: number[]) => { if (tied.length) notes.push(`${e.name}: the logging does not show how far ${tied.map((k) => list[faults[k].event].name).join(' and ')} moved it, so it runs straight across.`); };

  list.forEach((e, i) => {
    if (e.kind === 'base' || e.kind === 'fault') return;
    progress(6 + Math.floor((i / list.length) * 34), `Fitting ${e.name}`);
    const m = only[i], known = (p: P): Known => ({ p, mask: sideOf(p) & m }), drawn = (e.lines ?? []).flatMap((l) => along(l, size));
    if (e.kind !== 'intrusion') guide.push(...drawn);
    const given: P | null = e.dip !== undefined ? dipNormal(e.dip, e.dipDir ?? 0) : null;
    if (isBase(e.kind)) {
      // Younger side: this rock and every layer after it. Bodies that came later say nothing about this base.
      const side = (k: number) => (at[k] < 0 ? 0 : at[k] > i ? -1 : at[k] === i || isBase(list[at[k]].kind) ? 1 : 0);
      // A hole that passes a fault is read as two holes: rocks that touch across a fault do not show a base.
      const mids = Array.from({ length: n }, (_, k) => mid(top(k), end(k))), sides = mids.map((p) => (m ? sideOf(p) & m : 0)), stretches: number[][] = [];
      for (const [a, b] of holes) { let q: number[] = []; for (let k = a; k <= b; k++) { if (!side(k)) continue; if (q.length && sides[k] !== sides[q[0]]) { stretches.push(q); q = []; } q.push(k); } if (q.length) stretches.push(q); }
      let W: P = given ?? [0, 0, 1], eq: Known[] = [], bounds: Bound[] = [];
      for (let pass = 0; pass < (given ? 1 : 2); pass++) {
        eq = drawn.map(known); bounds = [];
        const vote: P = [0, 0, 0];
        for (const q of stretches) {
          const mask = sides[q[0]], on = (p: P): Known => ({ p, mask }), hold = (k: number) => { for (const p of [top(k), mids[k], end(k)]) if (!m || (sideOf(p) & m) === mask) bounds.push({ ...on(p), up: side(k) > 0 }); };
          const p0 = top(q[0]), p1 = end(q[q.length - 1]), run = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]) || 1, across = ((p1[0] - p0[0]) * W[0] + (p1[1] - p0[1]) * W[1] + (p1[2] - p0[2]) * W[2]) / run;
          const first = across < 0 ? 1 : -1, cuts: number[] = []; // first: the side a hole going this way meets first
          if (Math.abs(across) < 0.2) { for (let k = 1; k < q.length; k++) if (side(q[k]) !== side(q[k - 1])) cuts.push(k); if (!cuts.length) q.forEach(hold); }
          else { // the one place that puts most of the hole on the right side: thin repeats of a rock do not make a second base
            let wrong = q.reduce((t, k) => t + (side(k) === first ? len[k] : 0), 0), best = wrong, cut = 0;
            for (let k = 1; k <= q.length; k++) { wrong += side(q[k - 1]) === first ? -len[q[k - 1]] : len[q[k - 1]]; if (wrong < best - 1e-6) { best = wrong; cut = k; } }
            if (cut > 0 && cut < q.length) cuts.push(cut);
            else for (const k of q) if ((side(k) === first) === (cut > 0)) hold(k);
          }
          for (const c of cuts) {
            const u = q[c - 1], v = q[c], A = end(u), B = top(v), gap = Math.hypot(A[0] - B[0], A[1] - B[1], A[2] - B[2]), upper = side(u) > 0 ? u : v;
            const du = mids[u], dv = mids[v], sign = side(u) > 0 ? 1 : -1;
            for (let k = 0; k < 3; k++) vote[k] += ((du[k] - dv[k]) * sign) / (Math.hypot(du[0] - dv[0], du[1] - dv[1], du[2] - dv[2]) || 1);
            // Missing between its neighbours: never laid down here, unless something later took it away.
            const eroded = at[upper] !== i && list.slice(at[upper], i).some((q2) => q2.kind === 'erosion');
            if (eroded) { bounds.push({ ...on(side(u) > 0 ? B : A), up: false }); continue; }
            if (gap < 0.05) eq.push(on(mid(A, B)));
            else bounds.push({ ...on(A), up: side(u) > 0 }, { ...on(B), up: side(v) > 0 });
          }
        }
        if (!given) { const f = planeOf(eq.map((k) => k.p), 0.12); if (f) { const h = Math.hypot(...vote) > 1e-6 ? dot(f, vote) : f[2]; W = h < 0 ? [-f[0], -f[1], -f[2]] : f; } }
      }
      if (!eq.length && !bounds.length) { notes.push(`${e.name} was left out: it is not logged in these holes, and nothing is drawn for it.`); return; }
      const r = surfaceThrough(frameOf(middle((eq.length ? eq : bounds).map((k) => k.p)), W), eq, bounds, younger[i], g);
      say(e, eq.length > 1 ? r.tied : []);
      sheets[i] = r; s[i] = r.at;
    } else if (e.kind === 'vein') {
      type Run = { a: P; b: P; h: number; open: boolean };
      const runs: Run[] = [];
      holes.forEach(([a, b], h) => { for (let k = a; k <= b; k++) { if (at[k] !== i) continue; let q = k; while (q < b && at[q + 1] === i) q++; runs.push({ a: top(k), b: end(q), h, open: k === a || q === b }); k = q; } });
      const long = (r: Run) => Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1], r.a[2] - r.b[2]);
      const pick = (score: (r: Run) => number) => { const by = new Map<number, Run>(); for (const r of runs) { const o = by.get(r.h); if (!o || score(r) > score(o)) by.set(r.h, r); } return [...by.values()]; };
      let used = pick(long);
      const planeFor = (l: Run[]) => given ?? planeOf([...l.map((r) => mid(r.a, r.b)), ...drawn], 0.3);
      let W = planeFor(used);
      if (W && runs.length > used.length) { const o = middle(used.map((r) => mid(r.a, r.b))), w0 = W, off = median(used.map((r) => dot(mid(r.a, r.b), w0))); used = pick((r) => -Math.abs(dot(mid(r.a, r.b), w0) - off)); W = planeFor(used) ?? W; void o; notes.push(`${e.name} was met more than once in some holes. The vein follows the crossings that line up best.`); }
      if (!used.length && !drawn.length) { notes.push(`${e.name} was left out: it is not logged in these holes, and nothing is drawn for it.`); return; }
      if (!W) { const flat = faultFrame({ ...e, points: used.length ? [0] : undefined }, [...used.map((r) => mid(r.a, r.b)), ...drawn]); W = flat?.W ?? [0, 0, 1]; if (used.length < 3) notes.push(`${e.name} is only met in ${used.length} ${used.length === 1 ? 'hole' : 'holes'}, so which way it runs is a guess. Give its dip and direction, or draw it.`); }
      const w = W, frame = frameOf(middle([...used.map((r) => mid(r.a, r.b)), ...drawn]), w), whole = used.filter((r) => !r.open), sized = whole.length ? whole : used;
      const r = surfaceThrough(frame, [...used.map((q) => known(mid(q.a, q.b))), ...drawn.map(known)], [], younger[i], g);
      say(e, used.length > 1 ? r.tied : []);
      // Thickness: from the crossings, and thinning to nothing about halfway to a hole that passes without meeting it.
      const T: { uv: [number, number]; t: number }[] = sized.map((q) => { const m2 = local(frame, mid(q.a, q.b)); return { uv: [m2[0], m2[1]], t: Math.abs(local(frame, q.a)[2] - local(frame, q.b)[2]) }; }), usual = median(T.map((q) => q.t)) || size, met = new Set(runs.map((q) => q.h));
      holes.forEach(([a, b], h) => {
        if (met.has(h)) return;
        for (let k = a; k <= b; k++) {
          const p = top(k), q = end(k), da = r.at(...p, sideOf(p) & m), db = r.at(...q, sideOf(q) & m);
          if (da > 0 === db > 0 || at[k] < i) continue; // ground that is younger than the vein says nothing
          const f = da / (da - db), c = local(frame, [0, 1, 2].map((d) => p[d] + (q[d] - p[d]) * f) as P); T.push({ uv: [c[0], c[1]], t: -usual }); return;
        }
      });
      const keep = new Set<string>(), flat = T.filter((q) => { const k = `${Math.round(q.uv[0] / size)},${Math.round(q.uv[1] / size)}`; return !keep.has(k) && !!keep.add(k); }).slice(0, MOST), ft = fit(flat.map((q) => q.uv), flat.map((q) => q.t), flat.map(() => 0), []);
      const thick = r.cover.map((u, v) => Math.min(ft.at(u, v), Math.max(...[usual * 3, ...sized.length ? T.map((q) => q.t) : []].slice(0, 200))));
      sheets[i] = { ...r, thick };
      s[i] = (x, y, z, mask) => { const [u, v] = local(frame, [x, y, z]); return r.cover.read(thick, u, v) / 2 - Math.abs(r.at(x, y, z, mask)); };
    } else {
      const keep = Array.from({ length: n }, (_, k) => k).filter((k) => at[k] >= i), pts: P[] = [], cat: number[] = [], hs: number[] = [], ls: number[] = [], ms: number[] = [];
      for (const k of keep) { const p: P = [req.xs[k], req.ys[k], req.zs[k]]; pts.push(p); cat.push(at[k] === i ? 1 : 0); hs.push(hole[k]); ls.push(len[k]); ms.push(sideOf(p) & m); }
      let h = 1 + Math.max(0, ...hs), open = 0;
      for (const l of e.lines ?? []) { // a drawn outline: one short made-up hole across it every few metres, from inside to outside
        if (!l.closed) { open++; continue; }
        const v = along(l, size); let N: P = [0, 0, 0];
        v.forEach((p, k) => { const q = v[(k + 1) % v.length]; const c = cross([p[0] - v[0][0], p[1] - v[0][1], p[2] - v[0][2]], [q[0] - v[0][0], q[1] - v[0][1], q[2] - v[0][2]]); N = [N[0] + c[0], N[1] + c[1], N[2] + c[2]]; });
        N = unit(N);
        guide.push(...v);
        v.forEach((p, k) => {
          const a = v[(k + v.length - 1) % v.length], q = v[(k + 1) % v.length], out = unit(cross([q[0] - a[0], q[1] - a[1], q[2] - a[2]], N)), d = size;
          for (const [f, c] of [[-1, 1], [1, 0]]) { const w = [p[0] + out[0] * d * f, p[1] + out[1] * d * f, p[2] + out[2] * d * f] as P; pts.push(w); cat.push(c); hs.push(h); ls.push(d * 2); ms.push(sideOf(p) & m); }
          h++;
        });
      }
      if (open) notes.push(`${e.name}: only closed outlines can guide an intrusion, so ${open === 1 ? 'one open line was' : `${open} open lines were`} not used.`);
      if (!cat.includes(1)) { notes.push(`${e.name} was left out: it is not logged in these holes, and no outline is drawn for it.`); return; }
      const solveFor = (use: number[]) => buildImplicit(Float64Array.from(use.flatMap((k) => pts[k])), Float32Array.from(use, (k) => cat[k]), Int32Array.from(use, (k) => hs[k]), Float32Array.from(use, (k) => ls[k]), 2, Math.max(req.maxDist * (req.implicitReach ?? 3.75), g.dx * 3), req.contactSmoothing ?? 0.03, () => {});
      const every = pts.map((_, k) => k), st = g.nx * g.ny * g.nz > 40000 ? 2 : 1, cx = Math.floor((g.nx - 1) / st) + 3, cy = Math.floor((g.ny - 1) / st) + 3, cz = Math.floor((g.nz - 1) / st) + 3, two = new Float64Array(2);
      // The body is smooth, so it is worked out at every second block and read in between.
      const lattice = (use: number[]) => { const f = solveFor(use), L = new Float32Array(cx * cy * cz); for (let c = 0; c < cz; c++) for (let b = 0; b < cy; b++) for (let a = 0; a < cx; a++) { f.evalAt(g.ox + (a - 1) * st * g.dx, g.oy + (b - 1) * st * g.dy, g.oz + (c - 1) * st * g.dz, two); L[(c * cy + b) * cx + a] = (two[1] - two[0]) / 2; } return L; };
      let shared: Float32Array | null = null;
      const by = new Map<number, Float32Array>();
      s[i] = (x, y, z, mask) => {
        let L = by.get(mask);
        if (!L) { const use = every.filter((k) => ms[k] === mask); L = younger[i].length && new Set(use.map((k) => hs[k])).size >= 3 ? lattice(use) : (shared ??= lattice(every)); by.set(mask, L); }
        const c = (v: number, m2: number) => Math.max(0, Math.min(m2 - 1.001, v)), fx = c((x - g.ox) / g.dx / st + 1, cx), fy = c((y - g.oy) / g.dy / st + 1, cy), fz = c((z - g.oz) / g.dz / st + 1, cz), a = Math.floor(fx), b = Math.floor(fy), d = Math.floor(fz), tx = fx - a, ty = fy - b, tz = fz - d;
        const o = (d * cy + b) * cx + a, row = (k: number) => L![k] * (1 - tx) + L![k + 1] * tx, face = (k: number) => row(k) * (1 - ty) + row(k + cx) * ty;
        return face(o) * (1 - tz) + face(o + cx * cy) * tz;
      };
    }
  });

  /** Event whose rock is at a place, playing the events back from the oldest. */
  const rockAt = (x: number, y: number, z: number, mask: number): number => {
    let now = base, open = true;
    for (let i = base - 1; i >= 0; i--) {
      const k = list[i].kind;
      if (k === 'fault') continue;
      const v = s[i](x, y, z, mask & only[i]);
      if (v === -FAR) continue;
      if (k === 'layer') { if (v > 0) { if (open) now = i; } else open = false; } else if (k === 'erosion') { if (v > 0) now = i; open = v > 0; } else if (v > 0) now = i;
    }
    return now;
  };
  /** Metres inside the rock of event `k`, negative outside. */
  const inside = (k: number, x: number, y: number, z: number, mask: number): number => {
    let F = k === base ? FAR : -FAR, open = FAR;
    for (let i = base - 1; i >= 0; i--) {
      const q = list[i].kind;
      if (q === 'fault' || (i > k && !isBase(q))) continue;
      let v = s[i](x, y, z, mask & only[i]);
      if (v === -FAR) continue;
      if (q === 'layer') { const o = open; open = Math.min(open, v); v = Math.min(v, o); } else if (q === 'erosion') open = v;
      if (i === k) F = v; else if (i < k) F = Math.min(F, -v);
    }
    return F;
  };

  const total = g.nx * g.ny * g.nz, out = new Float32Array(total), side = faults.length ? new Uint8Array(total) : null;
  const G = guide.length, far = G ? { ...req, xs: Float64Array.from([...req.xs, ...guide.map((p) => p[0])]), ys: Float64Array.from([...req.ys, ...guide.map((p) => p[1])]), zs: Float64Array.from([...req.zs, ...guide.map((p) => p[2])]), values: new Float32Array(n + G) } : req;
  const within = reachOf(far, g);
  for (let iz = 0; iz < g.nz; iz++) {
    progress(42 + Math.floor((iz / g.nz) * 38), 'Playing the events back');
    const z = g.oz + iz * g.dz;
    for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) {
      const b = (iz * g.ny + iy) * g.nx + ix, x = g.ox + ix * g.dx, y = g.oy + iy * g.dy;
      if (!within[b] || z > surfaceAt(req, ix, iy)) { out[b] = -1; continue; }
      const mask = sideOf([x, y, z]);
      if (side) side[b] = mask;
      out[b] = rockAt(x, y, z, mask);
    }
  }

  const cell = (v: number, o: number, d: number, m: number) => Math.max(0, Math.min(m - 1, Math.round((v - o) / d)));
  const box = (x: number, y: number, z: number) => {
    const a = cell(x, g.ox, g.dx, g.nx), b = cell(y, g.oy, g.dy, g.ny), c = cell(z, g.oz, g.dz, g.nz), ground = surfaceAt(req, a, b);
    if (z <= ground && !within[(c * g.ny + b) * g.nx + a]) return -size;
    return Math.min(x - g.ox + g.dx / 2, g.ox + (g.nx - 0.5) * g.dx - x, y - g.oy + g.dy / 2, g.oy + (g.ny - 0.5) * g.dy - y, z - g.oz + g.dz / 2, g.oz + (g.nz - 0.5) * g.dz - z, ground - z);
  };
  const edge = (x: number, y: number, z: number, mask: number, of: number[]) => of.reduce((m, k) => { const d = faults[k].s.at(x, y, z, 0); return Math.min(m, (mask >> k) & 1 ? d : -d); }, FAR);
  const counts = new Float64Array(list.length);
  let valid = 0;
  for (const v of out) if (v >= 0) { valid++; counts[v]++; }

  // Solids. Ground that touches nothing else needs no exact distance: only the cells that the surface passes through count.
  const { nx, ny, nz } = g, field = new Float32Array(total), rim = new Uint8Array(total);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const b = (k * ny + j) * nx + i, v = out[b], m = side?.[b] ?? 0;
    for (let c = k - 1; c <= k + 1 && !rim[b]; c++) for (let q = j - 1; q <= j + 1 && !rim[b]; q++) for (let p = i - 1; p <= i + 1; p++) if (p >= 0 && q >= 0 && c >= 0 && p < nx && q < ny && c < nz) { const o = (c * ny + q) * nx + p; if (out[o] !== v || (side && side[o] !== m)) { rim[b] = 1; break; } }
  }
  const thinOnes: string[] = [], meshes = new Map<number, MeshData>();
  const join = (l: { positions: Float32Array; indices: Uint32Array }[]) => {
    const positions = new Float32Array(l.reduce((t, m) => t + m.positions.length, 0)), indices = new Uint32Array(l.reduce((t, m) => t + m.indices.length, 0)); let p = 0, q = 0;
    for (const m of l) { positions.set(m.positions, p); m.indices.forEach((v, i) => { indices[q + i] = v + p / 3; }); p += m.positions.length; q += m.indices.length; }
    return { positions, indices };
  };
  list.forEach((e, i) => {
    if (e.kind === 'fault') return;
    progress(82 + Math.floor((i / list.length) * 16), `Building ${e.name} solid`);
    const parts = new Set<number>([0]);
    if (side && only[i]) { parts.clear(); for (let b = 0; b < total; b++) if (out[b] >= 0) parts.add(side[b] & only[i]); }
    const sheet = sheets[i], across = sheet ? Math.abs(sheet.frame.W[0]) * g.dx + Math.abs(sheet.frame.W[1]) * g.dy + Math.abs(sheet.frame.W[2]) * g.dz : 0;
    // The base above this one, and later erosion: what ends a layer upwards.
    const over = isBase(e.kind) ? list.flatMap((q, k) => (k < i && s[k](0, 0, 0, 0) !== -FAR && (q.kind === 'erosion' || (q.kind === 'layer' && !list.slice(k + 1, i).some((r, d) => isBase(r.kind) && sheets[k + 1 + d]))) ? [k] : [])) : [];
    const under: number[] = [];
    if (e.kind === 'layer') for (let k = i + 1; k < base; k++) if (isBase(list[k].kind) && sheets[k]) { under.push(k); if (list[k].kind === 'erosion') break; }
    const maps = new Map<number, { M: Float32Array; H: Float32Array }>();
    if (sheet && (e.kind === 'vein' || over.length)) for (const mask of parts) {
      const c = sheet.cover, l = sheet.level(mask), M = new Float32Array(c.nu * c.nv), H = new Float32Array(c.nu * c.nv);
      for (let q = 0; q < M.length; q++) {
        const u = q % c.nu, v = Math.floor(q / c.nu), w = l.map[q] + l.add;
        if (sheet.thick) { M[q] = w; H[q] = sheet.thick[q]; continue; }
        // How far along this line another base is.
        const to = (k: number) => { const cos = Math.max(0.2, Math.abs(dot(sheets[k]!.frame.W, sheet.frame.W))); let d = 0; for (let r = 0; r < 8; r++) { const p = c.place(u, v, w + d), gap = s[k](p[0], p[1], p[2], mask & only[k]); d -= gap / cos; if (Math.abs(gap) < 1e-3) break; } return Math.max(-1e4, Math.min(1e4, d)); };
        const hi = Math.min(...over.map(to)), lo = Math.max(0, ...under.map(to));
        M[q] = w + (hi + lo) / 2; H[q] = hi - lo;
      }
      maps.set(mask, { M, H });
    }
    const real = [...maps.entries()].flatMap(([mask, { H }]) => { const c = sheet!.cover, l = sheet!.level(mask); return Array.from({ length: Math.ceil(H.length / 7) }, (_, q) => q * 7).filter((q) => { if (H[q] <= 0) return false; const p = c.place(q % c.nu, Math.floor(q / c.nu), l.map[q] + l.add); return box(...p) > 0; }).map((q) => H[q]); }), usual = median(real);
    const thin = e.kind === 'vein' ? maps.size > 0 : real.length > 0 && usual < across * 3;
    if (thin && real.length) {
      if (usual < across) thinOnes.push(`${e.name} (about ${usual.toFixed(1)} m)`);
      const c = sheet!.cover, later = list.flatMap((q, k) => (k < i && q.kind !== 'fault' && (e.kind === 'vein' || !isBase(q.kind)) ? [k] : []));
      const m = join([...maps].map(([mask, { M, H }]) => sheetSolid({ nu: c.nu, nv: c.nv, M, H, read: (a, b) => [c.mix(M, a, b), c.mix(H, a, b)], from: (a, b, w) => c.place(a, b, w) }, (x, y, z) => {
        let r = Math.min(box(x, y, z), edge(x, y, z, mask, younger[i]));
        for (const k of later) r = Math.min(r, -s[k](x, y, z, mask & only[k]));
        return r;
      })));
      meshes.set(i, { label: req.categories[e.unit], thin: true, ...m });
      return;
    }
    if (!counts[i]) { meshes.set(i, { label: req.categories[e.unit], positions: new Float32Array(0), indices: new Uint32Array(0) }); return; }
    meshes.set(i, { label: req.categories[e.unit], ...join([...parts].map((mask) => {
      for (let b = 0; b < total; b++) {
        if (out[b] < 0) { field[b] = -Infinity; continue; }
        const own = !side || (side[b] & only[i]) === mask;
        if (!rim[b]) { field[b] = own && out[b] === i ? size : -size; continue; }
        const x = g.ox + (b % nx) * g.dx, y = g.oy + (Math.floor(b / nx) % ny) * g.dy, z = g.oz + Math.floor(b / (nx * ny)) * g.dz;
        // This side's own shape, cut off at the fault.
        field[b] = Math.min(inside(i, x, y, z, side ? (side[b] & ~only[i]) | mask : 0), edge(x, y, z, mask, younger[i]));
      }
      return surfaceNets(field, g, side ? 0 : req.smooth);
    })) });
  });

  // How much of the logging the finished model agrees with.
  const right = new Float64Array(list.length), all = new Float64Array(list.length);
  for (let k = 0; k < n; k++) if (at[k] >= 0) { const p: P = [req.xs[k], req.ys[k], req.zs[k]]; all[at[k]] += len[k]; if (rockAt(...p, sideOf(p)) === at[k]) right[at[k]] += len[k]; }
  const sum = (a: Float64Array) => a.reduce((x, y) => x + y, 0), share = sum(all) ? (sum(right) / sum(all)) * 100 : 0;
  const poor = list.map((e, i) => ({ e, i, f: all[i] ? right[i] / all[i] : 1 })).filter((q) => q.f < 0.8).sort((a, b) => a.f - b.f).slice(0, 3);
  notes.unshift(`${share > 99.5 && share < 100 ? '99+' : Math.round(share)}% of the logged metres are the rock this model shows there.${poor.length ? ` Weakest: ${poor.map((q) => `${q.e.name} (${Math.round(q.f * 100)}%)`).join(', ')}. Check their place in the order, or their kind.` : ''}`);
  if (thinOnes.length) notes.push(`Thinner than the blocks: ${thinOnes.join(', ')}. The solids are right, but volumes and tonnes counted from the blocks are rough. Use smaller blocks for those.`);

  const unitOf = list.map((e) => e.unit), proportions = req.categories.map(() => 0);
  for (let b = 0; b < total; b++) if (out[b] >= 0) out[b] = unitOf[out[b]];
  list.forEach((e, i) => { if (e.unit >= 0 && valid) proportions[e.unit] = counts[i] / valid; });
  const none = (c: number): MeshData => ({ label: req.categories[c], positions: new Float32Array(0), indices: new Uint32Array(0) });
  progress(100, 'Done');
  return { kind: 'geology', grid: g, values: out, meshes: req.categories.map((_, c) => meshes.get(list.findIndex((e) => e.unit === c)) ?? none(c)), variogram: null, elapsedMs: performance.now() - t0, categories: req.categories, proportions, notes };
}
