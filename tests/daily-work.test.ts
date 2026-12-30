import { describe, expect, it } from 'vitest';
import { between, heights } from '../src/core/betweenSurfaces';
import { blocksAlong, meanOf, runsOf, within } from '../src/core/forecast';
import { fromGrid } from '../src/core/grid';
import type { DemLayer, LinesLayer, PlannedHole } from '../src/core/types';

const grid = { ox: 5, oy: 5, oz: 2.5, dx: 10, dy: 10, dz: 5, nx: 10, ny: 10, nz: 10 };
const hole = (o: Partial<PlannedHole>): PlannedHole => ({ id: 'a', name: 'A', x: 55, y: 55, z: 50, depth: 60, azimuth: 0, dip: -90, type: 'RC', color: '#fff', ...o });
describe('forecast of a planned hole', () => {
  it('gives the exact depth of every change of block', () => {
    const p = blocksAlong(grid, hole({}));
    expect(p).toHaveLength(11); expect(p.slice(0, 2)).toEqual([{ from: 0, to: 5, block: 9 * 100 + 55 }, { from: 5, to: 10, block: 8 * 100 + 55 }]); expect(p.at(-1)).toEqual({ from: 50, to: 60, block: -1 });
    const s = blocksAlong(grid, hole({ dip: -30, azimuth: 90, depth: 20, z: 47 })); // 5 m east per 5.77 m, 1 m down per 2 m
    expect(s.map((q) => +q.to.toFixed(4))).toEqual([4, 5.7735, 14, 17.3205, 20]);
    expect(s.map((q) => q.block)).toEqual([955, 855, 856, 756, 757]);
    expect(s[0].from).toBe(0); for (let i = 1; i < s.length; i++) expect(s[i].from).toBe(s[i - 1].to);
    expect(blocksAlong(grid, hole({ z: 80, depth: 40 })).map((q) => [q.to, q.block < 0])).toEqual([[30, true], [35, false], [40, false]]); // starts above the model
    expect(blocksAlong(grid, hole({ depth: 0 }))).toEqual([]);
  });
  it('is the same in a turned model', () => {
    const g = { ...grid, rot: 30 }, h = hole({ dip: -45, azimuth: 20, depth: 50, z: 48 }), [x, y] = fromGrid(g, h.x, h.y);
    expect(blocksAlong(g, { ...h, x, y, azimuth: 50 }).map((q) => [+q.to.toFixed(6), q.block])).toEqual(blocksAlong(grid, h).map((q) => [+q.to.toFixed(6), q.block]));
  });
  it('finds the target and its grade', () => {
    const v = new Float32Array(1000).fill(0.1); for (let i = 0; i < 100; i++) { v[700 + i] = 1; v[600 + i] = 2; v[300 + i] = 3; v[100 + i] = NaN; } // layers from 35 to 40, 30 to 35, 15 to 20
    const p = blocksAlong(grid, hole({ z: 48, depth: 48 })), hit = runsOf(p, (b) => b >= 0 && v[b] >= 0.5).filter((r) => r.is);
    expect(hit.map((r) => [r.from, r.to])).toEqual([[8, 18], [28, 33]]);
    expect(meanOf(p, v, (q) => v[q.block] >= 0.5)).toEqual({ metres: 15, mean: 2 }); expect(meanOf(within(p, 8, 18), v)).toEqual({ metres: 10, mean: 1.5 });
    expect(meanOf(p, v).metres).toBe(43); // the empty layer is not counted
  });
});

