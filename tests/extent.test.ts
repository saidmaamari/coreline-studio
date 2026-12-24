import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';
import type { ModelEntry } from '../src/state';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');

const model = (ox: number): ModelEntry => {
  const grid = { ox, oy: 5, oz: 2.5, dx: 10, dy: 10, dz: 5, nx: 100, ny: 80, nz: 20 }, result = { kind: 'grade' as const, grid, values: new Float32Array(1), meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] };
  return { id: 'm', attrs: [], kind: 'grade', name: 'M', visible: true, result, meta: null, settings: null, summary: '' } as unknown as ModelEntry;
};
const holes = (): Project => {
  const p = emptyProject('t');
  p.holeSets = [{ id: 'rc', name: 'RC' }, { id: 'gc', name: 'GC' }];
  for (const [set, step, n] of [['rc', 50, 4], ['gc', 10, 9]] as const) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) p.collars.push({ holeId: `${set}${i}-${j}`, x: 300 + i * step, y: 300 + j * step, z: 100, depth: 60, azimuth: 0, dip: -90, set } as Project['collars'][number]);
  return p;
};

describe('the ground that is on screen', () => {
  beforeEach(() => state.setProject(holes()));

  it('takes in a block model that is wider than the drill holes', () => {
    state.models = [model(5)];
    expect(state.extent()).toMatchObject({ minX: 0, maxX: 1000, minY: 0, maxY: 800, minZ: 0, maxZ: 100 });
    expect(state.holesExtent()).toMatchObject({ minX: 300, maxX: 450, minZ: 40, maxZ: 100 });
  });
  it('fits only what is switched on', () => {
    state.models = [model(5)];
    state.hiddenSets = new Set(['rc', 'gc']);
    expect(state.shownExtent()).toMatchObject({ minX: 0, maxX: 1000 });
    state.hiddenSets.clear(); state.models[0].visible = false;
    expect(state.shownExtent()).toMatchObject({ minX: 300, maxX: 450 });
    state.hiddenSets = new Set(['rc', 'gc']);
    expect(state.shownExtent()).toEqual(state.extent()); // nothing on: everything
  });
  it('leaves out a model in another coordinate system', () => {
    state.models = [model(500000)];
    expect(state.extent()).toMatchObject({ minX: 300, maxX: 450 });
  });
  it('makes a section wide enough for the holes that are shown', () => {
    state.hiddenSets = new Set(['gc']);
    expect(state.defaultSection()!.halfWidth).toBe(25);
    state.hiddenSets = new Set(['rc']);
    expect(state.defaultSection()!.halfWidth).toBe(5);
  });
});
