import { describe, expect, it } from 'vitest';
import { alongSection, freeName, MOST_SECTIONS, neighbour, onSection, placeName, seriesOf, shifted } from '../src/core/sections';
import type { SavedSection } from '../src/core/types';

const line = { cx: 1000, cy: 2000, azimuth: 90, halfLength: 100, halfWidth: 25 };
describe('sections', () => {
  it('measures along, up and across the line', () => {
    expect(onSection(line)(1030, 1990, 7).map((v) => +v.toFixed(6))).toEqual([30, 7, 10]); // south of a line to the east is on its right
    const s = { ...line, azimuth: 37 }, [x, y] = alongSection(s, 42), [u, , d] = onSection(s)(x, y, 0);
    expect(u).toBeCloseTo(42, 9); expect(d).toBeCloseTo(0, 9);
    const t = shifted(s, 15); expect(onSection(s)(t.cx, t.cy, 0)[2]).toBeCloseTo(15, 9);
  });
  it('names square sections by their coordinate', () => { expect(placeName(line)).toBe('2000 N'); expect(placeName({ ...line, azimuth: 180 })).toBe('1000 E'); expect(placeName({ ...line, azimuth: 45 })).toBeNull(); expect(freeName('2000 N', ['2000 n', '2000 N (2)'])).toBe('2000 N (3)'); });
  it('a series reaches every point, and no further than it must', () => {
    const pts: [number, number][] = [[900, 1900], [1200, 2120]], l = seriesOf(line, pts, { spacing: 50, width: 50, sides: null, whole: true });
    expect(l.map((s) => Math.round(s.cy)).sort((a, b) => a - b)).toEqual([1900, 1950, 2000, 2050, 2100]);
    for (const [x, y] of pts) expect(l.some((s) => { const [u, , d] = onSection(s)(x, y, 0); return Math.abs(u) <= s.halfLength && Math.abs(d) <= s.halfWidth + 1e-9; })).toBe(true);
    expect(seriesOf(line, pts, { spacing: 50, width: 20, sides: [1, 2], whole: false }).map((s) => [Math.round(s.cy), s.halfLength, s.halfWidth])).toEqual([[2050, 100, 10], [2000, 100, 10], [1950, 100, 10], [1900, 100, 10]]);
    expect(seriesOf(line, [[1000, 1e6], [1000, 0]], { spacing: 1, width: 1, sides: null, whole: false })).toHaveLength(MOST_SECTIONS);
  });
  it('goes to the next one of the same series only', () => {
    const all: SavedSection[] = seriesOf(line, [], { spacing: 50, width: 50, sides: [1, 1], whole: false }).map((s, i) => ({ ...s, id: `s${i}`, name: `${i}`, series: 'q' }));
    all.push({ ...line, cy: 1990, id: 'x', name: 'x' });
    expect(neighbour(all, 's1', 1)?.id).toBe('s2'); expect(neighbour(all, 's1', -1)?.id).toBe('s0'); expect(neighbour(all, 's2', 1)).toBeNull(); expect(neighbour(all, 'x', 1)).toBeNull();
  });
});
