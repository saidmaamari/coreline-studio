import { describe, expect, it } from 'vitest';
import { correlation, cumulative, declusterSizes, declusterWeights, normalScore, pairs, quantileOf, weightedMean } from '../src/core/analysis';
import { above, angleBetween, netDensity, planeAt, poleXY } from '../src/core/structures';
import { fitPlane, trueWidth } from '../src/core/trueWidth';
import { desurveyHole } from '../src/core/desurvey';
import type { IntervalTable } from '../src/core/types';

const hole = (azimuth: number, dip: number) => desurveyHole({ holeId: 'A', x: 0, y: 0, z: 0, depth: 100, azimuth, dip, extra: {} }, []);

describe('true width', () => {
  it('is the length across the body', () => {
    // A body dipping 60 to the east, cut by a hole dipping 60 to the west: 60 degrees between the hole and the plane.
    expect(trueWidth(hole(270, -60), 20, 30, { dip: 60, dipDir: 90 })).toBeCloseTo(10 * Math.sin((60 * Math.PI) / 180), 6);
    expect(trueWidth(hole(270, -30), 20, 30, { dip: 60, dipDir: 90 })).toBeCloseTo(10, 6); // square to it
    expect(trueWidth(hole(90, -60), 20, 30, { dip: 60, dipDir: 90 })).toBeCloseTo(0, 6); // down the dip
    expect(trueWidth(hole(0, -90), 20, 30, { dip: 0, dipDir: 0 })).toBeCloseTo(10, 6);
  });
  it('finds the plane through the intercepts, and says when there is none', () => {
    const on = (x: number, y: number) => ({ x: 4.5e5 + x, y: 2.6e6 + y, z: 500 - Math.tan((35 * Math.PI) / 180) * (x * Math.sin(2.1) + y * Math.cos(2.1)) });
    const f = fitPlane([on(0, 0), on(100, 0), on(0, 100), on(120, 90), on(50, 40)])!;
    expect(f.dip).toBeCloseTo(35, 4); expect(f.dipDir).toBeCloseTo((2.1 * 180) / Math.PI, 3); expect(f.off).toBeLessThan(1e-3);
    expect(fitPlane([on(0, 0), on(1, 0)])).toBeNull();
    expect(fitPlane([0, 1, 2, 3].map((i) => ({ x: i * 10, y: i * 5, z: i })))).toBeNull();
  });
});

describe('stereonet', () => {
  it('goes from the net to the plane and back', () => {
    for (const [dip, dipDir] of [[10, 20], [60, 135], [89, 300]]) { const [x, y] = poleXY(dip, dipDir), q = planeAt(x, y); expect(q.dip).toBeCloseTo(dip, 6); expect(q.dipDir).toBeCloseTo(dipDir, 6); }
    expect(angleBetween({ dip: 90, dipDir: 0 }, { dip: 90, dipDir: 180 })).toBeCloseTo(0, 4);
    expect(angleBetween({ dip: 10, dipDir: 90 }, { dip: 30, dipDir: 270 })).toBeCloseTo(40, 6);
  });
  it('an even spread is 1 everywhere, a set is far above it at its middle', () => {
    const even = Array.from({ length: 4000 }, (_, i) => ({ dip: (Math.acos((i + 0.5) / 4000) * 180) / Math.PI, dipDir: (i * 137.50776) % 360 }));
    const v = netDensity(even, 21);
    for (const [i, j] of [[10, 10], [14, 10], [10, 5], [4, 12]]) expect(v[j * 21 + i]).toBeCloseTo(1, 1);
    const set = netDensity(Array.from({ length: 50 }, () => ({ dip: 45, dipDir: 180 })), 41), [x, y] = poleXY(45, 180), k = set.indexOf(Math.max(...set));
    expect((2 * (k % 41)) / 40 - 1).toBeCloseTo(x, 1); expect((2 * Math.floor(k / 41)) / 40 - 1).toBeCloseTo(y, 1);
    expect(set[k]).toBeGreaterThan(8);
  });
  it('draws the part above a value', () => {
    const area = (s: [number, number][]) => Math.abs(s.reduce((t, a, i) => { const b = s[(i + 1) % s.length]; return t + a[0] * b[1] - a[1] * b[0]; }, 0)) / 2;
    expect(above(Float64Array.of(0, 1, 0, 1), 2, 0.25).reduce((t, s) => t + area(s), 0)).toBeCloseTo(0.75, 9);
    expect(above(Float64Array.of(0, 0, 0, 0), 2, 0.25)).toEqual([]);
  });
});

describe('statistics', () => {
  it('normal scores and quantiles', () => {
    expect(normalScore(0.5)).toBeCloseTo(0, 9); expect(normalScore(0.975)).toBeCloseTo(1.959964, 5); expect(normalScore(0.001)).toBeCloseTo(-3.090232, 5);
    const c = cumulative([3, 1, 2]);
    expect(c.map((q) => [q.i, q.v])).toEqual([[1, 1], [2, 2], [0, 3]]);
    expect(quantileOf(c, 0.5)).toBe(2);
    expect(quantileOf(cumulative([1, 10], [3, 1]), 0.375)).toBeCloseTo(1, 9);
  });
  it('clustered holes in rich ground no longer lift the mean', () => {
    // A regular grid of 1s with one corner of 5s, drilled ten times as densely.
    const pts: { x: number; y: number; z: number; len: number; v: number }[] = [];
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) {
      const rich = i < 3 && j < 3;
      for (let k = 0; k < (rich ? 10 : 1); k++) pts.push({ x: i * 50 + 25 + (k % 4) * 8, y: j * 50 + 25 + Math.floor(k / 4) * 8, z: 0, len: 1, v: rich ? 5 : 1 });
    }
    const truth = (9 * 5 + 91) / 100, d = declusterSizes(pts)!;
    expect(d.plain).toBeGreaterThan(2.9);
    expect(Math.abs(weightedMean(pts.map((p) => p.v), declusterWeights(pts, 50)) - truth)).toBeLessThan(0.15);
    expect(d.sizes.find((s) => s.size === d.best)!.mean).toBeLessThan(d.plain * 0.6);
    expect(declusterWeights(pts, 50).reduce((a, b) => a + b, 0)).toBeCloseTo(pts.length, 6);
  });
  it('pairs of two tables meet at the middle of the interval', () => {
    const t = (id: string, rows: [number, number, number | null][], c: string): IntervalTable => ({ id, name: id, role: 'assay', columns: [{ name: c, kind: 'numeric' }], rows: rows.map(([from, to, v]) => ({ holeId: 'A', from, to, values: { [c]: v } })) }) as unknown as IntervalTable;
    const a = t('a', [[0, 1, 1], [1, 2, 2], [2, 3, null], [3, 4, 4]], 'Cu'), b = t('b', [[0, 2, 10], [2, 10, 30]], 'Au');
    expect(pairs(a, 'Cu', b, 'Au').map((p) => [p.a, p.b])).toEqual([[1, 10], [2, 10], [4, 30]]);
    expect(correlation([1, 2, 3], [2, 4, 6])).toBeCloseTo(1, 9);
  });
});
