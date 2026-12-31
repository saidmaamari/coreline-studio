// Read surfaces and lines from a Deswik .duf file. The format has no public description; this follows what real files hold.
//
// The file is Snappy framed. Inside is a list of objects made of tagged fields: a tag byte (the type of the value), a field number,
// then the value. Tag 0x12 opens an object and 0x02 closes it. An index at the end gives each object's place, kind and layer.
import type { DemLayer, LinesLayer, MapLayer } from '../core/types';
import { newId } from '../store/db';
import { drawArcs } from './arcs';

const MAX_BYTES = 1.5e9, MAX_FACES = 400_000, GRID_FROM = 60_000, GRID_MAX = 1536; // cells on the long side
const UNKNOWN = 'this Deswik file is laid out in a way that cannot be read here. In Deswik, save the surface as DXF, then add that file.';
const fail = (why = UNKNOWN): never => { throw new Error(why); };

/** Undo Snappy framing: chunks of up to 64 KB, each packed or plain. */
export function unsnap(d: Uint8Array): Uint8Array {
  if (d.length < 10 || String.fromCharCode(...d.subarray(4, 10)) !== 'sNaPpY') fail();
  const size = (p: number): [number, number] => { let n = 0, m = 1; for (let k = 0; k < 5; k++) { const c = d[p++]; n += (c & 127) * m; m *= 128; if (c < 128) return [n, p]; } return fail(); };
  const chunks: [boolean, number, number][] = [];
  let total = 0;
  for (let i = 0; i + 4 <= d.length;) {
    const kind = d[i], n = d[i + 1] | (d[i + 2] << 8) | (d[i + 3] << 16), a = i + 8, b = i + 4 + n;
    if (b > d.length) fail('this file is cut short. Copy it again.');
    if (kind === 0) { chunks.push([true, a, b]); total += size(a)[0]; } else if (kind === 1) { chunks.push([false, a, b]); total += b - a; } else if (kind < 0x80) fail();
    if (total > MAX_BYTES) fail('this file is too large for a browser. Save only the surface you need in a new file.');
    i = b;
  }
  const o = new Uint8Array(total);
  let w = 0;
  for (const [packed, a, b] of chunks) {
    if (!packed) { o.set(d.subarray(a, b), w); w += b - a; continue; }
    const [n, from] = size(a), start = w, end = w + n;
    for (let i = from; i < b;) {
      const t = d[i++];
      let len = (t >> 2) + 1, back: number;
      if ((t & 3) === 0) {
        if (len > 60) { const k = len - 60; len = 1; for (let q = 0, m = 1; q < k; q++, m *= 256) len += d[i++] * m; }
        if (i + len > b || w + len > end) fail();
        o.set(d.subarray(i, i + len), w); i += len; w += len;
        continue;
      }
      if ((t & 3) === 1) { len = ((t >> 2) & 7) + 4; back = ((t >> 5) << 8) | d[i++]; } else if ((t & 3) === 2) { back = d[i] | (d[i + 1] << 8); i += 2; } else { back = d[i] + d[i + 1] * 256 + d[i + 2] * 65536 + d[i + 3] * 16777216; i += 4; }
      if (!back || back > w - start || w + len > end) fail();
      for (let q = 0; q < len; q++, w++) o[w] = o[w - back];
    }
    if (w !== end) fail();
  }
  return o;
}

/** Bytes each kind of value takes. */
const WIDTH: Record<number, number> = { 0x03: 16, 0x08: 1, 0x0c: 8, 0x0d: 4, 0x0e: 4, 0x0f: 4, 0x10: 8, 0x11: 8, 0x13: 2, 0x14: 2, 0x16: 4, 0x18: 8, 0x19: 16, 0x1b: 24, 0x1c: 24 };
interface List { count: number; of: number; at: number; /** Each point of a polyline is followed by the bulge of the arc to the next one. */ arcs: boolean }
type Value = number | string | List | Obj | null;
interface Obj { kind: number; f: Map<number, Value> }
const OBJECT = 0x12, END = 0x02, COUNT = 8;
// Kinds of object, and their fields.
const LAYER = 0x2ff, LINE = 0xef, POLYLINES = [0xf2, 0x47], MESH = 0xce, POINTS = 0x152, ENTRY = 0x529;
const F = { place: 0x52a, end: 0x540, kind: 0x536, id: 0x535, layer: 0x537, name: 0x594, faces: 0x1df, corners: 0x1e4, path: 0xf9, closed: 0xf4, facing: 0x127, west: 0x52c, from: 0xf0, to: 0xf1, style: 0x2a7, colour: 0x40e };

