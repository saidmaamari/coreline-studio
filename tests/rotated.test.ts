import { describe, expect, it, vi } from 'vitest';
import { blockCentre, fromGrid, gridBox, gridCorners, toGrid } from '../src/core/grid';
import { boxPts, clipConvex, polyArea, volumeByClass, volumePair, type Pt } from '../src/core/mine';
import { autoBlockMap, openBlockCsv, readBlocks, statedAzimuth, statedRotation, type ReadBlocks } from '../src/io/blockModel';
import { blockModelCsv } from '../src/io/export';
import { blocksFrom, linesFromObj, solidsOf } from '../src/io/solids';
import { runModel, surfaceNets, type GridDef, type ModelResult } from '../src/model/engine';

vi.stubGlobal('window', globalThis);
const { gradeAt } = await import('../src/views/blockDraw');

const E = 452000, N = 2643000, D2R = Math.PI / 180;
/** Position of a point u along the model's X axis and v along its Y axis, worked out here on its own: azimuth is clockwise from north to the Y axis. */
const put = (az: number, u: number, v: number): Pt => [E + u * Math.sin((az + 90) * D2R) + v * Math.sin(az * D2R), N + u * Math.cos((az + 90) * D2R) + v * Math.cos(az * D2R)];
interface Sample { az: number; nx?: number; ny?: number; nz?: number; dx?: number; dy?: number; places?: number; sizes?: boolean; head?: string[]; keep?: (i: number, j: number, k: number) => boolean }
/** A rotated model as a mining package writes it. The grade of a block says which one it is. */
const sample = ({ az, nx = 12, ny = 8, nz = 3, dx = 10, dy = 10, places = 3, sizes = true, head = [], keep = () => true }: Sample) => {
  const o = [...head, `X,Y,Z,${sizes ? 'dX,dY,dZ,' : ''}Cu_pct`];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (keep(i, j, k)) { const [x, y] = put(az, i * dx, j * dy); o.push(`${x.toFixed(places)},${y.toFixed(places)},${480 + k * 5},${sizes ? `${dx},${dy},5,` : ''}${1 + i + 100 * j + 10000 * k}`); }
  return o.join('\n');
};
const read = (text: string, side = '') => { const f = openBlockCsv(text)!; return readBlocks(f, autoBlockMap(f), side); };
/** Every block with a grade is where the file put it; returns how many there are. */
const check = (r: ReadBlocks, az: number, dx = 10, dy = 10, within = 0.05) => {
  const g = r.grid, v = r.attrs[0].values;
  let n = 0;
  for (let at = 0; at < v.length; at++) {
    if (Number.isNaN(v[at])) continue;
    const id = v[at] - 1, k = Math.floor(id / 10000), j = Math.floor((id % 10000) / 100), i = id % 100, [x, y] = put(az, i * dx, j * dy), c = blockCentre(g, at % g.nx, Math.floor(at / g.nx) % g.ny);
    if (Math.hypot(c[0] - x, c[1] - y) > within || Math.abs(g.oz + Math.floor(at / (g.nx * g.ny)) * g.dz - (480 + k * 5)) > 1e-6) throw new Error(`Block ${id} is at ${c}, not ${[x, y]}`);
    n++;
  }
  return n;
};
const grid = (rot: number, n = 12, d = 5, ox = E, oy = N): GridDef => ({ ox, oy, oz: 480, nx: n, ny: n, nz: 2, dx: d, dy: d, dz: 5, rot });

