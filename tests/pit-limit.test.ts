import { describe, expect, it } from 'vitest';
import { maxClosure, whole } from '../src/core/maxClosure';
import { bestPits, cellsOf, columnsAt, cutoffOf, floorOf, levelLines, ontoModel, pitFaces, topOfBlocks, wallSteps, workGrid, type Money, type PitRequest, type Walls } from '../src/core/pitLimit';
import { enoughTotal, orderOf, periodName, presentValue, schedule, usualOre, type Dig } from '../src/core/schedule';
import { stagePits } from '../src/ui/schedulePanel';
import { sanitiseProject } from '../src/store/sanitise';
import type { GridDef } from '../src/model/engine';

const rnd = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const rulesOf = (need: number[][]) => ({ most: 64, before: (v: number, out: Int32Array) => { need[v].forEach((q, i) => { out[i] = q; }); return need[v].length; } });
const sum = (v: Float64Array, d: Uint8Array) => v.reduce((s, q, i) => s + (d[i] ? q : 0), 0);

describe('most valuable set of blocks', () => {
  it('matches trying every set, on random rules', () => {
    const r = rnd(7);
    for (let t = 0; t < 400; t++) {
      const n = 3 + Math.floor(r() * 10), v = Float64Array.from({ length: n }, () => Math.round((r() - 0.55) * 20)), need = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => j).filter((j) => j > i && r() < 0.3));
      let best = 0, least = 0;
      for (let m = 1; m < 1 << n; m++) { let ok = true, s = 0, k = 0; for (let i = 0; i < n && ok; i++) if (m >> i & 1) { s += v[i]; k++; ok = need[i].every((j) => m >> j & 1); } if (ok && (s > best)) { best = s; least = k; } else if (ok && s === best && s > 0) least = Math.min(least, k); }
      const d = maxClosure(v, rulesOf(need));
      expect(sum(v, d)).toBe(best);
      expect(d.reduce((a, b) => a + b, 0)).toBe(best ? least : 0);
      d.forEach((q, i) => { if (q) need[i].forEach((j) => expect(d[j]).toBe(1)); });
    }
  });
  it('matches a plain flow calculation on larger random ground', () => {
    const r = rnd(3);
    for (let t = 0; t < 12; t++) {
      const W = 14, H = 8, n = W * W * H, v = Float64Array.from({ length: n }, () => (r() < 0.12 ? Math.round(r() * 90) : -Math.round(r() * 8) - 1));
      const need = Array.from({ length: n }, (_, c) => { const x = c % W, y = Math.floor(c / W) % W, z = Math.floor(c / W / W), o: number[] = []; if (z < H - 1) for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + a >= 0 && x + a < W && y + b >= 0 && y + b < W) o.push((z + 1) * W * W + (y + b) * W + x + a); return o; });
      const d = maxClosure(v, rulesOf(need)); d.forEach((q, i) => { if (q) need[i].forEach((j) => expect(d[j]).toBe(1)); });
      expect(sum(v, d)).toBe(byFlow(v, need));
    }
  });
  it('keeps sums exact', () => { const w = whole(Float64Array.of(1e14 + 0.3, -3e13)); expect(w.every(Number.isInteger)).toBe(true); expect(Math.abs(w[0]) + Math.abs(w[1])).toBeLessThan(2 ** 52); });
});

