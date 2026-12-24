import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';
import type { GridDef } from '../src/model/engine';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { classesOf, countAreas, source } = await import('../src/compare');
const { tallyInside, tallyLevels } = await import('../src/core/blockReport');
const { benchesFor, volumeByClass } = await import('../src/core/mine');
const { gridCorners } = await import('../src/core/grid');
const { through } = await import('../src/models');
const { tonnesOf } = await import('../src/views/modelReport');
const { buildDemo } = await import('../src/demo/load');
type Pt = [number, number];
const vol = (c: { volume: number }[]) => c.reduce((s, q) => s + q.volume, 0);

describe('counting one model', () => {
  const g: GridDef = { ox: 5, oy: 5, oz: 2.5, dx: 10, dy: 10, dz: 5, nx: 2, ny: 1, nz: 4 };
  const cu = Float32Array.from([1, 0.1, 1, 0.1, 0.5, NaN, 0.5, 0.1]), dens = Float32Array.from([3, 2, 3, 2, 2.5, 2, 2.5, 2]);
  it('splits blocks that a level cuts, and leaves out blocks without a value', () => {
    const [[low, high]] = tallyLevels(g, [{ values: cu, breaks: [0.3] }], dens, null, [{ lo: 0, hi: 10 }, { lo: 8, hi: 20 }]);
    expect([low[0].volume, low[1].volume]).toEqual([1000, 1000]);
    expect([high[0].volume, high[1].volume]).toEqual([700, 1200]); // 2 m of the second layer, then two whole layers
    expect(high[1].metal / high[1].volume).toBeCloseTo((200 * 1 + 1000 * 0.5) / 1200, 6);
    expect(tonnesOf(high[1])).toBeCloseTo(200 * 3 + 1000 * 2.5, 4);
  });
  it('counts only the part inside an outline, also when the grid is turned', () => {
    const t: GridDef = { ...g, rot: 30 }, whole = gridCorners(t), half = whole.map(([x, y], i): Pt => (i === 1 || i === 2 ? [(x + whole[i === 1 ? 0 : 3][0]) / 2, (y + whole[i === 1 ? 0 : 3][1]) / 2] : [x, y]));
    const n = (o: Pt[] | null) => tallyLevels(t, [{ values: cu, breaks: [0.3] }], null, o, [{ lo: 0, hi: 20 }])[0][0].map((c) => c.volume);
    expect(n(null)).toEqual([1500, 2000]);
    n(whole).forEach((v, i) => expect(v).toBeCloseTo([1500, 2000][i], 6));
    n(half).forEach((v, i) => expect(v).toBeCloseTo([0, 2000][i], 6));
  });
  it('shows rock without a grade on its own, so every rock adds up', () => {
    const codes = Float32Array.from([0, 1, 0, 1, 0, 1, NaN, 1]), t = tallyInside(g, codes, 2, { values: cu, breaks: [0.3] }, null, null, { lo: 0, hi: 20 });
    expect(t.map((q) => q.map((c) => c.volume))).toEqual([[0, 1500, 0], [1500, 0, 500], [0, 500, 0]]);
  });
  it('does not invent tonnes without density', () => {
    expect(tonnesOf({ volume: 10, metal: 1, mass: 0, massVolume: 0, massMetal: 0 })).toBeNull();
  });
});

describe('the demo, both models and every column', () => {
  let p: Project;
  beforeAll(async () => { p = await buildDemo(); state.setProject(p); });
  it('gives the same numbers as Compare and the layouts, and the benches add up to the whole', () => {
    for (const m of state.builtModels()) {
      const g = m.attrs[0].result.grid, lo = g.oz - g.dz / 2, hi = g.oz + (g.nz - 0.5) * g.dz, benches = benchesFor(state.benching, lo, hi);
      const box = gridCorners(g) as Pt[], bench = benches[Math.floor(benches.length / 2)];
      for (const a of m.attrs) {
        const v = through(m, a.meta.field)!, k = classesOf(v), col = { values: k.source(v).values, breaks: k.breaks };
        const [all, one] = tallyLevels(g, [col], m.density, null, [{ lo, hi }, bench])[0], ref = countAreas(v, [{ id: 'x', name: '', outline: box }], bench, k)!;
        one.forEach((c, i) => { expect(c.volume).toBeCloseTo(ref.classes[i].volume, 2); expect(c.metal).toBeCloseTo(ref.classes[i].metal, 1); });
        const per = tallyLevels(g, [col], m.density, null, benches)[0];
        all.forEach((c, i) => expect(per.reduce((s, q) => s + q[i].volume, 0)).toBeCloseTo(c.volume, 1));
        expect(vol(all)).toBeGreaterThan(0);
      }
    }
  });
  it('grade inside rock types adds up to the grade table', () => {
    const m = state.builtModels()[0], cu = through(m, 'assays::Cu_pct')!, lith = through(m, 'lithology::Lith')!, g = cu.result!.grid, k = classesOf(cu), r = classesOf(lith), l = { lo: 350, hi: 360 };
    const t = tallyInside(g, r.source(lith).values, r.names.length, { values: source(cu).values, breaks: k.breaks }, m.density, null, l), ref = volumeByClass(source(cu), gridCorners(g) as Pt[], l.lo, l.hi, k.breaks);
    ref.classes.forEach((c, i) => expect(t.reduce((s, q) => s + q[i].volume, 0)).toBeCloseTo(c.volume, 1));
  });
});
