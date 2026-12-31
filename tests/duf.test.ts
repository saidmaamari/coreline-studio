import { describe, expect, it } from 'vitest';
import { demSample } from '../src/core/layers';
import type { DemLayer, LinesLayer } from '../src/core/types';
import { readDuf, unsnap } from '../src/io/duf';
import { isLayerFile, readLayerFiles } from '../src/io/layers';

// A small Deswik file, written the way real ones are laid out, with made-up shapes.
const le = (n: number, w = 4) => Array.from({ length: w }, (_, i) => Math.floor(n / 256 ** i) & 255);
const f64 = (v: number[]) => [...new Uint8Array(Float64Array.from(v).buffer)];
const str = (s: string) => [s.length, ...new TextEncoder().encode(s)];
const guid = (n: number) => Array.from({ length: 16 }, () => n);
const style = [0x12, ...le(0x2a7), ...le(0x40d), 0x0e, ...le(0x40f), ...le(0xc3), 0x13, ...le(0x410), 0xfd, 0, 2];
const list = [0x12, ...le(0x3a), ...le(0x9f), 0x0e, ...le(8), ...le(2), 0x12, ...le(0x47), 2, 0x12, ...le(0x47), 0x0c, ...le(9), ...f64([1]), 2, 2];
const extra = [0x1f, ...le(0), ...le(2), ...str('A'), 0x08, 1, 2, ...str('Note'), 0x15, ...str('hi'), 2];
const obj = (kind: number, fields: number[]) => [0x12, ...le(0), ...le(kind), 0x14, ...le(0x0b), 1, 0, ...extra, ...style, ...list, ...fields, 0x01, ...guid(9), 0x1e, ...le(5, 8), 2];
const many = (a: number[], tag: number, size: number) => [0x06, ...le(tag === 0x0e ? 0x1df : 0x1e4), ...le(size), tag, ...a];
const mesh = (p: number[], runs: number[]) => obj(0xce, [...many(runs.flatMap((i) => le(i < 0 ? 2 ** 32 + i : i)), 0x0e, runs.length), ...many(f64(p), 0x1b, p.length / 3)]);
const path = (p: number[], closed: boolean) => obj(0xf2, [...(closed ? [0x0e, ...le(0xf4), ...le(1)] : []), 0x06, ...le(0xf9), ...le(p.length / 3), 0x1c, 0, ...f64(p)]);
const vec = (id: number, p: number[]) => [0x1b, ...le(id), ...f64(p)];

function frame(raw: Uint8Array): Uint8Array {
  const out = [0xff, 6, 0, 0, ...new TextEncoder().encode('sNaPpY')], parts: Uint8Array[] = [];
  for (let i = 0; i < raw.length; i += 65536) { const c = raw.subarray(i, i + 65536), h = new Uint8Array(8 + c.length); h.set([1, ...le(c.length + 4, 3), 0, 0, 0, 0]); h.set(c, 8); parts.push(h); }
  return Uint8Array.from([...out, ...parts.flatMap((q) => Array.from(q))]);
}
function duf(layers: string[], items: { kind: number; layer: number; bytes: number[]; west?: number }[]): Uint8Array {
  const body: number[] = [], idx: number[] = [], push = (b: number[], to = body) => { for (const x of b) to.push(x); };
  layers.forEach((n, i) => push([0x12, ...le(0), ...le(0x529), 0x15, ...le(0x594), ...str(n), 0x19, ...le(0x535), ...guid(i + 1), 0x0f, ...le(0x536), ...le(0x2ff), 2], idx));
  push([0x12, ...le(0), ...le(0x57c), 2]);
  for (const q of items) { const a = body.length; push(q.bytes); push([0x12, ...le(0), ...le(0x529), 0x10, ...le(0x52a), ...le(a, 8), 0x10, ...le(0x540), ...le(body.length, 8), ...(q.west === undefined ? [] : [0x0c, ...le(0x52c), ...f64([q.west])]), 0x0f, ...le(0x536), ...le(q.kind), 0x19, ...le(0x537), ...guid(q.layer + 1), 2], idx); }
  const at = body.length;
  push(idx); push(le(at, 8)); push(le(0, 92));
  return frame(Uint8Array.from(body));
}