/** Another way to the same number: what is rich, less the largest flow from rich to poor blocks (Dinic). */
function byFlow(v: Float64Array, need: number[][]): number {
  const n = v.length, S = n, T = n + 1, to: number[] = [], cap: number[] = [], adj: number[][] = Array.from({ length: n + 2 }, () => []);
  const add = (a: number, b: number, c: number) => { adj[a].push(to.length); to.push(b); cap.push(c); adj[b].push(to.length); to.push(a); cap.push(0); };
  let rich = 0; v.forEach((q, i) => { if (q > 0) { rich += q; add(S, i, q); } else if (q < 0) add(i, T, -q); }); need.forEach((l, i) => l.forEach((j) => add(i, j, Infinity)));
  for (;;) {
    const lv = new Int32Array(n + 2).fill(-1), at = new Int32Array(n + 2), q = [S]; lv[S] = 0;
    for (const a of q) for (const e of adj[a]) if (cap[e] > 0 && lv[to[e]] < 0) { lv[to[e]] = lv[a] + 1; q.push(to[e]); }
    if (lv[T] < 0) return rich;
    const go = (a: number, f: number): number => { if (a === T) return f; for (; at[a] < adj[a].length; at[a]++) { const e = adj[a][at[a]]; if (cap[e] > 0 && lv[to[e]] === lv[a] + 1) { const g = go(to[e], Math.min(f, cap[e])); if (g > 0) { cap[e] -= g; cap[e ^ 1] += g; return g; } } } return 0; };
    for (let f; (f = go(S, Infinity)) > 0;) rich -= f;
  }
}

