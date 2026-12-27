import { describe, expect, it, vi } from 'vitest';
import { columnColours, holeValues, shortNames, valueText } from '../src/core/values';
import type { IntervalRow, IntervalTable, Project } from '../src/core/types';
import { placeValues } from '../src/views/values';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');

const row = (from: number, to: number, values: IntervalRow['values']): IntervalRow => ({ holeId: 'A', from, to, values });
const col = (table: string, column: string, name: string, rows: IntervalRow[]) => ({ table, column, name, numeric: column !== 'Lith', rows });

describe('values written along a hole', () => {
  const assays = [row(4, 6, { Cu: 0.3, Au: '<0.01' }), row(6, 8, { Cu: null, Au: 0.12 }), row(8, 10, { Cu: null, Au: '' })];
  const logging = [row(0, 5, { Lith: 'OVB' }), row(5, 28, { Lith: 'SED' })];
  it('gives each sample once, with the depths it was measured over and the value as imported', () => {
    expect(holeValues([col('a', 'Au', 'Au', assays)], true).map((v) => [v.a, v.b, v.text])).toEqual([[4, 6, '4–6 m  Au <0.01'], [6, 8, '6–8 m  Au 0.12']]);
    expect(holeValues([col('a', 'Cu', 'Cu', assays)], false).map((v) => v.text)).toEqual(['Cu 0.3']);
  });
  it('puts wider logging beside the shorter samples, and on its own where there are none', () => {
    const v = holeValues([col('a', 'Cu', 'Cu', assays), col('l', 'Lith', 'Lith', logging)], true);
    expect(v.map((q) => [q.a, q.b, q.text])).toEqual([[0, 4, '0–5 m  OVB'], [4, 6, '4–6 m  Cu 0.3  OVB / SED'], [6, 28, '5–28 m  SED']]);
  });
  it('never averages or splits a sample', () => {
    const v = holeValues([col('a', 'Cu', 'Cu', [row(0, 1, { Cu: 1 }), row(1, 2, { Cu: 2 })]), col('b', 'Au', 'Au', [row(0, 1.5, { Au: 5 }), row(1.5, 3, { Au: 7 })])], false);
    expect(v.map((q) => q.text)).toEqual(['Cu 1  Au 5', 'Cu 2  Au 5 / 7', 'Au 7']);
  });
  it('names a number in a text column, since a code alone says nothing', () => {
    expect(holeValues([col('l', 'Lith', 'Lith', [row(0, 1, { Lith: '12' }), row(1, 2, { Lith: 'SED' })])], false).map((v) => v.text)).toEqual(['Lith 12', 'SED']);
  });
  it('keeps each column apart so it can have its own colour', () => {
    expect(holeValues([col('a', 'Cu', 'Cu', assays), col('a', 'Au', 'Au', assays)], true)[1].parts).toEqual([{ col: -1, text: '6–8 m' }, { col: 1, text: 'Au 0.12' }]);
    expect(columnColours(['a', 'b', 'c', 'd'], ['b', 'd'], 3)).toEqual([1, 0]);
    expect(columnColours(['a', 'b', 'c', 'd'], ['a', 'd'], 3)).toEqual([0, 1]);
  });
  it('leaves out rows without a length', () => { expect(holeValues([col('a', 'Cu', '', [row(3, 3, { Cu: 1 }), row(5, 4, { Cu: 1 })])], true)).toEqual([]); });
  it('keeps whole numbers and trims long decimals', () => {
    expect([12345.678, 0.123456, 0.00012345, 2, 0, -1.23456].map(valueText)).toEqual(['12346', '0.1235', '0.0001234', '2', '0', '-1.235']);
  });
  it('shortens column names only while they stay apart', () => {
    const f = (column: string, table = 'Assays') => ({ column, table: { id: table, name: table } as IntervalTable });
    expect(shortNames([f('Cu_pct'), f('Au (g/t)'), f('Lith')])).toEqual(['Cu', 'Au', 'Lith']);
    expect(shortNames([f('Cu_pct'), f('Cu_ppm')])).toEqual(['Cu_pct', 'Cu_ppm']);
    expect(shortNames([f('Cu_pct'), f('Cu_pct', 'Lab 2')])).toEqual(['Assays Cu_pct', 'Lab 2 Cu_pct']);
  });
});

describe('where values are written', () => {
  const spot = (x: number, y: number, rank = 0) => ({ x, y, w: 40, parts: [], rank });
  it('never lets one value cover another or a hole name, and counts those that wait', () => {
    const r = placeValues([spot(0, 0, 2), spot(10, 5, 1), spot(0, 30), spot(200, 0)], [{ x: 190, y: 0, w: 30 }]);
    expect(r.shown.map((s) => [s.x, s.y])).toEqual([[0, 30], [10, 5]]);
    expect(r.waiting).toBe(2);
  });
});

describe('the choice of values', () => {
  const project = (): Project => ({ ...emptyProject('t'), collars: [{ holeId: 'A', x: 0, y: 0, z: 100, depth: 10, azimuth: 0, dip: -90, extra: {} }],
    tables: [{ id: 'a', name: 'Assays', role: 'assay', columns: [{ name: 'Cu_pct', kind: 'numeric', unit: '%' }, { name: 'Rock', kind: 'categorical' }], rows: [row(0, 2, { Cu_pct: 0.5, Rock: 'SED' })] }] });
  it('starts switched off, then follows the colours until columns are chosen', () => {
    state.setProject(project());
    expect(state.showValues).toBe(false);
    expect(state.valueFields().map((f) => f.column)).toEqual(['Cu_pct']);
    state.colorBy = 'a::Rock';
    expect(state.valuesOf('A').map((v) => v.text)).toEqual(['0–2 m  SED']);
    state.valueRefs = ['a::Rock', 'a::Cu_pct'];
    expect(state.valuesOf('A').map((v) => v.text)).toEqual(['0–2 m  Cu 0.5  SED']);
  });
  it('comes back with the project, and ignores what it cannot read', () => {
    const p = project();
    state.setProject(p);
    Object.assign(state, { showValues: true, valueRefs: ['a::Rock'], valueDepths: false });
    state.snapshotInto(p);
    state.setProject(p);
    expect([state.showValues, state.valueRefs, state.valueDepths]).toEqual([true, ['a::Rock'], false]);
    state.setProject({ ...project(), ui: { values: { on: 'x', fields: 7 } as never } });
    expect([state.showValues, state.valueRefs, state.valueDepths]).toEqual([false, null, true]);
  });
  it('shows new numbers after the data is edited', () => {
    const p = project();
    state.setProject(p);
    expect(state.valuesOf('A')[0].text).toBe('0–2 m  Cu 0.5');
    p.tables[0].rows[0].values.Cu_pct = 0.9;
    state.dataChanged();
    expect(state.valuesOf('A')[0].text).toBe('0–2 m  Cu 0.9');
  });
});
