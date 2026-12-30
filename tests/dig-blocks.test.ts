import { beforeAll, describe, expect, it, vi } from 'vitest';
import { digCornersCsv, digDxf, digStats, digTableCsv, sharedArea, snapTo, sumDig, type FieldBlock } from '../src/core/digBlocks';
import { volumeByClass, type Pt } from '../src/core/mine';
import type { Project } from '../src/core/types';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { digSetup, digLine, statsOf } = await import('../src/dig');
const { sanitiseProject } = await import('../src/store/sanitise');
const { History, restore, snap } = await import('../src/core/history');
const { buildDemo } = await import('../src/demo/load');

const sq = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
// Four blocks of 10 x 10 x 5 m in a row: 2%, 1%, 0.1% and one without a value.
const grid = { ox: 5, oy: 5, oz: 2.5, nx: 4, ny: 1, nz: 1, dx: 10, dy: 10, dz: 5 };
const values = Float32Array.of(2, 1, 0.1, NaN), density = Float32Array.of(3, 3, 2, 2);
const count = (o: Pt[], d: number | 'model' | null) => digStats(volumeByClass({ grid, values, density: d === 'model' ? density : null }, o, 0, 5, [0.5]), d);

describe('tonnes, grade and dilution', () => {
  it('counts the waste inside an ore outline by tonnes', () => {
    const s = count(sq(0, 0, 30, 10), 'model'); // 1500 t at 2, 1500 t at 1, 1000 t at 0.1
    expect(s.volume).toBeCloseTo(1500); expect(s.tonnes).toBeCloseTo(4000);
    expect(s.grade).toBeCloseTo(4600 / 4000, 4); expect(s.below).toBeCloseTo(0.25);
    expect(s.ore).toBeCloseTo(3000); expect(s.oreGrade).toBeCloseTo(1.5);
  });
  it('uses one density, or cubic metres without any', () => {
    expect(count(sq(0, 0, 30, 10), 2.5).tonnes).toBeCloseTo(3750);
    const s = count(sq(0, 0, 30, 10), null);
    expect(s.tonnes).toBeNull(); expect(s.below).toBeCloseTo(1 / 3); expect(s.ore).toBeCloseTo(1000);
  });
  it('tells how much of an outline has no blocks', () => {
    expect(count(sq(20, 0, 40, 10), 2).empty).toBeCloseTo(0.5);
    const none = count(sq(30, 0, 40, 10), 2);
    expect(none.grade).toBeNull(); expect(none.below).toBeNull(); expect(none.empty).toBeCloseTo(1);
  });
  it('adds blocks up to the same as one outline over all of them', () => {
    const one = count(sq(0, 0, 30, 10), 'model'), sum = sumDig([count(sq(0, 0, 13, 10), 'model'), count(sq(13, 0, 30, 10), 'model')]);
    for (const k of ['volume', 'tonnes', 'grade', 'below', 'ore', 'oreGrade'] as const) expect(sum[k]).toBeCloseTo(one[k]!, 3);
  });
});

describe('outlines beside each other', () => {
  it('share no ground when they only touch', () => {
    expect(sharedArea(sq(0, 0, 10, 10), sq(10, 0, 20, 10))).toBe(0);
    expect(sharedArea(sq(0, 0, 10, 10), sq(8, 5, 20, 20))).toBeCloseTo(10, 1);
  });
  it('take hold of corners first, then of edges', () => {
    const o = [sq(0, 0, 10, 10)];
    expect(snapTo([10.5, 9.4], o, 1)).toEqual([10, 10]);
    expect(snapTo([10.5, 5], o, 1)).toEqual([10, 5]);
    expect(snapTo([12, 5], o, 1)).toBeNull();
  });
});

describe('files for the field', () => {
  const list: FieldBlock[] = [{ name: 'RAK-480-01', kind: 'ore', outline: sq(0, 0, 30, 10), lo: 0, hi: 5, area: 300, stats: count(sq(0, 0, 30, 10), 2) }, { name: 'منطقة 2', kind: 'waste', outline: sq(30, 0, 40, 10), lo: 0, hi: 5, area: 100, stats: null }];
  it('have one line for each block and for each corner', () => {
    const t = digTableCsv(list, '%', 0.5).trim().split(/\r?\n/);
    expect(t).toHaveLength(3); expect(t[1]).toContain('RAK-480-01,Ore,0,5,300,1500,3000,1.0333,33.3');
    expect(digCornersCsv(list).trim().split(/\r?\n/)).toHaveLength(9);
  });
  it('are a DXF with a closed outline for each block, in plain letters', () => {
    const d = digDxf(list, '%'), rows = d.trimEnd().split('\r\n');
    expect(rows.length % 2).toBe(0); // pairs of code and value
    expect(rows.filter((r) => r === 'POLYLINE')).toHaveLength(2); expect(rows.filter((r) => r === 'VERTEX')).toHaveLength(8);
    expect(rows.slice(-2)).toEqual(['0', 'EOF']); expect(d).toMatch(/^[\x20-\x7e\r\n]*$/);
  });
});

describe('in a project', () => {
  let p: Project;
  beforeAll(async () => { p = await buildDemo(); state.setProject(p); });
  it('are counted on the chosen model and cut-off, kept in the file, and undone', () => {
    const set = digSetup(), { ox, oy, oz, dz } = set.m!.result!.grid;
    const h = new History(snap(p, state.models, null));
    p.areas = [{ id: 'd1', name: 'A', outline: [[ox, oy], [ox + 200, oy], [ox + 200, oy + 200], [ox, oy + 200]], lo: oz, hi: oz + dz, dig: 'ore' }];
    p.settings = { ...p.settings, digModel: set.base!.id, digField: set.m!.meta!.field, digFrom: 9 };
    expect(digSetup().from).toBe(9);
    expect(statsOf(p.areas[0])!.volume).toBeGreaterThanOrEqual(0); expect(digLine(p.areas[0])).toMatch(/^Ore/);
    const back = sanitiseProject(JSON.parse(JSON.stringify({ ...p, areas: [...p.areas, { ...p.areas[0], id: 'd2', dig: 'x' }] })));
    expect(back.areas!.map((a) => a.dig)).toEqual(['ore', undefined]); expect(back.settings!.digFrom).toBe(9);
    h.record(snap(p, state.models, null), null, () => 'x', 0);
    const s = h.back()!; restore({ p, models: state.models, section: null }, s.parts, s.before);
    expect(p.areas ?? []).toHaveLength(0);
  });
});
