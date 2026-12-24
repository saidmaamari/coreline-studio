import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { IntervalTable, LinesLayer, Project } from '../src/core/types';
import type { ModelEntry } from '../src/state';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { classesOf, countAreas } = await import('../src/measure');
const { through, ZONES } = await import('../src/models');
const { addIntervals } = await import('../src/core/merge');
const { blocksFrom, gridAround, linesFromObj, solidsOf } = await import('../src/io/solids');
const { linesFromEntities } = await import('../src/io/layers');
const { gridCorners } = await import('../src/core/grid');
const { buildDemo } = await import('../src/demo/load');
const { geology, E0, N0 } = await import('../src/demo/synth');

/** Triangulated box as an OBJ object. */
const boxObj = (name: string, a: number[], b: number[], from: number) => {
  const v = [[a[0], a[1], a[2]], [b[0], a[1], a[2]], [b[0], b[1], a[2]], [a[0], b[1], a[2]], [a[0], a[1], b[2]], [b[0], a[1], b[2]], [b[0], b[1], b[2]], [a[0], b[1], b[2]]];
  const f = [[1, 2, 3, 4], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, 8]];
  return [`o ${name}`, ...v.map((q) => `v ${q.join(' ')}`), ...f.map((q) => `f ${q.map((i) => i + from).join(' ')}`)].join('\n');
};

describe('solids from a wireframe', () => {
  const l = linesFromObj(`${boxObj('Low grade', [0, 0, 0], [40, 30, 20], 0)}\n${boxObj('High grade', [10, 10, 5], [20, 20, 15], 8)}`, 'ore.obj', 'x', ['#fff']);
  it('measures closed solids and puts the inner one inside the outer one', () => {
    const s = solidsOf(l);
    expect(s.map((q) => [q.name, q.closed, Math.round(q.volume)])).toEqual([['Low grade', true, 24000], ['High grade', true, 1000]]);
    const g = gridAround(s, 5), v = blocksFrom(s, [0, 1], g), n = (c: number) => v.filter((q) => q === c).length * 125;
    expect([g.nx, g.ny, g.nz]).toEqual([8, 6, 4]);
    expect([n(0), n(1)]).toEqual([23000, 1000]);
  });
  it('notices a surface with a gap', () => {
    const open: LinesLayer = { ...l, starts: l.starts.slice(0, -1), kinds: l.kinds.slice(0, -1), group: l.group.slice(0, -1) };
    expect(solidsOf(open)[1].closed).toBe(false);
  });
  it('reads polyface meshes, the usual wireframe in a DXF', () => {
    const v = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]].map(([x, y, z]) => ({ x, y, z, threeDPolylineMesh: true })), f = [[1, 2, 3], [1, 2, 4], [2, 3, 4], [1, 3, 4]].map(([faceA, faceB, faceC]) => ({ x: 0, y: 0, z: 0, faceA, faceB, faceC }));
    const s = solidsOf(linesFromEntities([{ type: 'POLYLINE', layer: 'ORE', isPolyfaceMesh: true, vertices: [...v, ...f] }] as never, 'a.dxf'));
    expect(s[0].closed).toBe(true);
    expect(s[0].volume / (1000 / 6)).toBeCloseTo(1, 1);
  });
});

