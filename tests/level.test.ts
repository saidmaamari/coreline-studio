import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';
import { state } from '../src/state';

const project = (): Project => ({ id: 't', name: 'T', created: 0, updated: 0, crs: null, collars: [], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} } } as unknown as Project);

// The store saves on a browser timer; these tests never let it fire.
vi.useFakeTimers();
vi.stubGlobal('window', globalThis);
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('bench and flitch level', () => {
  beforeEach(() => { state.setProject(project()); state.setBenching({ height: 10, flitches: 2, base: 480 }); });

  it('starts on all levels, and a picked level is cleared when benches change', () => {
    expect(state.picked).toBeNull();
    state.setSlice(480, 485);
    expect(state.picked).toEqual({ lo: 480, hi: 485 });
    state.setBenching({ height: 12, flitches: 3, base: 480 });
    expect(state.picked).toBeNull();
  });

  it('names flitches by elevation, or upper and lower', () => {
    expect(state.levelName(485, 490)).toBe('485');
    state.setBenching({ height: 10, flitches: 2, base: 480, naming: 'ul' });
    expect(state.levelName(485, 490)).toBe('480-U');
    expect(state.levelName(480, 485)).toBe('480-L');
    expect(state.levelName(470, 480)).toBe('470');
    expect(state.levelName(475, 480)).toBe('470-U');
  });

  it('builds dig block numbers from the project prefix and level', () => {
    state.setBenching({ height: 10, flitches: 2, base: 480, naming: 'ul' });
    state.project!.settings = { digPrefix: 'RAK' };
    expect(state.digName(0)).toBe('RAK-01');
    state.setSlice(480, 485);
    expect(state.digName(2)).toBe('RAK-480-L-03');
  });

  it('hides and shows one material class at a time', () => {
    state.setClassShown('a|b', 1, false);
    expect(state.classShown('a|b', 1)).toBe(false);
    expect(state.classShown('a|b', 2)).toBe(true);
    state.setClassShown('a|b', 1, true);
    expect(state.classShown('a|b', 1)).toBe(true);
  });
});
