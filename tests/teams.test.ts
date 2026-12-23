import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { IntervalTable, LinesLayer, Project } from '../src/core/types';
import type { ModelEntry } from '../src/state';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { compareNow, pickPair } = await import('../src/compare');
const { ZONES } = await import('../src/models');
const { addIntervals } = await import('../src/core/merge');
const { blocksFrom, gridAround, linesFromObj, solidsOf } = await import('../src/io/solids');
const { linesFromEntities } = await import('../src/io/layers');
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
  beforeAll(async () => { p = await buildDemo(); state.setProject(p); });
  it('has both teams, each with its own holes and model', () => {
    expect(state.teamCount('exp')).toBe(95);
    expect(state.teamCount('gc')).toBeGreaterThan(500);
    expect(state.reserveModel()!.attrs.map((a) => a.meta.label)).toEqual(['Cu_pct (%)', 'Au_ppm (g/t)', 'Lith', 'Weathering']);
    expect(state.gcModel()!.attrs).toHaveLength(7);
    const q = pickPair();
    expect([q.a!.role, q.b!.role]).toEqual(['reserve', 'gc']);
    expect(q.attrs.filter((s) => s.ok)).toHaveLength(4);
    state.setHolesShown(false, 'gc');
    expect(state.shownCollars()).toHaveLength(95);
    state.setHolesShown(true, 'gc');
  });
  it('shows what close drilling is for: the grade control model is nearer the true grade, on the same ground', () => {
    const at = (m: ModelEntry, x: number, y: number, z: number) => { const g = m.attrs[0].result.grid, i = Math.floor((x - g.ox) / g.dx + 0.5), j = Math.floor((y - g.oy) / g.dy + 0.5), k = Math.floor((z - g.oz) / g.dz + 0.5); return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? NaN : m.attrs[0].result.values[(k * g.ny + j) * g.nx + i]; };
    const r = state.reserveModel()!, m = state.gcModel()!, g = m.attrs[0].result.grid;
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
  it('keeps a replaced reserve model, under a name that tells it apart', () => {
    const old = state.reserveModel()!, next: ModelEntry = { ...old, id: 'next', role: undefined };
    state.models.push(next);
    state.setRole('next', 'reserve');
    expect([state.reserveModel()!.id, old.role, old.name, next.name]).toEqual(['next', undefined, 'Earlier reserve model', 'Reserve model']);
    state.models.pop(); old.name = 'Reserve model'; state.setRole(old.id, 'reserve');
  });
  it('compares grade zones with a model that has the grade itself', () => {
    const m = state.gcModel()!, cu = m.attrs[0], { breaks, names } = state.materials(cu.meta.field), field = ZONES + cu.meta.field;
    const values = cu.result.values.map((v) => (Number.isNaN(v) || v < breaks[0] ? -1 : 0)), z: ModelEntry = { ...m, id: 'z', role: undefined, attrs: [{ kind: 'geology', meta: { ...cu.meta, field, label: 'Cu_pct zones', unit: '' }, result: { ...cu.result, kind: 'geology', values, categories: [names[1]] } }] };
    state.models.push(z);
    state.compare.a = 'z'; state.compare.b = m.id;
    const c = compareNow({ field, level: null });
    if (typeof c === 'string') throw new Error(c);
    expect(c.rows.map((q) => q.name)).toContain(names[3]);
    const all = c.rows.filter((q) => q.name !== names[0]).reduce((s, q) => [s[0] + q.volume[0], s[1] + q.volume[1]], [0, 0]);
    expect(all[0]).toBeGreaterThan(0);
    expect(all[1]).toBeCloseTo(all[0], 0);
  });
});
