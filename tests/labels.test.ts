import { describe, expect, it } from 'vitest';
import { freeLabels } from '../src/views/labels';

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
