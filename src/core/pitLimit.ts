// Best pit limit: what each block earns or costs, which blocks must go before it for the walls to stand, and the most valuable pit.
import type { GridDef } from '../model/engine';
import { fromGrid, toGrid } from './grid';
import { maxClosure, whole } from './maxClosure';
import type { Pt } from './mine';

/** Tonnes of metal in a tonne of rock, for a grade of 1. */
export const GRADE_UNITS: Record<string, number> = { '%': 0.01, 'g/t': 1e-6, ppm: 1e-6, ppb: 1e-9, 'kg/t': 1e-3 };
export const OZ = 31.1034768;
/** How many of these are in a tonne of metal. */
export const PRICE_UNITS: Record<string, number> = { t: 1, lb: 2204.62262, kg: 1000, g: 1e6, oz: 1e6 / OZ };

export interface Product { /** Tonnes of metal per tonne of rock at a grade of 1. */ content: number; /** Money for a tonne of metal. */ price: number; /** Money to refine and sell a tonne of metal. */ selling: number; /** Part of the metal that the plant gets out, 0 to 1. */ recovery: number }
export interface Money {
  products: Product[];
  /** Per tonne of anything dug. */
  mining: number;
  /** Added per tonne for every 10 m below the ground. */
  deeper: number;
  /** Per tonne sent to the plant. */
  plant: number;
  /** Part of the ore left behind, and waste that comes with it, 0 to 1. */
  loss: number;
  dilution: number;
}
/** Overall wall angle in degrees of the north, east, south and west wall. */
export type Walls = [number, number, number, number];

/** The blocks the pit is worked out on: those of the model, joined if there are too many, with room around for the walls. */
export interface WorkGrid { grid: GridDef; /** Model blocks joined in x, y, z. */ join: [number, number, number]; /** Blocks added west, south of the model. */ pad: [number, number] }

const cot = (deg: number) => 1 / Math.tan((Math.min(89.9, Math.max(1, deg)) * Math.PI) / 180);

/** How far a wall leans back over one metre of height, for a step (u, v) in the frame of the grid; more than 1 is outside the walls. */
function reachOf(g: Pick<GridDef, 'rot'>, walls: Walls): (u: number, v: number) => number {
  const [n, e, s, w] = walls.map(cot), t = { ox: 0, oy: 0, rot: g.rot };
  return (u, v) => { const [x, y] = fromGrid(t, u, v); return Math.hypot(x / (x > 0 ? e : w), y / (y > 0 ? n : s)); };
}

/** Farthest that walls of one metre height go west, south, east and north in the frame of the grid. */
function sides(g: Pick<GridDef, 'rot'>, walls: Walls): [number, number, number, number] {
  const r = reachOf(g, walls), out: [number, number, number, number] = [0, 0, 0, 0];
  for (let a = 0; a < 360; a += 2) { const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), k = 1 / r(c, s); out[0] = Math.max(out[0], -c * k); out[1] = Math.max(out[1], -s * k); out[2] = Math.max(out[2], c * k); out[3] = Math.max(out[3], s * k); }
  return out;
}

/** Ways of joining blocks, from none to many. */
export const JOINS: [number, number, number][] = [[1, 1, 1], [2, 2, 1], [2, 2, 2], [3, 3, 2], [3, 3, 3], [4, 4, 3], [4, 4, 4], [6, 6, 4], [6, 6, 6], [8, 8, 8], [12, 12, 12]];
/** Blocks to work with when the app chooses how many to join, and the most it can handle. */
export const EASY_CELLS = 2e6, MOST_CELLS = 8e6;

