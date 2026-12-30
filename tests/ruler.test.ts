import { describe, expect, it } from 'vitest';
import { corner, leg, rulerText, total } from '../src/core/ruler';

describe('measuring', () => {
  it('gives length, slope and direction of a known line', () => {
    const l = leg([100, 200, 50], [130, 240, 100]); // 30 east, 40 north, 50 up
    expect(l.flat).toBe(50); expect(l.length).toBeCloseTo(70.7107, 4); expect(l.slope).toBeCloseTo(45); expect(l.percent).toBeCloseTo(100); expect(l.azimuth).toBeCloseTo(36.8699, 4);
    expect(leg([0, 0, 10], [-10, 0, 0])).toMatchObject({ rise: -10, azimuth: 270 });
    expect(leg([0, 0, 10], [-10, 0, 0]).slope).toBeCloseTo(-45);
  });
  it('says straight down for an upright line instead of dividing by zero', () => {
    expect(leg([5, 5, 100], [5, 5, 40])).toEqual({ length: 60, flat: 0, rise: -60, slope: -90, percent: null, azimuth: null });
    expect(rulerText([[5, 5, 100], [5, 5, 40]])).toBe('60.00 m   0.00 m across   down 60.00 m   straight down');
  });
  it('gives the angle at a corner and the whole length', () => {
    expect(corner([10, 0, 0], [0, 0, 0], [0, 0, 7])).toBeCloseTo(90);
    expect(corner([1, 0, 0], [0, 0, 0], [-1, 0, 0])).toBeCloseTo(180);
    expect(total([[0, 0, 0], [3, 4, 0], [3, 4, 12]])).toBe(17);
    expect(rulerText([[0, 0, 0], [3, 4, 0], [3, 4, 12]])).toContain('Total 17.00 m'); expect(rulerText([[0, 0, 0], [3, 4, 0], [3, 4, 12]])).toContain('angle 90.0°');
  });
});
