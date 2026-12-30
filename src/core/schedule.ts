// A simple mining schedule: a pit dug bench by bench from the top, stage after stage, within what can be moved in a month or a year.
import { benchesFor } from './mine';
import { digging, earns, type Cells, type Money } from './pitLimit';
import type { Benching } from './types';
import type { GridDef } from '../model/engine';

export interface Dig {
  grid: GridDef;
  cells: Cells;
  /** Height of the ground at every column. */
  top: Float64Array;
  /** Stage of each block, from 1; 0 = not dug. */
  stage: Uint8Array;
  stages: number;
  /** Ore, and what it earns: prices and costs, or a lowest grade of the first product. */
  money: Money | null;
  cutoff: number;
}
export interface Limits { /** Most tonnes of ore, and of everything, in one period; Infinity = no limit. */ ore: number; total: number; /** Other limits for single periods, by number from 0. */ own?: Record<number, { ore?: number; total?: number }> }
export interface Period { /** Tonnes sent to the plant and other tonnes. */ ore: number; waste: number; /** Grade × tonnes at the plant. */ metal: number[]; value: number; /** Highest and lowest bench worked, by number in `benches`. */ from: number; to: number }
export interface Parcel { stage: number; bench: number; period: number; tonnes: number; ore: number }
export interface Schedule { periods: Period[]; benches: { lo: number; hi: number }[]; parcels: Parcel[]; /** Period of each block, from 1; 0 = not dug. */ when: Uint16Array; /** The last stages did not fit in the most periods there can be. */ cut: boolean }

export interface Order { benches: { lo: number; hi: number }[]; /** Blocks in the order they are dug, per stage, with their bench. */ stages: { cells: Int32Array; bench: Int32Array }[]; ore: Uint8Array; value: Float32Array; /** All of it. */ total: number; oreTotal: number; loss: number; dilution: number }

export const MOST_PERIODS = 600;

/** The order of the work: benches from the top, and on each bench from one side to the other. `from`: azimuth of the side where a bench starts. */
export function orderOf(d: Dig, benching: Benching, from: number): Order {
  const g = d.grid, n2 = g.nx * g.ny, n = d.stage.length, t = d.cells.tonnes, a = ((from - (g.rot ?? 0)) * Math.PI) / 180, ux = -Math.sin(a), uy = -Math.cos(a), row = Math.min(g.dx, g.dy);
  let lo = Infinity, hi = -Infinity;
  const count = new Int32Array(d.stages + 1);
  for (let i = 0; i < n; i++) if (d.stage[i] && t[i] > 0) { count[d.stage[i]]++; const z = g.oz + Math.floor(i / n2) * g.dz; if (z < lo) lo = z; if (z > hi) hi = z; }
  // A block belongs to the bench its middle is in; benches lower than a block would stay empty.
  const benches = hi >= lo ? benchesFor(benching, lo - 1e-6, hi + 1e-6, 2000).map(({ lo, hi }) => ({ lo, hi })) : [], benchOf = Int32Array.from({ length: g.nz }, (_, k) => benches.findIndex((b) => g.oz + k * g.dz >= b.lo - 1e-9 && g.oz + k * g.dz < b.hi - 1e-9));
  const lists = Array.from(count, (c) => new Int32Array(c)), fill = new Int32Array(d.stages + 1);
  for (let i = 0; i < n; i++) if (d.stage[i] && t[i] > 0) lists[d.stage[i]][fill[d.stage[i]]++] = i;
  const key = new Float64Array(n2);
  for (let c = 0; c < n2; c++) key[c] = Math.round(((c % g.nx) * g.dx * ux + Math.floor(c / g.nx) * g.dy * uy) / row);
  const level = (i: number) => Math.floor(i / n2);
  const stages = lists.slice(1).map((cells) => {
    cells.sort((p, q) => benchOf[level(p)] - benchOf[level(q)] || key[p % n2] - key[q % n2] || (p % n2) - (q % n2) || q - p);
    return { cells, bench: Int32Array.from(cells, (i) => benchOf[level(i)]) };
  });
  const ore = new Uint8Array(n), value = new Float32Array(n), m = d.money, e = m && earns(m, 1);
  let total = 0, oreTotal = 0;
  const mill = m ? (1 - m.loss) * (1 + m.dilution) : 1;
  for (const s of stages) for (const i of s.cells) {
    const v = e ? e(t[i], (p) => d.cells.metal[p][i]) : (d.cells.metal[0]?.[i] ?? 0) - d.cutoff * t[i];
    ore[i] = e ? +(v > 0) : +(v >= 0 && (d.cells.metal[0]?.[i] ?? 0) > 0);
    if (m) value[i] = Math.max(0, v) - t[i] * digging(m, d.top[i % n2] - g.oz - level(i) * g.dz);
    total += t[i]; if (ore[i]) oreTotal += t[i] * mill;
  }
  return { benches, stages, ore, value, total, oreTotal, loss: m?.loss ?? 0, dilution: m?.dilution ?? 0 };
}

