// The user's own layers: nothing is named, grouped or chosen for them, and older projects still open.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Collar, MapLayer, Project } from '../src/core/types';

vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { emptyProject } = await import('../src/store/db');
const { sanitiseProject } = await import('../src/store/sanitise');
const { buildDemo } = await import('../src/demo/load');

const hole = (holeId: string, x: number, more: Partial<Collar> = {}): Collar => ({ holeId, x, y: 0, z: 100, depth: 50, azimuth: 0, dip: -90, extra: {}, ...more });
const lines = (id: string): MapLayer => ({ id, kind: 'lines', name: id, source: 'a.dxf', visible: true, opacity: 1, xyz: new Float64Array([0, 0, 0, 10, 10, 0]), starts: new Uint32Array([0, 2]), kinds: new Uint8Array([0]), group: new Uint16Array([0]), groupNames: ['0'], groupColors: ['#888888'], hiddenGroups: [], bbox: [0, 0, 0, 10, 10, 0] }) as unknown as MapLayer;

beforeEach(() => state.setProject(null));

describe('an empty project', () => {
  it('opens with nothing in it, and is stored only once something is added', () => {
    const save = vi.spyOn(state, 'save').mockResolvedValue(undefined as never);
    state.startEmpty();
    expect([state.layers, state.holeSets, state.models, state.mapLayers, state.extent()]).toEqual([[], [], [], [], null]);
    expect([state.compare.a, state.compare.b].every((v) => !v)).toBe(true);
    state.touch(); vi.runAllTimers();
    expect(save).not.toHaveBeenCalled();
    state.addLayer('Rake');
    vi.runAllTimers();
    expect(state.untouched).toBe(false);
    expect(save).toHaveBeenCalled();
    save.mockRestore();
  });
  it('takes a drawing without any drill holes', () => {
    state.startEmpty();
    state.addMapLayer(lines('pit'));
    expect(state.extent()).not.toBeNull();
  });
});

describe('layers', () => {
  it('hold any number of datasets, each in one layer at a time', () => {
    state.startEmpty();
    const a = state.addLayer("Ma'adin")!, b = state.addLayer('Rake')!;
    for (const id of ['x', 'y', 'z']) state.addMapLayer(lines(id));
    state.putIn(['map:x', 'map:y', 'map:z'], a.id);
    expect(state.layerOf('map:y')!.name).toBe("Ma'adin");
    state.putIn(['map:y'], b.id);
    expect([a.items, b.items]).toEqual([['map:x', 'map:z'], ['map:y']]);
    state.putIn(['map:y'], null);
    expect(state.layerOf('map:y')).toBeNull();
  });
  it('come back from a file, and broken ones do no harm', () => {
    const p = { ...emptyProject('P'), layers: [{ id: 'l', name: 'Rake', items: ['set:s', 5] }, { name: 'no id' }, 7], holeSets: [{ id: 's', name: 'Mine' }], collars: [hole('A', 0, { set: 's' })] };
    const back = sanitiseProject(JSON.parse(JSON.stringify(p)));
    state.setProject(back);
    expect(state.layers).toEqual([{ id: 'l', name: 'Rake', items: ['set:s', '5'] }]);
    expect(state.holeSets).toEqual([{ id: 's', name: 'Mine' }]);
    expect(state.setCount('s')).toBe(1);
  });
});

describe('projects saved before layers were the user\'s own', () => {
  it('keep their groups as ordinary layers that can be renamed or removed', async () => {
    const p: Project = await buildDemo(), n = p.collars.length;
    expect(p.layers).toBeUndefined();
    state.setProject(p);
    expect(state.layers.map((l) => l.name)).toEqual(['Exploration', 'Grade control']);
    expect([state.compare.a, state.compare.b]).toEqual(['demo-reserve', 'demo-gc']);
    state.layers[0].name = 'Rake';
    state.snapshotInto(p);
    state.setProject(p); // opened again: what the user did stays
    expect(state.layers.map((l) => l.name)).toEqual(['Rake', 'Grade control']);
    expect(p.collars).toHaveLength(n);
    expect(p.collars.some((c) => c.team === 'gc')).toBe(true); // the version before this one can still open it
  });
  it('with only one kind of holes are not put in a layer', () => {
    state.setProject({ ...emptyProject('Old'), collars: [hole('A', 0), hole('B', 100)] });
    expect(state.layers).toEqual([]);
    expect(state.holeSets.map((q) => q.name)).toEqual(['Drill holes']);
  });
});
