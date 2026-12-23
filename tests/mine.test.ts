import { describe, expect, it } from 'vitest';
import DxfParser from 'dxf-parser';
import { benchesFor, clipArea, densityPerClass, flitchFloor, labelPoint, nextNumber, patternPoints, plannedToe, pointInPoly, polyArea, selfIntersects, volumeByClass, volumePair, type Pt } from '../src/core/mine';
import { autoBlockMap, looksLikeBlockModel, openBlockCsv, readBlocks, statedRotation } from '../src/io/blockModel';
import { digPlanDxf, jpegPdf, plannedCsv } from '../src/io/mineExport';
import type { GridDef } from '../src/model/engine';

const E = 452000, N = 2643000;
const grid = (d: number, n: number, nz = 4, off = 0): GridDef => ({ ox: E + off + d / 2, oy: N + off + d / 2, oz: 480 + d / 2, nx: n, ny: n, nz, dx: d, dy: d, dz: d });
const fill = (g: GridDef, f: (x: number, y: number, z: number) => number) => {
  const v = new Float32Array(g.nx * g.ny * g.nz);
  for (let k = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) v[(k * g.ny + j) * g.nx + i] = f(g.ox + i * g.dx, g.oy + j * g.dy, g.oz + k * g.dz);
  return v;
};
const sq = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[E + x0, N + y0], [E + x1, N + y0], [E + x1, N + y1], [E + x0, N + y1]];

describe('volumes', () => {
  it('counts whole 5 m blocks by hand: 4 x 2 blocks, half high grade', () => {
    const g = grid(5, 10), v = fill(g, (x) => (x < E + 10 ? 2 : 0.5));
    const r = volumeByClass({ grid: g, values: v }, sq(0, 0, 20, 10), 480, 485, [0.4, 1]);
    expect(r.total).toBeCloseTo(1000, 6);
    expect(r.classes.map((c) => c.volume)).toEqual([0, 500, 500]);
    expect(r.classes[2].metal / r.classes[2].volume).toBeCloseTo(2, 6);
    expect(r.missing).toBeCloseTo(0, 6);
  });
  it('cuts blocks exactly at the outline and at the level', () => {
    const g = grid(5, 10), v = fill(g, () => 1);
    const r = volumeByClass({ grid: g, values: v }, sq(1.3, 2.1, 17.9, 9.4), 481, 488.5, [0.5]);
    expect(r.classes[1].volume).toBeCloseTo(16.6 * 7.3 * 7.5, 5);
    const tri: Pt[] = [[E + 1, N + 1], [E + 40, N + 7], [E + 13, N + 33]];
    expect(volumeByClass({ grid: g, values: v }, tri, 480, 485, []).classes[0].volume).toBeCloseTo(polyArea(tri) * 5, 5);
  });
  it('handles a concave outline and gives the same volume on any grid', () => {
    const L: Pt[] = [[E + 2, N + 2], [E + 41, N + 2], [E + 41, N + 12], [E + 13, N + 12], [E + 13, N + 40], [E + 2, N + 40]];
    for (const g of [grid(5, 12), grid(2.5, 24, 8), grid(3, 20, 6, -1.7)]) {
      const r = volumeByClass({ grid: g, values: fill(g, () => 1) }, L, 480, 490, []);
      expect(r.classes[0].volume).toBeCloseTo((39 * 10 + 11 * 28) * 10, 4);
    }
  });
  it('reports blocks with no estimate instead of calling them waste', () => {
    const g = grid(5, 10), v = fill(g, (x) => (x < E + 10 ? NaN : 0.1));
    const r = volumeByClass({ grid: g, values: v }, sq(0, 0, 20, 10), 480, 485, [0.4]);
    expect(r.classes[0].volume).toBeCloseTo(500, 6);
    expect(r.missing).toBeCloseTo(500, 6);
  });
  it('adds flitches up to the bench', () => {
    const g = grid(5, 10), v = fill(g, (x, y, z) => Math.sin(x) + Math.cos(y) + z / 480);
    const p = sq(3, 4, 33, 27), at = (a: number, b: number) => volumeByClass({ grid: g, values: v }, p, a, b, [0.5, 1.5]).classes.map((c) => c.volume);
    const lo = at(480, 485), hi = at(485, 490);
    at(480, 490).forEach((x, i) => expect(x).toBeCloseTo(lo[i] + hi[i], 5));
  });
  it('uses the reserve density of the same class for tonnes', () => {
    const g = grid(5, 10), v = fill(g, (x) => (x < E + 10 ? 2 : 0.1)), density = fill(g, (x) => (x < E + 10 ? 4 : 2.5));
    const r = volumeByClass({ grid: g, values: v, density }, sq(0, 0, 20, 10), 480, 485, [1]);
    expect(densityPerClass(r)).toEqual([2.5, 4]);
  });
});

