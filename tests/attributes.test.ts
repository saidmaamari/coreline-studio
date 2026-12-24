import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';
import type { Pt } from '../src/core/mine';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { compareNow, pickPair, classesOf, countAreas } = await import('../src/compare');
const { adopt, packed, sharedAttrs, through } = await import('../src/models');
const { areaRange, lineInside, volumeByClass } = await import('../src/core/mine');
const { autoBlockMap, openBlockCsv, plainName, readBlocks, unitFactor, unitIn } = await import('../src/io/blockModel');
const { entryFromBlocks, matchField } = await import('../src/ui/blockImport');
const { makeLayout } = await import('../src/layout/make');
const { fillFields, pagePick, tableOf } = await import('../src/layout/draw');
const { buildDemo } = await import('../src/demo/load');
type Entry = ReturnType<typeof adopt>;

const CU = 'assays::Cu_pct', LITH = 'lithology::Lith', RQD = 'model::RQD';
let p: Project;
const reserve = () => state.models.find((m) => m.id === 'demo-reserve')!;
/** A second model on the same blocks, holding only some of the columns. */
const second = (...fields: string[]): Entry => adopt({ ...reserve(), id: 'gc', name: 'GC', imported: false, density: null, visible: false, shown: undefined, meta: null, result: null, attrs: reserve().attrs.filter((a) => fields.includes(a.meta.field)).map((a) => ({ ...a, result: { ...a.result, values: a.result.values.slice() } })) });
/** The user picks both sides in Compare. */
const versus = (b: Entry) => { state.models.push(b); state.compare.a = 'demo-reserve'; state.compare.b = b.id; };
const sum = (r: { classes: { volume: number }[] }) => r.classes.reduce((s, c) => s + c.volume, 0);

beforeEach(async () => {
  if (!p) {
    p = await buildDemo();
    const m = (p.models as Entry[])[0], cu = m.attrs[0];
    m.attrs.push({ ...cu, meta: { ...cu.meta, field: RQD, label: 'RQD (%)' }, result: { ...cu.result, values: cu.result.values.map((v) => v * 50) } }); // a column no hole has
    p.models = [m];
    p.collars = p.collars.filter((c) => c.team !== 'gc');
  }
  p.layouts = [];
  p.areas = [{ id: 'A', name: 'Area 1', outline: [[431900, 2620900], [432000, 2620900], [432000, 2621000], [431900, 2621000]], lo: 352, hi: 367 }, { id: 'B', name: 'Area 2', outline: [[432010, 2620900], [432040, 2620900], [432040, 2620940]] }];
  p.ui = {};
  state.setProject(p);
  state.clearSlice();
});

describe('models with several columns', () => {
  it('shows one column at a time and keeps the rest', () => {
    const m = reserve();
    expect(m.attrs.map((a) => a.meta.field)).toEqual([CU, 'assays::Au_ppm', LITH, 'lithology::Weathering', RQD]);
    state.setAttr(m.id, LITH);
    expect([m.kind, m.meta!.label]).toEqual(['geology', 'Lith']);
    expect(through(m, CU)!.kind).toBe('grade');
    expect(m.kind).toBe('geology');
    expect(state.field(RQD)).toMatchObject({ column: 'RQD', kind: 'numeric', unit: '%' });
  });
  it('is saved once per column and comes back as it was; older one-column models still open', () => {
    state.setAttr('demo-reserve', LITH);
    const back = adopt(structuredClone(packed(reserve())));
    expect([back.meta!.field, back.attrs.length]).toEqual([LITH, 5]);
    expect(packed(reserve()).result === reserve().result).toBe(true); // the same blocks, not a copy; for the version that knew one column
    const a = reserve().attrs[0], old = adopt({ id: 'x', kind: 'grade', name: 'Old', visible: true, result: a.result, meta: a.meta, settings: null, summary: '' } as unknown as Entry);
    expect(old.attrs).toHaveLength(1);
    expect(old.meta!.field).toBe(CU);
  });
});