describe('Deswik .duf files', () => {
  it('unpacks repeats that overlap themselves', () => {
    const head = [0xff, 6, 0, 0, ...new TextEncoder().encode('sNaPpY')], packed = [10, 2 << 2, 97, 98, 99, (6 << 2) | 2, 3, 0]; // "abc", then 7 bytes from 3 back
    expect(new TextDecoder().decode(unsnap(Uint8Array.from([...head, 0, ...le(packed.length + 4, 3), 0, 0, 0, 0, ...packed])))).toBe('abcabcabca');
  });
  it('gives faces and lines, named by Deswik layer', () => {
    const box = [0, 0, 0, 4, 0, 0, 4, 4, 1, 0, 4, 1], [l] = readDuf(duf(['PIT\\TOP', 'CREST', '_DW_HIDDEN'], [
      { kind: 0xce, layer: 0, bytes: mesh(box, [1, 2, 3, 4, -1]) },
      { kind: 0xf2, layer: 1, bytes: path([0, 0, 5, 1, 0, 5, 1, 1, 5], true) },
      { kind: 0xef, layer: 1, bytes: obj(0xef, [...vec(0xf0, [0, 0, 1]), ...vec(0xf1, [9, 9, 2])]) },
      { kind: 0xef, layer: 2, bytes: obj(0xef, [...vec(0xf0, [0, 0, 1]), ...vec(0xf1, [99, 99, 2])]) },
      { kind: 0x1ef, layer: 1, bytes: obj(0x1ef, []) },
    ]), 'pit.duf', ['#111111', '#222222']) as LinesLayer[];
    expect([l.groupNames, [...l.kinds], [...l.group], [...l.starts]]).toEqual([['PIT\\TOP', 'CREST'], [2, 2, 1, 0], [0, 0, 1, 1], [0, 3, 6, 9, 11]]);
    expect(l.bbox).toEqual([0, 0, 0, 9, 9, 5]);
    expect(l.note).toBe('1 other item in the file left out');
  });
  it('reads faces that have their own colour, hidden edges, and layers missing from the list', () => {
    const p = [0, 0, 0, 4, 0, 0, 4, 4, 1, 0, 4, 1], [l] = readDuf(duf(['A'], [{ kind: 0xce, layer: 7, bytes: mesh(p, [1, 2, 3, 1, 5, 1, -3, 4, 1, 0]) }]), 'pit.duf', ['#111111']) as LinesLayer[];
    expect([[...l.kinds], l.groupNames, l.bbox]).toEqual([[2, 2], ['No layer'], [0, 0, 0, 4, 4, 1]]);
  });
  it('reads the other kind of polyline, with arcs', () => {
    const ring = (kind: number, arcs: number, p: number[], n: number) => obj(kind, [0x0e, ...le(0xf4), ...le(1), 0x06, ...le(0xf9), ...le(n), 0x1c, arcs, ...f64(p)]);
    const read = (b: number[]) => (readDuf(duf(['A'], [{ kind: 0x47, layer: 0, bytes: b }]), 'a.duf', ['#111111']) as LinesLayer[])[0];
    const plain = read(ring(0x47, 0, [0, 0, 5, 2, 0, 5, 2, 2, 6], 3)), round = read(ring(0x47, 1, [0, 0, 5, 1, 2, 0, 5, 1], 2)); // two half circles
    expect([[...plain.kinds], [...plain.xyz]]).toEqual([[1], [0, 0, 5, 2, 0, 5, 2, 2, 6]]);
    expect(round.bbox.map((v) => Math.round(v * 1000) / 1000)).toEqual([0, -1, 5, 2, 1, 5]);
  });
  it('puts lines drawn on a turned plane where Deswik has them', () => {
    const b = obj(0x47, [...vec(0x127, [0, 0, -1]), 0x06, ...le(0xf9), ...le(2), 0x1c, 0, ...f64([-9, 1, -5, -4, 2, -5])]);
    const read = (west: number) => (readDuf(duf(['A'], [{ kind: 0x47, layer: 0, bytes: b, west }]), 'a.duf', ['#111111']) as LinesLayer[])[0];
    expect([...read(4).xyz]).toEqual([9, 1, 5, 4, 2, 5]);
    expect([...read(-9).xyz]).toEqual([-9, 1, -5, -4, 2, -5]);
    expect(() => read(700)).toThrow(/type 71/);
  });
  it('turns a large surface into an elevation grid with the same heights', () => {
    const n = 190, h = (x: number, y: number) => 500 + 0.3 * x - 0.2 * y, p: number[] = [], runs: number[] = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) p.push(500000 + i / 2, 2000000 + j / 2, h(i / 2, j / 2));
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i + 1; if (i > 20 || j > 20) runs.push(a, a + 1, a + n + 1, a, -1, a, a + n + 1, a + n, a, -1); }
    const [d] = readDuf(duf(['SURFACE'], [{ kind: 0xce, layer: 0, bytes: mesh(p, runs) }]), 'top.duf', ['#111111']) as DemLayer[];
    expect([d.kind, d.name, d.nx, d.ny]).toEqual(['dem', 'SURFACE', n, n]);
    for (const [x, y] of [[40.3, 60.2], [94.5, 94.5], [12, 5]]) if (x > 11 || y > 11) expect(demSample(d, 500000 + x, 2000000 + y)).toBeCloseTo(h(x, y), 3);
    expect(d.z[0]).toBeNaN(); // the hole stays a hole
  });
  it('explains files it cannot use', async () => {
    const read = (b: Uint8Array) => readLayerFiles(new File([b as BlobPart], 'Pit top.DUF'), { crs: null, extent: null });
    expect(isLayerFile('Pit top.DUF')).toBe(true);
    await expect(read(new TextEncoder().encode('something else'))).rejects.toThrow(/save the surface as DXF/);
    await expect(read(duf(['A'], [{ kind: 0x152, layer: 0, bytes: obj(0x152, []) }]))).rejects.toThrow(/points only/);
    const good = duf(['A'], [{ kind: 0xce, layer: 0, bytes: mesh([0, 0, 0, 1, 0, 0, 1, 1, 1], [1, 2, 3, 1, -1]) }]);
    await expect(read(good.subarray(0, good.length - 40))).rejects.toThrow(/cut short/);
    await expect(read(duf(['A'], [{ kind: 0xce, layer: 0, bytes: mesh([0, 0, 0, 1, 0, 0, 1, 1, 1], [1, 2, 9, 1, -1]) }]))).rejects.toThrow(/cannot be read/);
    await expect(read(duf(['A'], [{ kind: 0x1ef, layer: 0, bytes: obj(0x1ef, []) }]))).rejects.toThrow(/1 object of a type that cannot be read here \(type 495\)/);
    await expect(read(duf(['A', 'B'], []))).rejects.toThrow(/2 layers but nothing drawn/);
  });
});
