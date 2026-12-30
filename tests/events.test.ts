import { guessOrder } from '../src/core/eventOrder';
// Order of events, on made-up geology where the true rock is known everywhere.
import { describe, expect, it } from 'vitest';
import { toGrid } from '../src/core/grid';
import { runModel, type GridDef } from '../src/model/engine';
import { dipNormal, faultFrame, type GeoEvent } from '../src/model/events';

type Truth = (x: number, y: number, z: number) => string;
interface Opts { depth?: number; every?: number; lean?: number; skip?: string[]; rot?: number; dz?: number; maxDist?: number; from?: number }
/** Holes every 40 m over 240 x 240 m from level 0 down, logged every 0.1 m, then modelled. */
function build(truth: Truth, events: (Omit<GeoEvent, 'unit'> & { code?: string })[], o: Opts = {}) {
  const depth = o.depth ?? 120, by = o.every ?? 40, lean = ((o.lean ?? 0) * Math.PI) / 180, cats = events.filter((e) => e.kind !== 'fault').map((e) => e.name);
  const mid: number[][] = [], vs: number[] = [], hs: number[] = [], ls: number[] = [], ends: number[] = [];
  let h = 0;
  for (let a = o.from ?? 0; a <= 240; a += by) for (let b = 0; b <= 240; b += by) {
    h++;
    const at = (d: number): [number, number, number] => [a + d * Math.sin(lean), b, -d * Math.cos(lean)];
    const put = (f: number, t: number, c: string) => { const u = cats.indexOf(c); if (u < 0 && !o.skip?.includes(c)) throw new Error(c); const k = Math.max(1, Math.ceil((t - f) / 5)); for (let i = 0; i < k; i++) { const p = f + ((t - f) * i) / k, q = f + ((t - f) * (i + 1)) / k; mid.push(at((p + q) / 2)); vs.push(u); hs.push(h); ls.push(q - p); ends.push(...at(p), ...at(q)); } };
    let from = 0, was = truth(...at(0.05));
    for (let i = 1; i < depth * 10; i++) { const c = truth(...at(i / 10 + 0.05)); if (c !== was) { put(from, i / 10, was); from = i / 10; was = c; } }
    put(from, depth, was);
  }
  const dx = 6, dz = o.dz ?? 2, grid: GridDef = { ox: dx / 2, oy: dx / 2, oz: -depth + dz / 2, nx: 40, ny: 40, nz: depth / dz, dx, dy: dx, dz, ...(o.rot ? { rot: o.rot } : {}) };
  const res = runModel({ kind: 'geology', method: 'ok', categories: cats, values: Float32Array.from(vs), xs: Float64Array.from(mid, (p) => p[0]), ys: Float64Array.from(mid, (p) => p[1]), zs: Float64Array.from(mid, (p) => p[2]), hole: Int32Array.from(hs), len: Float32Array.from(ls), grid, aniso: null, neighbours: 12, power: 2, maxDist: o.maxDist ?? 60, topCut: null, surface: null, isoLevels: [], smooth: 2,
    events: { ends: Float64Array.from(ends), list: events.map((e) => ({ ...e, unit: cats.indexOf(e.name) })) } }, () => {});
  let right = 0, all = 0; const is: Record<string, number> = {}, was: Record<string, number> = {};
  if (!o.rot) res.values.forEach((v, i) => { if (v < 0) return; const t = truth(grid.ox + (i % 40) * dx, grid.oy + (Math.floor(i / 40) % 40) * dx, grid.oz + Math.floor(i / 1600) * dz); all++; if (cats[v] === t) right++; is[cats[v]] = (is[cats[v]] ?? 0) + 1; was[t] = (was[t] ?? 0) + 1; });
  return { ...res, right: right / all, volume: (c: string) => (is[c] ?? 0) / (was[c] ?? 0), blocks: (c: string) => (is[c] ?? 0) * dx * dx * dz, solid: (c: string) => volume(res.meshes[cats.indexOf(c)]) };
}
function volume({ positions: p, indices: t }: { positions: Float32Array; indices: Uint32Array }) { let v = 0; for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6; } return v; }
const near = (v: number, by = 0.05, of = 1) => { expect(v / of).toBeGreaterThan(1 - by); expect(v / of).toBeLessThan(1 + by); };

