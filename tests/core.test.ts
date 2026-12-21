import { describe, expect, it } from 'vitest';
import { desurveyHole, positionAt, normaliseDips } from '../src/core/desurvey';
import { calcIntercepts, compositeNumeric, fmtIntercept, toNumber } from '../src/core/intervals';
import { autoMap, buildCollars, buildIntervalTable } from '../src/io/mapping';
import { parseText } from '../src/io/parse';
import type { Collar, IntervalTable } from '../src/core/types';

const collar = (o: Partial<Collar> = {}): Collar => ({ holeId: 'H1', x: 1000, y: 2000, z: 300, depth: 100, azimuth: 0, dip: -90, extra: {}, ...o });

describe('desurvey', () => {
  it('vertical hole goes straight down', () => {
    const p = desurveyHole(collar(), []);
    const e = positionAt(p, 100);
    expect(e.x).toBeCloseTo(1000, 6);
    expect(e.y).toBeCloseTo(2000, 6);
    expect(e.z).toBeCloseTo(200, 6);
  });
  it('-60 toward east', () => {
    const p = desurveyHole(collar({ azimuth: 90, dip: -60 }), []);
    const e = positionAt(p, 100);
    expect(e.x).toBeCloseTo(1050, 4);
    expect(e.y).toBeCloseTo(2000, 4);
    expect(e.z).toBeCloseTo(300 - 86.6025, 3);
  });
  it('min curvature conserves length on a curving hole', () => {
    const p = desurveyHole(collar({ depth: 200 }), [
      { holeId: 'H1', depth: 0, azimuth: 0, dip: -60 },
      { holeId: 'H1', depth: 200, azimuth: 90, dip: -40 },
    ]);
    let len = 0;
    for (let i = 1; i < p.md.length; i++) len += Math.hypot(p.x[i] - p.x[i - 1], p.y[i] - p.y[i - 1], p.z[i] - p.z[i - 1]);
    expect(len).toBeGreaterThan(199);
    expect(len).toBeLessThanOrEqual(200.0001);
  });
  it('flips positive-down dips', () => {
    const r = normaliseDips([{ dip: 60 }, { dip: 70 }, { dip: 90 }]);
    expect(r.flipped).toBe(true);
    expect(r.rows[0].dip).toBe(-60);
  });
});

describe('intervals', () => {
  const table: IntervalTable = {
    id: 'a', name: 'Assays', role: 'assay', columns: [{ name: 'Au', kind: 'numeric' }],
    rows: [
      [0, 2, 0.1], [2, 4, 1.2], [4, 6, 2.0], [6, 8, 0.2], [8, 10, 3.0], [10, 12, 0.1], [12, 14, 0.05], [14, 16, 0.05], [16, 18, 0.9],
    ].map(([f, t, v]) => ({ holeId: 'H1', from: f, to: t, values: { Au: v } })),
  };
  it('below-detection values become half DL', () => {
    expect(toNumber('<0.01')).toBeCloseTo(0.005);
    expect(toNumber('')).toBeNull();
  });
  it('intercepts honour internal dilution', () => {
    const r = calcIntercepts(table, 'Au', { cutoff: 0.5, minLength: 2, maxDilution: 2, includeCutoff: 1.5 });
    expect(r[0].from).toBe(2);
    expect(r[0].to).toBe(10);
    expect(r[0].grade).toBeCloseTo((1.2 * 2 + 2 * 2 + 0.2 * 2 + 3 * 2) / 8, 6);
    expect(r.length).toBe(2); // 16-18 is a separate intercept
    expect(fmtIntercept(r[0], 'g/t')).toContain('8m @ 1.60 g/t from 2m');
  });
  it('composites length-weighted', () => {
    const c = compositeNumeric(table.rows, 'Au', 4);
    expect(c[0].value).toBeCloseTo((0.1 + 1.2) / 2);
    expect(c.length).toBe(5);
  });
});