/** Room for the walls of every block that `holds` says may be ore. `top`: highest ground. `join` null = as fine as can be handled. `around`: points that must lie inside too. */
export function workGrid(g: GridDef, holds: (i: number) => boolean, top: number, walls: Walls, join: [number, number, number] | null, most = join ? MOST_CELLS : EASY_CELLS, around: Pt[] = []): WorkGrid | null {
  const s = sides(g, walls), over = [0, 0, 0, 0], ez = g.oz - g.dz / 2;
  // Only the first and the last ore block of each row matter.
  for (let k = 0, i = 0; k < g.nz; k++) {
    const h = Math.max(0, top - ez - k * g.dz);
    let x0 = g.nx, x1 = -1, y0 = g.ny, y1 = -1;
    for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++, i++) if (holds(i)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) continue;
    over[0] = Math.max(over[0], h * s[0] - x0 * g.dx); over[1] = Math.max(over[1], h * s[1] - y0 * g.dy);
    over[2] = Math.max(over[2], h * s[2] - (g.nx - 1 - x1) * g.dx); over[3] = Math.max(over[3], h * s[3] - (g.ny - 1 - y1) * g.dy);
  }
  for (const p of around) { const [x, y] = toGrid(g, p[0], p[1]), u = x - g.ox + g.dx / 2, v = y - g.oy + g.dy / 2; over[0] = Math.max(over[0], -u); over[1] = Math.max(over[1], -v); over[2] = Math.max(over[2], u - g.nx * g.dx); over[3] = Math.max(over[3], v - g.ny * g.dy); }
  for (const j of join ? [join] : JOINS) {
    const dx = g.dx * j[0], dy = g.dy * j[1], dz = g.dz * j[2], room = (v: number, d: number) => (v > 0 ? Math.ceil(v / d) + 1 : 0);
    const west = room(over[0], dx), south = room(over[1], dy), nx = west + Math.ceil(g.nx / j[0]) + room(over[2], dx), ny = south + Math.ceil(g.ny / j[1]) + room(over[3], dy), nz = Math.max(Math.ceil(g.nz / j[2]), Math.ceil((top - ez) / dz - 1e-6));
    if (nx * ny * nz > most) continue;
    const [ox, oy] = fromGrid(g, g.ox - g.dx / 2 + (0.5 - west) * dx, g.oy - g.dy / 2 + (0.5 - south) * dy);
    return { grid: { ox, oy, oz: ez + dz / 2, nx, ny, nz, dx, dy, dz, ...(g.rot ? { rot: g.rot } : {}) }, join: j, pad: [west, south] };
  }
  return null;
}

/** Highest block with something in it, for each column of the work grid; empty columns take the nearest one. */
export function topOfBlocks(g: GridDef, holds: (i: number) => boolean, w: WorkGrid): Float64Array {
  const { nx, ny } = w.grid, out = new Float64Array(nx * ny).fill(NaN), n = g.nx * g.ny;
  for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++) for (let k = g.nz - 1; k >= 0; k--) if (holds(k * n + y * g.nx + x)) {
    const c = (w.pad[1] + Math.floor(y / w.join[1])) * nx + w.pad[0] + Math.floor(x / w.join[0]), z = g.oz + (k + 0.5) * g.dz;
    if (!(out[c] >= z)) out[c] = z;
    break;
  }
  return spread(out, nx, ny);
}
/** Fill the gaps from the nearest known neighbour. */
export function spread(v: Float64Array, nx: number, ny: number): Float64Array {
  let edge: number[] = [];
  for (let i = 0; i < v.length; i++) if (!Number.isNaN(v[i])) edge.push(i);
  while (edge.length) {
    const on: number[] = [];
    for (const c of edge) { const x = c % nx, y = (c - x) / nx; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const p = x + a, q = y + b, d = q * nx + p; if (p >= 0 && q >= 0 && p < nx && q < ny && Number.isNaN(v[d])) { v[d] = v[c]; on.push(d); } } }
    edge = on;
  }
  return v;
}

export interface Ground {
  model: GridDef;
  work: WorkGrid;
  /** One list of grades per product, on the blocks of the model. NaN = not known, which counts as waste. */
  grades: Float32Array[];
  density: Float32Array | null;
  /** Tonnes per cubic metre where the model has none. */
  rock: number;
  /** Height of the ground at every column of the work grid; NaN = no ground there. */
  top: Float64Array;
  /** Dig only down to here, such as a designed pit. NaN = not at all. */
  floor?: Float64Array;
}
/** Tonnes of rock, and grade × tonnes of each product, in every block of the work grid. */
export interface Cells { tonnes: Float32Array; metal: Float32Array[] }

