import { describe, expect, it } from 'vitest';
import { grouped, rescaled, validateProject } from '../src/core/validate';
import type { Collar, DemLayer, LinesLayer, Project } from '../src/core/types';

const collar = (holeId: string, x = 100, y = 100, z = 50, set = 'a'): Collar => ({ holeId, x, y, z, depth: 100, azimuth: 0, dip: -90, extra: {}, set });
const project = (o: Partial<Project> = {}): Project => ({ id: 'p', name: 'P', crs: null, created: 0, updated: 0, collars: [collar('A')], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} }, holeSets: [{ id: 'a', name: 'Exploration' }], ...o });
const dem = (z: number): DemLayer => ({ id: 'd', kind: 'dem', name: 'Survey', source: '', visible: true, opacity: 1, ox: 0, oy: 0, dx: 100, dy: 100, nx: 11, ny: 11, z: new Float32Array(121).fill(z), zmin: z, zmax: z });
const lines = (xyz: number[]): LinesLayer => ({ id: 'l', kind: 'lines', name: 'Pit', source: '', visible: true, opacity: 1, xyz: new Float64Array(xyz), starts: new Uint32Array([0, xyz.length / 3]), kinds: new Uint8Array(1), group: new Uint16Array(1), groupNames: ['0'], groupColors: ['#fff'], draped: false, bbox: [xyz[0], xyz[1], xyz[2], xyz[3], xyz[4], xyz[5]] });
const of = (p: Project, kind: string) => validateProject(p).filter((i) => i.kind === kind);

describe('checks after an import', () => {
  it('finds gaps between samples, one line for each hole', () => {
    const t = (rows: [number, number][]) => project({ tables: [{ id: 't', name: 'Assays', role: 'assay', columns: [], rows: rows.map(([from, to]) => ({ holeId: 'A', from, to, values: {} })) }] });
    const [g, ...none] = of(t([[20, 30], [0, 10], [10, 12], [31, 40]]), 'Gaps in Assays');
    expect(none).toEqual([]); expect(g.message).toBe('2 gaps, 9 m in all. The first is from 12 to 20 m'); expect(g.at).toBe(16);
    expect(of(t([[0, 10], [10, 20]]), 'Gaps in Assays')).toEqual([]);
    expect(of(t([[0, 30], [5, 10], [30, 40]]), 'Gaps in Assays')).toEqual([]); // a short one inside a long one leaves no gap
  });
  it('finds sudden bends, not natural ones', () => {
    const s = (l: [number, number, number][]) => project({ surveys: l.map(([depth, azimuth, dip]) => ({ holeId: 'A', depth, azimuth, dip })) }), bends = (l: [number, number, number][]) => of(s(l), 'Sudden bends in surveys');
    const typo = bends([[0, 90, -60], [30, 91, -61], [60, 191, -61], [90, 92, -62], [120, 93, -62]]);
    expect(typo).toHaveLength(1); expect(typo[0].message).toMatch(/^Turns 4\d° between 30 and 60 m: azimuth 91 to 191/);
    expect(bends([[0, 350, -60], [30, 2, -61], [60, 12, -63]])).toEqual([]); // through north
    expect(bends([[0, 10, -89.5], [30, 200, -89.6]])).toEqual([]); // the azimuth of a vertical hole says little
    expect(bends([[0, 0, -60], [3, 0, -61], [6, 0, -60]])).toEqual([]);
    expect(bends([[30, 0, -60], [30, 0, -80]])[0].message).toBe('Two surveys at 30 m point 20° apart');
  });
  it('finds collars off the ground, and says it once when a whole dataset is off', () => {
    const at = (zs: number[]) => of(project({ collars: zs.map((z, i) => collar(`H${i}`, 100 + i, 100, z)), mapLayers: [dem(50)] }), 'Collars off the ground');
    expect(at([50, 52, 50, 49, 50, 71]).map((i) => [i.holeId, i.message])).toEqual([['H5', 'Collar at 71 m is 21.0 m above Survey']]);
    const all = at([20, 20.4, 19.8, 20.1, 20]); expect(all).toHaveLength(1); expect(all[0].message).toMatch(/about 30\.0 m below Survey.*zero/);
    const pit = at([20, 30, 40, 45, 50, 50]); expect(pit).toHaveLength(1); expect(pit[0].severity).toBe('info');
    expect(of(project({ collars: [collar('A', 9999)], mapLayers: [dem(0)] }), 'Collars off the ground')).toEqual([]);
  });
  it('finds a drawing in feet and puts it right', () => {
    const ft = 1 / 0.3048, l = lines([90 * ft, 90 * ft, 10 * ft, 110 * ft, 110 * ft, 20 * ft]), p = project({ collars: [collar('A', 50000, 80000), collar('B', 50200, 80200)] });
    l.xyz = Float64Array.from([50050, 80050, 10, 50150, 80150, 20], (v) => v * ft); l.bbox = Array.from(l.xyz) as LinesLayer['bbox']; p.mapLayers = [l];
    const [i] = of(p, 'Drawings in another unit'); expect(i.scale).toBe(0.3048); expect(i.message).toMatch(/feet/);
    Object.assign(l, rescaled(l, i.scale!)); expect(l.xyz[0]).toBeCloseTo(50050, 6); expect(l.bbox[5]).toBeCloseTo(20, 9);
    expect(validateProject(p).filter((q) => q.layer)).toEqual([]);
  });
  it('lists the serious ones first', () => { expect(grouped(validateProject(project({ collars: [collar('A'), collar('A'), { ...collar('B'), depth: 0 }] }))).map((g) => g.severity)).toEqual(['error', 'warning']); });
});
