import { describe, expect, it, vi } from 'vitest';
import { firstColumn, gridSamples, sampleBounds, sampleSpacing } from '../src/core/samples';
import { changed, snap } from '../src/core/history';
import { layerBounds } from '../src/core/layers';
import { autoMap, buildSamples } from '../src/io/mapping';
import { groupColumn, linesOf, samplesSet, tableOf } from '../src/io/gisData';
import { inDegrees, outlook } from '../src/io/outlook';
import { parseText } from '../src/io/parse';
import { sanitiseProject } from '../src/store/sanitise';
import { deserialiseProject, emptyProject, serialiseProject } from '../src/store/db';
import { state } from '../src/state';
import type { PointsLayer } from '../src/core/types';

vi.stubGlobal('window', globalThis);
const csv = (s: string, name = 'soil.csv') => parseText(name, s)[0];
const layer = (): PointsLayer => ({ id: 's1', kind: 'points', name: 'Soil', source: '', visible: true, opacity: 1, field: 'Au', columns: [{ name: 'Au', kind: 'numeric' }, { name: 'Type', kind: 'categorical' }], rows: [{ name: 'A', x: 0, y: 0, z: null, values: { Au: 1, Type: 'soil' } }, { name: 'B', x: 100, y: 50, z: 500, values: { Au: 5, Type: 'chip' } }] });

describe('surface samples from a file', () => {
  it('knows places with values from hole collars', () => {
    expect(autoMap(csv('Sample,Easting,Northing,Au\nS1,10,20,0.5\nS2,11,21,0.6')).kind).toBe('surface');
    expect(autoMap(csv('HoleID,Easting,Northing,Depth\nD1,10,20,50')).kind).toBe('collar');
    expect(autoMap(csv('ID,Easting,Northing,RL,EOH\nD1,10,20,50,9', 'holes.csv')).kind).toBe('collar');
    expect(autoMap(csv('Hole,X,Y\nD1,10,20')).kind).toBe('collar');
  });
  it('reads names, heights and values, and leaves out rows without a place', () => {
    const t = csv('Sample,Easting,Northing,RL,Au_ppb,Type\nS1,10,20,500,0.5,soil\nS2,11,21,,,chip\nS3,,21,1,2,chip'), b = buildSamples(t, autoMap(t));
    expect(b.rows).toEqual([{ name: 'S1', x: 10, y: 20, z: 500, values: { Au_ppb: 0.5, Type: 'soil' } }, { name: 'S2', x: 11, y: 21, z: null, values: { Au_ppb: null, Type: 'chip' } }]);
    expect(b.skipped).toBe(1);
    expect(b.columns[0]).toEqual({ name: 'Au_ppb', kind: 'numeric', unit: 'ppb' });
  });
  it('says what will be seen', () => {
    const raw = csv('Sample,Longitude,Latitude,Au\nS1,56.1,23.5,2'), f = { raw, map: autoMap(raw) }, o = outlook([f], { collars: [], surveys: [], tables: [] });
    expect(o.map((l) => l.title)).toEqual(['1 surface sample on the map and in 3D', 'Longitude and latitude']);
    expect(inDegrees(f)).toBe(true);
  });
});

describe('gridding', () => {
  it('meets the samples, stays between them and leaves far ground empty', () => {
    const rows = [{ x: 0, y: 0, v: 1 }, { x: 100, y: 0, v: 3 }, { x: 50, y: 80, v: 2 }], g = gridSamples(rows, 2, 60), at = (x: number, y: number) => g.v[Math.floor((y - g.y0) / 2) * g.nx + Math.floor((x - g.x0) / 2)];
    expect(at(0, 0)).toBeCloseTo(1, 1); expect(at(100, 0)).toBeCloseTo(3, 1);
    for (const v of g.v) if (!Number.isNaN(v)) { expect(v).toBeGreaterThanOrEqual(1 - 1e-9); expect(v).toBeLessThanOrEqual(3 + 1e-9); }
    expect(at(-25, 100)).toBeNaN();
  });
  it('uses the 12 nearest samples, the same as looking at every one of them', () => {
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const rows = Array.from({ length: 300 }, () => ({ x: rnd() * 1000, y: rnd() * 1000, v: rnd() * 10 })), g = gridSamples(rows, 50, 150);
    for (let k = 0; k < g.v.length; k += 7) {
      const x = g.x0 + ((k % g.nx) + 0.5) * 50, y = g.y0 + (Math.floor(k / g.nx) + 0.5) * 50, near = rows.map((r) => ({ v: r.v, d: Math.hypot(r.x - x, r.y - y) })).filter((r) => r.d <= 150).sort((a, b) => a.d - b.d).slice(0, 12);
      const w = near.reduce((q, r) => q + 1 / Math.max(r.d, 2.5) ** 2, 0), v = near.reduce((q, r) => q + r.v / Math.max(r.d, 2.5) ** 2, 0) / w;
      if (near.length) expect(g.v[k]).toBeCloseTo(v, 9); else expect(g.v[k]).toBeNaN();
    }
  });
  it('finds the spacing of a regular grid', () => { expect(sampleSpacing(Array.from({ length: 100 }, (_, i) => ({ x: (i % 10) * 25, y: Math.floor(i / 10) * 25 })))).toBe(25); });
});