class Reader {
  v: DataView;
  constructor(public d: Uint8Array) { this.v = new DataView(d.buffer, d.byteOffset, d.byteLength); }
  text(p: number): [string, number] {
    let n = 0, m = 1, c;
    do { c = this.d[p++]; n += (c & 127) * m; m *= 128; } while (c > 127 && m < 1e10);
    if (!(p + n <= this.d.length)) fail();
    return [new TextDecoder().decode(this.d.subarray(p, p + n)), p + n];
  }
  value(t: number, p: number): [Value, number] {
    const v = this.v;
    if (t === 0x15) return this.text(p);
    if (t === 0x07) return [null, p + 4 + v.getUint32(p, true)];
    if (t === 0x06) {
      const count = v.getUint32(p, true), of = this.d[p + 4], poly = of === 0x1c, at = p + (poly ? 6 : 5), arcs = poly && this.d[p + 5] === 1, end = at + count * (arcs ? 32 : WIDTH[of] ?? fail());
      if (poly && this.d[p + 5] > 1) fail();
      if (end > this.d.length) fail();
      return [{ count, of, at, arcs }, end];
    }
    const w = WIDTH[t] ?? fail();
    if (p + w > this.d.length) fail();
    if (t === 0x0c) return [v.getFloat64(p, true), p + w];
    if (t === 0x0e || t === 0x0f) return [v.getInt32(p, true), p + w];
    if (t === 0x08) return [this.d[p], p + w];
    if (t === 0x10 || t === 0x11) return [Number(v.getBigInt64(p, true)), p + w];
    if (t === 0x03 || t === 0x19) return [Array.from(this.d.subarray(p, p + w), (q) => q.toString(16).padStart(2, '0')).join(''), p + w];
    if (t === 0x1b || t === 0x1c) return [{ count: 1, of: t, at: p, arcs: false }, p + w];
    if (t === 0x16) return [`#${Array.from(this.d.subarray(p, p + 3), (q) => q.toString(16).padStart(2, '0')).join('')}`, p + w];
    return [null, p + w];
  }
  /** Fields of the object whose kind has just been read. */
  object(kind: number, p: number, depth = 0): [Obj, number] {
    const f: Obj['f'] = new Map();
    if (depth > 40) fail();
    for (let items = 0; ;) {
      if (p >= this.d.length) fail();
      const t = this.d[p++];
      if (t === END) return [{ kind, f }, p];
      if (t === 0x01) { p += 16; continue; }
      if (t === 0x1e) { p += 8; continue; }
      const id = this.v.getUint32(p, true);
      p += 4;
      if (t === OBJECT) {
        if (items) { items--; p = this.object(id, p, depth + 1)[1]; continue; } // the items of a list have a kind but no field number
        const [o, q] = this.object(this.v.getUint32(p, true), p + 4, depth + 1);
        f.set(id, o); p = q;
      } else if (t === 0x1f) { // named values: name, tag, value, end
        for (let n = this.v.getUint32(p, true), k = ((p += 4), 0); k < n; k++) { p = this.text(p)[1]; p = this.value(this.d[p], p + 1)[1]; if (this.d[p++] !== END) fail(); }
      } else {
        const [x, q] = this.value(t, p);
        if (id === COUNT && t === 0x0e) items = x as number;
        f.set(id, x); p = q;
      }
    }
  }
  /** Object written on its own, at a place given by the index. */
  at(p: number): [Obj, number] {
    if (this.d[p] !== OBJECT || p + 9 > this.d.length) fail();
    return this.object(this.v.getUint32(p + 5, true), p + 9);
  }
  /** Every object in the file, from the index at its end. */
  index(): Map<number, Value>[] {
    const mark = [OBJECT, 0, 0, 0, 0, ENTRY & 255, ENTRY >> 8, 0, 0], d = this.d, is = (p: number) => p >= 0 && p + 9 < d.length && mark.every((b, k) => d[p + k] === b);
    let p = -1;
    for (let q = Math.max(0, d.length - 100); q + 8 <= d.length && p < 0; q++) { const x = Number(this.v.getBigInt64(q, true)); if (is(x)) p = x; }
    for (let q = d.indexOf(OBJECT); p < 0 && q >= 0; q = d.indexOf(OBJECT, q + 1)) if (is(q)) p = q;
    if (p < 0) fail();
    const out: Map<number, Value>[] = [];
    while (is(p)) { const [o, q] = this.at(p); out.push(o.f); p = q; }
    return out;
  }
  /** Three numbers for each point, or four with arcs. */
  points(l: List): Float64Array {
    const at = this.d.byteOffset + l.at;
    return new Float64Array(this.d.buffer.slice(at, at + l.count * (l.arcs ? 32 : 24)) as ArrayBuffer);
  }
  ints(l: List): Int32Array {
    const at = this.d.byteOffset + l.at;
    return new Int32Array(this.d.buffer.slice(at, at + l.count * 4) as ArrayBuffer);
  }
}