describe('comparing like with like', () => {
  it('offers the columns both models hold first', () => {
    versus(second(CU, LITH));
    expect(sharedAttrs(reserve(), state.models[1]).filter((s) => s.ok).map((s) => s.field)).toEqual([CU, LITH]);
    expect(pickPair().field).toBe(CU);
    expect(pickPair().note).toBeNull();
    expect(compareNow({ field: 'assays::Nothing' })).toBe('nothing-shared');
  });
  it('counts only the heights both models cover', () => {
    const b = second(CU), g = b.attrs[0].result.grid, n = g.nx * g.ny;
    b.attrs[0].result = { ...b.attrs[0].result, grid: { ...g, oz: g.oz + 10 * g.dz, nz: g.nz - 10 }, values: b.attrs[0].result.values.slice(10 * n) };
    adopt(b); versus(b);
    const c = compareNow();
    if (typeof c === 'string') throw new Error(c);
    expect(c.lo).toBe(g.oz + 9.5 * g.dz);
    expect(c.ore.volume[1]).toBeCloseTo(c.ore.volume[0], 0);
  });
  it('starts with nothing chosen, and never picks for the user', () => {
    state.models.push(second(CU));
    expect(compareNow()).toBe('not-chosen');
    expect([pickPair().a, pickPair().b]).toEqual([null, null]);
  });
  it('compares any data with any data, with a note when they are different things', () => {
    versus(second(LITH));
    state.compare.field = CU; state.compare.fieldB = LITH;
    const c = compareNow();
    if (typeof c === 'string') throw new Error(c);
    expect(c.kind).toBe('mixed');
    expect(c.note).toContain('two different things');
    const side = (i: 0 | 1) => c.rows.filter((r) => r.only === i);
    expect(side(0).length).toBeGreaterThan(0); expect(side(1).length).toBeGreaterThan(0);
    for (const i of [0, 1] as const) for (const r of side(i)) { expect(r.volume[1 - i]).toBe(0); expect(r.grade).toEqual([null, null]); }
    expect(side(1).reduce((s, r) => s + r.volume[1], 0)).toBeGreaterThan(0);
    state.models.pop(); versus(second('assays::Au_ppm'));
    state.compare.fieldB = 'assays::Au_ppm';
    const g = compareNow();
    if (typeof g === 'string') throw new Error(g);
    expect(g.kind).toBe('grade');
    expect(g.note).toContain('two different things');
  });
  it('compares rock types by code, whatever order each model lists them in', () => {
    const b = second(LITH), r = b.attrs[0].result, n = r.categories.length;
    b.attrs[0].result = { ...r, categories: [...r.categories].reverse(), values: r.values.map((v) => (v < 0 ? v : n - 1 - v)) };
    adopt(b);
    versus(b);
    state.compare.field = LITH; state.compare.area = 'A';
    const c = compareNow();
    if (typeof c === 'string') throw new Error(c);
    expect(c.kind).toBe('geology');
    for (const row of c.rows) expect(row.volume[1]).toBeCloseTo(row.volume[0], 3);
    expect(c.ore.volume[0]).toBeGreaterThan(0);
    expect(c.rows.every((q) => q.grade[0] === null)).toBe(true);
  });
});

describe('areas with a top and a bottom', () => {
  it('counts only between them, and only inside the picked level', () => {
    const m = reserve(), k = classesOf(m), full = state.fullRange(), a = state.areas[0];
    expect(sum(countAreas(m, [a], full, k)!)).toBeCloseTo(100 * 100 * 15, 1);
    expect(sum(countAreas(m, [a], { lo: 360, hi: 370 }, k)!)).toBeCloseTo(100 * 100 * 7, 1);
    expect(countAreas(m, [a], { lo: 370, hi: 380 }, k)).toBeNull();
    expect(sum(countAreas(m, [a], full, k)!)).toBeCloseTo(sum(volumeByClass(k.source(m), a.outline as Pt[], 352, 367, k.breaks)), 6);
    expect(areaRange({}, { lo: 1, hi: 2 })).toEqual({ lo: 1, hi: 2 });
  });
  it('says so when the area is not at this level', () => {
    versus(second(CU));
    state.compare.area = 'A';
    state.setSlice(400, 405);
    expect(compareNow()).toBe('off-level');
  });
  it('hides one area without the other', () => {
    state.setAreasShown(false, 'A');
    expect(state.shownAreas.map((a) => a.id)).toEqual(['B']);
    state.setAreasShown(true);
    expect(state.shownAreas).toHaveLength(2);
  });
  it('finds where a section line crosses, also twice through a U shape', () => {
    const U: Pt[] = [[0, 0], [30, 0], [30, 30], [20, 30], [20, 10], [10, 10], [10, 30], [0, 30]];
    expect(lineInside(U, [15, 20], 90, 100).map((q) => q.map((v) => Math.round(v)))).toEqual([[-15, -5], [5, 15]]);
    expect(lineInside(U, [15, 5], 90, 10).map((q) => q.map((v) => Math.round(v)))).toEqual([[-10, 10]]);
  });
  it('knows which holes and samples are inside', () => {
    state.setInArea('A');
    const s = state.scope()!;
    expect(s.holes.size).toBeGreaterThan(0);
    expect(s.holes.size).toBeLessThan(p.collars.length);
    const rows = p.tables[0].rows.filter((r) => s.has(r.holeId, r.from, r.to));
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) { const q = state.positionAt(r.holeId, (r.from + r.to) / 2)!; expect(q.z).toBeGreaterThanOrEqual(352); expect(q.z).toBeLessThanOrEqual(367); expect(q.x).toBeGreaterThanOrEqual(431900); expect(q.x).toBeLessThanOrEqual(432000); }
    state.areas[0].hi = 353;
    expect(state.scope()!.holes.size).toBeLessThanOrEqual(s.holes.size); // follows the new depth
    state.setInArea(null);
    expect(state.scope()).toBeNull();
  });
});

