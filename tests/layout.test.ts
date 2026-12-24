import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayoutMap, Project } from '../src/core/types';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { makeLayout, makeItem } = await import('../src/layout/make');
const { fillFields, legendRows, paperOf, tableOf, viewOf } = await import('../src/layout/draw');
const { buildDemo } = await import('../src/demo/load');

let p: Project;
beforeEach(async () => { p ??= await buildDemo(); p.layouts = []; p.areas = [{ id: 'A', name: 'Area 1', outline: [[431900, 2620900], [432000, 2620900], [432000, 2621000], [431900, 2621000]] }]; state.setProject(p); state.setSlice(390, 400); });

describe('layout pages', () => {
  it('starts with a full page, and every item stays on the paper', () => {
    for (const s of ['compare', 'one'] as const) {
      const l = makeLayout(s), [W, H] = paperOf(l);
      expect(l.items.map((i) => i.type)).toEqual(expect.arrayContaining(['map', 'legend', 'scale', 'north', 'table', 'text']));
      for (const i of l.items) { expect(i.x).toBeGreaterThanOrEqual(0); expect(i.y).toBeGreaterThanOrEqual(0); expect(i.x + i.w).toBeLessThanOrEqual(W + 0.01); expect(i.y + i.h).toBeLessThanOrEqual(H + 0.01); }
    }
    expect(makeLayout('blank').items).toEqual([]);
  });

  it('fits the chosen area at a standard scale, and keeps a scale the user typed', () => {
    const l = makeLayout('one'), m = l.items.find((i) => i.type === 'map') as LayoutMap;
    l.area = 'A';
    const v = viewOf(l, m);
    expect(v.cx).toBeCloseTo(431950); expect(v.cy).toBeCloseTo(2620950);
    expect((m.h * v.scale) / 1000).toBeGreaterThan(100);
    expect(v.scale).toBe(750);
    Object.assign(m, { fit: false, cx: 1, cy: 2, scale: 1234 });
    expect(viewOf(l, m)).toEqual({ cx: 1, cy: 2, scale: 1234 });
  });

  it('fills words in brackets, drops lines with nothing to say, and can hold its own level', () => {
    const l = makeLayout('blank');
    expect(fillFields(l, '{company}\nLevel {level}\nPrepared by {by}\n{other}')).toBe('Level 390 to 400 m\n{other}');
    l.level = { lo: 350, hi: 360 };
    expect(fillFields(l, '{level}')).toBe('350 to 360 m');
  });

  it('uses the user\'s names on a legend only', () => {
    const l = makeLayout('one'), g = makeItem(l, 'legend');
    if (g.type !== 'legend') throw new Error();
    g.names = { 3: 'Direct ship ore' };
    expect(legendRows(l, g).map((r) => r.name)).toEqual(['Direct ship ore', 'Medium grade', 'Low grade', 'Waste']);
    expect(state.materials('assays::Cu_pct').names[3]).toBe('High grade');
  });

  it('counts the model on the map, even when it is not one of the two compared', () => {
    const other = { ...state.models.find((m) => m.id === 'demo-reserve')!, id: 'other', name: 'Third model', role: undefined, visible: true };
    state.models.push(other);
    state.activeModelId = other.id;
    const l = makeLayout('one'), map = l.items.find((i) => i.type === 'map') as LayoutMap, table = l.items.find((i) => i.type === 'table')!;
    if (table.type !== 'table') throw new Error();
    expect(map.model).toBe('other');
    const t = tableOf(l, table);
    expect(typeof t === 'string' ? t : t.head[0]).toBe('Third model');
    state.models = state.models.filter((m) => m !== other);
    expect(tableOf(l, table)).toBe('The model of this table was removed');
  });

  it('gives the exact volume of the area for one model', () => {
    const l = makeLayout('one'), t = makeItem(l, 'table');
    l.area = 'A';
    if (t.type !== 'table') throw new Error();
    t.models = 'a';
    const g = tableOf(l, t);
    if (typeof g === 'string') throw new Error(g);
    const sum = g.rows.slice(0, 4).reduce((s, r) => s + Number(r.c[1].replace(/,/g, '')), 0);
    expect(Math.abs(sum - 100 * 100 * 10)).toBeLessThanOrEqual(2);
    expect(g.head[0]).toBe('Reserve model');
  });
});
