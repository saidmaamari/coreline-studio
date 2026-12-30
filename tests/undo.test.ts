import { describe, expect, it } from 'vitest';
import { changed, detach, History, restore, snap, weight, type Host } from '../src/core/history';
import type { LinesLayer, PlannedHole, Project } from '../src/core/types';

const hole = (id: string, x = 0): PlannedHole => ({ id, name: id, x, y: 0, z: 0, depth: 10, azimuth: 0, dip: -90, type: 'RC', color: '#ffffff' });
const project = (): Project => ({ id: 'p', name: 'P', crs: null, created: 0, updated: 0, collars: [{ holeId: 'A', x: 1, y: 2, z: 3, depth: 10, azimuth: null, dip: null, extra: {} }], surveys: [], tables: [{ id: 't', name: 'Assays', role: 'assay', columns: [{ name: 'Cu', kind: 'numeric' }], rows: [{ holeId: 'A', from: 0, to: 1, values: { Cu: 1 } }] }], style: { categoryColors: {}, numericRanges: { 't::Cu': { min: 0, max: 1, log: false, ramp: 'geo' } } } });
const host = (p: Project): Host => ({ p, models: [], section: null });
function run() {
  const h = host(project()), hist = new History(snap(h.p, h.models, h.section));
  let t = 0;
  const step = (label: string | null = null, dt = 5000) => hist.record(snap(h.p, h.models, h.section), label, (p) => p.join(), (t += dt));
  const back = () => { const s = hist.back()!; Object.assign(h, restore(h, s.parts, s.before)); hist.last = snap(h.p, h.models, h.section); };
  const forth = () => { const s = hist.forth()!; Object.assign(h, restore(h, s.parts, s.after)); hist.last = snap(h.p, h.models, h.section); };
  return { h, hist, step, back, forth };
}

describe('undo and redo', () => {
  it('takes back placed holes one at a time, and puts them back', () => {
    const { h, hist, step, back, forth } = run();
    h.p.planned = [hole('a')]; step('a');
    h.p.planned.push(hole('b')); step('b');
    back(); expect(h.p.planned!.map((q) => q.id)).toEqual(['a']);
    back(); expect(h.p.planned).toBeUndefined();
    expect(hist.canUndo).toBe(false);
    forth(); forth(); expect(h.p.planned!.map((q) => q.id)).toEqual(['a', 'b']);
    expect(hist.canRedo).toBe(false);
  });
  it('brings back table edits, also when the rows were changed in place', () => {
    const { h, step, back, forth } = run();
    detach(h.p); h.p.tables[0].rows[0].values.Cu = 9; h.p.tables[0].rows.push({ holeId: 'A', from: 1, to: 2, values: { Cu: 2 } }); step();
    back(); expect(h.p.tables[0].rows.map((r) => r.values.Cu)).toEqual([1]);
    forth(); expect(h.p.tables[0].rows.map((r) => r.values.Cu)).toEqual([9, 2]);
  });
  it('rows added at the end of the same list are a change', () => {
    const { h, step, back } = run();
    h.p.tables[0].rows.push({ holeId: 'A', from: 1, to: 2, values: { Cu: 2 } });
    expect(step()!.parts).toEqual(['tables']);
    back(); expect(h.p.tables[0].rows).toHaveLength(1);
  });
  it('showing and hiding is not a step, and undo leaves it alone', () => {
    const { h, step, back } = run();
    const l = { id: 'l', kind: 'lines', name: 'Pit', visible: true, xyz: new Float64Array(3) } as unknown as LinesLayer;
    h.p.mapLayers = [l]; step('Pit');
    l.visible = false; expect(step()).toBeNull();
    l.name = 'Pit 2'; step('rename');
    back(); expect(h.p.mapLayers![0]).toBe(l); expect(l.name).toBe('Pit'); expect(l.visible).toBe(false);
    h.p.mapLayers = []; step('erase'); back();
    expect((h.p.mapLayers![0] as LinesLayer).xyz).toBe(l.xyz); expect(h.p.mapLayers![0].visible).toBe(false); // as it was when erased
  });
  it('a drag of a colour is one step; other parts are not touched by undo', () => {
    const { h, hist, step, back } = run(), st = () => h.p.style.numericRanges['t::Cu'];
    st().max = 2; step(null, 200); st().max = 3; step(null, 200); st().max = 4; step(null, 200);
    h.p.name = 'Q'; step();
    back(); expect(h.p.name).toBe('P'); expect(st().max).toBe(4);
    back(); expect(st().max).toBe(1); expect(hist.canUndo).toBe(false);
  });
  it('classes the app sets up by itself are not a step', () => {
    const { h, hist, step } = run(), st = h.p.style.numericRanges['t::Cu'], was = structuredClone(st);
    st.mode = 'classes'; st.breaks = [1]; hist.absorb('numericRanges', 't::Cu', was, st);
    expect(step()).toBeNull();
  });
  it('a new change ends what could be redone', () => {
    const { h, hist, step, back } = run();
    h.p.name = 'Q'; step(); back(); h.p.name = 'R'; step();
    expect(hist.canRedo).toBe(false);
  });
  it('shares blocks instead of copying them, and knows what a step keeps alive', () => {
    const p = project(), values = new Float32Array(1000), m = { id: 'm', name: 'M', visible: true, kind: 'grade', result: { values }, meta: { field: 'f' }, attrs: [{ kind: 'grade', result: { values }, meta: { field: 'f' } }], settings: { size: 5 } };
    const a = snap(p, [m], null), b = snap(p, [], null);
    expect(weight(a, b)).toBe(4000);
    expect(changed(a, snap(p, [{ ...m, visible: false, settings: { size: 9 } } as never], null))).toEqual([]);
    const out = restore({ p, models: [], section: null }, ['models'], a).models[0] as unknown as typeof m;
    expect(out.attrs[0].result.values).toBe(values); expect(out.settings).toEqual({ size: 5 }); expect(out.visible).toBe(true);
  });
});