const isList = (v: Value | undefined, of: number[]): v is List => typeof v === 'object' && v !== null && 'at' in v && of.includes(v.of);
const isObj = (v: Value | undefined): v is Obj => typeof v === 'object' && v !== null && 'f' in v;

/** Corner numbers of each triangle, from 0. A face is five numbers: four corners from 1 (negative where the edge is hidden), then its colour, -1 for none. */
function triangles(run: Int32Array, corners: number): Uint32Array {
  if (run.length % 5) fail();
  const out = new Uint32Array((run.length / 5) * 6);
  let n = 0;
  for (let i = 0; i < run.length; i += 5) {
    const [a, b, c, d] = [Math.abs(run[i]), Math.abs(run[i + 1]), Math.abs(run[i + 2]), Math.abs(run[i + 3])];
    if (!a || !b || !c || Math.max(a, b, c, d) > corners) fail();
    out[n++] = a - 1; out[n++] = b - 1; out[n++] = c - 1;
    if (d && d !== a && d !== c) { out[n++] = a - 1; out[n++] = c - 1; out[n++] = d - 1; }
  }
  return out.slice(0, n);
}

/** Area seen from above, and how much of it faces one way: 1 for ground, about 0 for a closed solid. */
function seen(p: Float64Array, t: Uint32Array): { area: number; oneWay: number } {
  let all = 0, net = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = 3 * t[i], b = 3 * t[i + 1], c = 3 * t[i + 2], s = ((p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1])) / 2;
    all += Math.abs(s); net += s;
  }
  return { area: all, oneWay: all ? Math.abs(net) / all : 0 };
}