const roll = (x: number, y: number) => 6 * Math.sin(x / 60) + 5 * Math.cos(y / 45);
describe('order of events', () => {
  it('stacks layers, with solids that match the blocks', () => {
    const m = build((x, y, z) => (z > -30 + roll(x, y) ? 'SAND' : z > -70 + roll(x, y) ? 'CLAY' : 'ROCK'), [{ kind: 'layer', name: 'SAND' }, { kind: 'layer', name: 'CLAY' }, { kind: 'base', name: 'ROCK' }]);
    expect(m.right).toBeGreaterThan(0.985);
    for (const c of ['SAND', 'CLAY', 'ROCK']) near(m.solid(c), 0.03, m.blocks(c));
  });
  it('lets erosion cut the layers under it, and a layer not', () => {
    const truth: Truth = (x, y, z) => { if (z > -20 - 40 * Math.exp(-(((x - 120) / 50) ** 2))) return 'GRAVEL'; const b = -30 + (x - 120) * 0.15; return z > b ? 'SAND' : z > b - 25 ? 'CLAY' : 'ROCK'; };
    const list = [{ kind: 'erosion' as const, name: 'GRAVEL' }, { kind: 'layer' as const, name: 'SAND' }, { kind: 'layer' as const, name: 'CLAY' }, { kind: 'base' as const, name: 'ROCK' }], m = build(truth, list);
    expect(m.right).toBeGreaterThan(0.96); near(m.volume('GRAVEL'), 0.07); near(m.volume('CLAY'), 0.07);
  });
  it('keeps a seam thinner than the blocks as an exact solid', () => {
    const m = build((x, y, z) => { const t = -50 + roll(x, y); return z > t ? 'TOP' : z > t - 1 ? 'COAL' : 'FLOOR'; }, [{ kind: 'layer', name: 'TOP' }, { kind: 'layer', name: 'COAL' }, { kind: 'base', name: 'FLOOR' }], { dz: 4 });
    near(m.solid('COAL'), 0.06, 240 * 240); expect(m.meshes[1].thin).toBe(true); expect(m.notes!.join()).toContain('COAL (about 1.0 m)');
  });
  it('puts an intrusion through older layers and under younger ones', () => {
    const truth: Truth = (x, y, z) => (z > -25 ? 'COVER' : Math.hypot(x - 120, y - 120, (z + 80) * 0.7) < 55 ? 'GRANITE' : z > -60 + x * 0.1 ? 'SHALE' : 'BASALT');
    const m = build(truth, [{ kind: 'erosion', name: 'COVER' }, { kind: 'intrusion', name: 'GRANITE' }, { kind: 'layer', name: 'SHALE' }, { kind: 'base', name: 'BASALT' }]);
    expect(m.right).toBeGreaterThan(0.95); near(m.volume('GRANITE'), 0.2); // the holes next to it pass 2 m outside
  });
  it('steps the layers across a fault', () => {
    const wall = (x: number, z: number) => x - 125 - (z + 60) * 0.4, truth: Truth = (x, y, z) => { const t = roll(x, y) - 45 + (wall(x, z) > 0 ? -28 : 0); return z > t ? 'SAND' : z > t - 25 ? 'CLAY' : 'ROCK'; };
    const line = { xyz: [125 + 60 * 0.4, 80, 0, 125 - 24, 80, -120], closed: false }, layers = [{ kind: 'layer' as const, name: 'SAND' }, { kind: 'layer' as const, name: 'CLAY' }, { kind: 'base' as const, name: 'ROCK' }];
    const m = build(truth, [{ kind: 'fault', name: 'F1', lines: [line] }, ...layers]), without = build(truth, layers);
    expect(m.right).toBeGreaterThan(0.97); expect(m.right).toBeGreaterThan(without.right + 0.02);
    near(m.solid('CLAY'), 0.04, m.blocks('CLAY'));
  });
  it('does not step a layer that is younger than the fault', () => {
    const truth: Truth = (x, _y, z) => (z > -20 ? 'SAND' : z > (x > 130 ? -70 : -45) ? 'CLAY' : 'ROCK');
    const m = build(truth, [{ kind: 'layer', name: 'SAND' }, { kind: 'fault', name: 'F1', lines: [{ xyz: [130, 0, -10, 130, 240, -10], closed: false }] }, { kind: 'layer', name: 'CLAY' }, { kind: 'base', name: 'ROCK' }]); expect(m.right).toBeGreaterThan(0.99);
  });
  it('follows a steep vein that is offset by a fault, and stops it where holes miss it', () => {
    const truth: Truth = (x, y, z) => { const w = (x - 180 - z * 0.5 + (y > 125 ? 30 : 0)) / Math.hypot(1, 0.5); return Math.abs(w) < 2 && z < -10 ? 'QUARTZ' : 'HOST'; };
    const m = build(truth, [{ kind: 'fault', name: 'F1', dip: 90, dipDir: 0, lines: [{ xyz: [0, 125, -5, 240, 125, -5], closed: false }] }, { kind: 'vein', name: 'QUARTZ' }, { kind: 'base', name: 'HOST' }], { lean: 35, depth: 160, dz: 2 });
    const real = 4 * Math.hypot(1, 0.5) * 240 * 150; near(m.solid('QUARTZ'), 0.04, real); near(m.volume('QUARTZ'), 0.2); expect(m.right).toBeGreaterThan(0.99);
  });
  it('gives the same answer on a turned grid', () => {
    const list = [{ kind: 'fault' as const, name: 'F', dip: 70, dipDir: 90, points: [120, 100, -50] }, { kind: 'layer' as const, name: 'SAND' }, { kind: 'base' as const, name: 'ROCK' }], truth: Truth = (x, _y, z) => (z > (x > 120 - (z + 50) / Math.tan((70 * Math.PI) / 180) ? -70 : -40) ? 'SAND' : 'ROCK');
    const m = build(truth, list, { rot: 30 }), p = m.meshes[0].positions; const off: number[] = [];
    for (let i = 0; i < p.length; i += 3) { const [x, y, z] = [p[i], p[i + 1], p[i + 2]]; const [u, v] = toGrid({ ox: 3, oy: 3, rot: 30 }, x, y); if (u > 12 && u < 228 && v > 12 && v < 228 && z < -5 && x > -30 && x < 270 && y > -30 && y < 270 && Math.abs(x - 120) > 35) off.push(Math.abs(z - (x > 120 ? -70 : -40))); }
    off.sort((a, b) => a - b); expect(off.length).toBeGreaterThan(300); expect(off[off.length >> 1]).toBeLessThan(0.5);
  });
  it('says what it could not use', () => {
    const m = build((_x, _y, z) => (z > -40 ? 'SAND' : 'ROCK'), [{ kind: 'fault', name: 'F9' }, { kind: 'layer', name: 'SAND' }, { kind: 'vein', name: 'GOLD' }, { kind: 'base', name: 'ROCK' }]);
    expect(m.notes!.join()).toContain('F9 was left out'); expect(m.notes!.join()).toContain('GOLD was left out'); expect(m.right).toBeGreaterThan(0.99);
  });
  it('is held by drawn lines where there are no holes', () => {
    const truth: Truth = (x, _y, z) => (z > -40 - 25 * Math.exp(-(((x - 100) / 12) ** 2)) ? 'SAND' : 'ROCK'), xs = Array.from({ length: 41 }, (_, i) => 60 + i * 2);
    const lines = [40, 120, 200].map((y) => ({ xyz: xs.flatMap((x) => [x, y, -40 - 25 * Math.exp(-(((x - 100) / 12) ** 2))]), closed: false })), rest = [{ kind: 'base' as const, name: 'ROCK' }];
    const a = build(truth, [{ kind: 'layer', name: 'SAND' }, ...rest], { every: 80 }), b = build(truth, [{ kind: 'layer', name: 'SAND', lines }, ...rest], { every: 80 }); expect(b.right).toBeGreaterThan(a.right + 0.005);
  });
});
describe('faults from lines', () => {
  it('runs one line on a section straight through it, and one on the map straight down', () => {
    const a = faultFrame({ kind: 'fault', name: 'F', unit: -1, lines: [{ xyz: [], closed: false }] }, [[0, 0, 0], [50, 0, -50]])!, b = faultFrame({ kind: 'fault', name: 'F', unit: -1, lines: [{ xyz: [], closed: false }] }, [[0, 0, 0], [50, 0, -2]])!;
    expect(a.W.map((v) => +v.toFixed(3) + 0)).toEqual([0.707, 0, 0.707]); expect(Math.abs(b.W[1])).toBeCloseTo(1, 5);
    expect(dipNormal(45, 90).map((v) => +v.toFixed(3) + 0)).toEqual([0.707, 0, 0.707]);
  });
});

it('guesses a dyke met lengthwise as a vein, and an uneven body as an intrusion', () => {
  const hole = (a: number, dyke: number, body: number) => [{ code: 'A', from: 0, to: a }, { code: 'D', from: a, to: a + dyke }, { code: 'A', from: a + dyke, to: a + 60 + dyke }, { code: 'I', from: a + 60 + dyke, to: a + 60 + dyke + body }, { code: 'A', from: a + 60 + dyke + body, to: 300 }];
  const list = guessOrder([hole(20, 40, 20), hole(30, 42, 90), hole(25, 38, 45), hole(40, 41, 120), hole(35, 39, 30), hole(28, 40, 70), hole(22, 43, 100)]);
  expect(list.find((e) => e.code === 'D')!.kind).toBe('vein'); expect(list.find((e) => e.code === 'I')!.kind).toBe('intrusion'); expect(list[list.length - 1]).toMatchObject({ code: 'A', kind: 'base' });
});