describe('reading a rotated block model', () => {
  it('puts every block in place, whatever the azimuth, with or without a header', () => {
    for (const az of [0.5, 12.5, 30, 45, 60, 89, 91, 120, 200, 315, 347.25]) {
      expect(check(read(sample({ az })), az)).toBe(288);
      expect(check(read(sample({ az, head: ['Block model: Reserve', `Azimuth: ${az} degrees`, 'Dip: 0'] })), az)).toBe(288);
    }
  });
  it('gives the azimuth of the Y axis, clockwise from north', () => {
    const r = read(sample({ az: 30 }));
    expect(r.grid.rot).toBeCloseTo(30, 6);
    expect([r.grid.nx, r.grid.ny, r.grid.nz, r.grid.dx]).toEqual([12, 8, 3, 10]);
    expect(blockCentre(r.grid, 0, 1)[0] - r.grid.ox).toBeCloseTo(5, 2); // one block along Y goes east by 10 sin 30
    expect(blockCentre(r.grid, 0, 1)[1] - r.grid.oy).toBeCloseTo(8.66, 2);
  });
  it('reads files with centres only, rounded to centimetres or decimetres', () => {
    for (const az of [17.3, 38, 145]) for (const [places, within] of [[2, 0.05], [1, 0.12]]) expect(check(read(sample({ az, places, sizes: false, nx: 40, ny: 30, dy: 15 })), az, 10, 15, within)).toBe(3600);
  });
  it('stays right on the far side of a large model with gaps', () => {
    const r = read(sample({ az: 33.37, nx: 99, ny: 90, nz: 1, dx: 20, dy: 20, places: 2, keep: (i, j) => (i * 7 + j * 3) % 11 > 2 && Math.hypot(i - 50, j - 45) < 44 }));
    expect(check(r, 33.37, 20, 20)).toBeGreaterThan(3000);
  });
  it('keeps X and Y sizes on the right axes when blocks are not square', () => {
    for (const az of [25, 70, 160]) {
      const r = read(sample({ az, dx: 10, dy: 20 }));
      expect([r.grid.dx, r.grid.dy, r.grid.nx, r.grid.ny]).toEqual([10, 20, 12, 8]);
      expect(check(r, az, 10, 20)).toBe(288);
    }
  });
  it('takes the positions over the angle in the file, and says when they do not agree', () => {
    const other = read(sample({ az: 30, head: ['Azimuth: 50'] })), mirrored = read(sample({ az: 30, head: ['Rotation: -30'] })), vulcan = read(sample({ az: 30, head: ['Bearing: 120'] }));
    for (const r of [other, mirrored, vulcan]) expect(check(r, 30)).toBe(288);
    expect([other.otherAzimuth, mirrored.otherAzimuth, vulcan.otherAzimuth]).toEqual([50, null, null]);
  });
  it('splits sub-blocks and keeps the volume', () => {
    const rows = [[5, 5, 5, 10], [15, 5, 5, 10], [22.5, 2.5, 2.5, 5], [27.5, 7.5, 7.5, 5], [5, 15, 5, 10], [22.5, 7.5, 2.5, 5]].map(([u, v, z, s]) => [...put(35, u, v).map((q) => q.toFixed(3)), z, s, s, s, 1].join(','));
    const r = read(['x,y,z,dx,dy,dz,cu', ...rows].join('\n')), box = boxPts(...gridBox(r.grid));
    expect(r.subBlocked).toBe(true);
    expect(volumeByClass({ grid: r.grid, values: r.attrs[0].values }, box, 0, 10, []).classes[0].volume).toBeCloseTo(3375, 4);
  });
  it('leaves unrotated models exactly as they were', () => {
    for (const head of [[], ['Azimuth: 0'], ['Bearing: 90', 'Dip: 0']]) { const r = read(sample({ az: 0, head })); expect(r.grid).toEqual({ ox: E, oy: N, oz: 480, nx: 12, ny: 8, nz: 3, dx: 10, dy: 10, dz: 5 }); }
  });
  it('refuses what it cannot place: tilted models, and unrotated positions under a rotated header', () => {
    expect(statedRotation('Azimuth: 35.0 degrees')).toBe('azimuth 35.0');
    expect(statedAzimuth('Dip: 10\nBearing = 35')).toBe(35);
    expect(() => read(sample({ az: 0 }), 'Azimuth: 35')).toThrow(/unrotated positions/);
    const o = ['x,y,z,dx,dy,dz,cu'];
    for (let k = 0; k < 4; k++) for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) o.push([E + i * 5 * Math.cos(0.4) + k * 5 * Math.sin(0.4), N + j * 5, 500 - i * 5 * Math.sin(0.4) + k * 5 * Math.cos(0.4), 5, 5, 5, 1].join(','));
    expect(() => read(o.join('\n'))).toThrow(/tilted/);
  });
});