const money: Money = { products: [{ content: 0.01, price: 10000, selling: 1000, recovery: 0.9 }], mining: 2, deeper: 0, plant: 10, loss: 0, dilution: 0 };
const block: GridDef = { ox: 5, oy: 5, oz: 2.5, nx: 20, ny: 20, nz: 20, dx: 10, dy: 10, dz: 5 };
/** A model with ore where `f` says, waste elsewhere, and flat ground at its top. */
const ask = (g: GridDef, f: (x: number, y: number, z: number) => number, o: Partial<PitRequest> = {}): PitRequest => {
  const v = new Float32Array(g.nx * g.ny * g.nz), walls: Walls = o.walls ?? [45, 45, 45, 45], top = g.oz + (g.nz - 0.5) * g.dz;
  for (let k = 0, i = 0; k < g.nz; k++) for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++, i++) v[i] = f(x, y, k);
  const work = workGrid(g, (i) => v[i] > 0, top, walls, [1, 1, 1])!;
  return { model: g, work, grades: [v], density: null, rock: 2.5, top: topOfBlocks(g, () => true, work), money, walls, shares: [1], ...o };
};
describe('best pit limit', () => {
  const one = (x: number, y: number, k: number) => (grade: number) => (a: number, b: number, c: number) => (a === x && b === y && c === k ? grade : 0);
  it('pays for a block only when it is worth the cone above it', () => {
    const at = one(10, 10, 9), big = bestPits(ask(block, at(1e4))); // 55 m from the ground to its floor
    const V = big.stats[0].waste + big.stats[0].ore, cone = (Math.PI / 3) * 55 ** 3 * 2.5;
    expect(big.stats[0].floor).toBe(45); expect(V / cone).toBeGreaterThan(0.85); expect(V / cone).toBeLessThan(1.15); // blocks make a stepped cone
    // One block is 1250 t. The grade at which it pays for everything it needs, to the last cent:
    const even = (V * 2 + 1250 * 10) / (1250 * 0.01 * 0.9 * 9000);
    expect(bestPits(ask(block, at(even * 1.001))).stats[0].ore).toBe(1250); expect(bestPits(ask(block, at(even * 0.999))).stats[0].ore).toBe(0);
  });
  it('keeps the wall angle, also with other walls on each side and in a turned model', () => {
    const big = { ...block, nx: 41, ny: 41, nz: 30, dx: 5, dy: 5 }, lean = (g: GridDef, walls: Walls) => {
      const r = bestPits(ask(g, one(20, 20, 2)(1e6), { walls })), f = floorOf(r, (i) => r.pit[i] > 0), w = r.work.grid, H = 27.5 * 5, far = [0, 0, 0, 0];
      expect(r.edge).toBe(false); expect(r.fit).toBeGreaterThan(0.95);
      columnsAt(w, (x, y) => { far[0] = x; far[1] = y; return 0; });
      const c = columnsAt(w, (x) => x), d = columnsAt(w, (_, y) => y), mid = f.z.reduce((b, z, i) => (z < f.z[b] ? i : b), 0), reach = [0, 0, 0, 0];
      f.any.forEach((q, i) => { if (!q) return; const x = c[i] - c[mid], y = d[i] - d[mid]; if (Math.abs(x) < 4) { reach[0] = Math.max(reach[0], y); reach[2] = Math.max(reach[2], -y); } if (Math.abs(y) < 4) { reach[1] = Math.max(reach[1], x); reach[3] = Math.max(reach[3], -x); } });
      return reach.map((q) => (Math.atan(H / q) * 180) / Math.PI);
    };
    for (const a of lean(big, [45, 45, 45, 45])) expect(Math.abs(a - 45)).toBeLessThan(2.5);
    const own = lean(big, [35, 45, 55, 50]); [35, 45, 55, 50].forEach((a, i) => expect(Math.abs(own[i] - a)).toBeLessThan(3));
    const turned = lean({ ...big, rot: 90 }, [35, 45, 55, 50]); [35, 45, 55, 50].forEach((a, i) => expect(Math.abs(turned[i] - a)).toBeLessThan(3));
  });
  it('steps follow the walls for flat and tall blocks', () => { for (const [dx, dz, a] of [[10, 10, 45], [25, 5, 45], [5, 5, 38], [20, 10, 55], [10, 2.5, 60]]) expect(wallSteps({ ...block, nx: 80, ny: 80, nz: 40, dx, dy: dx, dz }, [a, a, a, a]).fit).toBeGreaterThan(0.95); });
  const body = (x: number, y: number, k: number) => (Math.hypot(x - 10, y - 9, (k - 11) * 0.7) < 4 ? 1.2 : Math.hypot(x - 8, y - 10, (k - 6) * 0.6) < 5 ? 0.5 : 0);
  it('gives larger pits for better prices, and the most money at the full price', () => {
    const r = bestPits(ask(block, body, { shares: [0.3, 0.4, 0.5, 0.7, 0.85, 1, 1.2, 1.5] })), v = r.stats.map((s) => s.value);
    for (let i = 1; i < v.length; i++) expect(r.stats[i].ore + r.stats[i].waste).toBeGreaterThanOrEqual(r.stats[i - 1].ore + r.stats[i - 1].waste);
    expect(Math.max(...v)).toBeCloseTo(v[5], 0); expect(v[5]).toBeGreaterThan(0); expect(new Set(r.pit).size).toBeGreaterThan(3);
    // Each pit is the same as when it is worked out alone.
    r.shares.forEach((s, i) => { const q = bestPits(ask(block, body, { shares: [s] })), n = (a: Uint8Array, m: number) => a.reduce((t, p) => t + (p > 0 && p <= m ? 1 : 0), 0); expect(n(q.pit, 1)).toBe(n(r.pit, i + 1)); });
  });
  it('counts losses, dilution, depth and a second product', () => {
    const flat = { ...block, nz: 1 }, g = (x: number) => (x < 10 ? 1 : 0), r = (o: Partial<Money>, more: Partial<PitRequest> = {}) => bestPits(ask(flat, g, { money: { ...money, ...o }, ...more })).stats[0], T = 200 * 1250;
    expect(r({})).toMatchObject({ ore: T, waste: 0, grades: [expect.closeTo(1, 6)], value: expect.closeTo(T * (81 - 10 - 2), -1) });
    const d = r({ loss: 0.1, dilution: 0.2 }); expect(d.ore).toBeCloseTo(T * 0.9 * 1.2, 0); expect(d.grades[0]).toBeCloseTo(1 / 1.2, 6); expect(d.value).toBeCloseTo(T * (0.9 * (81 - 12) - 2), -2); expect(d.metal[0]).toBeCloseTo(T * 0.9 * 0.01 * 0.9, 2);
    expect(r({ deeper: 4 }).value).toBeCloseTo(T * (71 - 2 - 1), -2); // the middle of the blocks is 2.5 m down
    const two = ask(flat, g); two.grades.push(two.grades[0].map((v) => v * 2)); two.money = { ...money, products: [...money.products, { content: 1e-6, price: 60e6, selling: 0, recovery: 0.5 }] };
    expect(bestPits(two).stats[0].value).toBeCloseTo(T * (69 + 60), -2); expect(cutoffOf(money, money.products[0])).toBeCloseTo(10 / 81, 6);
  });
  it('digs only what is below the ground, and counts rock without a grade as waste', () => {
    const q = ask(block, one(10, 10, 15)(1e4)); q.grades[0].forEach((v, i) => { if (!v) q.grades[0][i] = NaN; }); q.top.fill(92.5); // half of a row of blocks
    const c = cellsOf(q), n2 = q.work.grid.nx * q.work.grid.ny; expect(c.tonnes[17 * n2]).toBe(1250); expect(c.tonnes[18 * n2]).toBe(625); expect(c.tonnes[19 * n2]).toBe(0);
    const hill = ask(block, one(10, 10, 15)(1e4)); hill.top = columnsAt(hill.work.grid, (x) => (x > 120 ? 100 : 80)); // a step of 20 m beside the ore, across air
    const r = bestPits(hill), w = r.work.grid, i = (x: number, k: number) => k * w.nx * w.ny + (10 + r.work.pad[1]) * w.nx + x + r.work.pad[0]; expect(r.pit[i(10, 15)]).toBe(1); expect(r.pit[i(12, 19)]).toBe(1); expect(r.pit[i(17, 19)]).toBe(0);
  });
  it('joins blocks without losing tonnes or metal, and puts the answer back on the model', () => {
    const q = ask(block, body), w = workGrid(block, (i) => q.grades[0][i] > 0, 100, q.walls, [3, 3, 2])!, big = { ...q, work: w, top: topOfBlocks(block, () => true, w) }, a = cellsOf(q), b = cellsOf(big), s = (v: Float32Array) => v.reduce((t, x) => t + x, 0);
    expect(s(b.metal[0]) / s(a.metal[0])).toBeCloseTo(1, 5); expect(w.grid.dx).toBe(30);
    const r = bestPits(big), on = ontoModel(block, w, (i) => r.pit[i]); expect(on.reduce((t, x) => t + x, 0)).toBeGreaterThan(0); expect(Math.abs(r.stats[0].value / bestPits(q).stats[0].value - 1)).toBeLessThan(0.3);
    expect(workGrid(block, () => true, 100, q.walls, [1, 1, 1], 10)).toBeNull();
  });
  it('draws the pit as faces', () => { const r = bestPits(ask(block, body)), f = floorOf(r, (i) => r.pit[i] > 0), t = pitFaces(r.work.grid, f.z, f.any)!; expect(t.length % 12).toBe(0); const z = [...t].filter((_, i) => i % 3 === 2); expect(Math.max(...z)).toBe(100); expect(Math.min(...z)).toBe(r.stats[0].floor); expect(pitFaces(r.work.grid, f.z, new Uint8Array(f.any.length))).toBeNull(); });
});

