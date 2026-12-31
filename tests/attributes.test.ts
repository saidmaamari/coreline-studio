import { beforeEach, describe, expect, it, vi } from 'vitest';
import { boxAt, cad } from './help/cad';
import type { LinesLayer, PointsLayer } from '../src/core/types';

vi.stubGlobal('window', { setTimeout: () => 0 });
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');
const { arrangeLines, hasTable, tableOf } = await import('../src/attributes');
const { traceLines } = await import('../src/core/layers');
const edit = await import('../src/ui/edit');

const file = () => cad([...boxAt([0, 0, 400], [10, 20, 5]), ...boxAt([50, 0, 420], [2, 2, 2], 1), [1, 2, [[0, 0, 7], [30, 0, 7], [30, 40, 7]]]], { name: 'Ore.dxf' });
const layer = () => state.mapLayers[0] as LinesLayer;
beforeEach(() => {
  const p = emptyProject('T');
  p.collars.push({ holeId: 'H10', x: 1, y: 2, z: 500, depth: 100, azimuth: 0, dip: -90, extra: { Rig: 'R7' } }, { holeId: 'H2', x: 6, y: 2, z: 510, depth: 50, azimuth: 90, dip: -60, extra: {} });
  state.setProject(p);
  state.addMapLayer(file());
});

describe('attribute table', () => {
  it('has a line for each feature of a CAD file, and a click on it means that feature', () => {
    const t = tableOf({ kind: 'layer', id: 'L' })!, col = (n: string) => t.heads.findIndex((q) => q.name === n);
    expect(t.lines).toHaveLength(3);
    expect(t.lines.map((l) => l.cells[col('Volume')])).toEqual([expect.closeTo(1000, 6), expect.closeTo(8, 6), null]);
    expect(t.lines.map((l) => l.cells[col('CAD layer')])).toEqual(['G0', 'G1', 'G2']);
    expect(t.lines[1].cells[col('Highest')]).toBe(422);
    state.pick(t.lines[1].target!, false, t.lines[1].piece);
    expect(state.partsOf('L')[0].group).toBe(1);
  });
  it('lists samples with what they hold, and leaves out empty columns', () => {
    state.addMapLayer({ id: 'S', kind: 'points', name: 'Soil', source: 'soil.csv', visible: true, opacity: 1, columns: [{ name: 'Cu', kind: 'numeric', unit: 'ppm' }, { name: 'Note', kind: 'categorical' }], rows: [{ name: 'A', x: 1, y: 1, z: null, values: { Cu: 5, Note: null } }] } as PointsLayer);
    const t = tableOf({ kind: 'layer', id: 'S' })!;
    expect(t.heads.map((q) => q.name)).toEqual(['Name', 'X', 'Y', 'Cu']);
    expect(t.lines[0].piece).toEqual({ id: 'S', row: 0 });
  });
  it('finds words, sorts names by their numbers and keeps empty cells last', () => {
    const t = tableOf({ kind: 'hole', id: 'H2' })!, rig = t.heads.findIndex((q) => q.name === 'Rig'), names = (l: ReturnType<typeof arrangeLines>) => l.map((q) => q.cells[0]);
    expect(names(arrangeLines(t, '', 0, false))).toEqual(['H2', 'H10']);
    expect(names(arrangeLines(t, 'r7', null, false))).toEqual(['H10']);
    for (const down of [false, true]) expect(names(arrangeLines(t, '', rig, down))).toEqual(['H10', 'H2']);
  });
  it('knows what has no table', () => { expect(hasTable({ kind: 'section' })).toBe(false); expect(tableOf({ kind: 'layer', id: 'gone' })).toBeNull(); });
});

describe('hide and isolate one layer of a CAD file', () => {
  it('hides only the CAD layer that was clicked, and Show all brings it back', () => {
    state.pick({ kind: 'layer', id: 'L' }, false, { id: 'L', group: 1 });
    edit.hide();
    expect(layer().visible).toBe(true); expect(layer().hiddenGroups).toEqual([1]); expect(edit.anyHidden()).toBe(true);
    edit.showAll();
    expect(layer().hiddenGroups ?? []).toEqual([]);
  });
  it('isolates it', () => {
    state.pick({ kind: 'layer', id: 'L' }, false, { id: 'L', group: 1 });
    edit.isolate();
    expect(layer().visible).toBe(true); expect([...layer().hiddenGroups!].sort()).toEqual([0, 2]);
  });
  it('hides the whole file when the whole file is selected', () => {
    state.setTarget({ kind: 'layer', id: 'L' }); edit.hide();
    expect(layer().visible).toBe(false);
  });
});

it('a section knows which line or face each piece of a trace comes from', () => {
  const tr = traceLines(cad([[0, 0, [[-1, 5, 0], [1, 5, 0]]], [2, 0, [[-1, 0, 0], [1, 0, 0], [1, 0, 4]]], [0, 0, [[0, 1, 0], [0, 2, 0]]]]), (x) => x, 0.5, (_x, y, z) => [y, z], (_x, _y, z) => z);
  expect(tr.ptItems).toEqual([0]); expect(tr.segItems).toEqual([1, 2]); expect(tr.segs).toHaveLength(10);
});