/** Running sums over the blocks of a stage in the order they are dug, so that a period is found without going through every block. */
interface Sums { t: Float64Array; ore: Float64Array; /** Last block of each bench, plus one, counted from the top. */ end: Int32Array; n: number }
const sumsOf = new WeakMap<Order, Sums[]>();
function sums(d: Dig, o: Order): Sums[] {
  const had = sumsOf.get(o);
  if (had) return had;
  const keep = (1 - o.loss) * (1 + o.dilution), out = o.stages.map(({ cells, bench }) => {
    const n = cells.length, t = new Float64Array(n + 1), ore = new Float64Array(n + 1), end = new Int32Array(o.benches.length);
    for (let i = 0; i < n; i++) { const w = d.cells.tonnes[cells[i]]; t[i + 1] = t[i] + w; ore[i + 1] = ore[i] + (o.ore[cells[i]] ? w * keep : 0); end[bench[i]] = i + 1; }
    for (let b = 1; b < end.length; b++) end[b] = Math.max(end[b], end[b - 1]);
    return { t, ore, end, n };
  });
  sumsOf.set(o, out);
  return out;
}
/** Blocks from `i` on that fit in `room`; half a block over is as good as half a block short. */
function fits(sum: Float64Array, i: number, to: number, room: number): number {
  if (room === Infinity) return to;
  const most = sum[i] + room + 1e-6;
  let lo = i, hi = to;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if ((sum[m - 1] + sum[m]) / 2 <= most) lo = m; else hi = m - 1; }
  return lo;
}
interface Cut { stage: number; from: number; to: number }

/** Periods as runs of blocks. The next stage starts when the ore of the one before lasts `lead` periods more. */
function plan(q: Sums[], limits: Limits, lead: number): Cut[][] {
  const at = q.map(() => 0), out: Cut[][] = [], limit = (v: number | undefined, or: number) => (v !== undefined && v >= 0 ? v : or), lastOwn = Math.max(-1, ...Object.keys(limits.own ?? {}).map(Number));
  while (at.some((a, s) => a < q[s].n) && out.length < MOST_PERIODS) {
    const own = limits.own?.[out.length], most = limit(own?.ore, limits.ore), all = limit(own?.total, limits.total), cuts: Cut[] = [];
    let ore = most, room = all;
    const dig = (s: number, to: number) => { if (to <= at[s]) return; ore -= q[s].ore[to] - q[s].ore[at[s]]; room -= q[s].t[to] - q[s].t[at[s]]; cuts.push({ stage: s, from: at[s], to }); at[s] = to; };
    for (let s = 0; s < q.length; s++) {
      if (at[s] >= q[s].n) continue;
      const a = q[s], far = (o: number, r: number) => Math.min(fits(a.ore, at[s], a.n, Math.max(0, o)), fits(a.t, at[s], a.n, Math.max(0, r)));
      const next = q.findIndex((v, k) => k > s && at[k] < v.n), left = most < Infinity && most > 0 ? (a.ore[a.n] - a.ore[at[s]]) / most : all > 0 ? (a.t[a.n] - a.t[at[s]]) / all : 0;
      if (next > 0 && left <= lead && room > 0) {
        // As much of the next stage as can be moved while the plant still gets its ore from both. It never goes below the bench this one is on.
        const b = q[next], bench = a.end.findIndex((e) => e > at[s]), stop = Math.max(at[next], b.end[bench]), room0 = room, ore0 = ore;
        const ok = (j: number) => { const t = b.t[j] - b.t[at[next]], o = b.ore[j] - b.ore[at[next]]; if (t > room0 || o > ore0) return false; const i = far(ore0 - o, room0 - t); return i >= a.n || (ore0 < Infinity ? fits(a.ore, at[s], a.n, Math.max(0, ore0 - o)) <= i || o + a.ore[i] - a.ore[at[s]] >= ore0 * 0.995 : false); };
        let lo = at[next], hi = stop;
        if (ok(lo)) while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ok(m)) lo = m; else hi = m - 1; }
        dig(next, lo);
      }
      dig(s, far(ore, room));
      if (at[s] < a.n) break;
    }
    // Limits smaller than half a block would never dig anything. Zero was asked for and means a stop.
    if (!cuts.length && all > 0) { const s = q.findIndex((v, k) => at[k] < v.n); if (most > 0 || q[s].ore[at[s] + 1] === q[s].ore[at[s]]) dig(s, at[s] + 1); }
    out.push(cuts);
    if (!cuts.length && lastOwn < out.length && (limits.ore === 0 || limits.total === 0)) break; // nothing will ever move
  }
  return out;
}
const oreIn = (q: Sums[], cuts: Cut[]) => cuts.reduce((v, c) => v + q[c.stage].ore[c.to] - q[c.stage].ore[c.from], 0);
/** The plan that starts later stages as late as it can without leaving the plant short. */
function bestPlan(q: Sums[], limits: Limits): Cut[][] {
  if (q.filter((v) => v.n).length < 2) return plan(q, limits, 0);
  const all = q.reduce((v, s) => v + s.ore[s.n], 0), tries = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 36, 60, 120, Infinity].map((lead) => {
    const p = plan(q, limits, lead), most = limits.ore === Infinity ? 0 : limits.ore;
    return { p, short: most ? p.slice(0, -1).reduce((v, c) => v + Math.max(0, most - oreIn(q, c)), 0) : p.length };
  }), least = Math.min(...tries.map((t) => t.short));
  return tries.find((t) => t.short <= least + (limits.ore === Infinity ? 0 : all * 0.01))!.p;
}

