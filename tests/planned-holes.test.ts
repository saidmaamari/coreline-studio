import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
vi.mock('../src/ui/undo', () => ({ keepUndo: () => {}, undoLast: () => {} }));
const { state } = await import('../src/state');
const { changePlanned, placeHole, planDefaults, putOnGround } = await import('../src/ui/toolPanels');
const { buildDemo } = await import('../src/demo/load');

beforeAll(async () => { state.setProject(await buildDemo()); state.project!.planned = []; planDefaults(); });
const at = () => { const c = state.project!.collars[0]; return [c.x + 7, c.y + 3] as const; };

describe('levels of planned holes', () => {
  it('starts on the ground, or at the top of the picked level', () => {
    const [x, y] = at();
    state.picked = null; placeHole(x, y);
    expect(state.planned[0].z).toBeCloseTo(state.topoAt(x, y), 2);
    state.picked = { lo: 380, hi: 385 }; placeHole(x + 20, y);
    expect(state.planned[1].z).toBe(385);
    state.picked = null;
  });
  it('changes several holes together, and only what was asked', () => {
    const was = state.planned.map((p) => ({ ...p }));
    changePlanned(state.planned, { z: 400 }, 'Level');
    expect(state.planned).toEqual(was.map((p) => ({ ...p, z: 400 })));
    changePlanned([state.planned[1]], { depth: 42 }, 'Depth');
    expect(state.planned.map((p) => p.depth)).toEqual([was[0].depth, 42]);
    putOnGround(state.planned);
    for (const p of state.planned) expect(p.z).toBeCloseTo(state.topoAt(p.x, p.y), 2);
  });
});
