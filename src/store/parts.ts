// Browsers refuse to store one very large value (Chrome: 133 MB). When a project is that large, the blocks of its large models
// are stored apart, one column at a time, in a database of their own. Earlier versions of the app then still open the project, without those models.
import type { Project } from '../core/types';
import type { ModelEntry } from '../state';
import type { ModelResult } from '../model/engine';

const DB_NAME = 'coreline-blocks', STORE = 'columns';
/** Projects up to this size are stored whole, as they always were. */
const WHOLE = 100e6, LARGE_MODEL = 4e6;
interface Ref { part: string }
interface Apart { at: number; model: ModelEntry }
type Stored = Project & { bigModels?: Apart[] };

let dbp: Promise<IDBDatabase> | null = null;
const open = () => (dbp ??= new Promise<IDBDatabase>((resolve, reject) => {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore(STORE); };
  r.onsuccess = () => { r.result.onclose = () => { dbp = null; }; resolve(r.result); };
  r.onerror = () => { dbp = null; reject(r.error ?? new Error('IndexedDB unavailable')); };
}));
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode), r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r.result);
    t.onabort = () => reject(t.error ?? r.error ?? new Error('IndexedDB error'));
  });
}
const mine = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/\uffff`);

/** Where arrays are stored already. Blocks never change once a model is made, so each is written once. */
const keys = new WeakMap<Float32Array, string>();
/** Projects known to have parts in storage. */
const split = new Set<string>();

const arraysOf = (m: ModelEntry): Float32Array[] => [...new Set([m.result?.values, m.density, ...(m.attrs ?? []).map((a) => a.result.values)])].filter((a): a is Float32Array => a instanceof Float32Array);
const bytes = (list: ArrayBufferView[]) => list.reduce((n, a) => n + a.byteLength, 0);
/** A copy of the model with its arrays changed to something else. A result used twice stays one object. */
function change(m: ModelEntry, fn: (a: Float32Array) => Float32Array): ModelEntry {
  const done = new Map<ModelResult, ModelResult>();
  const res = (r: ModelResult): ModelResult => { let q = done.get(r); if (!q) done.set(r, (q = { ...r, values: fn(r.values) })); return q; };
  return { ...m, density: m.density ? fn(m.density) : m.density, result: m.result && res(m.result), attrs: (m.attrs ?? []).map((a) => ({ ...a, result: res(a.result) })) };
}

/** As it is stored. Versions of the app from before surface samples stop at a map layer they do not know, so samples are kept beside the map layers. */
export function samplesApart(p: Project): Project {
  const all = p.mapLayers ?? [], points = all.filter((l) => l.kind === 'points');
  return points.length ? { ...p, mapLayers: all.filter((l) => l.kind !== 'points'), sampleLayers: points } : p;
}
export function samplesBack(p: Project): Project {
  const { sampleLayers, ...rest } = p;
  if (!Array.isArray(sampleLayers)) return p;
  const kept = Array.isArray(rest.mapLayers) ? rest.mapLayers : [], has = new Set(kept.map((l) => l?.id));
  return { ...rest, mapLayers: [...kept, ...sampleLayers.filter((l) => l && !has.has(l.id))] };
}

/** Store the large models of a project apart when it is too large to store whole. Gives what to store as the project, and what to do after. */
export async function putParts(p: Project): Promise<{ record: Project; tidy: () => Promise<void> }> {
  const models = (p.models ?? []) as ModelEntry[], layers = (p.mapLayers ?? []).flatMap((l) => Object.values(l).filter((v): v is ArrayBufferView => ArrayBuffer.isView(v)));
  const far = bytes([...models.flatMap(arraysOf), ...layers, ...(p.photos ?? []).map((q) => q.data)]) > WHOLE ? models.filter((m) => bytes(arraysOf(m)) > LARGE_MODEL) : [];
  const drop = async (used: Set<string>) => { for (const k of await run('readonly', (s) => s.getAllKeys(mine(p.id)))) if (!used.has(String(k))) await run('readwrite', (s) => s.delete(k)); };
  if (!far.length) return { record: p, tidy: async () => { if (split.delete(p.id)) await drop(new Set()); } };
  // Another tab may have tidied up, so what is there is looked at and not remembered.
  const there = new Set((await run('readonly', (s) => s.getAllKeys(mine(p.id)))).map(String)), used = new Set<string>();
  split.add(p.id);
  for (const a of new Set(far.flatMap(arraysOf))) {
    let k = keys.get(a);
    if (!k || !there.has(k)) {
      k = `${p.id}/${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      await run('readwrite', (s) => s.put(a, k));
      keys.set(a, k);
    }
    used.add(k);
  }
  const bigModels: Apart[] = far.map((m) => ({ at: models.indexOf(m), model: change(m, (a) => ({ part: keys.get(a)! }) satisfies Ref as unknown as Float32Array) }));
  return { record: { ...p, models: models.filter((m) => !far.includes(m)), bigModels } as Stored, tidy: () => drop(used) };
}

/** Models whose blocks were gone when the last project was opened. */
export const lost: string[] = [];

/** Put the models that are stored apart back into the project. */
export async function getParts(p: Project): Promise<Project> {
  const { bigModels, ...rest } = p as Stored;
  lost.length = 0;
  if (!bigModels) return p;
  split.add(p.id);
  const models = [...(rest.models ?? [])] as ModelEntry[];
  for (const { at, model } of bigModels) {
    const got = new Map<string, Float32Array>(), key = (a: Float32Array) => (a as unknown as Ref).part;
    const refs = new Set<string>();
    change(model, (a) => { refs.add(key(a)); return a; });
    for (const k of refs) { const a = await run<unknown>('readonly', (s) => s.get(k)); if (a instanceof Float32Array) { got.set(k, a); keys.set(a, k); } }
    if (got.size < refs.size) { lost.push(model.name); continue; } // the rest of the project still opens
    models.splice(at, 0, change(model, (a) => got.get(key(a))!));
  }
  return { ...rest, models };
}

export async function deleteParts(id: string): Promise<void> {
  split.delete(id);
  await run('readwrite', (s) => s.delete(mine(id)));
}