describe('two models on shared ground', () => {
  it('measures both on exactly the same ground, with different blocks that do not line up', () => {
    const a = grid(10, 6, 2), b = { ...grid(5, 9, 4), ox: E + 12.3 + 2.5, oy: N + 7.7 + 2.5, oz: 483.1 + 2.5 };
    const va = fill(a, (x) => (x < E + 30 ? 2 : 0.1)), vb = fill(b, (_x, y) => (y > N + 40 ? NaN : 0.6)), area = sq(3, 2, 58, 51);
    const [ra, rb] = volumePair({ grid: a, values: va }, { grid: b, values: vb }, area, 480, 500, [0.5, 1]);
    const top = 7.7 + 5 * 6, w = [12.3, 57.3], hgt = 500 - 483.1; // rows of b with an estimate end at its 6th row
    const shared = (w[1] - w[0]) * (Math.min(51, top) - 7.7) * hgt;
    expect(ra.classes.reduce((s, c) => s + c.volume, 0)).toBeCloseTo(shared, 4);
    expect(rb.classes[1].volume).toBeCloseTo(shared, 4);
    expect(ra.classes[2].volume).toBeCloseTo(((30 - 12.3) / 45) * shared, 4);
    expect(ra.missing).toBeCloseTo(55 * 49 * 20 - shared, 4);
  });
  it('agrees with the single count when both models cover the area', () => {
    const g = grid(5, 10), v = fill(g, (x, y) => Math.sin(x) + Math.cos(y)), p: Pt[] = [[E + 1, N + 1], [E + 40, N + 7], [E + 13, N + 33]];
    const [a, b] = volumePair({ grid: g, values: v }, { grid: g, values: v }, p, 481, 488, [0.5]), one = volumeByClass({ grid: g, values: v }, p, 481, 488, [0.5]);
    for (const r of [a, b]) r.classes.forEach((c, i) => { expect(c.volume).toBeCloseTo(one.classes[i].volume, 4); expect(c.metal).toBeCloseTo(one.classes[i].metal, 4); });
  });
});

describe('geometry', () => {
  it('clips, tests and labels outlines', () => {
    expect(clipArea([[0, 0], [10, 0], [0, 10]], 0, 0, 5, 5)).toBeCloseTo(25, 9);
    expect(selfIntersects([[0, 0], [10, 10], [10, 0], [0, 10]])).toBe(true);
    expect(selfIntersects([[0, 0], [10, 0], [10, 10], [0, 10]])).toBe(false);
    const U: Pt[] = [[0, 0], [30, 0], [30, 30], [25, 30], [25, 5], [5, 5], [5, 30], [0, 30]];
    const l = labelPoint(U);
    expect(pointInPoly(l[0], l[1], U)).toBe(true);
  });
  it('lays out benches and flitches', () => {
    const b = { height: 10, flitches: 2, base: 0 };
    expect(benchesFor(b, 481, 499).map((x) => [x.lo, ...x.flitches.map((f) => f.lo)])).toEqual([[490, 495, 490], [480, 485, 480]]);
    expect(flitchFloor(b, 485)).toBe(485);
    expect(flitchFloor(b, 484.9)).toBe(480);
    expect(flitchFloor({ height: 5, flitches: 2, base: 1 }, -0.1)).toBe(-1.5);
  });
  it('fills a pattern and names holes', () => {
    expect(patternPoints(sq(0, 0, 29, 19), 10, 10)).toHaveLength(6);
    expect(patternPoints(sq(0, 0, 60, 60), 10, 10, 30).every(([x, y]) => pointInPoly(x, y, sq(0, 0, 60, 60)))).toBe(true);
    expect(nextNumber('GC-', ['GC-0007', 'RC-0100', 'GC-0003'])).toBe(8);
  });
  it('projects a planned hole', () => {
    const t = plannedToe({ id: 'a', name: 'a', x: 0, y: 0, z: 100, depth: 10, azimuth: 90, dip: -60, type: 'RC', color: '#fff' });
    expect(t[0]).toBeCloseTo(5, 6); expect(t[1]).toBeCloseTo(0, 6); expect(t[2]).toBeCloseTo(100 - 8.660254, 5);
  });
});

