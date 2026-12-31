import { describe, expect, it } from 'vitest';
import type { LinesLayer } from '../src/core/types';
import { boxAt, cad, type P } from './help/cad';
import { bodiesIn, featuresOf, itemsOf, measure, pieceAt, usedGroups, withoutItems } from '../src/io/parts';

describe('things inside a CAD file', () => {
  const two = cad([...boxAt([500000, 2600000, 400], [10, 20, 5]), ...boxAt([500100, 2600000, 420], [2, 2, 2])]);

  it('tells touching faces apart from those of another body', () => {
    const b = bodiesIn(two);
    expect([...b.items.keys()]).toEqual([0, 12]);
    expect(pieceAt(two, 17)).toEqual({ id: 'L', group: 0, item: 12 });
    expect(itemsOf(two, pieceAt(two, 3))).toHaveLength(12);
  });
  it('measures one body, and all of them', () => {
    const one = measure(two, [pieceAt(two, 5)]);
    expect(one.volume).toBeCloseTo(1000, 6);
    expect(one).toMatchObject({ bodies: 1, closedBodies: 1, corners: 8, triangles: 12, faces: 12, gaps: 0 });
    expect(one.surface).toBeCloseTo(700, 6);
    expect(one.box).toEqual([500000, 2600000, 400, 500010, 2600020, 405]);
    const all = measure(two);
    expect(all.volume).toBeCloseTo(1008, 6);
    expect(all.bodies).toBe(2);
    expect(all.box![5]).toBe(422);
  });
  it('gives no volume to an open box, says where it is open, and keeps the closed one beside it', () => {
    const l = cad([...boxAt([0, 0, 0], [10, 10, 10], 0, false), ...boxAt([50, 0, 0], [1, 1, 1])]);
    const open = measure(l, [pieceAt(l, 0)]);
    expect(open.volume).toBeNull();
    expect(open.gaps).toBe(4);
    const all = measure(l);
    expect(all.volume).toBeCloseTo(1, 9);
    expect([all.closedBodies, all.bodies]).toEqual([1, 2]);
  });
  it('keeps bodies of different CAD layers apart even where they touch', () => {
    const l = cad([...boxAt([0, 0, 0], [1, 1, 1], 0), ...boxAt([1, 0, 0], [1, 1, 1], 1)]);
    expect(bodiesIn(l).items.size).toBe(2);
    expect(measure(l, [{ id: 'L', group: 1 }]).volume).toBeCloseTo(1, 9);
    expect(measure(l).volume).toBeCloseTo(2, 9);
  });
  it('takes loose faces that never meet as one surface', () => {
    const l = cad(Array.from({ length: 30 }, (_, i): [2, number, P[]] => [2, 0, [[i * 10, 0, 0], [i * 10 + 5, 0, 0], [i * 10, 5, 0]]]));
    expect(bodiesIn(l).items.size).toBe(1);
    expect(measure(l, [pieceAt(l, 12)]).cover).toBeCloseTo(30 * 12.5, 6);
  });
  it('sees -0 and 0 as the same place', () => {
    const l = cad([[2, 0, [[0, 0, -0], [1, 0, 0], [0, 1, 0]]], [2, 0, [[-0.0001, 0, 0], [1, 0, 0], [0, -1, 0]]]]);
    expect(bodiesIn(l).items.size).toBe(1);
  });

  it('measures polygons and lines', () => {
    const l = cad([[1, 0, [[0, 0, 10], [30, 0, 10], [30, 40, 10], [0, 40, 10]]], [0, 1, [[0, 0, 0], [3, 4, 0], [3, 4, 12]]], [1, 0, [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]]]]);
    const a = measure(l, [pieceAt(l, 0)]);
    expect(a).toMatchObject({ closedLines: 1, lines: 0, corners: 4, volume: null });
    expect(a.length).toBeCloseTo(140, 9); expect(a.areaMap).toBeCloseTo(1200, 9);
    const b = measure(l, [pieceAt(l, 1)]);
    expect(b.length).toBeCloseTo(17, 9);
    expect(b.box).toEqual([0, 0, 0, 3, 4, 12]);
    expect(b.way!.azimuth).toBeCloseTo(36.87, 2);
    const wall = measure(l, [pieceAt(l, 2)]); // stands upright: no area on the map, all of it along its plane
    expect(wall.areaMap).toBeCloseTo(0, 9); expect(wall.areaPlane).toBeCloseTo(100, 9);
  });
  it('takes heights from the ground where the file has none', () => {
    const l = cad([[1, 0, [[0, 0, 0], [10, 0, 0], [10, 10, 0]]]], { draped: true });
    const m = measure(l, [], (x) => 100 + x);
    expect(m.onGround).toBe(true);
    expect([m.box![2], m.box![5]]).toEqual([100, 110]);
    expect(m.length).toBeCloseTo(20 + Math.SQRT2 * 10, 6);
  });
  it('says how an open surface lies', () => {
    const l = cad([[2, 0, [[0, 0, 0], [0, 10, 0], [10, 0, -10]]], [2, 0, [[0, 10, 0], [10, 10, -10], [10, 0, -10]]]]); // falls to the east at 45°
    const m = measure(l);
    expect(m.dip).toBeCloseTo(45, 6); expect(m.dipDir).toBeCloseTo(90, 6);
    expect(m.cover).toBeCloseTo(100, 6); expect(m.surface).toBeCloseTo(100 * Math.SQRT2, 6);
  });

  it('lists every feature with its own numbers', () => {
    const l = cad([...boxAt([0, 0, 0], [2, 2, 2], 0), [1, 1, [[0, 0, 5], [4, 0, 5], [4, 4, 5]]], [0, 1, [[0, 0, 0], [0, 0, 9]]], ...boxAt([9, 9, 9], [1, 1, 1], 2, false)]);
    const f = featuresOf(l);
    expect(f.map((q) => [q.kind, q.group])).toEqual([['Solid', 'G0'], ['Polygon', 'G1'], ['Line', 'G1'], ['Surface', 'G2']]);
    expect(f[0].volume).toBeCloseTo(8, 9);
    expect(usedGroups(l)).toEqual([0, 1, 2]);
  });
  it('takes one feature out and leaves the rest as it was', () => {
    const cut = { ...two, ...withoutItems(two, itemsOf(two, pieceAt(two, 0))) };
    expect(measure(cut).volume).toBeCloseTo(8, 6);
    expect(cut.bbox).toEqual([500100, 2600000, 420, 500102, 2600002, 422]);
    expect(two.starts.length).toBe(25);
  });
  it('treats a pit design as one thing', () => {
    expect(pieceAt({ ...two, pit: {} as LinesLayer['pit'] }, 3)).toEqual({ id: 'L' });
  });
});
