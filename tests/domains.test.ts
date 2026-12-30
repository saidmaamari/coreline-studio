import { describe, expect, it } from 'vitest';
import { checkModel, runModel, type Aniso, type GridDef, type ModelRequest } from '../src/model/engine';
import { compositeInRuns } from '../src/core/intervals';
import { blocksFrom, insideOf, solidsOf } from '../src/io/solids';
import { raise, solidLayer } from '../src/core/makeSolid';

const EVEN: Aniso = { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 };
// Rich rock (2 %) west of x = 100, poor rock (0.1 %) east of it. Upright holes every 20 m, a sample every 5 m, with some noise.
function ground(over: Partial<ModelRequest> = {}): ModelRequest {
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], v: number[] = [], hole: number[] = [], of: number[] = [];
  let h = 0;
  for (let x = 10; x < 200; x += 20) for (let y = 10; y < 100; y += 20) { h++; for (let z = 2.5; z < 50; z += 5) { xs.push(x); ys.push(y); zs.push(z); hole.push(h); const rich = x < 100; of.push(rich ? 0 : 1); v.push((rich ? 2 : 0.1) * (1 + 0.2 * Math.sin(x * 1.7 + y * 2.3 + z * 0.9))); } }
  const grid: GridDef = { ox: 2.5, oy: 2.5, oz: 2.5, nx: 40, ny: 20, nz: 10, dx: 5, dy: 5, dz: 5 }, blocks = new Float32Array(8000).map((_, i) => (i % 40 < 20 ? 0 : 1));
  return { kind: 'grade', method: 'ok', xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(v), categories: [], grid, aniso: EVEN, neighbours: 12, perHole: 3, power: 2, maxDist: 40, topCut: null, surface: null, isoLevels: [], smooth: 0, hole: Int32Array.from(hole), len: new Float32Array(v.length).fill(5), domains: { list: [{ name: 'Rich', code: 0 }, { name: 'Poor', code: 1 }], blocks, of: Int32Array.from(of), soft: 0 }, ...over };
}
const at = (r: { values: Float32Array }, side: 0 | 1, ix: number) => { let s = 0, n = 0; for (let i = side * 0 + ix; i < 8000; i += 40) { s += r.values[i]; n++; } return s / n; };

describe('Grade kept inside parts of the ground', () => {
  it('does not carry grade across a hard contact, and does without parts', () => {
    const req = ground(), hard = runModel(req, () => {}), free = runModel({ ...req, domains: undefined }, () => {});
    for (const m of ['ok', 'idw'] as const) { const r = runModel({ ...req, method: m }, () => {}); expect(Math.min(...Array.from(r.values).filter((_, i) => i % 40 < 20))).toBeGreaterThan(1.5); expect(Math.max(...Array.from(r.values).filter((_, i) => i % 40 >= 20))).toBeLessThan(0.13); }
    expect(at(free, 1, 20)).toBeGreaterThan(0.3); // the leak this is made for
    expect(at(hard, 1, 20)).toBeLessThan(0.13);
    expect(hard.domains!.map((d) => [d.name, d.samples, d.blocks])).toEqual([['Rich', 250, 4000], ['Poor', 250, 4000]]);
    expect(hard.domains![0].mean).toBeCloseTo(2, 1);
  });
  it('leaves parts empty that are not asked for', () => {
    const req = ground(), r = runModel({ ...req, domains: { ...req.domains!, list: [{ name: 'Rich', code: 0 }] } }, () => {});
    expect(r.values.every((v, i) => Number.isNaN(v) === i % 40 >= 20)).toBe(true);
  });
  it('uses samples just across a soft contact, and no others', () => {
    const req = ground(), soft = (d: number) => runModel({ ...req, domains: { ...req.domains!, soft: d } }, () => {});
    // The nearest rich holes stand 10 m from the contact.
    expect(at(soft(5), 1, 20)).toBeCloseTo(at(runModel(req, () => {}), 1, 20), 6);
    expect(at(soft(12), 1, 20)).toBeGreaterThan(0.3);
    expect(at(soft(12), 1, 39)).toBeLessThan(0.13);
  });
  it('takes the top cut of each part from its own samples', () => {
    const r = runModel(ground({ topCutShare: 0.5 }), () => {});
    expect(r.domains![0].topCut!).toBeGreaterThan(1.8); expect(r.domains![1].topCut!).toBeLessThan(0.12);
  });
  it('gives the same answer on a turned grid', () => {
    const base = ground(), off = (i: number, k: number) => 3 * Math.sin(base.hole![i] * k), req = { ...base, xs: base.xs.map((v, i) => v + off(i, 12.9)), ys: base.ys.map((v, i) => v + off(i, 7.7)) }; // moved a little, so no two samples are equally far
    const a = 30, c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180), g = req.grid;
    const turn = (i: number): [number, number] => { const u = req.xs[i] - g.ox, v = req.ys[i] - g.oy; return [g.ox + u * c + v * s, g.oy - u * s + v * c]; };
    const xs = req.xs.map((_, i) => turn(i)[0]), ys = req.ys.map((_, i) => turn(i)[1]), fit = { aniso: { ...EVEN, azimuth: 90, ratioMinor: 0.5 }, nugget: 0.01, sill: 0.1, range: 60 }, list = req.domains!.list.map((d) => ({ ...d, fit }));
    const flat = runModel({ ...req, domains: { ...req.domains!, list } }, () => {}), rot = runModel({ ...req, xs, ys, grid: { ...g, rot: a }, domains: { ...req.domains!, list: list.map((d) => ({ ...d, fit: { ...fit, aniso: { ...fit.aniso, azimuth: 90 + a } } })) } }, () => {});
    for (let i = 0; i < 8000; i += 37) expect(rot.values[i]).toBeCloseTo(flat.values[i], 4);
    expect(rot.domains![0].aniso.azimuth).toBeCloseTo(90 + a, 6);
  });
});

