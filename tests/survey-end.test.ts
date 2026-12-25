import { describe, expect, it } from 'vitest';
import { dashes, desurveyHole, guessedFrom, surveyWarning } from '../src/core/desurvey';
import type { Collar } from '../src/core/types';

const collar: Collar = { holeId: 'H1', x: 0, y: 0, z: 0, depth: 300, azimuth: 90, dip: -60, extra: {} };
const at = (...d: number[]) => d.map((depth) => ({ holeId: 'H1', depth, azimuth: 90, dip: -60 }));

describe('below the last survey', () => {
  it('starts at the deepest reading, in any order', () => {
    const p = desurveyHole(collar, at(200, 0, 100));
    expect(p.surveyedTo).toBe(200);
    expect(guessedFrom(p)).toBe(200);
  });
  it('is nothing when the survey reaches the end of the hole or goes past it', () => {
    expect(guessedFrom(desurveyHole(collar, at(0, 300)))).toBe(Infinity);
    expect(guessedFrom(desurveyHole(collar, at(0, 320)))).toBe(Infinity);
  });
  it('is the whole hole when there is no survey, or only one at the collar', () => {
    const none = desurveyHole(collar, []);
    expect(none.surveyedTo).toBeNull();
    expect(guessedFrom(none)).toBe(0);
    expect(guessedFrom(desurveyHole(collar, at(0)))).toBe(0);
  });
  it('ignores readings that cannot be used', () => {
    expect(desurveyHole(collar, [...at(100), { holeId: 'H1', depth: 250, azimuth: NaN, dip: -60 }]).surveyedTo).toBe(100);
  });
  it('warns only about intervals that reach below it', () => {
    const p = desurveyHole(collar, at(0, 200));
    expect(surveyWarning(p, 200)).toBeNull();
    expect(surveyWarning(p, 202)).toContain('200 m');
    expect(surveyWarning(desurveyHole(collar, []), 2)).toContain('no survey');
    expect(surveyWarning(undefined, 2)).toBeNull();
  });
});

describe('dashes', () => {
  it('leaves a surveyed interval whole', () => {
    expect(dashes(10, 12, 200, 20)).toEqual([{ from: 10, to: 12, thin: false }]);
    expect(dashes(10, 12, Infinity, 20)).toEqual([{ from: 10, to: 12, thin: false }]);
  });
  it('covers every metre with no gap or overlap', () => {
    const d = dashes(190, 253, 200, 20);
    expect(d[0]).toEqual({ from: 190, to: 200, thin: false });
    expect(d[d.length - 1].to).toBe(253);
    for (let i = 1; i < d.length; i++) { expect(d[i].from).toBe(d[i - 1].to); expect(d[i].to).toBeGreaterThan(d[i].from); }
    expect(d.slice(1).map((q) => q.thin)).toEqual([true, false, true, false, true, false]);
  });
  it('keeps the same pattern however the hole is sampled', () => {
    const thin = (l: { from: number; to: number; thin: boolean }[]) => l.filter((q) => q.thin).reduce((s, q) => s + q.to - q.from, 0);
    const small = Array.from({ length: 80 }, (_, i) => dashes(200 + i, 201 + i, 200, 14.3)).flat();
    expect(thin(small)).toBeCloseTo(thin(dashes(200, 280, 200, 14.3)), 6);
  });
});
