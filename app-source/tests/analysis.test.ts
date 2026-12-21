import { describe, expect, it } from 'vitest';
import { groupStats, histogram, joinSamples, logCorrelation } from '../src/core/analysis';
import type { IntervalTable } from '../src/core/types';

const assays: IntervalTable = { id: 'a', name: 'Assays', role: 'assay', columns: [{ name: 'Cu', kind: 'numeric' }, { name: 'Au', kind: 'numeric' }],
  rows: [[0, 2, 0.1], [2, 4, 0.2], [4, 6, 1.5], [6, 8, 2.5], [8, 10, 0.05]].map(([f, t, v]) => ({ holeId: 'H1', from: f, to: t, values: { Cu: v, Au: v * 0.5 } })) };
const lith: IntervalTable = { id: 'l', name: 'Lith', role: 'lithology', columns: [{ name: 'Rock', kind: 'categorical' }],
  rows: [{ holeId: 'H1', from: 0, to: 4, values: { Rock: 'AND' } }, { holeId: 'H1', from: 4, to: 8, values: { Rock: 'DIO' } }] };

describe('analysis', () => {
  it('joins grade to logging across tables', () => {
    const j = joinSamples(assays, 'Cu', lith, 'Rock');
    expect(j.map((s) => s.group)).toEqual(['AND', 'AND', 'DIO', 'DIO', null]);
  });
  it('group stats rank units by mean grade', () => {
    const g = groupStats(joinSamples(assays, 'Cu', lith, 'Rock'), 1);
    expect(g[0].group).toBe('DIO');
    expect(g[0].mean).toBeCloseTo(2);
    expect(g[0].aboveCut).toBe(1);
    expect(g.reduce((s, x) => s + x.metalShare, 0)).toBeCloseTo(1);
  });
  it('correlation and histogram', () => {
    const big: IntervalTable = { ...assays, rows: Array.from({ length: 50 }, (_, i) => ({ holeId: 'H', from: i, to: i + 1, values: { Cu: 0.1 + i * 0.05, Au: (0.1 + i * 0.05) * 2 } })) };
    expect(logCorrelation(big, 'Cu', 'Au').r).toBeCloseTo(1, 5);
    const hst = histogram([1, 2, 3, 4], 2, false);
    expect(hst.counts).toEqual([2, 2]);
  });
});
