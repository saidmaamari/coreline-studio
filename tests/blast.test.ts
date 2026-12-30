import { expect, it } from 'vitest';
import { charge, longSide, shots, suggest, unusual, type Blast } from '../src/core/blast';

const b: Blast = { id: 'b', name: 'B1', outline: [[0, 0], [100, 0], [100, 40], [0, 40]], lo: 90, hi: 100, diameter: 115, burden: 4, spacing: 5, stagger: false, rows: 90, sub: 1, stemming: 3, explosive: 0.85, collar: 'top', color: '#000' };

it('gives one hole for each burden × spacing', () => {
  const s = shots(b);
  expect(s.length).toBeGreaterThan(170); expect(s.length).toBeLessThan(230); // 4000 m² / 20
  expect(s.every((q) => q.depth === 11 && q.z === 100 && q.x >= 0 && q.x <= 100 && q.y >= 0 && q.y <= 40)).toBe(true);
});
it('charges the hole below the stemming', () => {
  const c = charge(b, 11), kg = Math.PI * 0.0575 ** 2 * 8 * 850;
  expect(c.length).toBeCloseTo(8, 9); expect(c.kg).toBeCloseTo(kg, 6);
  expect(charge(b, 2).kg).toBe(0);
});
it('moves every second row by half a spacing when staggered', () => {
  const rows = new Map<number, number[]>();
  for (const s of shots({ ...b, stagger: true })) rows.set(s.y, [...(rows.get(s.y) ?? []), s.x]);
  const first = [...rows.keys()].sort((p, q) => p - q).map((y) => Math.min(...rows.get(y)!) % 5);
  expect(rows.size).toBeGreaterThan(5);
  expect(Math.abs(first[0] - first[1])).toBeCloseTo(2.5, 6); expect(first[0]).toBeCloseTo(first[2], 6);
});
it('starts at the ground when asked', () => {
  const s = shots({ ...b, collar: 'ground' }, (x) => 100 + x / 100);
  for (const q of s) expect(q.depth).toBeCloseTo(q.z - 90 + 1, 6);
  expect(s.some((q) => q.z > 100.5)).toBe(true);
});
it('rows run along the longest side, and the suggestion is usual', () => {
  expect(longSide(b.outline)).toBe(90);
  const s = suggest(115), one = charge({ ...b, ...s }, 10 + s.sub);
  expect(s.burden).toBeGreaterThan(2.5); expect(s.burden).toBeLessThan(4.5); expect(s.spacing).toBeGreaterThan(s.burden);
  expect(unusual({ ...b, ...s }, one.kg / (s.burden * s.spacing * 10))).toEqual([]);
});
