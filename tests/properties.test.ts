import { beforeEach, describe, expect, it, vi } from 'vitest';
import { boxAt, cad } from './help/cad';
import type { PointsLayer } from '../src/core/types';

vi.stubGlobal('window', { setTimeout: () => 0 });
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');
const { sheetOf, sheetText, boxTable } = await import('../src/properties');
const { pieceAt } = await import('../src/io/parts');
const { groundOf } = await import('../src/ground');

const val = (k: string) => sheetOf()?.rows.find((r) => r[0] === k)?.[1];
const two = () => cad([...boxAt([100, 200, 400], [10, 20, 5]), ...boxAt([300, 200, 420], [2, 2, 2], 1), [1, 1, [[0, 0, 7], [30, 0, 7], [30, 40, 7]]]], { name: 'Ore.dxf' });

beforeEach(() => {
  const p = emptyProject('T');
  p.collars.push({ holeId: 'H1', x: 10, y: 20, z: 500, depth: 100, azimuth: 0, dip: -90, extra: { Rig: 'R7' } }, { holeId: 'H2', x: 60, y: 20, z: 510, depth: 50, azimuth: 90, dip: -60, extra: {} });
  p.tables.push({ id: 'a', name: 'Assays', role: 'assay', columns: [{ name: 'Cu', kind: 'numeric', unit: '%' }, { name: 'Rock', kind: 'categorical' }], rows: [{ holeId: 'H1', from: 0, to: 10, values: { Cu: 1, Rock: 'A' } }, { holeId: 'H1', from: 10, to: 40, values: { Cu: 2, Rock: 'B' } }] });
  p.settings = { density: 2.5 };
  state.setProject(p);
  state.addMapLayer(two());
});

