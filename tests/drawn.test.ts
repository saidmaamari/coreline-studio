// Drawn lines, outlines joined across sections, and the order of events guessed from logging.
import { describe, expect, it } from 'vitest';
import { addCorner, dropCorner, isDrawn, joinOutlines, lengthOf, linesOf, moveCorner, newDrawing, withLine, withoutLine, type Drawn } from '../src/core/drawn';
import { guessOrder, merge, readSetup, settle, shift, type EventRow, type Logged } from '../src/core/eventOrder';
import { along } from '../src/model/events';

const line: Drawn = { pts: [[0, 0, 0], [3, 0, 4]], closed: false }, box: Drawn = { pts: [[0, 0, 0], [10, 0, 0], [10, 0, -10], [0, 0, -10]], closed: true };
describe('drawings', () => {
  it('keeps every line, and never changes the lists it was given', () => {
    const l = newDrawing('a', 'Contact', '#f00', [line]), was = l.xyz, two = { ...l, ...withLine(l, box) };
    expect(isDrawn(l)).toBe(true); expect(linesOf(two)).toEqual([line, box]); expect(l.xyz).toBe(was); expect(two.bbox).toEqual([0, 0, -10, 10, 0, 4]);
    expect(lengthOf(line)).toBe(5); expect(lengthOf(box)).toBe(40);
    expect(linesOf({ ...two, ...withoutLine(two, 0) })).toEqual([box]);
    expect(linesOf({ ...two, ...moveCorner(two, 0, 1, [6, 0, 8]) })[0].pts[1]).toEqual([6, 0, 8]);
    expect(linesOf({ ...two, ...addCorner(two, 0, 0, [1, 1, 1]) })[0].pts).toEqual([[0, 0, 0], [1, 1, 1], [3, 0, 4]]);
    expect(dropCorner(two, 0, 0)).toBeNull(); expect(linesOf({ ...two, ...dropCorner(two, 1, 3)! })[1].pts).toHaveLength(3); expect(was).toEqual(Float64Array.from([0, 0, 0, 3, 0, 4]));
  });
  it('joins outlines on neighbouring sections into a solid of the right size, whatever way they were drawn', () => {
    const at = (y: number, turn = false): Drawn => ({ closed: true, pts: box.pts.map(([x, , z]): [number, number, number] => [x, y, z])[turn ? 'reverse' : 'slice']() });
    for (const t of [joinOutlines([at(0), at(50, true), at(20)])]) { expect(typeof t).not.toBe('string'); const p = t as Float64Array; let v = 0; for (let i = 0; i < p.length; i += 9) v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6; expect(v).toBeCloseTo(5000, 3); }
    expect(joinOutlines([box])).toContain('at least two'); expect(joinOutlines([box, at(0)])).toContain('same section');
    expect(joinOutlines([box, { closed: true, pts: [[0, 0, 0], [0, 10, 0], [0, 10, 10]] }])).toContain('same way');
  });
  it('puts points along a line, its ends included', () => { const p = along({ xyz: [0, 0, 0, 10, 0, 0], closed: false }, 2.5); expect(p).toHaveLength(5); expect(p[4]).toEqual([10, 0, 0]); });
});

const hole = (...q: [string, number][]): Logged[] => { let d = 0; return q.map(([code, m]) => ({ code, from: d, to: (d += m) })); };
describe('order guessed from the logging', () => {
  const holes = [1, 2, 3, 4].map((i) => hole(['SOIL', 5], ['SHALE', 30 + i], ['VN', 1], ['SHALE', 10], ['LIME', 40], ['DYKE', 15], ['LIME', 20]));
  it('reads layers from the top, and sees what cuts through', () => expect(guessOrder(holes).map((e) => `${e.code} ${e.kind}`)).toEqual(['SOIL layer', 'VN vein', 'SHALE layer', 'DYKE intrusion', 'LIME base']));
  it('keeps the oldest rock last and a fault above it', () => {
    const f: EventRow = { kind: 'fault', code: '', name: 'F' }, a: EventRow = { kind: 'base', code: 'A' }, b: EventRow = { kind: 'vein', code: 'B' };
    expect(settle([a, b, f]).map((e) => e.kind)).toEqual(['layer', 'fault', 'base']);
    expect(shift([a, b], 1, -1).map((e) => e.code)).toEqual(['B', 'A']); expect(shift([a, b], 0, -1).map((e) => e.code)).toEqual(['A', 'B']);
    expect(merge([a, b, { kind: 'layer', code: 'C' }], 1, 'A')).toEqual([{ kind: 'layer', code: 'A', also: ['B'] }, { kind: 'base', code: 'C' }]);
  });
  it('reads back what it stored, and nothing else', () => {
    const s = { ref: 't::L', list: [{ kind: 'layer', code: 'A', dip: 4 }, { kind: 'base', code: 'B' }], out: [], reach: 30, res: 'fine', team: 'all' };
    expect(readSetup(JSON.stringify(s))).toEqual(s);
    for (const bad of ['{', 'null', '[]', '{"ref":1,"list":[]}', 7, undefined]) expect(readSetup(bad)).toBeNull();
    expect(readSetup({ ref: 'x', list: [null, 3, { kind: 'magic', code: 'A' }, { kind: 'vein', code: 'V', dip: 'steep', also: [1, 'W'] }], reach: -4 })).toEqual({ ref: 'x', list: [{ kind: 'vein', code: 'V', also: ['W'] }], out: [], reach: 50, res: 'standard', team: 'all' });
  });
});
