import { describe, expect, it } from 'vitest';
import { freeLabels, placeTags } from '../src/views/labels';

describe('names on the map', () => {
  it('drops a name that would run into an earlier one', () => {
    expect(freeLabels([{ x: 0, y: 0, text: 'RC001' }, { x: 20, y: 4, text: 'RC002' }, { x: 0, y: 40, text: 'RC003' }, { x: 60, y: 0, text: 'RC004' }])).toEqual([true, false, true, true]);
  });
  it('sees a clash across neighbouring rows, also left of and above the origin', () => {
    expect(freeLabels([{ x: -30, y: -1, text: 'RC001' }, { x: -20, y: 1, text: 'RC002' }])).toEqual([true, false]);
  });
  it('keeps shy names off the dots of other holes until there is room', () => {
    const row = (gap: number) => freeLabels([0, 1, 2].map((i) => ({ x: i * gap, y: 0, text: 'GC001', shy: true })));
    expect(row(20)).toEqual([false, false, true]);
    expect(row(60)).toEqual([true, true, true]);
  });
  it('keeps the same names when everything slides', () => {
    const spots = Array.from({ length: 300 }, (_, i) => ({ x: (i * 37) % 500, y: (i * 53) % 400, text: `H${i}` }));
    expect(freeLabels(spots.map((s) => ({ ...s, x: s.x + 211.5, y: s.y - 97 })))).toEqual(freeLabels(spots));
  });
});

describe('labels on sections', () => {
  const crossing = (a: { x: number; y: number; w: number }, b: { x: number; y: number; w: number }) => Math.abs(a.y - b.y) < 14 && a.x < b.x + b.w && b.x < a.x + a.w;
  it('stays beside its point when there is room', () => {
    expect(placeTags([{ x: 100, y: 50, w: 40, rank: 0 }], [])).toEqual([{ x: 112, y: 50, moved: false }]);
  });
  it('goes to the other side, then up or down, and never covers a name or another label', () => {
    const name = { x: 110, y: 50, w: 60 }, tags = Array.from({ length: 5 }, (_, i) => ({ x: 100, y: 50, w: 40, rank: i })), at = placeTags(tags, [name]);
    expect(at[0]).toEqual({ x: 48, y: 50, moved: false });
    expect(at[1]!.moved).toBe(true);
    const all = [name, ...at.map((q) => ({ ...q!, w: 40 }))];
    all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(crossing(a, b)).toBe(false)));
  });
  it('waits when there is no room at all, the least important first', () => {
    const at = placeTags(Array.from({ length: 40 }, (_, i) => ({ x: 100, y: 50, w: 40, rank: -i })), []);
    expect(at.filter(Boolean)).toHaveLength(14);
    expect(at[39]).not.toBeNull(); expect(at[0]).toBeNull();
  });
  it('stays inside the view', () => { expect(placeTags([{ x: 90, y: 50, w: 40, rank: 0 }], [], 100)[0]).toEqual({ x: 38, y: 50, moved: false }); });
});
