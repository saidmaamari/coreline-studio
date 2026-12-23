import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';

type Full = 'no' | 'on put' | 'on commit';

/** Just enough of IndexedDB for the store, with a disk that can fill up the two ways browsers report it. */
function fakeIndexedDB() {
  const rows = new Map<string, Project>();
  const disk = { full: 'no' as Full, blocked: false, rows };
  const later = (fn: () => void) => { setTimeout(fn, 0); };
  const quota = () => new DOMException('Quota exceeded', 'QuotaExceededError');
  const transaction = () => {
    const t: Record<string, any> = { error: null };
    const run = (work: () => unknown, writes = false) => {
      const r: Record<string, any> = { error: null };
      const abort = () => { t.error = quota(); t.onabort?.(); };
      later(() => {
        if (writes && disk.full === 'on put') { r.error = quota(); r.onerror?.(); abort(); return; }
        // At commit time the request has already succeeded; only the transaction fails.
        if (writes && disk.full === 'on commit') { r.onsuccess?.(); later(abort); return; }
        r.result = work();
        r.onsuccess?.();
        later(() => t.oncomplete?.());
      });
      return r;
    };
    t.objectStore = () => ({
      put: (p: Project) => { const copy = structuredClone(p); return run(() => { rows.set(copy.id, copy); }, true); },
      get: (id: string) => run(() => structuredClone(rows.get(id))),
      getAll: () => run(() => structuredClone([...rows.values()])),
      delete: (id: string) => run(() => { rows.delete(id); }),
    });
    return t;
  };
  const open = () => {
    const r: Record<string, any> = { error: null, result: { transaction } };
    later(() => { if (disk.blocked) { r.error = new DOMException('Blocked', 'SecurityError'); r.onerror?.(); } else r.onsuccess?.(); });
    return r;
  };
  return { disk, indexedDB: { open } };
}

const project = (id: string, name = id): Project => ({ id, name, created: 0, updated: 0, crs: null, collars: [], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} } });

let disk: ReturnType<typeof fakeIndexedDB>['disk'];
let db: typeof import('../src/store/db');
let state: typeof import('../src/state')['state'];

beforeEach(async () => {
  const fake = fakeIndexedDB();
  disk = fake.disk;
  vi.stubGlobal('indexedDB', fake.indexedDB);
  vi.stubGlobal('window', globalThis);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.resetModules(); // the store remembers its connection
  db = await import('../src/store/db');
  ({ state } = await import('../src/state'));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const names = async () => (await db.listProjects()).map((p) => p.name).sort();

describe.each(['on put', 'on commit'] as const)('saving when storage is full (%s)', (full) => {
  it('reports the failure and keeps earlier projects listed', async () => {
    await db.saveProject(project('old', 'Earlier'));
    disk.full = full;
    await expect(db.saveProject(project('new', 'New'))).rejects.toMatchObject({ name: 'QuotaExceededError' });
    expect(disk.rows.has('new')).toBe(false);
    expect(db.storageMode()).toBe('indexeddb');
    expect(await names()).toEqual(['Earlier', 'New']);
    expect((await db.listProjects()).filter((p) => p.unsaved).map((p) => p.name)).toEqual(['New']);
    expect((await db.loadProject('old'))?.name).toBe('Earlier');
  });

  it('keeps unsaved changes until the tab closes, and stores them once there is room', async () => {
    await db.saveProject(project('a', 'Before'));
    disk.full = full;
    await expect(db.saveProject(project('a', 'After'))).rejects.toThrow();
    expect((await db.loadProject('a'))?.name).toBe('After');
    expect(disk.rows.get('a')?.name).toBe('Before');
    disk.full = 'no';
    await db.saveProject((await db.loadProject('a'))!);
    expect(disk.rows.get('a')?.name).toBe('After');
    expect((await db.listProjects()).some((p) => p.unsaved)).toBe(false);
  });

  it('shows Not saved, for new projects and for autosave, until a save works again', async () => {
    disk.full = full;
    const p = project('p');
    expect(await state.save(p)).toBe(false);
    expect(state.saveStatus).toBe('error');
    expect(state.saveProblem).toMatch(/full/);
    state.setProject(p); // autosaves
    expect(state.saveStatus).toBe('saving');
    await vi.waitFor(() => expect(state.saveStatus).toBe('error'), 3000);
    disk.full = 'no';
    state.touch();
    await vi.waitFor(() => expect(state.saveStatus).toBe('saved'), 3000);
    expect(state.saveProblem).toBeNull();
    expect(disk.rows.has('p')).toBe(true);
  });
});

describe('storage that is blocked', () => {
  it('works from memory but never says Saved', async () => {
    disk.blocked = true;
    expect(await state.save(project('m'))).toBe(false);
    expect(db.storageMode()).toBe('memory');
    expect(state.saveStatus).toBe('error');
    expect(state.saveProblem).toMatch(/blocks/);
    expect(await names()).toEqual(['m']);
    expect((await db.loadProject('m'))?.name).toBe('m');
  });
});

it('deletes an unsaved project', async () => {
  disk.full = 'on put';
  await expect(db.saveProject(project('x'))).rejects.toThrow();
  await db.deleteProject('x');
  expect(await names()).toEqual([]);
});