describe('schedule', () => {
  const body = (x: number, y: number, k: number) => (Math.hypot(x - 10, y - 9, (k - 11) * 0.7) < 4 ? 1.2 : Math.hypot(x - 8, y - 10, (k - 6) * 0.6) < 5 ? 0.5 : 0);
  const r = bestPits(ask(block, body, { shares: [0.4, 0.7, 1] })), dig: Dig = { grid: r.work.grid, cells: r.cells, top: r.top, stage: r.pit, stages: 3, money, cutoff: 0 }, bench = { height: 10, flitches: 2, base: 0 }, o = orderOf(dig, bench, 0);
  const total = r.stats[2].ore + r.stats[2].waste;
  it('digs everything once, in the right order', () => {
    const s = schedule(dig, o, { ore: 4e5, total: 2e6 }), n2 = r.work.grid.nx * r.work.grid.ny;
    expect(s.cut).toBe(false); expect(s.periods.reduce((t, p) => t + p.ore + p.waste, 0)).toBeCloseTo(total, -2); expect(s.periods.reduce((t, p) => t + p.ore, 0)).toBeCloseTo(r.stats[2].ore, -2); expect(s.periods.reduce((t, p) => t + p.value, 0) / r.stats[2].value).toBeCloseTo(1, 4);
    for (const p of s.periods) { expect(p.ore).toBeLessThanOrEqual(4e5 + 1250); expect(p.ore + p.waste).toBeLessThanOrEqual(2e6 + 1250); }
    // Every block goes after the ones that hold the walls above it.
    const { steps } = wallSteps(r.work.grid, [45, 45, 45, 45]), g = r.work.grid;
    s.when.forEach((w, i) => { expect(w > 0).toBe(r.pit[i] > 0); if (!w) return; const x = i % g.nx, y = Math.floor(i / g.nx) % g.ny, k = Math.floor(i / n2); for (const [a, b, c] of steps) { const j = i + c * n2 + b * g.nx + a; if (x + a >= 0 && x + a < g.nx && y + b >= 0 && y + b < g.ny && k + c < g.nz && Math.floor((k + c) / 2) > Math.floor(k / 2)) expect(s.when[j]).toBeLessThanOrEqual(w); } });
  });
  it('starts a bench on the side asked for', () => { for (const [from, i] of [[0, 1], [90, 0], [180, 1], [270, 0]] as const) { const c = orderOf(dig, bench, from).stages[0].cells[0], g = r.work.grid, y = Math.floor(c / g.nx) % g.ny, first = [c % g.nx, y][i], on = [...orderOf(dig, bench, from).stages[0].cells].filter((q) => Math.floor(Math.floor(q / (g.nx * g.ny)) / 2) === Math.floor(Math.floor(c / (g.nx * g.ny)) / 2)).map((q) => [q % g.nx, Math.floor(q / g.nx) % g.ny][i]); expect(first).toBe(from < 180 ? Math.max(...on) : Math.min(...on)); } });
  it('follows limits of single periods, stops and tiny limits', () => {
    const s = schedule(dig, o, { ore: 4e5, total: 2e6, own: { 0: { total: 5e5 }, 1: { total: 0 } } }); expect(s.periods[0].ore + s.periods[0].waste).toBeLessThan(5.1e5); expect(s.periods[1].waste).toBe(0); expect(s.periods[2].waste).toBeGreaterThan(0);
    expect(schedule(dig, o, { ore: Infinity, total: 0 }).periods.length).toBe(1); expect(schedule(dig, o, { ore: 10, total: 10 }).cut).toBe(true);
    expect(schedule(dig, o, { ore: Infinity, total: Infinity }).periods.length).toBe(1); const only = schedule(dig, o, { ore: 4e5, total: Infinity }); expect(only.periods.length).toBe(Math.ceil(o.oreTotal / 4e5));
  });
  it('finds how much must be moved', () => { const m = enoughTotal(dig, o, 4e5), s = schedule(dig, o, { ore: 4e5, total: m }); expect(s.periods.length).toBeLessThanOrEqual(Math.ceil((o.oreTotal / 4e5) * 1.1) + 1); expect(m).toBeLessThan(total); expect(usualOre(10e6)).toBe(890000); });
  it('strips the next stage in time, so the plant is not left without ore', () => {
    // Two stages side by side: 10 benches of ore, then 8 benches of waste over 10 of ore.
    const g: GridDef = { ox: 5, oy: 5, oz: 5, nx: 20, ny: 10, nz: 20, dx: 10, dy: 10, dz: 10 }, n = 4000, k = (i: number) => Math.floor(i / 200), ore = (i: number) => (i % 20 < 10 ? k(i) >= 10 && k(i) < 20 : k(i) < 10), stage = Uint8Array.from({ length: n }, (_, i) => (i % 20 < 10 ? (k(i) >= 10 ? 1 : 0) : k(i) < 18 ? 2 : 0));
    const d: Dig = { grid: g, cells: { tonnes: Float32Array.from(stage, (s) => (s ? 1000 : 0)), metal: [Float32Array.from(stage, (s, i) => (s && ore(i) ? 1000 : 0))] }, top: new Float64Array(200).fill(200), stage, stages: 2, money: null, cutoff: 0.5 }, q = orderOf(d, bench, 0);
    const s = schedule(d, q, { ore: 1e5, total: 2e5 }), gaps = s.periods.slice(0, -1).filter((p) => p.ore < 9e4).length;
    expect(q.oreTotal).toBe(2e6); expect(gaps).toBeLessThanOrEqual(1); expect(s.periods.length).toBeLessThanOrEqual(21); expect(s.periods[0].waste).toBe(0); expect(enoughTotal(d, q, 1e5)).toBeLessThanOrEqual(2.1e5);
  });
  it('picks stages of about equal size', () => { expect(stagePits([1, 5, 10, 20, 30], 5, 1)).toEqual([5]); expect(stagePits([1, 5, 10, 20, 30], 5, 3)).toEqual([3, 4, 5]); expect(stagePits([0, 0, 29.5, 30], 4, 3)).toEqual([4]); });
  it('leaves room for a designed pit wider than the model, and draws lines on the benches', () => {
    const w = workGrid(block, () => false, 100, [45, 45, 45, 45], null, undefined, [[-95, 0], [500, 100]])!; expect(w.pad[0]).toBeGreaterThanOrEqual(9); expect(w.grid.ox + (w.grid.nx - 0.5) * w.grid.dx).toBeGreaterThanOrEqual(500);
    const l = levelLines(Float64Array.from([0, 0, 0, 10, 0, 0, 10, 10, 20, 0, 10, 20]), 0, 10); expect([...new Set([...l].filter((_, i) => i % 3 === 2))]).toEqual([5, 15]); expect(l[1]).toBeCloseTo(2.5, 9);
  });
  it('keeps good settings of a saved project and drops broken ones', () => {
    const base = { id: 'a', name: 'P', collars: [], surveys: [], tables: [], areas: [], planned: [] }, pit = { products: [{ field: 'x', price: 9000, per: 't', selling: 500, recovery: 88 }], mining: 2, deeper: 0.1, plant: 12, loss: 5, dilution: 5, walls: [45, 40, 45, 50], share: 0.8, layer: 'q' }, plan = { unit: 'month', start: '2027-01', stages: 2, from: 90, rate: 8, own: { 3: { total: 0 } } };
    const ok = sanitiseProject({ ...base, pit, schedule: plan }); expect(ok.pit).toEqual(pit); expect(ok.schedule).toEqual(plan);
    const bad = sanitiseProject({ ...base, pit: { walls: ['a'] }, schedule: { unit: 'week', start: 'x' } }); expect(bad.pit).toBeUndefined(); expect(bad.schedule).toBeUndefined();
  });
  it('takes a lowest grade instead of prices', () => { const q = orderOf({ ...dig, money: null, cutoff: 1 }, bench, 0); expect(q.oreTotal).toBeGreaterThan(0); expect(q.oreTotal).toBeLessThan(o.oreTotal); });
  it('names periods and discounts', () => {
    expect([periodName('2027-01', 'month', 13), periodName('2027-04', 'quarter', 3), periodName('2027-01', 'year', 2), periodName('2027-07', 'year', 1)]).toEqual(['Feb 2028', 'Q1 2028', '2029', 'Jul 2028 to Jun 2029']);
    expect(presentValue([110, 121], 'year', 0.1)).toBeCloseTo(200, 9); expect(presentValue(new Array(12).fill(0).map((_, i) => (i === 11 ? 110 : 0)), 'month', 0.1)).toBeCloseTo(100, 9);
  });
});
