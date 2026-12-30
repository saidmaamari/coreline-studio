import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { crossing, onSection, through } from '../src/core/sections';
import { readView, type SavedView } from '../src/core/savedView';
import { History, restore, snap } from '../src/core/history';
import type { Project } from '../src/core/types';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');
const { sanitiseProject } = await import('../src/store/sanitise');

const view = (): SavedView => ({
  id: 'v', name: 'Ore from the east', view: '3d', from: { '3d': { eye: [1, 2, 300], at: [0, 0, 100] }, map: [0, 0, 100, 50] }, stretch: 2, level: { lo: 480, hi: 485 }, cut: { above: 5, below: 0 },
  section: { cx: 1, cy: 2, azimuth: 90, halfLength: 50, halfWidth: 10, id: 's' }, colour: 't::Cu', strip: null, holes: 'off', hidden: ['t::Cu|0'], models: [{ id: 'm', field: 't::Cu', opacity: 0.5, blocks: true, filters: [{ field: 't::Cu', min: 1 }] }], lead: 'm',
  sets: ['rc'], layers: [{ id: 'l', off: [1] }], areas: [], planned: true, names: false, ground: true, box: false, structures: ['Vein'], sectionLines: true, values: { on: true, fields: ['t::Cu'], depths: false },
});

describe('saved views', () => {
  it('come back from a file as they were', () => {
    const p = { ...emptyProject('P'), views: [view()] };
    expect(sanitiseProject(structuredClone(p)).views).toEqual([view()]);
    expect('views' in sanitiseProject(structuredClone(emptyProject('P')))).toBe(false); // older projects have none
  });
  it('lose only what does not fit', () => {
    expect(readView({ name: 'x' }, () => undefined)).toBeNull();
    expect(readView({ id: 'a', view: 'data' }, () => undefined)).toBeNull();
    const v = readView({ id: 'a', view: '3d', stretch: 1e9, from: { '3d': { eye: [0, 0, 0], at: [0, 0, 0] }, map: [5, 0, 1, NaN] }, level: { lo: 3, hi: 1 }, models: [{ id: 'm', opacity: 9 }, 7], sets: ['a', 4], layers: [{ id: 'l', off: [1, -2, 'x'] }] }, () => undefined)!;
    expect(v).toMatchObject({ name: 'View', from: {}, stretch: 20, level: null, section: null, models: [{ id: 'm', field: '', opacity: 1, blocks: false }], sets: ['a'], layers: [{ id: 'l', off: [1] }] });
  });
  it('come back whole when one is deleted and that is undone', () => {
    const h = { p: { ...emptyProject('P'), views: [view()] } as Project, models: [], section: null }, hist = new History(snap(h.p, h.models, h.section));
    h.p.views = [];
    expect(hist.record(snap(h.p, h.models, h.section), 'x', () => '', 1)?.parts).toEqual(['views']);
    const s = hist.back()!; restore(h, s.parts, s.before);
    expect(h.p.views).toEqual([view()]);
  });
});

describe('an empty project', () => {
  it('is kept as soon as anything at all is in it', () => {
    const add: Partial<Project>[] = [{ views: [view()] }, { months: { unit: '%', list: [{ id: 'a' }] } as unknown as Project['months'] }, { pit: {} as Project['pit'] }, { schedule: {} as Project['schedule'] }];
    for (const a of add) { state.startEmpty(); expect(state.untouched).toBe(true); Object.assign(state.project!, a); expect(state.untouched, Object.keys(a)[0]).toBe(false); }
  });
});

describe('a section through a place', () => {
  const s = { cx: 1000, cy: 2000, azimuth: 60, halfLength: 100, halfWidth: 20, id: 'saved' };
  it('lies beside the old one and reaches the place', () => {
    const t = through(s, 1300, 1900), [u, , w] = onSection(t)(1300, 1900, 0);
    expect(w).toBeCloseTo(0, 9); expect(t.halfLength).toBeGreaterThan(Math.abs(u)); expect(t).toMatchObject({ azimuth: 60, halfWidth: 20, id: undefined });
  });
  it('or crosses it there', () => { expect(crossing(s, 5, 6)).toEqual({ ...s, id: undefined, cx: 5, cy: 6, azimuth: 150 }); expect(crossing({ ...s, azimuth: 300 }, 0, 0).azimuth).toBe(30); });
});

describe('the tabs', () => {
  const main = readFileSync('src/main.ts', 'utf8'), ribbon = main.slice(main.indexOf('new Ribbon(['), main.indexOf("ribbon.tabs.classList.add('project-only')"));
  const tabs = ribbon.split(/\n {2}\{ id: '/).slice(1).map((t) => ({ id: t.slice(0, t.indexOf("'")), tools: [...t.slice(5).matchAll(/\{ id: '([\w-]+)'|dataTool\('(\w+)'|look\('(\w+)'/g)].map((m) => m[1] ?? (m[2] ? `data-${m[2]}` : `cam-${m[3]}`)) }));
  it('hold every tool once', () => {
    const all = tabs.flatMap((t) => t.tools);
    expect(all.length).toBeGreaterThan(60); expect(all.filter((q, i) => all.indexOf(q) !== i)).toEqual([]);
    for (const page of ['data', 'intercepts', 'analysis', 'structures', 'models', 'check', 'methods', 'months', 'qaqc']) expect(all).toContain(`data-${page}`);
  });
  it('are where the lessons say', () => {
    const steps = [...readFileSync('src/ui/lessons.ts', 'utf8').matchAll(/tab: '(\w+)', at: tool\('([\w-]+)'\)/g)];
    expect(steps.length).toBeGreaterThan(8);
    for (const [, tab, tool] of steps) expect(tabs.find((t) => t.id === tab)?.tools, tool).toContain(tool);
  });
});
