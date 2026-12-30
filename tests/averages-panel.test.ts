import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { tallyLevels } = await import('../src/core/blockReport');
const { positionAt } = await import('../src/core/desurvey');
const { toNumber } = await import('../src/core/intervals');
const { onScreen, reportFor, shownColumns, sources } = await import('../src/ui/averages');
const { sanitiseProject } = await import('../src/store/sanitise');
const { buildDemo } = await import('../src/demo/load');

let p: Project;
beforeAll(async () => { p = await buildDemo(); state.setProject(p); });
const pick = (name: string) => sources().find((s) => s.name === name)!;

describe('bench averages of a project', () => {
  it('starts with 5 m flitches and every main grade and material', () => {
    const r = reportFor(pick('All drill holes'), false, false);
    expect(r.levels.every((l) => l.hi - l.lo === 5)).toBe(true);
    const shown = shownColumns(r).map((i) => r.columns[i].ref);
    expect(shown).toContain('assays::Cu_pct'); expect(shown).toContain('lithology::Lith');
  });
  it('matches samples counted every 5 cm down the holes', () => {
    const r = reportFor(pick('All drill holes'), false, false), n = r.levels.findIndex((l) => l.lo === 370), k = r.columns.findIndex((c) => c.ref === 'assays::Cu_pct');
    let w = 0, sum = 0;
    for (const s of p.tables.find((t) => t.id === 'assays')!.rows) {
      const v = toNumber(s.values.Cu_pct), path = state.paths.get(s.holeId);
      if (v === null || !path) continue;
      const steps = Math.round((s.to - s.from) / 0.05);
      for (let i = 0; i < steps; i++) { const z = positionAt(path, s.from + ((i + 0.5) * (s.to - s.from)) / steps).z; if (z >= 370 && z < 375) { w += (s.to - s.from) / steps; sum += (v * (s.to - s.from)) / steps; } }
    }
    expect(Math.abs(r.rows[n][k].weight / w - 1)).toBeLessThan(0.002);
    expect(Math.abs(r.rows[n][k].mean! / (sum / w) - 1)).toBeLessThan(0.002);
  });
  it('agrees with Volumes for a block model, by tonnes and by volume', () => {
    const s = pick('Reserve model'), m = s.model!, a = m.attrs.find((q) => q.meta.field === 'assays::Cu_pct')!, k = m.attrs.indexOf(a);
    const t = reportFor(s, true, false), v = reportFor(s, true, true), old = tallyLevels(a.result.grid, [{ values: a.result.values, breaks: [] }], m.density, null, t.levels)[0];
    expect(t.unit).toBe('t'); expect(v.unit).toBe('m³');
    old.forEach(([c], i) => { expect(t.rows[i][k].weight).toBeCloseTo(c.mass, 0); if (c.mass) expect(t.rows[i][k].mean).toBeCloseTo(c.massMetal / c.mass, 8); if (c.volume) expect(v.rows[i][k].mean).toBeCloseTo(c.metal / c.volume, 8); });
  });
  it('follows what is on screen', () => {
    state.hiddenSets.clear(); expect(onScreen(sources())!.name).toBe('All drill holes');
    state.hiddenSets.add('gc'); const one = onScreen(sources())!; expect(one.sets).toEqual(['exp']);
    const part = reportFor(one, false, false), all = reportFor(pick('All drill holes'), false, false); expect(part.all[0].weight).toBeLessThan(all.all[0].weight);
    state.showModel('demo-reserve'); expect(onScreen(sources())!.name).toBe('Reserve model'); state.showModel(null);
  });
  it('works again after the data or the bench height changed', () => {
    const before = reportFor(pick('All drill holes'), false, false);
    state.setBenching({ height: 5, flitches: 2, base: 0 });
    expect(reportFor(pick('All drill holes'), false, false).levels[0]).toMatchObject({ hi: expect.any(Number) });
    expect(reportFor(pick('All drill holes'), false, false).levels.length).toBeGreaterThan(before.levels.length);
    p.tables[0].rows.forEach((r) => { r.values.Cu_pct = 2; }); state.dataChanged();
    expect(reportFor(pick('All drill holes'), false, false).all[0].mean).toBeCloseTo(2);
  });
  it('remembers the choices but never opens by itself, and repairs damaged ones', () => {
    state.averages = { bench: true, columns: { 'assays::Cu_pct': false } }; state.tool = 'averages'; state.snapshotInto(p);
    expect(p.ui!.tool).toBeNull(); state.setProject({ ...p });
    expect(state.tool).toBeNull(); expect(state.averages).toMatchObject({ bench: true, open: false, columns: { 'assays::Cu_pct': false } });
    const bad = { ...p, models: [], ui: { averages: { from: 4, bench: 'x', columns: { a: 1, b: true } } } };
    expect(sanitiseProject(bad).ui!.averages).toEqual({ columns: { b: true } });
  });
});