describe('working with a rotated model', () => {
  const g = grid(30), one = new Float32Array(288).fill(1);
  it('goes to the grid and back', () => {
    const [x, y] = fromGrid(g, ...toGrid(g, E + 123.4, N - 56.7));
    expect(x).toBeCloseTo(E + 123.4, 6); expect(y).toBeCloseTo(N - 56.7, 6);
    expect(polyArea(gridCorners(g))).toBeCloseTo(3600, 4);
  });
  it('finds the block under a point', () => {
    const r = read(sample({ az: 30 })), m = { kind: 'grade', result: { grid: r.grid, values: r.attrs[0].values } } as never;
    for (const [i, j] of [[0, 0], [11, 0], [4, 7]]) expect(gradeAt(m, ...put(30, i * 10 + 3, j * 10 - 3), 485)).toBe(10001 + i + 100 * j);
    expect(gradeAt(m, ...put(30, -6, 0), 485)).toBeNull();
  });
  it('measures volumes cut by an outline', () => {
    const whole = volumeByClass({ grid: g, values: one }, boxPts(...gridBox(g)), 470, 500, []);
    expect(whole.classes[0].volume).toBeCloseTo(3600 * 10, 4);
    const area = [put(30, 3, 4), put(30, 21, 4), put(30, 21, 17), put(30, 3, 17)], v = Float32Array.from(one, (_, i) => (i % 12 < 2 ? 2 : 0.5)); // first two blocks along X are rich, up to u = 7.5
    expect(volumeByClass({ grid: g, values: v }, area, 480, 482, [1]).classes.map((c) => c.volume)).toEqual([expect.closeTo(13.5 * 13 * 2, 4), expect.closeTo(4.5 * 13 * 2, 4)]);
  });
  it('compares two models that are turned differently, on the ground they share', () => {
    const b = grid(0, 9, 7, E + 5, N - 10), vb = new Float32Array(162).fill(3), box = boxPts(E - 500, N - 500, E + 500, N + 500), shared = polyArea(clipConvex(gridCorners(g), gridCorners(b)));
    expect(shared).toBeGreaterThan(500);
    for (const [p, q] of [[{ grid: g, values: one }, { grid: b, values: vb }], [{ grid: b, values: vb }, { grid: g, values: one }]]) {
      const [ra, rb] = volumePair(p, q, box, 480, 485, [2]), sum = (r: typeof ra) => r.classes.reduce((s, c) => s + c.volume, 0);
      expect(sum(ra)).toBeCloseTo(shared * 5, 3); expect(sum(rb)).toBeCloseTo(shared * 5, 3);
    }
  });
  it('compares two models with the same turn and different blocks', () => {
    const [ox, oy] = fromGrid(g, E + 11, N + 6), b = grid(30, 5, 8, ox, oy), box = boxPts(E - 500, N - 500, E + 500, N + 500), v = Float32Array.from(one, (_, i) => i % 12);
    const [ra, rb] = volumePair({ grid: g, values: v }, { grid: b, values: new Float32Array(50).fill(1) }, box, 480, 485, []);
    expect(rb.classes[0].volume).toBeCloseTo(40 * 40 * 5, 3);
    expect(ra.classes[0].metal / ra.classes[0].volume).toBeCloseTo((7 + 20) / 5, 3); // middle of b is at u = 27
  });
  it('turns the smooth solids with the blocks', () => {
    const { positions: p } = surfaceNets(one, g, 0), b = gridBox(g);
    const lim = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) { lim[0] = Math.min(lim[0], p[i]); lim[1] = Math.min(lim[1], p[i + 1]); lim[2] = Math.max(lim[2], p[i]); lim[3] = Math.max(lim[3], p[i + 1]); }
    lim.forEach((q, i) => expect(Math.abs(q - b[i])).toBeLessThan(2.5)); // corners are bevelled
  });
  it('fills the right blocks from a solid', () => {
    const c = [put(30, 8, 8), put(30, 32, 8), put(30, 32, 22), put(30, 8, 22)], obj = ['o Ore', ...[470, 500].flatMap((z) => c.map(([x, y]) => `v ${x} ${y} ${z}`)), 'f 1 2 3 4', 'f 5 6 7 8', 'f 1 2 6 5', 'f 2 3 7 6', 'f 3 4 8 7', 'f 4 1 5 8'].join('\n');
    const v = blocksFrom(solidsOf(linesFromObj(obj, 'a.obj', 'x', ['#fff'])), [0], g), on = [...v.keys()].filter((i) => v[i] === 0 && i < 144).map((i) => [i % 12, Math.floor(i / 12)]);
    expect([on.length, Math.min(...on.map((q) => q[0])), Math.max(...on.map((q) => q[0])), Math.min(...on.map((q) => q[1])), Math.max(...on.map((q) => q[1]))]).toEqual([15, 2, 6, 2, 4]);
  });
  it('estimates blocks from the holes around them', () => {
    const xs: number[] = [], ys: number[] = [], vals: number[] = [];
    for (let i = 0; i < 12; i += 2) for (let j = 0; j < 12; j += 2) { const [x, y] = blockCentre(g, i, j); xs.push(x); ys.push(y); vals.push(i * 100 + j); }
    const r = runModel({ kind: 'grade', method: 'idw', xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: new Float64Array(36).fill(480), values: Float32Array.from(vals), categories: [], grid: g, aniso: { azimuth: 30, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, neighbours: 8, power: 2, maxDist: 20, topCut: null, surface: null, isoLevels: [], smooth: 0 }, () => {});
    for (const [i, j] of [[0, 0], [10, 2], [4, 8]]) expect(Math.abs(r.values[j * 12 + i] - (i * 100 + j))).toBeLessThan(1);
    expect([r.grid.rot, r.aniso!.azimuth]).toEqual([30, 30]);
  });
  it('writes a CSV that reads back to the same place', () => {
    const r = read(sample({ az: 30 })), again = read(blockModelCsv([{ name: 'Cu_pct', result: { kind: 'grade', grid: r.grid, values: r.attrs[0].values, categories: [] } as unknown as ModelResult }]));
    expect(check(again, 30)).toBe(288);
  });
});