describe('importing every column', () => {
  const csv = ['X,Y,Z,DX,DY,DZ,CU_PPM,Rock,Zone,Density,Tonnes', ...[0, 1, 2, 3].map((i) => [i * 5, 0, 0, 5, 5, 5, i ? i * 1000 : -99, i === 3 ? '' : i ? 'dio' : 'AND', i + 1, 2.7, 9].join(','))].join('\n');
  it('reads names whatever the unit, and changes units to match the holes', () => {
    expect([plainName('CU_PPM'), plainName('Copper %'), plainName('Cu_pct'), plainName('Lithology'), plainName('Au g/t')]).toEqual(['cu', 'cu', 'cu', 'lith', 'au']);
    expect([unitIn('CU_PPM'), unitIn('Cu_pct'), unitIn('Au_gpt'), unitIn('RQD')]).toEqual(['ppm', '%', 'g/t', null]);
    expect(unitFactor('ppm', '%')).toBeCloseTo(1e-4, 10);
    expect(unitFactor('ppm', 'g/t')).toBe(1);
    expect(unitFactor(null, '%')).toBeNull();
  });
  it('sorts numbers from codes and keeps them on the same blocks', () => {
    const f = openBlockCsv(csv)!, m = autoBlockMap(f);
    expect(m.attrs.map((a) => [f.headers[a.col], a.kind])).toEqual([['CU_PPM', 'numeric'], ['Rock', 'categorical'], ['Zone', 'categorical']]);
    const cols = m.attrs.map((a) => { const name = f.headers[a.col], q = matchField(name, a.kind, state.fields()); return { ...a, name, on: true, ref: q?.ref ?? '', factor: name === 'CU_PPM' ? 1e-4 : undefined }; });
    const e = entryFromBlocks(readBlocks(f, { ...m, attrs: cols }), 'R', cols, 'r.csv');
    expect(e.attrs.map((a) => a.meta.field)).toEqual([CU, LITH, 'model::Zone']);
    expect(e.attrs[0].result.values[0]).toBeNaN();
    expect(e.attrs[0].result.values[2]).toBeCloseTo(0.2, 6);
    expect(Array.from(e.attrs[1].result.values, (v) => e.attrs[1].result.categories[v] ?? null)).toEqual(['AND', 'DIO', 'DIO', null]);
  });
});

describe('layouts from the model window', () => {
  const view: [number, number, number, number] = [431950, 2620950, 432050, 2621010];
  it('opens on what the model window shows, and counts the ground on the map', () => {
    state.showModel('demo-reserve');
    const l = makeLayout('one', view), t = l.items.find((i) => i.type === 'table')!, pick = pagePick(l, reserve())!;
    expect(l.area).toBe('*');
    const [x, y] = [pick.areas[0].outline.map((q) => q[0]), pick.areas[0].outline.map((q) => q[1])];
    expect(Math.min(...x)).toBeLessThanOrEqual(view[0]); expect(Math.max(...x)).toBeGreaterThanOrEqual(view[2]);
    expect(Math.min(...y)).toBeLessThanOrEqual(view[1]); expect(Math.max(...y)).toBeGreaterThanOrEqual(view[3]);
    expect(Math.max(...x) - Math.min(...x)).toBeLessThan(440); // not the whole model
    if (t.type !== 'table' || typeof tableOf(l, t) === 'string') throw new Error();
    expect(fillFields(l, '{map1}, {level}')).toBe('Reserve model, Cu_pct (%), all levels');
  });
  it('opens on the area that is selected, with its own depth', () => {
    state.setTargets([{ kind: 'area', id: 'A' }]);
    const l = makeLayout('one', view);
    expect(l.area).toBe('A');
    expect(fillFields(l, '{level}')).toMatch(/^352 to 3\d\d m$/);
  });
  it('shows rock types in the table and legend when the map does', () => {
    state.setAttr('demo-reserve', LITH);
    state.showModel('demo-reserve');
    const l = makeLayout('one', view), t = l.items.find((i) => i.type === 'table')!;
    if (t.type !== 'table') throw new Error();
    const g = tableOf(l, t);
    if (typeof g === 'string') throw new Error(g);
    expect(g.head).toEqual(['Reserve model', 'Volume, m³', 'Share']);
    expect(g.rows.map((r) => r.c[0])).toContain('DIO');
  });
});