/** A surface as an elevation grid: the height of its triangles at each cell centre, the top one where there are several. */
export function gridOf(p: Float64Array, t: Uint32Array, area: number, name: string, source: string): DemLayer {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const i of t) { const x = p[3 * i], y = p[3 * i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  // Surfaces made from scans are regular: keep their own spacing, so cells fall on their points and heights stay exact.
  const step = [0, 1].map((d) => {
    const w = new Float64Array(t.length / 3);
    for (let i = 0; i < t.length; i += 3) { const a = p[3 * t[i] + d], b = p[3 * t[i + 1] + d], c = p[3 * t[i + 2] + d]; w[i / 3] = Math.max(a, b, c) - Math.min(a, b, c); }
    const mid = w.slice().sort()[w.length >> 1];
    return mid > 0 && w.reduce((n, q) => n + (Math.abs(q - mid) < mid * 0.01 ? 1 : 0), 0) > 0.8 * w.length ? mid : 0;
  });
  const long = Math.max(x1 - x0, y1 - y0) / (GRID_MAX - 1), own = step[0] && step[1] ? Math.min(...step) : Math.sqrt((2 * area) / (t.length / 3)), cell = Math.max(own, long);
  const nx = Math.max(2, Math.round((x1 - x0) / cell) + 1), ny = Math.max(2, Math.round((y1 - y0) / cell) + 1), dx = (x1 - x0) / (nx - 1), dy = (y1 - y0) / (ny - 1), z = new Float32Array(nx * ny).fill(NaN);
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    const [a, b, c] = [3 * t[i], 3 * t[i + 1], 3 * t[i + 2]], ax = (p[a] - x0) / dx, ay = (p[a + 1] - y0) / dy, bx = (p[b] - x0) / dx, by = (p[b + 1] - y0) / dy, cx = (p[c] - x0) / dx, cy = (p[c + 1] - y0) / dy;
    const s = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay), e = 1e-6;
    if (Math.abs(s) < 1e-12) continue; // upright
    for (let j = Math.max(0, Math.ceil(Math.min(ay, by, cy) - e)); j <= Math.min(ny - 1, Math.floor(Math.max(ay, by, cy) + e)); j++) for (let q = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - e)); q <= Math.min(nx - 1, Math.floor(Math.max(ax, bx, cx) + e)); q++) {
      const u = ((q - ax) * (cy - ay) - (cx - ax) * (j - ay)) / s, w = ((bx - ax) * (j - ay) - (q - ax) * (by - ay)) / s;
      if (u < -e || w < -e || u + w > 1 + e) continue;
      const h = p[a + 2] + u * (p[b + 2] - p[a + 2]) + w * (p[c + 2] - p[a + 2]), k = j * nx + q;
      if (!(z[k] >= h)) z[k] = h;
      if (h < zmin) zmin = h; if (h > zmax) zmax = h;
    }
  }
  if (!Number.isFinite(zmin)) fail();
  return { id: newId(), kind: 'dem', name, source, visible: true, opacity: 1, note: `${(t.length / 3).toLocaleString('en-US')} triangles, kept as a grid of ${Math.round(Math.max(dx, dy) * 100) / 100} m`, ox: x0, oy: y0, dx, dy, nx, ny, z, zmin, zmax };
}