describe('properties of what is selected', () => {
  it('has nothing to say when nothing is selected', () => { expect(sheetOf()).toBeNull(); });

  it('gives volume, levels and size of the solid that was clicked, not of the whole file', () => {
    const l = state.mapLayers[0] as ReturnType<typeof two>;
    state.pick({ kind: 'layer', id: 'L' }, false, pieceAt(l, 4));
    const s = sheetOf()!;
    expect(s.title).toBe('Solid in G0');
    expect(val('Highest level')).toBe('405.00 m'); expect(val('Lowest level')).toBe('400.00 m');
    expect(val('Volume')).toBe('1,000.0 m³'); expect(val('Tonnes')).toBe('2,500 t at 2.5 t/m³');
    expect(val('File')).toBe('Ore.dxf'); expect(val('CAD layer')).toBe('G0'); expect(val('Corners')).toBe('8');
    expect(boxTable(s.box!)).toEqual([{ axis: 'X', min: '100.00', max: '110.00', size: '10.00' }, { axis: 'Y', min: '200.00', max: '220.00', size: '20.00' }, { axis: 'Z', min: '400.00', max: '405.00', size: '5.00' }]);
    expect(groundOf(state.targets, true)).toMatchObject({ minX: 100, maxX: 110, minZ: 400, maxZ: 405 });
    expect(groundOf(state.targets)).toMatchObject({ minX: 0, maxX: 302 });
    expect(sheetText(s)).toContain('Z\t400.00\t405.00\t5.00');
  });
  it('describes the whole file, and what is in each CAD layer', () => {
    state.pick({ kind: 'layer', id: 'L' });
    expect(val('Type')).toBe('CAD file with 2 solids, 1 polygon');
    expect(val('Volume')).toBe('1,008.0 m³');
    expect(sheetOf()!.sections[0].rows.map((r) => r[0])).toEqual(['G0', 'G1']);
  });
  it('adds and takes away parts of one file with Shift', () => {
    const l = state.mapLayers[0] as ReturnType<typeof two>, t = { kind: 'layer' as const, id: 'L' };
    state.pick(t, false, pieceAt(l, 0)); state.pick(t, true, pieceAt(l, 12));
    expect(state.targets).toHaveLength(1); expect(state.partsOf('L')).toHaveLength(2);
    expect(val('Volume')).toBe('1,008.0 m³');
    state.pick(t, true, pieceAt(l, 0));
    expect(val('Volume')).toBe('8.00 m³');
    state.pick(t, true, pieceAt(l, 12));
    expect(state.targets).toHaveLength(0);
  });
  it('forgets which part was meant when the file is changed', () => {
    const l = state.mapLayers[0] as ReturnType<typeof two>;
    state.pick({ kind: 'layer', id: 'L' }, false, pieceAt(l, 0));
    state.updateMapLayer('L', { xyz: l.xyz.map((v) => v + 1) });
    expect(state.partsOf('L')).toEqual([]);
    expect(val('Volume')).toBe('1,008.0 m³');
  });
  it('gives area and length of a polygon', () => {
    const l = state.mapLayers[0] as ReturnType<typeof two>;
    state.pick({ kind: 'layer', id: 'L' }, false, pieceAt(l, 24));
    expect([val('Type'), val('Area'), val('Length around'), val('Volume')]).toEqual(['Polygon', '600.0 m²', '120.00 m', undefined]);
  });

  it('gives a hole its collar, end and averages weighted by length', () => {
    state.pick({ kind: 'hole', id: 'H1' });
    expect(val('Level at the end')).toBe('400.00 m');
    const [attr, avg] = sheetOf()!.sections;
    expect(attr.rows).toEqual([['Rig', 'R7']]);
    expect(avg.rows).toEqual([['Cu', '1.75 % (1 to 2)'], ['Rock', 'B (75% of 2 codes)']]);
  });
  it('adds up several holes', () => {
    state.setTargets([{ kind: 'hole', id: 'H1' }, { kind: 'hole', id: 'H2' }]);
    expect([val('Holes'), val('Metres drilled'), val('Highest level')]).toEqual(['2', '150.00 m', '510.00 m']);
  });
  it('gives an area its volume, or says that it has no levels', () => {
    state.project!.areas = [{ id: 'A', name: 'D1', outline: [[0, 0], [10, 0], [10, 10], [0, 10]], lo: 400, hi: 405, dig: 'ore' }, { id: 'B', name: 'Free', outline: [[0, 0], [10, 0], [10, 10]] }];
    state.pick({ kind: 'area', id: 'A' });
    expect([val('Type'), val('Volume'), val('Area')]).toEqual(['Dig block', '500.0 m³', '100.0 m²']);
    state.pick({ kind: 'area', id: 'B' });
    expect(val('Levels')).toContain('level you pick'); expect(boxTable(sheetOf()!.box!)).toHaveLength(2);
    state.setTargets([{ kind: 'area', id: 'A' }, { kind: 'layer', id: 'L' }]);
    expect(val('Volume together')).toBe('1,508.0 m³');
  });
  it('shows every column of a sample, and the spread of all of them', () => {
    const l: PointsLayer = { id: 'S', kind: 'points', name: 'Soil', source: 'soil.csv', visible: true, opacity: 1, columns: [{ name: 'Au', kind: 'numeric', unit: 'ppb' }, { name: 'Type', kind: 'categorical' }], rows: [{ name: 's1', x: 1, y: 2, z: 30, values: { Au: 5, Type: 'soil' } }, { name: 's2', x: 5, y: 2, z: 40, values: { Au: 15, Type: 'rock' } }] };
    state.addMapLayer(l);
    state.pick({ kind: 'layer', id: 'S' }, false, { id: 'S', row: 1 });
    expect(sheetOf()!.title).toBe('s2'); expect(sheetOf()!.sections[0].rows[0].slice(0, 2)).toEqual(['Au', '15 ppb']);
    state.pick({ kind: 'layer', id: 'S' });
    expect(sheetOf()!.sections[0].rows[0][1]).toBe('10 ppb (5 to 15)');
  });
  it('describes an elevation surface and planned holes', () => {
    state.addMapLayer({ id: 'D', kind: 'dem', name: 'Topo', source: 'topo.tif', visible: true, opacity: 1, ox: 0, oy: 0, dx: 10, dy: 10, nx: 2, ny: 2, z: Float32Array.from([1, 2, 3, NaN]), zmin: 1, zmax: 3 });
    state.pick({ kind: 'layer', id: 'D' });
    expect([val('Highest level'), val('Mean level'), val('Area with heights')]).toEqual(['3.00 m', '2.00 m', '300.0 m²']);
    state.project!.planned = [{ id: 'P', name: 'P1', x: 0, y: 0, z: 100, depth: 50, azimuth: 0, dip: -90, type: 'RC', color: '#fff' }];
    state.pick({ kind: 'planned', id: 'P' });
    expect(val('Level at the end')).toBe('50.00 m');
  });
});
