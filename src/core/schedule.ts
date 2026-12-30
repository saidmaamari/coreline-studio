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

/**
 * Digs the first stage that has work. When the plant has enough ore for the period, what can still be moved goes to waste of
 * the next stages, so that their ore is ready in time. A later stage never goes below the bench an earlier one is on.
 */
export function schedule(d: Dig, o: Order, limits: Limits): Schedule {
  const t = d.cells.tonnes, keep = (1 - o.loss) * (1 + o.dilution), at = o.stages.map(() => 0), when = new Uint16Array(d.stage.length), periods: Period[] = [], parcels = new Map<number, Parcel>();
  const left = () => o.stages.some((s, i) => at[i] < s.cells.length), limit = (v: number | undefined, or: number) => (v !== undefined && v >= 0 ? v : or);
  while (left() && periods.length < MOST_PERIODS) {
    const k = periods.length, own = limits.own?.[k], most = limit(own?.ore, limits.ore), all = limit(own?.total, limits.total);
    const p: Period = { ore: 0, waste: 0, metal: d.cells.metal.map(() => 0), value: 0, from: Infinity, to: -1 };
    let dug = 0, full = false;
    const take = (s: number) => {
      const i = o.stages[s].cells[at[s]], b = o.stages[s].bench[at[s]++], w = t[i], feed = o.ore[i] ? w * keep : 0;
      when[i] = k + 1; dug += w; p.ore += feed; p.waste += w - feed; p.value += o.value[i];
      if (feed) d.cells.metal.forEach((m, q) => { p.metal[q] += m[i] * (1 - o.loss); });
      p.from = Math.min(p.from, b); p.to = Math.max(p.to, b);
      const id = (k * o.benches.length + b) * o.stages.length + s, had = parcels.get(id);
      if (had) { had.tonnes += w; had.ore += feed; } else parcels.set(id, { stage: s + 1, bench: b, period: k, tonnes: w, ore: feed });
    };
    for (let s = 0; s < o.stages.length && !full; s++) {
      const q = o.stages[s];
      while (at[s] < q.cells.length) {
        const i = q.cells[at[s]], w = t[i];
        if (dug + w / 2 > all) { full = true; break; } // half a block over is as good as half a block short
        if (o.ore[i] && p.ore + (w * keep) / 2 > most) { if (all === Infinity) full = true; break; }
        if (s && at.some((a, r) => r < s && a < o.stages[r].cells.length && o.stages[r].bench[a] < q.bench[at[s]])) break;
        take(s);
      }
    }
    // Limits smaller than half a block would never dig anything. Zero was asked for and means a stop.
    if (!dug && all > 0 && !(most === 0 && all === Infinity)) { const s = o.stages.findIndex((q, i) => at[i] < q.cells.length); if (most > 0 || !o.ore[o.stages[s].cells[at[s]]]) take(s); }
    if (p.to < 0) p.from = -1;
    periods.push(p);
    if (!dug && !(limits.own && Object.keys(limits.own).some((q) => +q >= k)) && (limits.ore === 0 || limits.total === 0)) break; // nothing will ever move
  }
  return { periods, benches: o.benches, parcels: [...parcels.values()], when, cut: left() };
}

/** Tonnes of ore a year that suit a pit of this size, by Taylor's rule: life in years = 0.2 × tonnes ^ 0.25. */
export const usualOre = (tonnes: number): number => tidy(tonnes / Math.max(1, 0.2 * tonnes ** 0.25));
/** Two leading figures. */
export const tidy = (v: number): number => (v > 0 ? +v.toPrecision(2) : 0);

/** The least that must be moved in a period to feed the plant for most of the life: at most a tenth longer than the ore needs. */
export function enoughTotal(d: Dig, o: Order, ore: number): number {
  const periods = Math.max(1, o.oreTotal / ore), mean = o.total / periods;
  for (const k of [1, 1.1, 1.2, 1.35, 1.5, 1.75, 2, 2.5, 3, 4]) { const total = Math.max(ore, mean * k), s = schedule(d, o, { ore, total }); if (!s.cut && s.periods.length <= Math.ceil(periods * 1.1) + 1) return roundUp(total); }
  return roundUp(mean * 5);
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