describe('surface samples in the project', () => {
  it('are kept when a file is opened, and repaired when it is damaged', () => {
    const p = emptyProject('a'); p.mapLayers = [layer()];
    expect(sanitiseProject(structuredClone(p)).mapLayers).toEqual([layer()]);
    const bad = structuredClone(p) as unknown as { mapLayers: { rows: unknown[]; field: string }[] };
    bad.mapLayers[0].rows.push({ x: 'no', y: 1 }, 5); bad.mapLayers[0].field = 'gone';
    const l = sanitiseProject(bad).mapLayers![0] as PointsLayer;
    expect(l.rows).toHaveLength(2); expect(l.field).toBeUndefined();
  });
  it('have their own colours, legend and place', () => {
    const p = emptyProject('a'); p.mapLayers = [layer()];
    state.setProject(p);
    expect(state.fields()).toEqual([]);
    expect(state.numericValues('s1::Au')).toEqual([1, 5]);
    expect(state.categories('s1::Type').sort()).toEqual(['chip', 'soil']);
    expect(state.colorOf('s1::Au', 1)).not.toBeNull();
    expect(state.extent()).toMatchObject({ minX: 0, maxX: 100, minY: 0, maxY: 50 });
    expect(state.topoAt(90, 50)).toBeCloseTo(500, 6);
    expect(layerBounds(layer())).toEqual(sampleBounds(layer()));
    state.setProject(null);
  });
  it('do not make a step of undo by themselves', () => {
    const p = emptyProject('a'); p.mapLayers = [layer()];
    const a = snap(p, [], null);
    expect(changed(a, snap(p, [], null))).toEqual([]);
    (p.mapLayers[0] as PointsLayer).size = 2;
    expect(changed(a, snap(p, [], null))).toEqual(['mapLayers']);
  });
  it('start with their first grade', () => { expect(firstColumn({ columns: [{ name: 'fid', kind: 'numeric' }, { name: 'Type', kind: 'categorical' }, { name: 'Au', kind: 'numeric' }], rows: layer().rows })).toBe('Au'); });
});

describe('map files into the project', () => {
  const f = (kind: 'line' | 'area', type: string, z = NaN) => ({ kind, parts: [[0, 0, z, 10, 0, z, 10, 10, z, 0, 0, z]], values: { Type: type, Remark: `${type}${Math.random()}` } });
  it('lines are grouped by their type, areas are closed once', () => {
    const l = linesOf({ name: 'Geology', crs: null, features: [f('line', 'fault'), f('area', 'pit'), f('line', 'fault')] }, 'a.shp', ['#111111', '#222222'])!;
    expect(l.groupNames).toEqual(['fault', 'pit']);
    expect([...l.starts]).toEqual([0, 4, 7, 11]);
    expect([...l.kinds]).toEqual([0, 1, 0]);
    expect(l.draped).toBe(true);
    expect(groupColumn([f('line', 'fault'), f('line', 'vein')])).toBe('Type');
  });
  it('points become a table with coordinates first', () => {
    const t = tableOf({ name: 'p', crs: null, features: [{ kind: 'point', parts: [[1, 2, 3]], values: { x: 9, Au: 4 } }] }, 'p')!;
    expect(t.headers).toEqual(['Easting', 'Northing', 'Elevation', 'Au']);
    expect(autoMap(t).kind).toBe('surface');
    expect(samplesSet(layer(), () => null).features[1].values).toEqual({ Sample: 'B', Au: 5, Type: 'chip' });
  });
});

describe('older versions of the app', () => {
  it('never meet a map layer they do not know, and hand the samples back untouched', async () => {
    const p = { ...emptyProject('Old'), mapLayers: [layer()] };
    const text = await serialiseProject(p).text(), raw = JSON.parse(text) as { project: { mapLayers: unknown[]; sampleLayers: unknown[] } };
    expect(raw.project.mapLayers).toEqual([]);
    expect(raw.project.sampleLayers).toHaveLength(1);
    expect(p.mapLayers).toHaveLength(1); // the open project is not changed
    const back = await deserialiseProject(new File([text], 'a.json'));
    expect(back.mapLayers).toHaveLength(1);
    expect('sampleLayers' in back).toBe(false);
    const broken = await deserialiseProject(new File([text.replace('"sampleLayers":[', '"sampleLayers":[null,')], 'b.json'));
    expect(broken.mapLayers).toHaveLength(1);
  });
});