export function cellsOf(q: Ground): Cells {
  const g = q.model, w = q.work.grid, n2 = w.nx * w.ny, n = n2 * w.nz, bottom = w.oz - w.dz / 2, area = w.dx * w.dy, a = g.dx * g.dy, [jx, jy, jz] = q.work.join, [px, py] = q.work.pad;
  const tonnes = new Float32Array(n), metal = q.grades.map(() => new Float32Array(n)), left = new Float32Array(n);
  const between = (c: number, lo: number, hi: number) => { const h = Math.min(hi, q.top[c]) - (q.floor ? Math.max(lo, q.floor[c]) : lo); return h > 1e-6 ? h : 0; }; // NaN gives 0
  for (let k = 0, i = 0; k < w.nz; k++) { const lo = bottom + k * w.dz; for (let c = 0; c < n2; c++, i++) left[i] = between(c, lo, lo + w.dz) * area; }
  for (let k = 0, i = 0; k < g.nz; k++) {
    const lo = g.oz + (k - 0.5) * g.dz, wk = Math.floor(k / jz) * n2;
    for (let y = 0; y < g.ny; y++) {
      const row = (py + Math.floor(y / jy)) * w.nx + px;
      for (let x = 0; x < g.nx; x++, i++) {
        const c = row + Math.floor(x / jx), own = q.density?.[i], known = own !== undefined && own > 0;
        if (!known && q.grades.every((v) => Number.isNaN(v[i]))) continue; // plain rock, added below
        const v = between(c, lo, lo + g.dz) * a;
        if (v <= 0) continue;
        const t = v * (known ? own : q.rock), o = wk + c;
        tonnes[o] += t; left[o] -= v;
        for (let p = 0; p < metal.length; p++) { const u = q.grades[p][i]; if (u > 0) metal[p][o] += t * u; }
      }
    }
  }
  for (let i = 0; i < n; i++) if (left[i] > 1e-3) tonnes[i] += left[i] * q.rock;
  return { tonnes, metal };
}

/** Lowest grade of a single product that pays for the plant, at a share of the price. */
export const cutoffOf = (m: Money, p: Product, share = 1): number => { const net = p.content * p.recovery * (p.price * share - p.selling); return net > 0 ? (m.plant * (1 + m.dilution)) / net : Infinity; };

/** What a block earns in the plant before mining is paid; below 0 it is waste. */
export function earns(m: Money, share: number): (tonnes: number, metal: (p: number) => number) => number {
  const net = m.products.map((p) => p.content * p.recovery * Math.max(0, p.price * share - p.selling)), keep = 1 - m.loss, plant = m.plant * (1 + m.dilution);
  return (t, metal) => { let s = -t * plant; for (let p = 0; p < net.length; p++) s += net[p] * metal(p); return s * keep; };
}
/** Money to dig one tonne at a depth below the ground. */
export const digging = (m: Money, depth: number) => m.mining + (m.deeper * Math.max(0, depth)) / 10;