describe('block model CSV', () => {
  const rows = (d = true) => { const o: string[] = []; for (const z of [482.5, 487.5]) for (const y of [2.5, 7.5]) for (const x of [2.5, 7.5, 12.5]) o.push([E + x, N + y, z, ...(d ? [5, 5, 5] : []), x === 2.5 ? -99 : x / 10, 2.7].join(',')); return o; };
  it('reads a file with a description on top and block sizes', () => {
    const f = openBlockCsv(['Block model: Reserve', 'Azimuth: 0', 'X,Y,Z,dX,dY,dZ,Cu_pct,Density', ...rows()].join('\r\n'))!;
    expect(looksLikeBlockModel(f)).toBe(true);
    const m = autoBlockMap(f), r = readBlocks(f, m);
    expect(m.attrs.map((a) => f.headers[a.col])).toEqual(['Cu_pct']);
    expect([r.grid.nx, r.grid.ny, r.grid.nz, r.grid.dx, r.rows, r.negatives]).toEqual([3, 2, 2, 5, 12, 4]);
    expect(r.attrs[0].values[0]).toBeNaN();
    expect(r.attrs[0].values[1]).toBeCloseTo(0.75, 5);
    expect(r.density?.[1]).toBeCloseTo(2.7, 5);
  });
  it('works out the size when the file has centroids only', () => {
    expect(readBlocks(...((f) => [f, autoBlockMap(f)] as const)(openBlockCsv(['XC,YC,ZC,Cu,SG', ...rows(false)].join('\n'))!)).grid.dx).toBe(5);
  });
  it('expands sub-blocks and keeps the volume', () => {
    const f = openBlockCsv(['x,y,z,dx,dy,dz,cu', '5,5,5,10,10,10,1', '12.5,2.5,2.5,5,5,5,2', '17.5,7.5,7.5,5,5,5,3'].join('\n'))!;
    const r = readBlocks(f, autoBlockMap(f));
    expect(r.subBlocked).toBe(true);
    const v = volumeByClass({ grid: r.grid, values: r.attrs[0].values }, [[0, 0], [20, 0], [20, 10], [0, 10]], 0, 10, [1.5, 2.5]);
    expect(v.classes.map((c) => c.volume)).toEqual([1000, 125, 125]);
    expect(v.missing).toBeCloseTo(750, 6);
  });
  it('refuses rotated models', () => {
    expect(statedRotation('Azimuth: 35.0 degrees')).toBe('azimuth 35.0');
    const a = Math.PI / 6, o = ['x,y,z,dx,dy,dz,cu'];
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) o.push([100 + i * 5 * Math.cos(a) - j * 5 * Math.sin(a), i * 5 * Math.sin(a) + j * 5 * Math.cos(a), 5, 5, 5, 5, 1].join(','));
    const f = openBlockCsv(o.join('\n'))!;
    expect(() => readBlocks(f, autoBlockMap(f))).toThrow(/rotated/);
  });
  it('does not mistake assays for a block model', () => {
    expect(looksLikeBlockModel(openBlockCsv('HoleID,From,To,X,Y,Z,Cu\nA,0,1,1,2,3,4'))).toBe(false);
  });
});

describe('field files', () => {
  const p = { id: '1', name: 'GC-0001', x: E + 1.23456, y: N, z: 490, depth: 10, azimuth: 0, dip: -90, type: 'RC', color: '#fff' };
  it('writes planned holes with either dip sign', () => {
    expect(plannedCsv([p], 'negative').collar.split(/\r?\n/)[1]).toBe('GC-0001,452001.235,2643000,490,10,0,-90,RC');
    expect(plannedCsv([p], 'positive').survey.split(/\r?\n/)[1]).toBe('GC-0001,0,0,90');
  });
  it('writes a dig plan another DXF reader understands', () => {
    const d = new DxfParser().parseSync(digPlanDxf([{ number: '480-01', outline: sq(0, 0, 10, 10), label: [E + 5, N + 5], lines: ['GC 1.2', 'RES 1.0'] }], 480, 1.5))!;
    const line = d.entities.find((e) => e.type === 'POLYLINE') as unknown as { layer: string; shape: boolean; vertices: { x: number; y: number; z: number }[] };
    expect(line.layer).toBe('DIG_OUTLINE');
    expect(line.vertices.map((v) => [v.x, v.y, v.z])).toContainEqual([E + 10, N + 10, 480]);
    expect(d.entities.filter((e) => e.type === 'TEXT')).toHaveLength(3);
  });
  it('writes a PDF with a correct cross-reference table', async () => {
    const t = await jpegPdf(new Uint8Array([255, 216, 255, 217]), 1, 1, 420, 297).text();
    expect(t.startsWith('%PDF-1.4')).toBe(true);
    expect(t).toContain('/MediaBox [0 0 1190.55 841.89]');
  });
});