describe('adding the mine\'s results', () => {
  const table = (): IntervalTable => ({ id: 'assays', name: 'Assays', role: 'assay', columns: [{ name: 'Cu_pct', kind: 'numeric', unit: '%' }], rows: [{ holeId: 'A', from: 0, to: 2, values: { Cu_pct: 1 } }] });
  it('puts copper in the copper column whatever the lab calls it, and adds new elements', () => {
    const t = [table()], m = addIntervals(t, { id: 'n', name: 'GC', role: 'assay', columns: [{ name: 'CU_PPM', kind: 'numeric', unit: 'ppm' }, { name: 'Fe_pct', kind: 'numeric', unit: '%' }], rows: [{ holeId: 'RC1', from: 0, to: 2.5, values: { CU_PPM: 5000, Fe_pct: 4 } }] });
    expect(t).toHaveLength(1);
    expect(m.added).toEqual(['Fe_pct']);
    expect(t[0].rows[1].values).toEqual({ Cu_pct: 0.5, Fe_pct: 4 });
  });
  it('adds later lab results to the same samples, and never mixes in samples that do not line up', () => {
    const t = [table()];
    addIntervals(t, { id: 'n', name: 'Later', role: 'assay', columns: [{ name: 'CuAS_ratio', kind: 'numeric' }], rows: [{ holeId: 'A', from: 0, to: 2, values: { CuAS_ratio: 60 } }] });
    expect(t[0].rows).toEqual([{ holeId: 'A', from: 0, to: 2, values: { Cu_pct: 1, CuAS_ratio: 60 } }]);
    addIntervals(t, { id: 'n2', name: 'Other', role: 'assay', columns: [{ name: 'Cu_pct', kind: 'numeric', unit: '%' }], rows: [{ holeId: 'A', from: 1, to: 3, values: { Cu_pct: 9 } }] });
    expect(t).toHaveLength(2);
  });
});

describe('the demo', () => {
  let p: Project;
  const model = (id: string) => state.models.find((m) => m.id === id)!;
  beforeAll(async () => { p = await buildDemo(); state.setProject(p); });
  it('opens with its two sets of holes and two models', () => {
    expect(state.setCount('exp')).toBe(95);
    expect(state.setCount('gc')).toBeGreaterThan(500);
    expect(model('demo-reserve').attrs.map((a) => a.meta.label)).toEqual(['Cu_pct (%)', 'Au_ppm (g/t)', 'Lith', 'Weathering']);
    expect(model('demo-gc').attrs).toHaveLength(7);
    expect(state.layers.map((l) => [l.name, l.items])).toEqual([['Exploration', ['set:exp', 'structures', 'model:demo-reserve']], ['Grade control', ['set:gc', 'model:demo-gc']]]);
    state.setHolesShown(false, 'gc');
    expect(state.shownCollars()).toHaveLength(95);
    state.setHolesShown(true, 'gc');
  });
  it('shows what close drilling is for: the grade control model is nearer the true grade, on the same ground', () => {
    const at = (m: ModelEntry, x: number, y: number, z: number) => { const g = m.attrs[0].result.grid, i = Math.floor((x - g.ox) / g.dx + 0.5), j = Math.floor((y - g.oy) / g.dy + 0.5), k = Math.floor((z - g.oz) / g.dz + 0.5); return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? NaN : m.attrs[0].result.values[(k * g.ny + j) * g.nx + i]; };
    const r = model('demo-reserve'), m = model('demo-gc'), g = m.attrs[0].result.grid;
    let n = 0, er = 0, eg = 0;
    for (let k = 0; k < g.nz; k += 2) for (let j = 0; j < g.ny; j += 2) for (let i = 0; i < g.nx; i += 2) {
      const x = g.ox + i * g.dx, y = g.oy + j * g.dy, z = g.oz + k * g.dz, a = at(r, x, y, z), b = at(m, x, y, z);
      if (Number.isNaN(a) || Number.isNaN(b)) continue;
      const t = geology(x - E0, y - N0, z, 0).cu;
      n++; er += (a - t) ** 2; eg += (b - t) ** 2;
    }
    expect(n).toBeGreaterThan(5000);
    expect(Math.sqrt(eg / n)).toBeLessThan(Math.sqrt(er / n) * 0.7);
  });
  it('reads grade zones from a model that has the grade itself, with the same volumes', () => {
    const m = model('demo-gc'), ref = m.attrs[0].meta.field, cu = through(m, ref)!, zones = through(m, ZONES + ref)!, { names } = state.materials(ref);
    const box = [{ id: '*', name: '', outline: gridCorners(m.attrs[0].result.grid) }], full = state.fullRange(), a = countAreas(cu, box, full, classesOf(cu))!, b = countAreas(zones, box, full, classesOf(zones))!;
    expect(classesOf(zones).names).toEqual(names);
    a.classes.forEach((c, i) => expect(b.classes[i].volume).toBeCloseTo(c.volume, 0));
  });
});