const flat = (z: number | ((x: number, y: number) => number), n = 21, d = 5): DemLayer => { const f = typeof z === 'number' ? () => z : z, v = Float32Array.from({ length: n * n }, (_, i) => f((i % n) * d, Math.floor(i / n) * d)); return { id: 'd', kind: 'dem', name: 'D', source: '', visible: true, opacity: 1, ox: 0, oy: 0, dx: d, dy: d, nx: n, ny: n, z: v, zmin: 0, zmax: 100 }; };
const faces = (t: number[][]): LinesLayer => { const xyz = t.flat(), ax = (k: number) => xyz.filter((_, i) => i % 3 === k); return { id: 'l', kind: 'lines', name: 'L', source: '', visible: true, opacity: 1, xyz: Float64Array.from(xyz), starts: Uint32Array.from({ length: t.length / 3 + 1 }, (_, i) => i * 3), kinds: new Uint8Array(t.length / 3).fill(2), group: new Uint16Array(t.length / 3), groupNames: ['0'], groupColors: ['#fff'], draped: false, bbox: [Math.min(...ax(0)), Math.min(...ax(1)), Math.min(...ax(2)), Math.max(...ax(0)), Math.max(...ax(1)), Math.max(...ax(2))] }; };
const tens = (lo: number, hi: number) => { const l = []; for (let z = Math.floor(lo / 10) * 10; z < hi; z += 10) l.push({ lo: z, hi: z + 10 }); return l; };
describe('ground between two surveys', () => {
  it('splits a flat cut into benches', () => {
    const r = between(flat(35), flat(12), tens)!, A = r.area; // the grid covers half a cell more on every side
    expect(A).toBeCloseTo(105 * 105, 0); expect(r.levels.map((l) => l.cut / A)).toEqual([8, 10, 5].map((v) => expect.closeTo(v, 6))); expect(r.fill).toBe(0);
    const f = between(flat(12), flat(35), tens)!; expect(f.fill / A).toBeCloseTo(23, 6); expect(f.cut).toBe(0);
  });
  it('measures a tilted face against the formula, with triangles too', () => {
    const plane = faces([[0, 0, 0], [100, 0, 50], [100, 100, 50], [0, 0, 0], [100, 100, 50], [0, 100, 0]]), r = between(flat(25), plane, tens)!; // cut up to x = 50, fill after it
    expect(r.area).toBeCloseTo(10000, 6); expect(r.cut).toBeCloseTo(62500, -1); expect(r.fill).toBeCloseTo(62500, -1);
    expect(Math.abs(r.cut - 62500) / 62500).toBeLessThan(1e-4);
    expect(heights(plane, { x0: 0, y0: 0, d: 50, nx: 2, ny: 2 })).toEqual(Float64Array.of(12.5, 37.5, 12.5, 37.5));
  });
  it('leaves small differences out when asked, and ground known in one survey only', () => {
    const near = flat((x) => (x < 50 ? 20.1 : 30)); expect(between(near, flat(20), tens, { ignore: 0.2 })!.levels.length).toBe(1);
    expect(between(near, flat(20), tens, { ignore: 0.2 })!.cut).toBeLessThan(between(near, flat(20), tens)!.cut);
    const hole = flat(30); hole.z.fill(NaN, 0, 21 * 10); expect(between(hole, flat(20), tens)!.area).toBeLessThan(105 * 60);
    const far = flat(1); far.ox = 9999; expect(between(far, flat(1), tens)).toBeNull();
  });
  it('gives the tonnes and grade of the blocks that were mined', () => {
    const v = new Float32Array(1000), den = new Float32Array(1000); for (let z = 0; z < 10; z++) for (let i = 0; i < 100; i++) { v[z * 100 + i] = z < 5 ? 2 : 0.1; den[z * 100 + i] = z < 5 ? 3 : 2.5; }
    const r = between(faces([[0, 0, 40], [100, 0, 40], [100, 100, 40], [0, 0, 40], [100, 100, 40], [0, 100, 40]]), flat(20), tens, { model: { grid, values: v, density: den }, breaks: [1] })!; // ore below 25
    const [w, o] = r.report!.classes; expect(o.volume).toBeCloseTo(50000, 3); expect(o.mass).toBeCloseTo(150000, 2); expect(o.metal / o.volume).toBeCloseTo(2, 6); expect(w.volume).toBeCloseTo(150000, 3); expect(r.report!.missing).toBeCloseTo(0, 3);
    expect(r.levels[0].report!.classes.map((c) => Math.round(c.volume))).toEqual([50000, 50000]);
  });
});