/** Blocks that must go before a block, as steps (x, y, up). Few steps, but together they follow the walls. */
export function wallSteps(g: GridDef, walls: Walls): { steps: [number, number, number][]; /** Blocks reached compared with the blocks inside the walls. */ fit: number } {
  const reach = reachOf(g, walls), far = sides(g, walls), look = Math.min(g.nz - 1, 40);
  if (look < 1) return { steps: [], fit: 1 };
  const rx = Math.min(g.nx, Math.ceil((look * g.dz * Math.max(far[0], far[2])) / g.dx) + 1), ry = Math.min(g.ny, Math.ceil((look * g.dz * Math.max(far[1], far[3])) / g.dy) + 1), W = 2 * rx + 1, H = 2 * ry + 1;
  const inside = Array.from({ length: look + 1 }, (_, k) => { const m = new Uint8Array(W * H); if (!k) m[ry * W + rx] = 1; else for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) if (reach(x * g.dx, y * g.dy) <= k * g.dz * (1 + 1e-9)) m[(y + ry) * W + x + rx] = 1; return m; });
  const steps: [number, number, number][] = [], got = [inside[0]];
  let missing = 0, all = 0;
  for (let k = 1; k <= look; k++) {
    const m = new Uint8Array(W * H);
    for (const [sx, sy, sk] of steps) if (sk <= k) { const from = got[k - sk]; for (let y = Math.max(0, -sy); y < H - Math.max(0, sy); y++) for (let x = Math.max(0, -sx); x < W - Math.max(0, sx); x++) if (from[y * W + x]) m[(y + sy) * W + x + sx] = 1; }
    let lack = 0, want = 0;
    for (let i = 0; i < m.length; i++) if (inside[k][i]) { want++; if (!m[i]) lack++; }
    // New steps while they are cheap or make a real difference.
    if (lack && (steps.length < 24 || (steps.length + lack <= 120 && lack / want > 0.02))) { for (let i = 0; i < m.length; i++) if (inside[k][i] && !m[i]) { steps.push([(i % W) - rx, Math.floor(i / W) - ry, k]); m[i] = 1; } lack = 0; }
    missing += lack; all += want;
    got.push(m);
  }
  return { steps, fit: 1 - missing / all };
}

export interface PitRequest extends Ground { money: Money; walls: Walls; /** Shares of the price, one pit for each. */ shares: number[] }
export interface PitStats { /** Tonnes sent to the plant, with losses and dilution, and the grade of each product there. */ ore: number; grades: number[]; waste: number; /** Money at the full price, not discounted. */ value: number; /** Lowest floor. */ floor: number; /** Metal sold, tonnes. */ metal: number[] }
export interface PitResult {
  work: WorkGrid;
  /** Shares of the price, smallest first. */
  shares: number[];
  /** Number of the smallest pit each block is in, from 1; 0 = in none. */
  pit: Uint8Array;
  cells: Cells;
  top: Float64Array;
  /** What each pit holds, everything inside it counted. */
  stats: PitStats[];
  /** Pits whose walls run out of the blocks that were looked at. */
  edge: boolean;
  /** Some ore reaches the lowest blocks of the model. */
  deep: boolean;
  fit: number;
  elapsedMs: number;
}

type Tell = (pct: number, msg: string) => void;
export const MOST_ACTIVE = 4e6;

