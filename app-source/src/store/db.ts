// Local persistence in IndexedDB. Nothing is ever sent over the network.
import type { Project } from '../core/types';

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
    req.onsuccess = () => resolve(req.result);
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
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error ?? new Error('IndexedDB error'));
      }),
  );
}

export interface ProjectSummary {
  id: string;
  name: string;
  holes: number;
  updated: number;
}

// In-memory fallback when IndexedDB is blocked (e.g. some privacy modes)
const memory = new Map<string, Project>();
let useMemory = false;

async function guard<T>(fn: () => Promise<T>, fallback: () => T): Promise<T> {
  if (useMemory) return fallback();
  try {
    return await fn();
  } catch {
    useMemory = true;
    return fallback();
  }
}

export function storageMode(): 'indexeddb' | 'memory' {
  return useMemory ? 'memory' : 'indexeddb';
}

export function saveProject(p: Project): Promise<void> {
  p.updated = Date.now();
  return guard(
    async () => {
      await tx('readwrite', (s) => s.put(p));
    },
    () => {
      memory.set(p.id, structuredClone(p));
    },
  );
}

export function loadProject(id: string): Promise<Project | null> {
  return guard(
    async () => (await tx<Project | undefined>('readonly', (s) => s.get(id))) ?? null,
    () => memory.get(id) ?? null,
  );
}

export function deleteProject(id: string): Promise<void> {
  return guard(
    async () => {
      await tx('readwrite', (s) => s.delete(id));
    },
    () => {
      memory.delete(id);
    },
  );
}

export function listProjects(): Promise<ProjectSummary[]> {
  const summarise = (all: Project[]) =>
    all.map((p) => ({ id: p.id, name: p.name, holes: p.collars.length, updated: p.updated })).sort((a, b) => b.updated - a.updated);
  return guard(
    async () => summarise(await tx<Project[]>('readonly', (s) => s.getAll() as IDBRequest<Project[]>)),
    () => summarise([...memory.values()]),
  );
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
  const json = JSON.stringify({ format: 'coreline-studio', version: 2, project: p }, (_k, v: unknown) => {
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
  const p = (raw as { project: Project }).project;
  if (!p || !Array.isArray(p.collars) || !Array.isArray(p.tables)) throw new Error('Project file is incomplete');
  p.id = newId();
  p.style ??= { categoryColors: {}, numericRanges: {} };
  return p;
}