describe('import mapping', () => {
  it('detects collar and assay tables', () => {
    const [c] = parseText('collars.csv', 'Hole_ID,Easting,Northing,RL,EOH,Azimuth,Dip\nA1,500100,2600000,320,150,90,-60\nA2,500150,2600000,321,120,0,-90');
    const m = autoMap(c);
    expect(m.kind).toBe('collar');
    const { collars } = buildCollars(c, m);
    expect(collars[1]).toMatchObject({ holeId: 'A2', x: 500150, z: 321, depth: 120 });
    const [a] = parseText('assays.csv', 'BHID;From;To;Cu (%);Au_ppm\nA1;0;1;0.5;<0.01\nA1;1;2;0.7;0.2');
    const ma = autoMap(a);
    expect(ma.kind).toBe('assay');
    const t = buildIntervalTable(a, ma, 'x');
    expect(t.rows[0].values['Au_ppm']).toBeCloseTo(0.005);
    expect(t.columns[0].unit).toBe('%');
  });
  it('detects lithology tables', () => {
    const [l] = parseText('geology_log.csv', 'HoleID,From,To,Lith_Code,Comments\nA1,0,5,OVB,gravel\nA1,5,40,AND,green');
    expect(autoMap(l).kind).toBe('lithology');
  });
});

import { runModel, surfaceNets, autoAnisotropy, makeTransform } from '../src/model/engine';

describe('modelling engine', () => {
  it('surface nets closes a sphere', () => {
    const g = { ox: 0, oy: 0, oz: 0, nx: 20, ny: 20, nz: 20, dx: 1, dy: 1, dz: 1 };
    const f = new Float32Array(8000);
    for (let k = 0; k < 20; k++) for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) f[(k * 20 + j) * 20 + i] = 6 - Math.hypot(i - 9.5, j - 9.5, k - 9.5);
    const m = surfaceNets(f, g, 0);
    expect(m.indices.length).toBeGreaterThan(300);
    // closed manifold: every edge shared by exactly 2 triangles
    const edges = new Map<string, number>();
    for (let t = 0; t < m.indices.length; t += 3) for (let e = 0; e < 3; e++) {
      const a = m.indices[t + e], b = m.indices[t + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
    let bad = 0;
    for (const c of edges.values()) if (c !== 2) bad++;
    expect(bad).toBe(0);
    for (let v = 0; v < m.positions.length; v += 3) expect(Math.hypot(m.positions[v] - 9.5, m.positions[v + 1] - 9.5, m.positions[v + 2] - 9.5)).toBeCloseTo(6, 0);
  });
  it('IDW and OK reproduce a trend', () => {
    const n = 400;
    const xs = new Float64Array(n), ys = new Float64Array(n), zs = new Float64Array(n), v = new Float32Array(n);
    for (let i = 0; i < n; i++) { xs[i] = (i % 20) * 10; ys[i] = Math.floor(i / 20) * 10; zs[i] = 0; v[i] = xs[i] / 100; }
    for (const method of ['idw', 'ok'] as const) {
      const r = runModel({ kind: 'grade', method, xs, ys, zs, values: v, categories: [], grid: { ox: 5, oy: 5, oz: 0, nx: 18, ny: 18, nz: 1, dx: 10, dy: 10, dz: 10 }, aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, neighbours: 12, power: 2, maxDist: 50, topCut: null, surface: null, isoLevels: [], smooth: 0 }, () => {});
      const b = r.values[9 * 18 + 9]; // x = 95
      expect(b).toBeGreaterThan(0.85);
      expect(b).toBeLessThan(1.05);
    }
  });
  it('auto anisotropy finds a NE-trending body', () => {
    const n = 3000;
    const xs = new Float64Array(n), ys = new Float64Array(n), zs = new Float64Array(n), w = new Float32Array(n);
    let s = 7;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < n; i++) {
      const t = (r() - 0.5) * 400, u = (r() - 0.5) * 60, h = (r() - 0.5) * 20;
      xs[i] = t * Math.sin(Math.PI / 4) + u * Math.cos(Math.PI / 4);
      ys[i] = t * Math.cos(Math.PI / 4) - u * Math.sin(Math.PI / 4);
      zs[i] = h; w[i] = 1 + r();
    }
    const a = autoAnisotropy(xs, ys, zs, w, 5);
    expect(Math.abs(((a.azimuth % 180) + 180) % 180 - 45)).toBeLessThan(8);
    expect(a.ratioSemi).toBeLessThan(0.4);
    const T = makeTransform(a); const o = new Float64Array(3); T(Math.sin(Math.PI/4)*100, Math.cos(Math.PI/4)*100, 0, o, 0);
    expect(Math.abs(o[0])).toBeGreaterThan(95);
  });
});