export function bestPits(q: PitRequest, tell: Tell = () => {}): PitResult {
  const start = Date.now(), g = q.work.grid, n2 = g.nx * g.ny, n = n2 * g.nz;
  tell(2, 'Reading the blocks');
  const cells = cellsOf(q), { tonnes, metal } = cells, { steps, fit } = wallSteps(g, q.walls), shares = [...new Set(q.shares)].sort((a, b) => a - b);
  const zc = (i: number) => g.oz + Math.floor(i / n2) * g.dz, cost = (i: number) => tonnes[i] * digging(q.money, q.top[i % n2] - zc(i));
  const valueAt = (share: number) => { const e = earns(q.money, share); return (i: number) => (tonnes[i] > 0 ? Math.max(0, e(tonnes[i], (p) => metal[p][i])) - cost(i) : 0); };
  // Only blocks that can pay at the best price, and what is above them, can be part of any pit.
  let node = new Int32Array(n).fill(-1), edge = false;
  const best = valueAt(shares[shares.length - 1]), list: number[] = [];
  const jumps = steps.map(([x, y, k]) => k * n2 + y * g.nx + x);
  for (let i = 0; i < n; i++) if (best(i) > 0) node[i] = 0;
  for (let k = 0, i = 0; k < g.nz; k++) for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++, i++) {
    if (node[i] < 0) continue;
    list.push(i);
    if (list.length > MOST_ACTIVE) throw new Error('There are too many blocks to work out at once. Choose larger blocks for the calculation.');
    for (let s = 0; s < steps.length; s++) { const a = x + steps[s][0], b = y + steps[s][1]; if (a >= 0 && b >= 0 && a < g.nx && b < g.ny && k + steps[s][2] < g.nz) node[i + jumps[s]] = 0; }
  }
  let live = Int32Array.from(list);
  const pit = new Uint8Array(n);
  const rules = { most: steps.length, before: (v: number, out: Int32Array) => {
    const i = live[v], x = i % g.nx, c = i % n2, y = (c - x) / g.nx, k = (i - c) / n2;
    let m = 0;
    for (let s = 0; s < steps.length; s++) { const t = steps[s], a = x + t[0], b = y + t[1]; if (k + t[2] < g.nz && a >= 0 && b >= 0 && a < g.nx && b < g.ny) out[m++] = node[i + jumps[s]]; }
    return m;
  } };
  // The pit of a lower price always lies inside that of a higher one, so each search only looks inside the one before.
  for (let s = shares.length - 1; s >= 0; s--) {
    if (!live.length) break;
    node.fill(-1); live.forEach((c, v) => { node[c] = v; });
    const f = valueAt(shares[s]), at = (d: number) => tell(5 + (90 * (shares.length - 1 - s + d)) / shares.length, `Pit ${shares.length - s} of ${shares.length}`);
    at(0);
    const dug = maxClosure(whole(Float64Array.from(live, f)), rules, at);
    live = live.filter((_, v) => dug[v]);
    for (const c of live) pit[c] = s + 1;
  }
  node = new Int32Array(0);
  tell(96, 'Adding up');
  let deep = false;
  const mill = earns(q.money, 1), sums = shares.map(() => ({ ore: 0, dug: 0, metal: metal.map(() => 0), value: 0, floor: Infinity }));
  for (let i = 0; i < n; i++) {
    if (!pit[i]) continue;
    const c = i % n2, x = c % g.nx, y = (c - x) / g.nx;
    if (!(tonnes[i] > 0)) { pit[i] = 0; continue; } // air over the pit
    if (x === 0 || y === 0 || x === g.nx - 1 || y === g.ny - 1) edge = true;
    const s = sums[pit[i] - 1], e = mill(tonnes[i], (p) => metal[p][i]);
    s.dug += tonnes[i]; s.value -= cost(i); s.floor = Math.min(s.floor, q.floor ? Math.max(q.floor[c], zc(i) - g.dz / 2) : zc(i) - g.dz / 2);
    if (e > 0) { s.ore += tonnes[i]; s.value += e; metal.forEach((m, p) => { s.metal[p] += m[i]; }); if (i < n2) deep = true; }
  }
  const keep = 1 - q.money.loss, mix = 1 + q.money.dilution, run = { ore: 0, dug: 0, metal: metal.map(() => 0), value: 0, floor: Infinity };
  const stats = sums.map((s): PitStats => {
    run.ore += s.ore; run.dug += s.dug; run.value += s.value; run.floor = Math.min(run.floor, s.floor); s.metal.forEach((m, p) => { run.metal[p] += m; });
    const ore = run.ore * keep * mix;
    return { ore, grades: run.metal.map((m) => (ore > 0 ? (m * keep) / ore : 0)), waste: Math.max(0, run.dug - ore), value: run.value, floor: run.floor, metal: run.metal.map((m, p) => m * keep * q.money.products[p].content * q.money.products[p].recovery) };
  });
  return { work: q.work, shares, pit, cells, top: q.top, stats, edge, deep, fit, elapsedMs: Date.now() - start };
}

