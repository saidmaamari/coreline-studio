import { describe, expect, it } from 'vitest';
import { addLine, contours, gridTin, heightOn, loose, makeSurface, outerLine, untangle, type Strings } from '../src/core/tin';
import { combineSolids, cutSolid, cutSurfaces } from '../src/core/kernel';
import { box, plate } from './help/shapes';

const area = (t: Float64Array) => { let s = 0; for (let i = 0; i < t.length; i += 9) s += Math.abs((t[i + 3] - t[i]) * (t[i + 7] - t[i + 1]) - (t[i + 6] - t[i]) * (t[i + 4] - t[i + 1])) / 2; return s; };
const vol = (t: Float64Array) => { let s = 0; const o = [t[0], t[1], t[2]]; for (let i = 0; i < t.length; i += 9) { const p = Array.from({ length: 9 }, (_, k) => t[i + k] - o[k % 3]); s += p[0] * (p[4] * p[8] - p[5] * p[7]) + p[1] * (p[5] * p[6] - p[3] * p[8]) + p[2] * (p[3] * p[7] - p[4] * p[6]); } return s / 6; };

describe('surfaces from points and lines', () => {
  it('goes through every point and keeps every line as an edge', () => {
    const s: Strings = { xyz: [], seg: [] };
    for (const [x, y] of [[0, 0], [100, 0], [100, 100], [0, 100]]) s.xyz.push(x, y, 0);
    addLine(s, [10, 50, 20, 90, 50, 20]); // a ridge
    const m = makeSurface(s)!, z = heightOn(m.tin);
    expect(z(50, 50)).toBeCloseTo(20, 9); expect(z(10, 50)).toBeCloseTo(20, 9); expect(z(50, 25)).toBeCloseTo(10, 1);
    expect(m.lost).toBe(0); expect(z(101, 50)).toBeNaN();
  });
  it('cuts lines that cross and says when their heights differ', () => {
    const s: Strings = { xyz: [], seg: [] };
    addLine(s, [0, 0, 10, 10, 10, 10]); addLine(s, [0, 10, 12, 10, 0, 12]);
    const u = untangle(s);
    expect(u.seg.length).toBe(4); expect(u.crossings).toBe(1); expect(u.xyz.slice(-3)).toEqual([5, 5, 11]);
  });
  it('leaves out long triangles from the outside only, and stops at an outline', () => {
    const s: Strings = { xyz: [], seg: [] };
    for (let i = 0; i <= 10; i++) { s.xyz.push(i * 10, 0, 0, 0, i * 10, 0); } // an L of points
    expect(area(loose(makeSurface(s)!.tin))).toBeCloseTo(5000, 6);
    expect(area(loose(makeSurface(s, { longest: 30 })!.tin))).toBeLessThan(1000);
    const e: [number, number][] = [[0, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]], q: Strings = { xyz: [], seg: [] };
    addLine(q, e.flatMap(([x, y]) => [x, y, 5]), true);
    expect(area(loose(makeSurface(q, { edge: outerLine([e], q.xyz) })!.tin))).toBeCloseTo(100 * 40 + 40 * 60, 6);
    expect(outerLine([e], [...q.xyz, 90, 90, 5])).toBeNull();
  });
  it('draws contours at the right height, closed round a hill', () => {
    const c = contours(plate(-50, -50, 50, 50, 40, (x, y) => 100 - Math.hypot(x, y)), 10);
    const ring = c.filter((q) => q.z === 80);
    expect(ring.length).toBe(1); expect(ring[0].closed).toBe(true);
    for (let i = 0; i < ring[0].line.length; i += 3) expect(Math.abs(Math.hypot(ring[0].line[i], ring[0].line[i + 1]) - 20)).toBeLessThan(0.2);
    const slope = contours(plate(0, 0, 100, 100, 10, (x) => x / 10), 3);
    expect(slope.map((q) => q.z)).toEqual([3, 6, 9]); expect(slope.every((q) => !q.closed && q.line[0] === q.line[3])).toBe(true);
  });
  it('reads an elevation grid, with holes in it', () => {
    const z = new Float32Array(121).map((_, i) => (i % 11) * 2); z[60] = NaN;
    const d = { kind: 'dem', id: 'd', name: 'd', source: '', visible: true, opacity: 1, ox: 0, oy: 0, dx: 10, dy: 10, nx: 11, ny: 11, z, grid: null, min: 0, max: 20 } as never;
    const t = gridTin(d), at = heightOn(t.tin);
    expect(at(25, 33)).toBeCloseTo(5, 6); expect(at(50, 50)).toBeNaN(); expect(t.step).toBe(10);
  });
});