/**
 * Digs the first stage that has work and, when its ore will soon run out, the waste of the next one beside it, so that
 * the plant always has ore. A later stage never goes below the bench an earlier one is on.
 */
export function schedule(d: Dig, o: Order, limits: Limits): Schedule {
  const q = sums(d, o), cuts = bestPlan(q, limits), when = new Uint16Array(d.stage.length), parcels = new Map<number, Parcel>(), keep = (1 - o.loss) * (1 + o.dilution), t = d.cells.tonnes;
  const periods = cuts.map((list, k): Period => {
    const p: Period = { ore: 0, waste: 0, metal: d.cells.metal.map(() => 0), value: 0, from: Infinity, to: -1 };
    for (const c of list) for (let n = c.from; n < c.to; n++) {
      const i = o.stages[c.stage].cells[n], b = o.stages[c.stage].bench[n], w = t[i], feed = o.ore[i] ? w * keep : 0;
      when[i] = k + 1; p.ore += feed; p.waste += w - feed; p.value += o.value[i];
      if (feed) d.cells.metal.forEach((m, j) => { p.metal[j] += m[i] * (1 - o.loss); });
      p.from = Math.min(p.from, b); p.to = Math.max(p.to, b);
      const id = (k * o.benches.length + b) * o.stages.length + c.stage, had = parcels.get(id);
      if (had) { had.tonnes += w; had.ore += feed; } else parcels.set(id, { stage: c.stage + 1, bench: b, period: k, tonnes: w, ore: feed });
    }
    if (p.to < 0) p.from = -1;
    return p;
  });
  return { periods, benches: o.benches, parcels: [...parcels.values()], when, cut: cuts.reduce((v, l) => v + l.reduce((x, c) => x + c.to - c.from, 0), 0) < q.reduce((v, s) => v + s.n, 0) };
}

/** Tonnes of ore a year that suit a pit of this size, by Taylor's rule: life in years = 0.2 × tonnes ^ 0.25. */
export const usualOre = (tonnes: number): number => tidy(tonnes / Math.max(1, 0.2 * tonnes ** 0.25));
/** Two leading figures. */
export const tidy = (v: number): number => (v > 0 ? +v.toPrecision(2) : 0);

/** The least that must be moved in a period to feed the plant for most of the life: at most a tenth longer than the ore needs. */
export function enoughTotal(d: Dig, o: Order, ore: number): number {
  const q = sums(d, o), periods = Math.max(1, o.oreTotal / ore), mean = o.total / periods, most = Math.ceil(periods * 1.1) + 1;
  const ok = (total: number) => { const p = bestPlan(q, { ore, total }); return p.length <= most && p.reduce((v, c) => v + oreIn(q, c), 0) > o.oreTotal * 0.999; };
  let lo = Math.max(ore, mean), hi = Math.max(ore, mean * 5);
  if (ok(lo)) return roundUp(lo);
  if (!ok(hi)) return roundUp(hi);
  while (hi / lo > 1.03) { const m = Math.sqrt(lo * hi); if (ok(m)) hi = m; else lo = m; }
  return roundUp(hi);
}
const roundUp = (v: number) => { const p = 10 ** (Math.floor(Math.log10(Math.max(1, v))) - 1); return Math.ceil(v / p - 1e-9) * p; };

export type Unit = 'month' | 'quarter' | 'year';
export const PER_YEAR: Record<Unit, number> = { month: 12, quarter: 4, year: 1 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Name of a period; `start` is its first month as 2027-01. */
export function periodName(start: string, unit: Unit, k: number): string {
  const [y, m] = start.split('-').map(Number), n = y * 12 + (m - 1) + (k * 12) / PER_YEAR[unit], Y = Math.floor(n / 12), M = n % 12, end = n + 12 / PER_YEAR[unit] - 1;
  if (unit === 'month') return `${MONTHS[M]} ${Y}`;
  if (unit === 'quarter' && M % 3 === 0) return `Q${M / 3 + 1} ${Y}`;
  if (unit === 'year' && M === 0) return String(Y);
  return `${MONTHS[M]} ${Y} to ${MONTHS[end % 12]} ${Math.floor(end / 12)}`;
}
/** Today's worth of money that comes at the end of each period. `rate` is a share per year. */
export const presentValue = (values: number[], unit: Unit, rate: number): number => values.reduce((s, v, k) => s + v / (1 + rate) ** ((k + 1) / PER_YEAR[unit]), 0);
