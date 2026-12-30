import { describe, expect, it, vi } from 'vitest';
import { gap, gapOver, metalOf, monthAfter, monthName, monthsCsv, sumMonths, type Month } from '../src/core/months';
import type { Project } from '../src/core/types';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { sanitiseProject } = await import('../src/store/sanitise');
const { History, restore, snap } = await import('../src/core/history');

const none = { t: null, g: null };
const list: Month[] = [
  { id: 'a', month: '2026-11', reserve: { t: 1000, g: 1 }, control: { t: 1100, g: 0.9 }, mill: { t: 1050, g: 0.88 } },
  { id: 'b', month: '2026-12', reserve: { t: 3000, g: 2 }, control: { t: 2700, g: 2 }, mill: none },
];

describe('months', () => {
  it('compare tonnes, grade and metal', () => {
    const d = gap(list[0].control, list[0].reserve);
    expect(d.t).toBeCloseTo(0.1); expect(d.g).toBeCloseTo(-0.1); expect(d.metal).toBeCloseTo(-0.01);
    expect(gap(none, list[0].reserve)).toEqual({ t: null, g: null, metal: null });
    expect(gap(list[0].mill, { t: 0, g: 0 }).metal).toBeNull();
  });
  it('are added up by tonnes, and an open month is not a loss', () => {
    expect(sumMonths(list.map((m) => m.reserve))).toEqual({ t: 4000, g: 1.75 });
    const d = gapOver(list, 'mill', 'control');
    expect(d.months).toBe(1); expect(d.gap.t).toBeCloseTo(1050 / 1100 - 1);
    expect(gapOver(list, 'control', 'reserve').gap.metal).toBeCloseTo((990 + 5400) / 7000 - 1);
  });
  it('know their names, the next one, and what metal weighs', () => {
    expect(monthName('2026-12')).toBe('Dec 2026'); expect(monthAfter('2026-12')).toBe('2027-01'); expect(monthAfter('2026-08')).toBe('2026-09');
    expect(metalOf('%')).toEqual({ per: 0.01, unit: 't' }); expect(metalOf('g/t')!.unit).toBe('kg'); expect(metalOf('kg/m3')).toBeNull();
  });
  it('are saved as a table', () => {
    const rows = monthsCsv({ unit: '%', list }).trim().split(/\r?\n/);
    expect(rows).toHaveLength(3); expect(new Set(rows.map((r) => r.split(',').length)).size).toBe(1); expect(rows[1]).toContain('2026-11,1000,1,10,1100,0.9,9.9');
  });
  it('stay with the project, are repaired, and can be undone', () => {
    const p = sanitiseProject({ id: 'p', name: 'P', crs: null, collars: [{ holeId: 'A', x: 1, y: 2, z: 3, depth: 10, azimuth: 0, dip: -90, extra: {} }], surveys: [], tables: [], style: {} }) as Project, h = new History(snap(p, [], null));
    p.months = { unit: '%', list };
    expect(sanitiseProject(JSON.parse(JSON.stringify(p))).months).toEqual(p.months);
    expect(sanitiseProject({ ...JSON.parse(JSON.stringify(p)), months: { list: [{ id: 'x', month: 5, mill: { t: 'no', g: 1 } }, 3] } }).months!.list).toEqual([{ id: 'x', month: '5', reserve: none, control: none, mill: { t: null, g: 1 } }]);
    h.record(snap(p, [], null), null, () => 'x', 0);
    const s = h.back()!; restore({ p, models: [], section: null }, s.parts, s.before);
    expect(p.months).toBeUndefined();
  });
});