describe('joining and cutting', () => {
  it('two boxes: together, shared, and one without the other, also when faces touch or look inwards', async () => {
    const a = box(500000, 2500000, 0, 500010, 2500010, 10), b = box(500005, 2500000, 0, 500015, 2500010, 10, true);
    for (const [how, v] of [['join', 1500], ['inside', 500], ['minus', 500]] as const) {
      const r = (await combineSolids([a], [b], how))!;
      expect(r.volume).toBeCloseTo(v, 5);
      expect(vol(r.tris)).toBeCloseTo(v, 2);
    }
    expect(await combineSolids([a], [box(500020, 2500000, 0, 500030, 2500010, 10)], 'inside')).toBeNull();
    expect((await combineSolids([a], [box(500010, 2500000, 0, 500020, 2500010, 10)], 'join'))!.volume).toBeCloseTo(2000, 5);
  });
  it('a solid with a hollow in it', async () => {
    const hollow = Float64Array.from([...box(0, 0, 0, 30, 30, 30), ...box(10, 10, 10, 20, 20, 20)]);
    expect((await combineSolids([hollow], [box(-10, -10, 0, 40, 40, 15)], 'inside'))!.volume).toBeCloseTo(30 * 30 * 15 - 500, 4);
  });
  it('a solid above and below a surface', async () => {
    const s = plate(-20, -20, 40, 40, 6, (x) => x / 2 + 5), b = box(0, 0, 0, 20, 20, 20);
    expect((await cutSolid([b], s, 'below'))!.volume).toBeCloseTo(4000, 4);
    expect((await cutSolid([b], plate(-20, -20, 40, 40, 6, () => 5), 'above'))!.volume).toBeCloseTo(6000, 4);
    expect(await cutSolid([b], plate(-20, -20, 40, 40, 2, () => 50), 'above')).toBeNull();
  });
  it('one surface by another', async () => {
    const v = plate(-50, -50, 50, 50, 20, (x) => Math.abs(x) - 30), flat = plate(-80, -80, 80, 80, 4, () => 0);
    const below = (await cutSurfaces(v, flat, 'below'))!, above = (await cutSurfaces(v, flat, 'above'))!;
    expect(area(below.tris)).toBeCloseTo(6000, 1); expect(area(above.tris)).toBeCloseTo(4000, 1);
    const rock = (await cutSurfaces(v, flat, 'between'))!;
    expect(rock.volume).toBeCloseTo(90000, 1); expect(vol(rock.tris)).toBeCloseTo(90000, 1); expect(rock.walls).toBe(true); // it is open at both ends
    const low = (await cutSurfaces(v, flat, 'lowest'))!;
    expect(area(low.tris)).toBeCloseTo(160 * 160, 0); expect(low.walls).toBe(true);
    const z = heightOn({ xyz: low.tris, tri: Uint32Array.from({ length: low.tris.length / 3 }, (_, i) => i) });
    expect(z(1, 1)).toBeCloseTo(-29, 6); expect(z(45, 0)).toBeCloseTo(0, 6); expect(z(70, 70)).toBeCloseTo(0, 6);
    expect(await cutSurfaces(v, plate(-80, -80, 80, 80, 4, () => -90), 'below')).toBeNull();
  });
});
