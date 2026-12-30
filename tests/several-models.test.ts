import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { asks, filterText, passing } = await import('../src/core/blockFilter');
const { blocksKept, drawn, filtersText } = await import('../src/models');
const { sanitiseProject } = await import('../src/store/sanitise');
const { History, restore, snap } = await import('../src/core/history');
const { buildDemo } = await import('../src/demo/load');

let p: Project;
beforeAll(async () => { p = await buildDemo(); state.setProject(p); });

describe('conditions on blocks', () => {
  const cu = Float32Array.of(0.2, 0.5, 0.7, NaN, 1.2), rock = Float32Array.of(0, 1, 1, 1, -1);
  const col = (f: string) => (f === 'cu' ? { kind: 'grade' as const, values: cu, categories: [] } : f === 'rock' ? { kind: 'geology' as const, values: rock, categories: ['VOL', 'SED'] } : null);
  const kept = (...f: Parameters<typeof passing>[1]) => { const k = passing(5, f, col); return k && [...k]; };
  it('keeps both limits, and never a block without a value', () => {
    expect(kept({ field: 'cu', min: 0.5 })).toEqual([0, 1, 1, 0, 1]);
    expect(kept({ field: 'cu', min: 0.7 })).toEqual([0, 0, 1, 0, 1]); // 0.7 is just below 0.7 in single precision
    expect(kept({ field: 'cu', min: 0.2, max: 0.7 })).toEqual([1, 1, 1, 0, 0]);
    expect(kept({ field: 'rock', codes: ['SED'] })).toEqual([0, 1, 1, 1, 0]);
  });
  it('needs all conditions, and passes over empty ones and columns that are gone', () => {
    expect(kept({ field: 'cu', min: 0.5 }, { field: 'rock', codes: ['SED'] })).toEqual([0, 1, 1, 0, 0]);
    expect(kept({ field: 'cu' }, { field: 'gone', min: 1 }, { field: 'rock', codes: [] })).toBeNull();
    expect(asks({ field: 'cu', min: 0 })).toBe(true);
  });
  it('says what it does', () => {
    expect(filterText({ field: 'cu', min: 0.5 }, 'Cu')).toBe('Cu ≥ 0.5');
    expect(filterText({ field: 'cu', min: 0.5, max: 1 }, 'Cu')).toBe('Cu 0.5 to 1');
    expect(filterText({ field: 'r', codes: ['SED', 'VOL'] }, 'Rock')).toBe('Rock = SED or VOL');
  });
});

describe('several models on screen', () => {
  it('stay on beside each other, and one of them always leads', () => {
    const [a, b] = state.models.map((m) => m.id);
    state.showModel(null); expect(state.shownModels).toEqual([]);
    state.setModelsShown([a], true); state.setModelsShown([b], true);
    expect(state.shownModels.map((m) => m.id)).toEqual([a, b]); expect(state.activeModelId).toBe(b);
    state.leadModel(a); expect(state.shownModels.map((m) => m.id)).toEqual([b, a]);
    state.setModelsShown([a], false); expect(state.activeModelId).toBe(b); expect(state.model).not.toBeNull();
    state.setModelsShown([b], false); expect(state.model).toBeNull();
  });
  it('filters one model on a column that is not on screen, without touching its blocks', () => {
    const m = state.models[0], a = m.attrs.find((q) => q.kind === 'grade')!, other = m.attrs.find((q) => q !== a) ?? a, before = a.result.values.slice();
    state.setAttr(m.id, other.meta.field);
    state.setFilters(m.id, [{ field: a.meta.field, min: 0.5 }]);
    const d = drawn(m), keep = blocksKept(m)!;
    expect(filtersText(m)).toContain('≥ 0.5');
    let n = 0;
    d.result!.values.forEach((v, i) => { const on = a.result.values[i] >= 0.5; if (on) n++; if (!on) expect(d.kind === 'grade' ? Number.isNaN(v) : v === -1).toBe(true); });
    expect(n).toBeGreaterThan(0); expect([...keep].filter(Boolean).length).toBe(n);
    expect(a.result.values).toEqual(before); expect(drawn(m).result).toBe(d.result);
    expect(drawn(state.models[1])).toBe(state.models[1]);
  });
  it('is saved, repaired and undone', () => {
    const m = state.models[0], h = new History(snap(p, state.models, null));
    state.setFilters(m.id, [{ field: m.attrs[0].meta.field, min: 0.1, max: 2 }]);
    h.record(snap(p, state.models, null), null, () => 'x', 0);
    const s = h.back()!; restore({ p, models: state.models, section: null }, s.parts, s.before);
    expect(m.filters![0].min).toBe(0.5);
    state.snapshotInto(p); expect((p.models![0] as typeof m).filters).toHaveLength(1);
    const bad = { ...p, models: [{ ...(p.models![0] as object), filters: [{ field: 'x', min: 'a', codes: [1, 'b'] }, 5, {}] }] };
    expect((sanitiseProject(bad).models![0] as typeof m).filters).toEqual([{ field: 'x', codes: ['1', 'b'] }]);
  });
});
