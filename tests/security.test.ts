import { beforeAll, describe, expect, it, vi } from 'vitest';
import { desurveyHole } from '../src/core/desurvey';
import { compositeCategorical, compositeNumeric } from '../src/core/intervals';
import { validateProject } from '../src/core/validate';
import { buildDemo } from '../src/demo/load';
import { csvText, toCsv } from '../src/io/parse';
import { deserialiseProject, emptyProject, serialiseProject } from '../src/store/db';
import { state } from '../src/state';

beforeAll(() => { vi.stubGlobal('window', { setTimeout: () => 0 }); });

const fileOf = (project: unknown) => new File([JSON.stringify({ format: 'coreline-studio', version: 2, project })], 'x.coreline.json');
const bare = (more: object = {}) => ({ name: 'P', collars: [{ holeId: 'A', x: 1, y: 2, z: 3, depth: 10, azimuth: 0, dip: -90, extra: {} }], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} }, ...more });
const EVIL = '"><img src=x onerror=alert(1)>';

describe('project files from someone else', () => {
  it('leaves a healthy project as it was', async () => {
    const p = await buildDemo();
    const back = await deserialiseProject(new File([serialiseProject(p)], 'demo.json'));
    // What JSON itself does to a project (undefined fields go, NaN becomes null) is not the check's doing.
    const plain = JSON.parse(await serialiseProject(p).text()).project;
    const again = JSON.parse(await serialiseProject(back).text()).project;
    for (const key of Object.keys(plain)) if (key !== 'id') expect(JSON.stringify(again[key]) === JSON.stringify(plain[key]), key).toBe(true);
  }, 30_000); // saves and opens the whole demo twice
  it('keeps code and web addresses out of colours', async () => {
    const p = await deserialiseProject(fileOf(bare({
      planned: [{ id: 'a', name: 'n', x: 0, y: 0, z: 0, depth: 1, azimuth: 0, dip: -90, type: 'RC', color: EVIL }],
      style: { categoryColors: { 't::c': { OX: 'url(https://evil.example/x)', FR: '#123456' } }, structureColors: { Vein: EVIL }, numericRanges: { 't::g': { min: 0, max: 1, log: false, ramp: 'geo', breaks: [0.5], colors: [EVIL, '#abcdef'] } } },
    })));
    expect(p.planned![0].color).toBe('#999999');
    expect(p.style.categoryColors['t::c']).toEqual({ OX: '#999999', FR: '#123456' });
    expect(p.style.structureColors).toEqual({ Vein: '#999999' });
    expect(p.style.numericRanges['t::g'].colors).toEqual(['#999999', '#abcdef']);
  });
  it('drops pictures that would be loaded from the web', async () => {
    const pic = (src: string) => ({ id: src, type: 'picture', x: 0, y: 0, w: 1, h: 1, src, frame: false });
    const layer = (dataUrl: string) => ({ id: dataUrl, kind: 'image', name: 'n', source: 's', visible: true, opacity: 1, minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1, dataUrl });
    const ok = 'data:image/png;base64,AAAA';
    const p = await deserialiseProject(fileOf(bare({ mapLayers: [layer('https://evil.example/a.png'), layer(ok)], layouts: [{ id: 'l', name: 'L', items: [pic('//evil.example/b.png'), pic('data:image/svg+xml;base64,AAAA'), pic(ok)] }] })));
    expect(p.mapLayers!.map((l) => l.id)).toEqual([ok]);
    expect(p.layouts![0].items.map((i) => i.id)).toEqual([ok]);
  });
  it('repairs what would stop the app from starting', async () => {
    const p = await deserialiseProject(fileOf(bare({ name: { toString: 1 }, surveys: undefined, style: {}, collars: [null, { holeId: 7, x: 1, y: 2, depth: EVIL }], benching: { height: 5, flitches: 1e9, base: 0 }, models: [{ name: 'm', attrs: [{ meta: {}, result: { grid: { nx: 1e9 } } }] }] })));
    expect(p.name).toBe('Untitled project');
    expect(p.collars).toMatchObject([{ holeId: '7', depth: 0, z: 0 }]);
    expect(p.benching).toBeUndefined();
    expect(p.models).toEqual([]);
    expect(() => state.setProject(p)).not.toThrow();
    state.setProject(null);
  });
  it('refuses a file without a project', async () => {
    await expect(deserialiseProject(fileOf(null))).rejects.toThrow('incomplete');
  });
});

describe('impossible depths', () => {
  const rows = [{ holeId: 'A', from: 0, to: 10, values: { g: 1, c: 'OX' } }, { holeId: 'A', from: 1e18, to: 2e18, values: { g: 1, c: 'OX' } }];
  it('do not freeze the app', () => {
    expect(compositeNumeric(rows, 'g', 10)).toEqual([{ from: 0, to: 10, value: 1 }]);
    expect(compositeCategorical(rows, 'c', 10)).toHaveLength(1);
    const hole = { holeId: 'A', x: 0, y: 0, z: 0, depth: 1e12, azimuth: 0, dip: -90, extra: {} };
    expect(desurveyHole(hole, [{ holeId: 'A', depth: 50, azimuth: 0, dip: -90 }, { holeId: 'A', depth: 1e12, azimuth: 0, dip: -90 }]).depth).toBe(50);
  });
  it('are reported', () => {
    const p = { ...emptyProject('P'), collars: [{ holeId: 'A', x: 0, y: 0, z: 0, depth: 1e12, azimuth: 0, dip: -90, extra: {} }], tables: [{ id: 't', name: 'Assays', role: 'assay' as const, columns: [], rows }] };
    expect(validateProject(p).filter((i) => i.severity === 'error' && / over /.test(i.message))).toHaveLength(2);
  });
});

it('rock codes named like built-in functions get a colour', () => {
  const p = { ...emptyProject('P'), collars: [{ holeId: 'A', x: 0, y: 0, z: 0, depth: 10, azimuth: 0, dip: -90, extra: {} }], tables: [{ id: 't', name: 'Lith', role: 'lithology' as const, columns: [{ name: 'c', kind: 'categorical' as const }], rows: [{ holeId: 'A', from: 0, to: 5, values: { c: 'constructor' } }] }] };
  state.setProject(p);
  expect(p.style.categoryColors['t::c']).toHaveProperty('constructor', expect.stringMatching(/^#/));
  expect(state.colorOf('t::c', 'constructor')).toHaveLength(3);
  state.setProject(null);
});

it('CSV exports hold no formulas, and numbers stay numbers', () => {
  const lines = toCsv(['HoleID', 'Dip'], [['=HYPERLINK("http://x")', -60], ['@a', '-60.5'], ['-', '+cmd']]).split('\r\n');
  expect(lines[1]).toBe('"\'=HYPERLINK(""http://x"")",-60');
  expect(lines[2]).toMatch(/^"?'@a"?,-60\.5$/);
  expect(lines[3]).toMatch(/^-,"?'\+cmd"?$/);
  expect(csvText('=1')).toMatch(/^"?'=1"?$/);
  expect(csvText('OX')).toBe('OX');
});
