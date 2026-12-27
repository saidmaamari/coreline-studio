import { describe, expect, it } from 'vitest';
import { averageBlocks, averageSamples, stretchesOf } from '../src/core/benchAverage';
import { desurveyAll } from '../src/core/desurvey';
import { benchesFor } from '../src/core/mine';
import type { Collar, IntervalRow } from '../src/core/types';

const collar = (holeId: string, z: number, dip = -90): Collar => ({ holeId, x: 0, y: 0, z, depth: 30, azimuth: 0, dip, extra: {} });
const row = (holeId: string, from: number, to: number, Cu: number | string | null, Rock: string | null = null): IntervalRow => ({ holeId, from, to, values: { Cu, Rock } });
const COLS = [{ name: 'Cu', numeric: true }, { name: 'Rock', numeric: false }];
const run = (collars: Collar[], rows: IntervalRow[], levels: { lo: number; hi: number }[]) => averageSamples(rows, stretchesOf(rows, desurveyAll(collars, [])), COLS, levels);
const FIVE = [{ lo: 95, hi: 100 }, { lo: 90, hi: 95 }];

describe('averages of samples by level', () => {
  it('weights by length and splits a sample at the level boundary', () => {
    // 0-3 m at 1, 3-7 m at 2: the second one is 2 m in each flitch.
    const [top, next] = run([collar('A', 100)], [row('A', 0, 3, 1, 'OX'), row('A', 3, 7, 2, 'SU')], FIVE);
    expect(top[0].weight).toBeCloseTo(5); expect(top[0].mean).toBeCloseTo((3 * 1 + 2 * 2) / 5);
    expect(next[0].weight).toBeCloseTo(2); expect(next[0].mean).toBeCloseTo(2);
    expect(top[1].shares.map((s) => s[0])).toEqual(['OX', 'SU']); expect(top[1].shares[0][1]).toBeCloseTo(0.6);
    expect(top[1].mean).toBeNull();
  });
  it('uses the length along an inclined hole', () => {
    const [top] = run([collar('A', 100, -30)], [row('A', 0, 30, 1)], FIVE);
    expect(top[0].weight).toBeCloseTo(10); // 5 m of height at 30 degrees
  });
  it('puts a flat hole in one level only, also exactly on a floor', () => {
    const r = run([collar('A', 95, 0)], [row('A', 0, 10, 3)], FIVE);
    expect(r[0][0].weight).toBeCloseTo(10); expect(r[1][0].weight).toBe(0); expect(r[1][0].mean).toBeNull();
  });
  it('leaves out missing values and reads below detection as half the limit', () => {
    const [top] = run([collar('A', 100)], [row('A', 0, 2, null), row('A', 2, 4, '<0.02'), row('A', 4, 5, 1)], FIVE);
    expect(top[0].weight).toBeCloseTo(3); expect(top[0].mean).toBeCloseTo((2 * 0.01 + 1) / 3);
  });
  it('ignores samples of unknown holes and broken intervals', () => {
    const r = run([collar('A', 100)], [row('B', 0, 5, 9), row('A', 5, 5, 9), row('A', 4, 1, 9)], FIVE);
    expect(r.flat().every((a) => a.weight === 0)).toBe(true);
  });
  it('adds up to every metre sampled, on any bench layout', () => {
    const rows = Array.from({ length: 30 }, (_, i) => row('A', i, i + 1, i % 7)), col = [collar('A', 101.3, -61)];
    const levels = benchesFor({ height: 7.5, flitches: 3, base: 1.1 }, 60, 110).flatMap((b) => b.flitches);
    const parts = run(col, rows, levels).map((l) => l[0]), [all] = run(col, rows, [{ lo: -Infinity, hi: Infinity }]);
    expect(parts.reduce((s, a) => s + a.weight, 0)).toBeCloseTo(30);
    expect(all[0].weight).toBeCloseTo(30);
    expect(parts.reduce((s, a) => s + a.weight * (a.mean ?? 0), 0) / 30).toBeCloseTo(all[0].mean!);
  });
});

describe('averages of blocks by level', () => {
  const g = { ox: 5, oy: 5, oz: 5, dx: 10, dy: 10, dz: 10, nx: 2, ny: 1, nz: 2 }; // two blocks on each of 0-10 and 10-20
  const cu = { values: Float32Array.from([1, 3, 2, NaN]), codes: null }, rock = { values: Float32Array.from([0, 1, 1, -1]), codes: ['OX', 'SU'] };
  it('weights by volume, and by tonnes with a density', () => {
    const levels = [{ lo: 10, hi: 20 }, { lo: 5, hi: 10 }];
    const v = averageBlocks(g, [cu, rock], null, levels), t = averageBlocks(g, [cu, rock], Float32Array.from([3, 1, 2, 2]), levels);
    expect(v[0][0]).toEqual({ weight: 1000, mean: 2, shares: [] });
    expect(v[1][0].weight).toBe(1000); expect(v[1][0].mean).toBe(2);
    expect(v[1][1].shares).toEqual([['OX', 0.5], ['SU', 0.5]]);
    expect(t[1][0].mean).toBe(1.5); expect(t[1][1].shares).toEqual([['OX', 0.75], ['SU', 0.25]]);
  });
  it('leaves out blocks without a density when counting tonnes', () => {
    const [a] = averageBlocks(g, [cu], Float32Array.from([2, NaN, 2, 2]), [{ lo: -Infinity, hi: 10 }]);
    expect(a[0].mean).toBe(1);
  });
});
