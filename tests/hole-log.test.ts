import { describe, expect, it, vi } from 'vitest';
import { asCurves, autoMap, buildIntervalTable } from '../src/io/mapping';
import { depthSteps, holeIn, lasTable, readLas } from '../src/io/curves';
import { placeOf } from '../src/core/photos';
import { jpegsPdf } from '../src/io/mineExport';
import { parseText } from '../src/io/parse';
import { sanitiseProject } from '../src/store/sanitise';
import { deserialiseProject, emptyProject, serialiseProject } from '../src/store/db';
import { addIntervals } from '../src/core/merge';

vi.stubGlobal('window', globalThis);
const LAS = `~Version Information
 VERS.                 2.0 : CWLS LOG ASCII STANDARD
 WRAP.                  NO : One line per depth step
~Well
 STRT.M            10.0000 : START DEPTH
 STEP.M             0.1000 : STEP
 NULL.           -999.2500 : NULL VALUE
 WELL.             DH-007  : WELL
~Curve Information
 DEPT.M                    : Depth
 GR  .GAPI                 : Natural gamma
 RHOB.G/C3                 : Density
~ASCII
 10.0  45.1  2.65
 10.1  46.3  -999.25
 10.2  50.0  2.70
`;

describe('LAS files', () => {
  it('read the hole, the curves, their units and gaps', () => {
    const l = readLas(LAS);
    expect(l.well).toBe('DH-007');
    expect(l.curves.map((c) => c.name)).toEqual(['DEPT', 'GR', 'RHOB']);
    expect(l.rows[1]).toEqual([10.1, 46.3, null]);
  });
  it('version 1.2, feet and wrapped lines', () => {
    const l = readLas(`~V\nVERS. 1.2 :\nWRAP. YES :\n~W\nNULL. -999 :\nWELL. WELL : BH 12\n~C\nDEPT.FT : 1\nA.X : 2\nB.X : 3\n~A\n100\n1 2\n101\n-999 4`);
    expect(l.well).toBe('BH 12');
    expect(l.rows).toEqual([[30.48, 1, 2], [30.7848, null, 4]]);
  });
  it('several files become one table, under the hole names of the project', () => {
    const t = lasTable([{ name: 'a.las', text: LAS }, { name: 'DH008 gamma.las', text: LAS.replace('DH-007', '      ').replace('RHOB.G/C3', 'CALI.MM') }], ['DH007', 'DH008']);
    expect(t.headers).toEqual(['HoleID', 'Depth', 'GR (API)', 'RHOB (g/cm³)', 'CALI (MM)']);
    expect(t.rows.map((r) => r[0])).toEqual(['DH007', 'DH007', 'DH007', 'DH008', 'DH008', 'DH008']);
    expect(t.rows[3]).toEqual(['DH008', 10, 45.1, null, 2.65]);
    const c = depthSteps(t, 0, 1), m = autoMap(c), out = buildIntervalTable(c, m, 'x');
    expect(m).toMatchObject({ kind: 'interval', name: 'Geophysics' });
    expect(out.curve).toBe(true);
    expect(out.rows[1]).toMatchObject({ holeId: 'DH007', from: 10.05, to: 10.15 });
    expect(out.columns.map((q) => q.name)).toEqual(['GR (API)', 'RHOB (g/cm³)', 'CALI (MM)']);
  });
});

describe('curves from a table', () => {
  const csv = (s: string) => parseText('x.csv', s)[0], many = (f: (i: number) => string) => Array.from({ length: 20 }, (_, i) => f(i)).join('\n');
  it('are known by one depth per row', () => {
    expect(asCurves(csv(`HoleID,Depth,Gamma\n${many((i) => `A,${i},${i * 2}`)}`))?.curve).toBe(true);
    expect(asCurves(csv(`HoleID,Depth,Azimuth,Dip\n${many((i) => `A,${i},10,-60`)}`))).toBeNull();
    expect(asCurves(csv(`HoleID,From,To,Cu\n${many((i) => `A,${i},${i + 1},2`)}`))).toBeNull();
    expect(asCurves(csv(`HoleID,Depth,Alpha,Beta\n${many((i) => `A,${i},10,60`)}`))).toBeNull();
    expect(asCurves(csv(`HoleID,Depth,Cost\n${many((i) => `A${i},${i},5`)}`))).toBeNull();
  });
  it('centimetre readings are averaged to 10 cm, and gaps stay', () => {
    const t = depthSteps({ source: '', headers: ['H', 'D', 'V'], rows: Array.from({ length: 1000 }, (_, i) => ['A', i / 100, i]) }, 0, 1);
    expect(t.rows).toHaveLength(100);
    expect(t.rows[1]).toEqual(['A', 0.1, 0.2, 14.5]);
    const g = depthSteps({ source: '', headers: ['H', 'D', 'V'], rows: [['A', 0, 1], ['A', 1, 2], ['A', 2, 3], ['A', 10, 4], ['A', 11, 5]] }, 0, 1);
    expect(g.rows.map((r) => [r[1], r[2]])).toEqual([[0, 0.5], [0.5, 1.5], [1.5, 2.75], [9.25, 10.5], [10.5, 11]]);
  });
  it('do not join a table of samples', () => {
    const tables = [{ id: 'a', name: 'Other', role: 'other' as const, columns: [{ name: 'GR', kind: 'numeric' as const }], rows: [] }];
    addIntervals(tables, { id: 'b', name: 'Geophysics', role: 'other', curve: true, columns: [{ name: 'GR', kind: 'numeric' }], rows: [{ holeId: 'A', from: 0, to: 1, values: { GR: 1 } }] });
    expect(tables).toHaveLength(2);
  });
});

describe('core photos', () => {
  it('find their place by name', () => {
    const h = ['DH001', 'DH0012', 'MZD-03'];
    expect(placeOf('DH001_12.0-15.0.jpg', h)).toEqual({ holeId: 'DH001', from: 12, to: 15 });
    expect(placeOf('DH0012 Box 3 12.5m to 15,8m.JPG', h)).toEqual({ holeId: 'DH0012', from: 12.5, to: 15.8 });
    expect(placeOf('mzd03_box07_100_104.png', h)).toEqual({ holeId: 'MZD-03', from: 100, to: 104 });
    expect(placeOf('IMG_2034.jpg', h)).toEqual({ holeId: null, from: null, to: null });
    expect(placeOf('DH001.jpg', h)).toEqual({ holeId: 'DH001', from: null, to: null });
    expect(holeIn('DH0015', ['DH001'])).toBeNull();
  });
  it('are kept in a project file', async () => {
    const p = emptyProject('a');
    p.photos = [{ id: '1', holeId: 'A', from: 0, to: 3, name: 'a.jpg', w: 4, h: 2, data: Uint8Array.of(255, 216, 1) }];
    const back = await deserialiseProject(new File([await serialiseProject(p).text()], 'a.json'));
    expect(back.photos).toEqual(p.photos);
    expect(sanitiseProject({ ...structuredClone(p), photos: [{ holeId: 'A', from: 3, to: 1, data: 5 }] }).photos).toEqual([]);
  });
});

it('a PDF with several pages points at every object', async () => {
  const s = await jpegsPdf([1, 2, 3].map((i) => ({ jpeg: Uint8Array.of(255, 216, i), pxW: 10, pxH: 20, mmW: 210, mmH: 297 }))).text();
  expect(s).toContain('/Count 3');
  expect(s).toContain('/Kids [3 0 R 6 0 R 9 0 R]');
  expect(s).toContain('/Size 12');
});