describe('Composites inside runs', () => {
  const rows = [{ holeId: 'A', from: 0, to: 4, values: { Cu: 1 } }, { holeId: 'A', from: 4, to: 5, values: { Cu: 9 } }, { holeId: 'A', from: 5, to: 10, values: { Cu: 2 } }];
  it('never mixes two runs and keeps a thin one', () => {
    const c = compositeInRuns(rows, 'Cu', [{ from: 0, to: 4, code: 0 }, { from: 4, to: 4.5, code: 1 }, { from: 4.5, to: 10, code: 2 }], 2);
    expect(c.map((q) => [q.from, q.to, q.code])).toEqual([[0, 2, 0], [2, 4, 0], [4, 4.5, 1], ...[0, 1, 2].map((i) => [4.5 + (i * 5.5) / 3, 4.5 + ((i + 1) * 5.5) / 3, 2])]);
    expect(c[2].value).toBe(9);
    expect(c.reduce((s, q) => s + q.value * (q.to - q.from), 0)).toBeCloseTo(4 + 9 + 10, 9);
  });
  it('leaves out pieces without results', () => { expect(compositeInRuns(rows, 'Cu', [{ from: 8, to: 14, code: 0 }], 2).map((q) => q.from)).toEqual([8]); });
});

describe('Inside a solid', () => {
  it('agrees with the blocks of the same solid', () => {
    const [s] = solidsOf(solidLayer('a', 'Pit', raise([[0, 0], [100, 10], [80, 90], [40, 40], [5, 80]], 0, 30), '#fff', '')), has = insideOf(s);
    const g: GridDef = { ox: -8.3, oy: -9.1, oz: -4, nx: 40, ny: 38, nz: 12, dx: 3, dy: 3, dz: 3.3 }, b = blocksFrom([s], [0], g);
    let differ = 0, inside = 0;
    b.forEach((v, i) => { const q = has(g.ox + (i % 40) * 3, g.oy + (Math.floor(i / 40) % 38) * 3, g.oz + Math.floor(i / 1520) * 3.3); if (q) inside++; if (q !== v >= 0) differ++; });
    expect(inside).toBeGreaterThan(1000); expect(differ).toBeLessThan(inside * 0.002);
  });
});

