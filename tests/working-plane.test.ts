import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
vi.mock('../src/ui/undo', () => ({ keepUndo: () => {}, undoLast: () => {} }));
const { state } = await import('../src/state');
const { placeHole, planDefaults } = await import('../src/ui/toolPanels');
const { buildDemo } = await import('../src/demo/load');

beforeAll(async () => { state.setProject(await buildDemo()); });
beforeEach(() => { state.project!.planned = []; state.picked = null; state.workZ = null; planDefaults(); });
const place = () => { const c = state.project!.collars[0]; placeHole(c.x + 7, c.y + 3); return state.planned.at(-1)!; };

describe('working plane', () => {
  it('starts new holes at its height, before the picked level, and lets go when it is off', () => {
    state.picked = { lo: 380, hi: 385 };
    expect(place().z).toBe(385);
    state.setWorkZ(377.5);
    expect(place().z).toBe(377.5);
    state.setWorkZ(null);
    expect(place().z).toBe(385);
    state.picked = null;
    const p = place();
    expect(p.z).toBeCloseTo(state.topoAt(p.x, p.y), 2);
  });
  it('does not change what is shown', () => {
    const level = { ...state.level };
    state.setWorkZ(300);
    expect(state.picked).toBeNull();
    expect(state.level).toEqual(level);
  });
  it('starts at the floor of the level being looked at', () => {
    state.setSlice(380, 385);
    expect(state.firstWorkZ()).toBe(380);
  });
  it('is kept with the project, and a wrong value is dropped', () => {
    const p = state.project!;
    state.setWorkZ(412.25);
    state.snapshotInto(p);
    state.workZ = null; state.setProject(p);
    expect(state.workZ).toBe(412.25);
    state.setWorkZ(null); state.snapshotInto(p);
    expect(p.ui).not.toHaveProperty('workZ');
    (p.ui as { workZ: unknown }).workZ = 'x'; state.setProject(p);
    expect(state.workZ).toBeNull();
  });
  it('is switched off by Reset view', () => { state.setWorkZ(400); state.resetView(); expect(state.workZ).toBeNull(); });
});
