import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Project } from '../src/core/types';
import { openBlockFile, readBlockFile } from '../src/io/blockFile';
import { autoBlockMap, BlockReader, numberAt, openBlockCsv, readBlocks, TooBig, type Combine } from '../src/io/blockModel';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('numbers read from bytes', () => {
  it('are the same as Number() gives', () => {
    const list = ['0', '5', '-5', '0.1', '-0.05', '431002.625', '2620002.5', '1.', '.5', '-.5', '-', '.', '', '1e3', '-1.5E-7', '12345678901234567890', '0.00000000000000000000000012', '123456789.123456', '1.2.3', 'abc', '+7', '0x10', '1 2', '00012.50', '-99.0'];
    for (let i = 0; i < 2000; i++) list.push(((Math.sin(i) * 10 ** (i % 9)) || 0).toFixed(i % 8));
    for (const t of list) { const b = bytes(t); expect([t, numberAt(b, 0, b.length)]).toEqual([t, t === '' ? NaN : Number(t)]); }
  });
});

/** Rows of blocks with a header of accents before them, so letters and bytes do not agree. */
function model(nx: number, ny: number, nz: number, eol = '\r\n'): string {
  const out = ['Modèle réservé — é', 'Record,XC,YC,ZC,XINC,YINC,ZINC,DENSITY,CU,PROFIT,LITH'];
  let n = 0;
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push([n++, 1000 + i * 5 + 2.5, 2000 + j * 5 + 2.5, 100 + k * 5 + 2.5, 5, 5, 5, 2.5, ((n % 97) / 50).toFixed(3), (n % 13) - 6, `"Zône ${n % 4}"`].join(','));
  return out.join(eol);
}

describe('reading a file piece by piece', () => {
  const text = model(9, 7, 5), f = openBlockCsv(text)!, m = autoBlockMap(f), all = readBlocks(f, m);
  it('gives the same wherever the pieces are cut', () => {
    for (const size of [1, 7, 64, 1000]) {
      const r = new BlockReader(f, m), b = bytes(text.slice(f.start));
      for (let p = 0; p < b.length; p += size) r.push(b.subarray(p, p + size));
      expect(r.finish()).toEqual(all);
    }
    expect(all.rows).toBe(315);
    expect(all.attrs.map((a) => a.categories.length)).toEqual([0, 0, 4]);
    expect(all.attrs[2].categories[0]).toBe('Zône 1');
  });
  it('makes room when there are more rows than the size suggested', () => {
    const r = new BlockReader({ ...f, size: 10 }, m);
    r.push(bytes(text.slice(f.start)));
    expect(r.finish()).toEqual(all);
  });
  it('reads a file larger than its top the same way as one in memory', async () => {
    const long = model(60, 50, 12), file = new Blob([long]), top = (await openBlockFile(file))!, whole = openBlockCsv(long)!, seen: number[] = [];
    expect(file.size).toBeGreaterThan(1 << 20);
    expect(top.headers).toEqual(whole.headers);
    expect(top.size).toBe(bytes(long.slice(whole.start)).length);
    expect(top.spread.length).toBeGreaterThan(390);
    expect(new Set(top.spread.map((r) => r.length))).toEqual(new Set([11]));
    expect(await readBlockFile(file, top, autoBlockMap(top), '', (p) => seen.push(p), () => Promise.reject(new Error('fits')))).toEqual(readBlocks(whole, autoBlockMap(whole)));
    expect(seen.at(-1)).toBe(1);
  });
});

