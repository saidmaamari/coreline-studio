// Local persistence in IndexedDB. Nothing is ever sent over the network.
import type { Project } from '../core/types';
import { sanitiseProject } from './sanitise';
import { slim } from '../models';
import { deleteParts, getParts, putParts, samplesApart, samplesBack } from './parts';
import type { ModelEntry } from '../state';

// Kept from the app's first name so projects saved earlier still open.
const DB_NAME = 'drillhole-studio';
const STORE = 'projects';
let dbp: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { dbp = null; }; // the browser dropped the connection: open a new one next time
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('IndexedDB unavailable'));
  });
  return dbp;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        // A full disk can fail the transaction after the request itself succeeded, so wait for the commit.
        t.oncomplete = () => resolve(r.result);
        t.onabort = () => reject(t.error ?? r.error ?? new Error('IndexedDB error'));
        r.onerror = () => reject(r.error ?? new Error('IndexedDB error'));
      }),
  );
}

export interface ProjectSummary {
  id: string;
  name: string;
  holes: number;
  updated: number;
  /** The latest version is only in this tab, because it could not be stored. */
  unsaved: boolean;
}

// Projects that are not in IndexedDB: all of them when it is blocked (e.g. some privacy modes),
// otherwise the latest version of those that could not be stored. Gone when the tab closes.
const memory = new Map<string, Project>();
let useMemory = false;

/** False when this browser gives us no database at all. One failed read or write does not count. */
async function hasDatabase(): Promise<boolean> {
  if (useMemory) return false;
  try {
    await open();
  } catch {
    useMemory = true;
  }
  return !useMemory;
}

export function storageMode(): 'indexeddb' | 'memory' {
  return useMemory ? 'memory' : 'indexeddb';
}

let last: Promise<unknown> = Promise.resolve();
/** Rejects when the project could not be stored; it then stays available in this tab. One save at a time, so an older one never ends last. */
export function saveProject(p: Project): Promise<void> {
  const now = last.then(() => store(p));
  last = now.catch(() => {});
  return now;
}

async function store(p: Project): Promise<void> {
  p.updated = Date.now();
  if (!(await hasDatabase())) {
    memory.set(p.id, structuredClone(p));
    return;
  }
  try {
    const { record, tidy } = await putParts(p);
    await tx('readwrite', (s) => s.put(samplesApart(record)));
    await tidy().catch((e: unknown) => console.error(e)); // the project itself is stored
  } catch (e) {
    memory.set(p.id, structuredClone(p));
    throw e;
  }
  memory.delete(p.id);
}

export async function loadProject(id: string): Promise<Project | null> {
  const unsaved = memory.get(id);
  if (unsaved || !(await hasDatabase())) return unsaved ?? null;
  const p = await tx<Project | undefined>('readonly', (s) => s.get(id));
  return p ? samplesBack(await getParts(p)) : null;
}

export async function deleteProject(id: string): Promise<void> {
  await last; // a save still under way would bring it back
  if (await hasDatabase()) {
    await tx('readwrite', (s) => s.delete(id));
    await deleteParts(id).catch((e: unknown) => console.error(e));
  }
  memory.delete(id);
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const stored = (await hasDatabase()) ? await tx<Project[]>('readonly', (s) => s.getAll() as IDBRequest<Project[]>) : [];
  return [...stored.filter((p) => !memory.has(p.id)), ...memory.values()]
    .map((p) => ({ id: p.id, name: typeof p.name === 'string' ? p.name : 'Untitled project', holes: p.collars?.length ?? 0, updated: p.updated, unsaved: memory.has(p.id) }))
    .sort((a, b) => b.updated - a.updated);
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function emptyProject(name: string): Project {
  const now = Date.now();
  return { id: newId(), name, crs: null, collars: [], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} }, created: now, updated: now };
}

// Typed arrays (model grids and meshes) are stored as base64 inside the JSON file.
type TA = Float32Array | Float64Array | Uint32Array | Int32Array | Uint16Array | Int16Array | Uint8Array;
const TA_CTORS: Record<string, new (b: ArrayBuffer) => TA> = { Float32Array, Float64Array, Uint32Array, Int32Array, Uint16Array, Int16Array, Uint8Array };

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(b64: string): ArrayBuffer {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

/** Project file (.coreline.json) for backup / moving between computers — data, styles and models. Stays a local file. */
export function serialiseProject(p: Project): Blob {
  const json = JSON.stringify({ format: 'coreline-studio', version: 2, project: { ...samplesApart(p), models: (p.models as ModelEntry[] | undefined)?.map(slim) } }, (_k, v: unknown) => {
    if (ArrayBuffer.isView(v) && !(v instanceof DataView)) {
      const ta = v as TA;
      return { __ta: ta.constructor.name, b64: toB64(new Uint8Array(ta.buffer, ta.byteOffset, ta.byteLength)) };
    }
    if (typeof v === 'number' && !Number.isFinite(v)) return null;
    return v;
  });
  return new Blob([json], { type: 'application/json' });
}

export async function deserialiseProject(file: File): Promise<Project> {
  const raw: unknown = JSON.parse(await file.text(), (_k, v: unknown) => {
    if (v && typeof v === 'object' && '__ta' in v && 'b64' in v) {
      const o = v as { __ta: string; b64: string };
      const C = TA_CTORS[o.__ta];
      if (C) return new C(fromB64(o.b64));
    }
    return v;
  });
  if (!raw || typeof raw !== 'object' || !['coreline-studio', 'drillhole-studio'].includes(String((raw as { format?: unknown }).format))) throw new Error('Not a Coreline Studio project file');
  const given = (raw as { project?: unknown }).project;
  const p = sanitiseProject(given && typeof given === 'object' ? samplesBack(given as Project) : given);
  p.id = newId();
  return p;
}