describe('Typed variogram and top cut', () => {
  it('are used as they are', () => {
    const req = ground({ domains: undefined }), fit = { aniso: EVEN, nugget: 0.5, sill: 0.4, range: 33 }, r = runModel({ ...req, fit }, () => {});
    expect([r.variogram!.nugget, r.variogram!.sill, r.variogram!.range]).toEqual([0.5, 0.4, 33]);
    expect(r.variogram!.dirs!.length).toBe(3); expect(r.variogram!.dirs![0].lags.length).toBeGreaterThan(2);
    // All nugget: every sample found weighs the same, so blocks are flatter than with none.
    const spread = (q: number[]) => Math.max(...q) - Math.min(...q), part = (v: Float32Array) => Array.from(v).filter((_, i) => i % 40 < 8);
    expect(spread(part(runModel({ ...req, fit: { ...fit, nugget: 1, sill: 1e-6 } }, () => {}).values))).toBeLessThan(spread(part(runModel({ ...req, fit: { ...fit, nugget: 0, sill: 1 } }, () => {}).values)));
    expect(Math.max(...runModel({ ...req, topCut: 1 }, () => {}).values)).toBeLessThanOrEqual(1);
  });
  it('shows a longer range along the direction the grade runs', () => {
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], v: number[] = [], hole: number[] = [];
    let h = 0;
    for (let x = 0; x < 200; x += 10) for (let y = 0; y < 200; y += 10) { h++; for (let z = 0; z < 20; z += 5) { xs.push(x); ys.push(y); zs.push(z); hole.push(h); v.push(1 + Math.sin(x / 15) + 0.2 * Math.sin(y / 60)); } } // runs north
    const [north, east] = runModel(ground({ domains: undefined, xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(v), hole: Int32Array.from(hole), len: undefined, aniso: { ...EVEN } }), () => {}).variogram!.dirs!;
    expect(north.gamma[4]).toBeLessThan(east.gamma[4] * 0.2);
  });
});

describe('Model check', () => {
  it('reports the average of the model, of the samples, and of hidden holes', () => {
    const req = ground(), m = runModel(req, () => {}), c = checkModel({ req, values: m.values, cross: true }, () => {});
    const sum = (v: Float64Array) => v.reduce((s, q) => s + q, 0), [e, n, z] = c.rows;
    expect([sum(e.blocks), sum(n.blocks), sum(z.blocks)]).toEqual([8000, 8000, 8000]);
    expect(sum(e.model) / 8000).toBeCloseTo(m.values.reduce((s, v) => s + v, 0) / 8000, 4);
    expect(sum(e.near) / sum(e.model)).toBeCloseTo(1, 1);
    expect(sum(e.metres)).toBe(2500);
    expect(c.real.length + c.alone).toBe(500);
    for (let i = 0; i < c.real.length; i += 7) { expect(c.real[i]).toBe(req.values[c.sample[i]]); expect(Math.abs(c.made[i] - (c.part[i] ? 0.1 : 2))).toBeLessThan(c.part[i] ? 0.03 : 0.5); }
  });
  it('really hides the hole it predicts', () => {
    const req = ground({ domains: undefined }), v = req.values.slice(), odd = req.hole![100];
    for (let i = 0; i < v.length; i++) if (req.hole![i] === odd) v[i] = 50;
    const c = checkModel({ req: { ...req, values: v }, values: new Float32Array(8000).fill(1), cross: true }, () => {}), own = Array.from(c.sample, (s, i) => (req.hole![s] === odd ? c.made[i] : -1)).filter((q) => q >= 0);
    expect(own.length).toBeGreaterThan(0); expect(Math.max(...own)).toBeLessThan(5);
  });
  it('finds a model that is too rich', () => {
    const req = ground(), m = runModel(req, () => {}), c = checkModel({ req, values: m.values.map((v) => v * 1.2), cross: false }, () => {}), s = (v: Float64Array) => v.reduce((a, b) => a + b, 0);
    expect(s(c.rows[2].model) / s(c.rows[2].near)).toBeGreaterThan(1.12); expect(c.real.length).toBe(0);
  });
  it('leaves out samples with no other hole in reach', () => {
    const req = ground({ domains: undefined, maxDist: 15 }), c = checkModel({ req, values: new Float32Array(8000).fill(1), cross: true }, () => {});
    expect(c.alone).toBe(500);
  });
});

describe('Fitted variogram', () => {
  it('follows the samples in all three directions', () => {
    // Values that change over about 60 m sideways and 6 m up and down.
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], v: number[] = [], hole: number[] = [];
    let h = 0;
    for (let x = 0; x < 160; x += 10) for (let y = 0; y < 160; y += 10) { h++; for (let z = 0; z < 40; z += 2) { xs.push(x); ys.push(y); zs.push(z); hole.push(h); v.push(3 + Math.sin(x / 20 + 1) * Math.cos(y / 20) + Math.sin(z / 2 + x / 40)); } }
    const g = runModel(ground({ domains: undefined, xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(v), hole: Int32Array.from(hole), len: undefined, aniso: { ...EVEN, ratioMinor: 0.1 } }), () => {}).variogram!, up = g.dirs![2], level = Math.max(...up.gamma);
    expect(g.nugget + g.sill).toBeGreaterThan(level * 0.5); expect(g.nugget + g.sill).toBeLessThan(level * 1.5);
  });
});