describe('a model with too many small blocks', () => {
  // Parents of 10 × 10 × 5 m over 5 × 5 × 2 km, a few of them split into 0.625 m: far more small cells than fit.
  const head = 'XC,YC,ZC,XINC,YINC,ZINC,DENSITY,CU,LITH', rows: string[] = [];
  let tonnes = 0, metal = 0;
  const add = (x: number, y: number, z: number, d: number, h: number, rho: number, cu: number, lith: string) => { rows.push([x, y, z, d, d, h, rho, cu, lith].join(',')); tonnes += d * d * h * rho; metal += d * d * h * rho * cu; };
  // The first parent is only half there, so the grid starts in the middle of it.
  for (let i = 0; i < 4; i++) for (let j = 0; j < 8; j++) add(5 + 1.25 * i + 0.625, 1.25 * j + 0.625, 0.3125, 1.25, 0.625, 3, 2, i ? 'ORE' : 'OX');
  for (let i = 1; i < 60; i++) add(i * 10 + 5, 5, 2.5, 10, 5, 2, i % 2 ? 0.5 : 0, 'WST');
  add(4995, 4995, 1997.5, 10, 5, 2.5, 1, 'WST');
  const f = openBlockCsv([head, ...rows].join('\n'))!, m = autoBlockMap(f);
  it('says how it would fit', () => {
    let e: unknown;
    try { readBlocks(f, m); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(TooBig);
    const c = (e as TooBig).combine;
    expect(c.from).toEqual([1.25, 1.25, 0.625]);
    expect(c.to[0] % 10).toBe(0);
    expect(c.toCells).toBeLessThanOrEqual(12e6);
  });
  it('combines them on the sides of the parents, with the same tonnes and metal', () => {
    const r = readBlocks(f, m, '', true), g = r.grid, vol = g.dx * g.dy * g.dz;
    expect(r.joinedFrom).toEqual([1.25, 1.25, 0.625]);
    expect(Math.abs((g.ox - g.dx / 2) % 10)).toBe(0);
    let t = 0, q = 0;
    r.density!.forEach((d, i) => { if (d > 0) { t += d * vol; const cu = r.attrs[0].values[i]; if (cu > 0) q += d * vol * cu; } });
    expect(t / tonnes).toBeCloseTo(1, 5);
    expect(q / metal).toBeCloseTo(1, 5);
  });
  it('gives a cell the code that fills most of it, and asks first', async () => {
    const file = new Blob([[head, ...rows.slice(0, 32), '4995,4995,1997.5,10,10,5,2.5,1,WST'].join('\n')]), top = (await openBlockFile(file))!, asked: Combine[] = [];
    const read = (yes: boolean) => readBlockFile(file, top, autoBlockMap(top), '', () => {}, async (c) => { asked.push(c); return yes; });
    expect(await read(false)).toBeNull();
    const r = (await read(true))!, lith = r.attrs[1];
    expect(asked).toHaveLength(2);
    expect(lith.categories[lith.values[0]]).toBe('ORE');
  });
});

/** Just enough of IndexedDB to see what is stored where. Values over `max` bytes are refused, as Chrome does. */
function fakeStorage(max: number) {
  const dbs = new Map<string, Map<string, any>>(), size = (v: any, seen = new Set<unknown>()): number => (!v || typeof v !== 'object' || seen.has(v) ? 0 : (seen.add(v), ArrayBuffer.isView(v) ? v.byteLength : Object.values(v).reduce((n: number, q) => n + size(q, seen), 0)));
  const writes: string[] = [], later = (fn: () => void) => { setTimeout(fn, 0); };
  const open = (name: string) => {
    const rows = dbs.get(name) ?? dbs.set(name, new Map()).get(name)!;
    const transaction = () => {
      const t: any = { error: null }, run = (work: () => unknown) => { const r: any = {}; later(() => { try { r.result = work(); later(() => t.oncomplete()); } catch (e) { t.error = r.error = e; r.onerror?.(); t.onabort(); } }); return r; };
      const hit = (k: any, q: string) => (typeof k === 'string' ? q === k : q >= k.lo && q <= k.hi);
      t.objectStore = () => ({
        put: (v: any, k = v.id) => { const copy = structuredClone(v); return run(() => { if (size(copy) > max) throw new DOMException('too large', 'UnknownError'); writes.push(`${name}:${k}`); rows.set(k, copy); }); },
        get: (k: string) => run(() => structuredClone(rows.get(k))), getAll: () => run(() => structuredClone([...rows.values()])),
        getAllKeys: (r: any) => run(() => [...rows.keys()].filter((k) => hit(r, k))),
        delete: (k: any) => run(() => { for (const q of [...rows.keys()]) if (hit(k, q)) rows.delete(q); }),
      });
      return t;
    };
    const r: any = { result: { transaction, createObjectStore: () => {}, objectStoreNames: { contains: () => true } } };
    later(() => r.onsuccess());
    return r;
  };
  return { dbs, writes, indexedDB: { open } };
}

describe('saving a project too large for one record', () => {
  let store: ReturnType<typeof fakeStorage>, db: typeof import('../src/store/db');
  const load = async () => { vi.resetModules(); db = await import('../src/store/db'); };
  beforeEach(async () => { store = fakeStorage(133e6); vi.stubGlobal('indexedDB', store.indexedDB); vi.stubGlobal('IDBKeyRange', { bound: (lo: string, hi: string) => ({ lo, hi }) }); vi.spyOn(console, 'error').mockImplementation(() => {}); await load(); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  const entry = (id: string, cells: number, columns: number): any => {
    const grid = { ox: 0, oy: 0, oz: 0, dx: 1, dy: 1, dz: 1, nx: cells, ny: 1, nz: 1 };
    const attrs = Array.from({ length: columns }, (_, i) => ({ kind: 'grade', meta: { field: `f${i}`, label: '', unit: '', sg: 0, method: '' }, result: { kind: 'grade', grid, values: new Float32Array(cells).fill(i + 1), meshes: [], categories: [], proportions: [] } }));
    return { id, name: id, attrs, density: new Float32Array(cells).fill(2), result: attrs[0].result, meta: attrs[0].meta, kind: 'grade' };
  };
  const project = (models: unknown[]): Project => ({ id: 'p', name: 'P', created: 0, updated: 0, crs: null, collars: [], surveys: [], tables: [], style: { categoryColors: {}, numericRanges: {} }, models }) as unknown as Project;
  const main = () => store.dbs.get('drillhole-studio')!.get('p'), parts = () => store.dbs.get('coreline-blocks');

  it('keeps large models apart, writes them once, and puts them back in their place', async () => {
    const p = project([entry('a', 10, 1), entry('big', 7e6, 5), entry('z', 10, 1)]);
    await db.saveProject(p);
    expect(main().models.map((m: any) => m.id)).toEqual(['a', 'z']); // all that earlier versions look at
    expect(parts()!.size).toBe(6);
    store.writes.length = 0;
    await Promise.all([db.saveProject(p), db.saveProject(p)]);
    expect(store.writes).toEqual(['drillhole-studio:p', 'drillhole-studio:p']);
    await load();
    const back = (await db.loadProject('p'))!, big = back.models![1] as any;
    expect((back.models as any[]).map((m) => m.id)).toEqual(['a', 'big', 'z']);
    expect('bigModels' in back).toBe(false);
    expect([big.attrs[4].result.values[0], big.attrs[4].result.values.length, big.density[9]]).toEqual([5, 7e6, 2]);
    expect(big.result).toBe(big.attrs[0].result);
    // The model is taken out again: nothing of it stays behind.
    back.models = [back.models![0]];
    await db.saveProject(back);
    expect(parts()!.size).toBe(0);
    expect(main().bigModels).toBeUndefined();
  });
  it('stores smaller projects whole, and deletes everything with the project', async () => {
    await db.saveProject(project([entry('m', 1e6, 5)]));
    expect(main().models).toHaveLength(1);
    expect(parts()?.size ?? 0).toBe(0);
    await db.saveProject(project([entry('big', 7e6, 5)]));
    expect(parts()!.size).toBe(6);
    await db.deleteProject('p');
    expect([parts()!.size, main()]).toEqual([0, undefined]);
  });
});