/** Floor of what was dug at each column: the lowest block that `dug` says is gone, else the ground. */
export function floorOf(r: Pick<PitResult, 'work' | 'top' | 'cells'>, dug: (i: number) => boolean, floor?: Float64Array): { z: Float64Array; any: Uint8Array } {
  const g = r.work.grid, n2 = g.nx * g.ny, z = r.top.slice(), any = new Uint8Array(n2);
  for (let c = 0; c < n2; c++) for (let k = 0; k < g.nz; k++) { const i = k * n2 + c; if (r.cells.tonnes[i] > 0 && dug(i)) { const b = g.oz + (k - 0.5) * g.dz; z[c] = floor ? Math.max(b, floor[c]) : b; any[c] = 1; break; } }
  return { z, any };
}
/** Four-cornered faces from column to column over what was dug and one column around it. Where only one corner was dug the face is a triangle, with its last point twice, so that the rim has no teeth. Null when nothing was. */
export function pitFaces(g: GridDef, z: Float64Array, any: Uint8Array): Float64Array | null {
  const out: number[] = [], { nx, ny } = g, base = { ox: g.ox, oy: g.oy, rot: g.rot }, at = (x: number, y: number): Pt => fromGrid(base, g.ox + x * g.dx, g.oy + y * g.dy);
  for (let y = 0; y + 1 < ny; y++) for (let x = 0; x + 1 < nx; x++) {
    const a = y * nx + x, c = [a, a + 1, a + nx + 1, a + nx];
    if (!c.some((q) => any[q]) || c.some((q) => Number.isNaN(z[q]))) continue;
    const lone = c.filter((q) => any[q]).length === 1 ? c.findIndex((q) => any[q]) : -1;
    for (const q of lone < 0 ? c : [c[(lone + 3) % 4], c[lone], c[(lone + 1) % 4], c[(lone + 1) % 4]]) { const p = at(q % nx, Math.floor(q / nx)); out.push(p[0], p[1], z[q]); }
  }
  return out.length ? Float64Array.from(out) : null;
}

/** Level lines over four-cornered faces, halfway up every `step`: two points, six numbers, per piece. */
export function levelLines(faces: Float64Array, base: number, step: number): Float64Array {
  const out: number[] = [];
  for (let i = 0; i < faces.length; i += 12) for (const t of [[0, 1, 2], [0, 2, 3]]) {
    const p = t.map((k) => i + 3 * k), z = p.map((k) => faces[k + 2]), lo = Math.min(...z), hi = Math.max(...z);
    for (let n = Math.ceil((lo - base) / step - 0.5); base + (n + 0.5) * step < hi; n++) {
      const at = base + (n + 0.5) * step, cut: number[] = [];
      for (let e = 0; e < 3; e++) { const a = p[e], b = p[(e + 1) % 3], za = z[e], zb = z[(e + 1) % 3]; if (za < at !== zb < at) { const f = (at - za) / (zb - za); cut.push(faces[a] + f * (faces[b] - faces[a]), faces[a + 1] + f * (faces[b + 1] - faces[a + 1]), at); } }
      if (cut.length === 6) out.push(...cut);
    }
  }
  return Float64Array.from(out);
}

/** What was found, on the blocks of the model itself. */
export function ontoModel(g: GridDef, w: WorkGrid, of: (cell: number) => number): Float32Array {
  const out = new Float32Array(g.nx * g.ny * g.nz), n2 = w.grid.nx * w.grid.ny;
  for (let k = 0, i = 0; k < g.nz; k++) for (let y = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++, i++) out[i] = of(Math.floor(k / w.join[2]) * n2 + (w.pad[1] + Math.floor(y / w.join[1])) * w.grid.nx + w.pad[0] + Math.floor(x / w.join[0]));
  return out;
}
/** Middle of every column of a grid, in project coordinates. */
export function columnsAt(g: GridDef, z: (x: number, y: number) => number): Float64Array {
  const out = new Float64Array(g.nx * g.ny);
  for (let y = 0, i = 0; y < g.ny; y++) for (let x = 0; x < g.nx; x++, i++) { const [a, b] = fromGrid(g, g.ox + x * g.dx, g.oy + y * g.dy); out[i] = z(a, b); }
  return out;
}