/** Surfaces and lines of a .duf file. Large surfaces become elevation grids; everything else keeps its lines and faces, by Deswik layer. */
export function readDuf(file: Uint8Array, source: string, palette: string[], colourOffset = 0): MapLayer[] {
  const r = new Reader(unsnap(file)), all = r.index(), names = new Map<string, string>();
  for (const e of all) if (e.get(F.kind) === LAYER) names.set(String(e.get(F.id)), String(e.get(F.name) ?? ''));
  const out: MapLayer[] = [], base = source.replace(/\.[^.]+$/, ''), xyz: number[] = [], starts = [0], kinds: number[] = [], group: number[] = [], groupNames: string[] = [], groupColors: string[] = [];
  let points = 0, hidden = 0, empty = 0, faces = 0;
  const unread: number[] = []; // kinds of the objects left out
  const box: LinesLayer['bbox'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const e of all) {
    if (!e.has(F.layer)) continue; // styles and symbols are not on a layer
    const kind = Number(e.get(F.kind)), layer = names.get(String(e.get(F.layer))) ?? 'No layer';
    if (/^_DW_/i.test(layer)) { hidden++; continue; }
    if (kind === POINTS) { points++; continue; }
    if (kind !== MESH && kind !== LINE && !POLYLINES.includes(kind)) { unread.push(kind); continue; }
    let f: Obj['f'];
    try { f = r.at(Number(e.get(F.place)))[0].f; } catch { unread.push(kind); continue; } // one odd object does not stop the others
    const style = f.get(F.style), own = isObj(style) ? style.f.get(F.colour) : undefined;
    const add = (p: Float64Array, ids: ArrayLike<number>, as: number) => {
      let g = groupNames.indexOf(layer);
      if (g < 0) { g = groupNames.push(layer) - 1; groupColors.push(typeof own === 'string' ? own : palette[(g + colourOffset) % palette.length]); }
      for (let i = 0; i < ids.length; i++) for (let d = 0; d < 3; d++) { const v = p[3 * ids[i] + d]; if (!Number.isFinite(v)) fail(); xyz.push(v); if (v < box[d]) box[d] = v; if (v > box[d + 3]) box[d + 3] = v; }
      starts.push(xyz.length / 3); kinds.push(as); group.push(g);
    };
    if (kind === MESH) {
      const run = f.get(F.faces), at = f.get(F.corners);
      if (!isList(run, [0x0e]) || !isList(at, [0x1b, 0x1c]) || at.arcs) { unread.push(kind); continue; }
      const p = r.points(at), t = triangles(r.ints(run), at.count);
      if (!t.length) { empty++; continue; }
      if (p.some((v) => !Number.isFinite(v))) fail();
      if (t.length / 3 > GRID_FROM) { const s = seen(p, t); if (s.oneWay > 0.98) { out.push(gridOf(p, t, s.area, layer || base, source)); continue; } }
      faces += t.length / 3;
      if (faces > MAX_FACES) fail(`this file holds more than ${MAX_FACES.toLocaleString('en-US')} faces in solids, more than a browser can show. Save fewer of them in a new file.`);
      for (let i = 0; i < t.length; i += 3) add(p, t.subarray(i, i + 3), 2);
    } else if (kind === LINE) {
      const a = f.get(F.from), b = f.get(F.to);
      if (!isList(a, [0x1b, 0x1c]) || !isList(b, [0x1b, 0x1c])) { unread.push(kind); continue; }
      add(Float64Array.from([...r.points(a), ...r.points(b)]), [0, 1], 0);
    } else {
      const l = f.get(F.path);
      if (!isList(l, [0x1c, 0x1b])) { unread.push(kind); continue; }
      if (l.count < 2) { empty++; continue; }
      const closed = f.get(F.closed) === 1;
      let p = r.points(l), n = l.count;
      if (l.arcs) { // points and bulges
        const c = drawArcs(Array.from({ length: n }, (_, i) => ({ x: p[4 * i], y: p[4 * i + 1], z: p[4 * i + 2], bulge: p[4 * i + 3] })), closed); p = Float64Array.from(c.flatMap((q) => [q.x, q.y, q.z ?? 0])); n = c.length; }
      if (f.has(F.facing)) { // drawn on a turned plane, so points may be mirrored: the west edge in the index tells
        const west = Number(e.get(F.west)), is = (v: number) => Math.abs(v - west) < 0.01, x = p.filter((_, i) => i % 3 === 0);
        if (!is(x.reduce((a, b) => Math.min(a, b)))) {
          if (!is(-x.reduce((a, b) => Math.max(a, b)))) { unread.push(kind); continue; }
          p = p.map((v, i) => (i % 3 === 1 ? v : -v));
        }
      }
      add(p, Array.from({ length: n }, (_, i) => i), closed ? 1 : 0);
    }
  }
  if (kinds.length) {
    const flat = box[2] === 0 && box[5] === 0;
    out.push({ id: newId(), kind: 'lines', name: groupNames.length === 1 && groupNames[0] ? groupNames[0] : base, source, visible: true, opacity: 1, note: flat ? 'no elevations, draped on the topography' : undefined,
      xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts), kinds: Uint8Array.from(kinds), group: Uint16Array.from(group), groupNames, groupColors, draped: flat, bbox: box });
  }
  if (!out.length) {
    if (unread.length) fail(`this Deswik file holds ${unread.length.toLocaleString('en-US')} ${unread.length === 1 ? 'object' : 'objects'} of a type that cannot be read here (type ${[...new Set(unread)].slice(0, 5).join(', ')}). In Deswik, save it as DXF, then add that file.`);
    if (points) fail('this Deswik file holds points only. In Deswik, make a surface from them, then add the file again.');
    fail(`this Deswik file has ${names.size} ${names.size === 1 ? 'layer' : 'layers'} but nothing drawn on them${hidden || empty ? ' that can be shown' : ''}. In Deswik, show the layer with the surface, select the surface, and save it again.`);
  }
  const left = [points ? `${points} point ${points === 1 ? 'cloud' : 'clouds'}` : '', unread.length ? `${unread.length} other ${unread.length === 1 ? 'item' : 'items'}` : ''].filter(Boolean).join(' and ');
  if (left) out[0].note = `${out[0].note ? `${out[0].note}; ` : ''}${left} in the file left out`;
  return out;
}
