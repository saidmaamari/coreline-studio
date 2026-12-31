// One CAD file holds many things: solids, surfaces, polygons, lines. This finds the single ones in it and measures them.
import type { LinesLayer } from '../core/types';
import { leg, type P3 } from '../core/ruler';
import { solidFrom, solidsIn, type Solid } from './solids';

/** Part of a dataset that was clicked. Without `group` and `item` it is the whole file. */
export interface Piece {
  /** The map layer or block model it belongs to. */
  id: string;
  /** A layer inside the CAD file. */
  group?: number;
  /** A line, or the first face of a body. */
  item?: number;
  /** A sample. */
  row?: number;
  /** Where a block model was clicked. */
  at?: P3;
  /** The data it points into. When that was changed since, the piece means nothing any more. */
  of?: unknown;
}
export type Box3 = [number, number, number, number, number, number];

export interface Measured {
  /** Open lines, closed lines, faces, and bodies made of faces that touch. */
  lines: number; closedLines: number; faces: number; bodies: number;
  /** Faces when each is split into triangles. */
  triangles: number;
  corners: number;
  box: Box3 | null;
  /** Heights follow the ground, because the file has none. */
  onGround: boolean;
  /** Of all lines, along them. */
  length: number;
  /** Inside closed lines: flat on the map, and along the plane they lie in. */
  areaMap: number; areaPlane: number;
  /** Of all faces, and what they cover on the map. */
  surface: number; cover: number;
  /** Ground inside bodies that are closed. Null when none is. */
  volume: number | null; closedBodies: number;
  /** Edges where the faces leave a hole. */
  gaps: number;
  /** How an open surface lies: dip and dip direction, degrees. */
  dip: number | null; dipDir: number | null;
  /** From the start to the end of one open line. */
  way: { azimuth: number | null; slope: number } | null;
}

export interface Bodies {
  /** For each face, the first face of its body; -1 for lines. */
  body: Int32Array;
  /** Faces of each body, by its first face. */
  items: Map<number, number[]>;
  /** For each vertex of a face, a number shared by all that lie in the same place. */
  corner: Int32Array;
}

const found = new WeakMap<Float64Array, Bodies>();

/** Faces that share a corner, to the millimetre, within one CAD layer. */
export function bodiesIn(l: LinesLayer): Bodies {
  const had = found.get(l.xyz);
  if (had) return had;
  const n = l.starts.length - 1, total = l.xyz.length / 3, corner = new Int32Array(total).fill(-1), body = new Int32Array(n).fill(-1);
  // Corners in the same place, found with an open hash table: files can have millions of them.
  let size = 16;
  while (size < total * 2) size *= 2;
  const table = new Int32Array(size).fill(-1), mask = size - 1, r = (v: number) => Math.round(v * 1000) + 0; // + 0: no minus zero
  const up = new Int32Array(n), root = (a: number) => { while (up[a] !== a) { up[a] = up[up[a]]; a = up[a]; } return a; };
  const owner = new Int32Array(total).fill(-1), groupAt = new Int32Array(total);
  for (let k = 0; k < n; k++) {
    up[k] = k;
    if (l.kinds[k] !== 2) continue;
    for (let v = l.starts[k]; v < l.starts[k + 1]; v++) {
      const x = r(l.xyz[3 * v]), y = r(l.xyz[3 * v + 1]), z = r(l.xyz[3 * v + 2]), g = l.group[k];
      groupAt[v] = g;
      let i = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663) ^ Math.imul(z | 0, 83492791) ^ Math.imul(g, 2654435)) & mask;
      for (;;) {
        const q = table[i];
        if (q < 0) { table[i] = v; corner[v] = v; owner[v] = k; break; }
        if (groupAt[q] === g && r(l.xyz[3 * q]) === x && r(l.xyz[3 * q + 1]) === y && Object.is(r(l.xyz[3 * q + 2]), z)) { corner[v] = q; const a = root(owner[q]), b = root(k); if (a !== b) up[Math.max(a, b)] = Math.min(a, b); break; }
        i = (i + 1) & mask;
      }
    }
  }
  const items = new Map<number, number[]>(), perGroup = new Map<number, { faces: number; bodies: Set<number> }>();
  for (let k = 0; k < n; k++) {
    if (l.kinds[k] !== 2) continue;
    const b = body[k] = root(k), g = perGroup.get(l.group[k]) ?? { faces: 0, bodies: new Set<number>() };
    g.faces++; g.bodies.add(b);
    perGroup.set(l.group[k], g);
  }
  // Faces that do not meet at their corners would all be bodies of their own. Then the CAD layer is taken as one.
  const loose = new Map<number, number>();
  for (const [g, q] of perGroup) if (q.bodies.size > 20 && q.faces < q.bodies.size * 2) loose.set(g, [...q.bodies][0]);
  for (let k = 0; k < n; k++) {
    if (body[k] < 0) continue;
    const b = body[k] = loose.get(l.group[k]) ?? body[k], list = items.get(b);
    if (list) list.push(k); else items.set(b, [k]);
  }
  const out = { body, items, corner };
  found.set(l.xyz, out);
  return out;
}

/** The piece that a clicked line or face belongs to. A pit design is one thing, so there it is the whole file. */
export function pieceAt(l: LinesLayer, item: number): Piece {
  if (l.pit || !(item >= 0) || item >= l.starts.length - 1) return { id: l.id };
  return { id: l.id, group: l.group[item], item: l.kinds[item] === 2 ? bodiesIn(l).body[item] : item };
}

/** Lines and faces of one piece, or all of them. */
export function itemsOf(l: LinesLayer, p?: Piece | null): number[] {
  const n = l.starts.length - 1, out: number[] = [];
  if (p?.item !== undefined) return p.item < n ? (l.kinds[p.item] === 2 ? bodiesIn(l).items.get(p.item) ?? [] : [p.item]) : [];
  for (let k = 0; k < n; k++) if (p?.group === undefined || l.group[k] === p.group) out.push(k);
  return out;
}
/** Lines and faces of several pieces, each once. No pieces: the whole file. */
export const itemsOfAll = (l: LinesLayer, list: Piece[]): number[] => (list.length === 1 ? itemsOf(l, list[0]) : list.length ? [...new Set(list.flatMap((p) => itemsOf(l, p)))] : itemsOf(l));

/** Indexes of the CAD layers that hold anything. */
export function usedGroups(l: LinesLayer): number[] {
  const on = new Set<number>();
  for (let k = 0; k < l.starts.length - 1; k++) on.add(l.group[k]);
  return [...on].sort((a, b) => a - b);
}

const RAD = 180 / Math.PI;
const known = new WeakMap<Float64Array, Map<string, Measured>>();
/** Heights looked up at most this many times: on the ground of drill holes each one takes a while. */
const LOOKS = 3000;

/** Everything that can be measured of one or more pieces. `ground` gives heights where the file has none. */
export function measure(l: LinesLayer, pieces: Piece[] = [], ground?: (x: number, y: number) => number): Measured {
  let kept = known.get(l.xyz);
  if (!kept) known.set(l.xyz, (kept = new Map()));
  const key = pieces.map((p) => `${p.group ?? ''}:${p.item ?? ''}`).sort().join('|'), old = kept.get(key);
  if (old && !old.onGround) return old; // the ground can change, the file cannot
  const m = work(l, itemsOfAll(l, pieces), ground);
  if (kept.size > 400) kept.clear();
  kept.set(key, m);
  return m;
}

function work(l: LinesLayer, items: number[], ground?: (x: number, y: number) => number): Measured {
  const m: Measured = { lines: 0, closedLines: 0, faces: 0, bodies: 0, triangles: 0, corners: 0, box: null, onGround: false, length: 0, areaMap: 0, areaPlane: 0, surface: 0, cover: 0, volume: null, closedBodies: 0, gaps: 0, dip: null, dipDir: null, way: null };
  const box: Box3 = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], at = l.xyz;
  let count = 0;
  for (const k of items) count += l.starts[k + 1] - l.starts[k];
  const step = Math.max(1, Math.ceil(count / LOOKS)), bare = (z: number) => l.draped || Number.isNaN(z);
  const wide = (x: number, y: number, z: number) => { if (x < box[0]) box[0] = x; if (x > box[3]) box[3] = x; if (y < box[1]) box[1] = y; if (y > box[4]) box[4] = y; if (z < box[2]) box[2] = z; if (z > box[5]) box[5] = z; };
  let seen = 0;
  /** A vertex with its height. Where heights come from the ground of a big file, only some are looked up. */
  const point = (v: number): P3 => {
    const x = at[3 * v], y = at[3 * v + 1], z = at[3 * v + 2];
    if (!bare(z)) return [x, y, z];
    m.onGround = true;
    return [x, y, ground && seen++ % step === 0 ? ground(x, y) : NaN];
  };
  const { body, corner } = items.some((k) => l.kinds[k] === 2) ? bodiesIn(l) : { body: null, corner: null };
  const bodies = new Set<number>(), corners = new Set<number>(), nrm = [0, 0, 0];
  for (const k of items) {
    const a = l.starts[k], b = l.starts[k + 1], kind = l.kinds[k];
    if (b <= a) continue;
    if (kind === 2) {
      m.faces++; bodies.add(body![k]);
      const p0 = [at[3 * a], at[3 * a + 1], at[3 * a + 2]], z0 = p0[2] || 0;
      for (let v = a; v < b; v++) { corners.add(corner![v]); const q = point(v); wide(q[0], q[1], q[2]); }
      for (let v = a + 1; v + 1 < b; v++) {
        const ux = at[3 * v] - p0[0], uy = at[3 * v + 1] - p0[1], uz = (at[3 * v + 2] || 0) - z0, wx = at[3 * v + 3] - p0[0], wy = at[3 * v + 4] - p0[1], wz = (at[3 * v + 5] || 0) - z0;
        const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, s = nz < 0 ? -1 : 1;
        m.triangles++; m.surface += Math.hypot(nx, ny, nz) / 2; m.cover += Math.abs(nz) / 2;
        nrm[0] += nx * s; nrm[1] += ny * s; nrm[2] += nz * s;
      }
      continue;
    }
    if (kind === 1) m.closedLines++; else m.lines++;
    m.corners += b - a;
    const first = point(a);
    let last = first, run = 0, nx = 0, ny = 0, nz = 0;
    wide(...first);
    const to = (q: P3) => {
      const dz = q[2] - last[2];
      run += Math.hypot(q[0] - last[0], q[1] - last[1], l.draped || !Number.isFinite(dz) ? 0 : dz);
      const ux = last[0] - first[0], uy = last[1] - first[1], uz = last[2] - first[2] || 0, wx = q[0] - first[0], wy = q[1] - first[1], wz = q[2] - first[2] || 0;
      nx += uy * wz - uz * wy; ny += uz * wx - ux * wz; nz += ux * wy - uy * wx;
      last = q;
    };
    for (let v = a + 1; v < b; v++) { const q = point(v); wide(...q); to(q); }
    if (kind === 1) { to(first); m.areaMap += Math.abs(nz) / 2; m.areaPlane += l.draped ? Math.abs(nz) / 2 : Math.hypot(nx, ny, nz) / 2; }
    else if (items.length === 1 && b - a > 1) { const g = leg(first, l.draped || !Number.isFinite(first[2] + last[2]) ? [last[0], last[1], first[2] || 0] : last); m.way = { azimuth: g.azimuth, slope: l.draped ? NaN : g.slope }; }
    m.length += run;
  }
  m.bodies = bodies.size; m.corners += corners.size;
  if (m.faces) {
    const s = solids(l, bodies);
    m.closedBodies = s.closed; m.volume = s.closed ? s.volume : null; m.gaps = s.gaps;
    const n = Math.hypot(nrm[0], nrm[1], nrm[2]);
    if (!s.closed && n > 0 && m.surface > 0) { m.dip = Math.acos(Math.min(1, Math.abs(nrm[2]) / n)) * RAD; m.dipDir = Math.hypot(nrm[0], nrm[1]) / n < 1e-6 ? null : (Math.atan2(nrm[0], nrm[1]) * RAD + 360) % 360; }
  }
  if (box[0] <= box[3]) m.box = box;
  return m;
}

const made = new WeakMap<Float64Array, Map<number, Solid>>();
function trianglesOf(l: LinesLayer, items: number[]): Float64Array {
  const out: number[] = [];
  for (const k of items) if (l.kinds[k] === 2) for (let a = l.starts[k], i = a + 1; i + 1 < l.starts[k + 1]; i++) for (const q of [a, i, i + 1]) out.push(l.xyz[3 * q], l.xyz[3 * q + 1], l.xyz[3 * q + 2]);
  return Float64Array.from(out);
}
/** One body as a solid. */
export function bodySolid(l: LinesLayer, body: number): Solid {
  let all = made.get(l.xyz);
  if (!all) made.set(l.xyz, (all = new Map()));
  let s = all.get(body);
  if (!s) {
    const g = l.group[body], { items } = bodiesIn(l), list = items.get(body) ?? [];
    let alone = true;
    for (const [b] of items) if (b !== body && l.group[b] === g) { alone = false; break; }
    // The only body of its CAD layer was measured already when it was drawn.
    s = (alone && solidsIn(l).find((q) => q.name === l.groupNames[g] && q.tris.length)) || solidFrom(l.groupNames[g], l.groupColors[g], trianglesOf(l, list));
    all.set(body, s);
  }
  return s;
}
/** Volume of the closed ones among some bodies. A CAD layer taken whole is measured as one, so a hole inside a solid counts as a hole. */
function solids(l: LinesLayer, bodies: Set<number>): { closed: number; volume: number; gaps: number } {
  const out = { closed: 0, volume: 0, gaps: 0 }, by = new Map<number, number[]>(), { items: all } = bodiesIn(l);
  for (const b of bodies) { const g = l.group[b]; by.set(g, [...(by.get(g) ?? []), b]); }
  if (l.draped) return out; // laid on the ground, so it holds nothing
  const inGroup = new Map<number, number>();
  for (const b of all.keys()) inGroup.set(l.group[b], (inGroup.get(l.group[b]) ?? 0) + 1);
  for (const [g, list] of by) {
    if (list.length > 1 && list.length === inGroup.get(g)) {
      const names = l.groupNames.filter((n) => n === l.groupNames[g]).length, s = names === 1 ? solidsIn(l).find((q) => q.name === l.groupNames[g]) : undefined;
      if (s?.closed) { out.closed += list.length; out.volume += s.volume; continue; }
      if (s && list.length > 500) { out.gaps += s.gaps; continue; }
    }
    for (const b of list) { const s = bodySolid(l, b); if (s.closed) { out.closed++; out.volume += s.volume; } else out.gaps += s.gaps; }
  }
  return out;
}

export type FeatureKind = 'Solid' | 'Surface' | 'Polygon' | 'Line';
export interface Feature extends Measured { piece: Piece; group: string; kind: FeatureKind }
/** Every single thing in the file, in the order of the file. */
export function featuresOf(l: LinesLayer, ground?: (x: number, y: number) => number): Feature[] {
  const out: Feature[] = [], { body } = bodiesIn(l);
  for (let k = 0; k < l.starts.length - 1; k++) {
    if (l.kinds[k] === 2 && body[k] !== k) continue;
    const piece: Piece = { id: l.id, group: l.group[k], item: k }, m = work(l, itemsOf(l, piece), ground);
    out.push({ ...m, piece, group: l.groupNames[l.group[k]], kind: l.kinds[k] === 2 ? (m.closedBodies ? 'Solid' : 'Surface') : l.kinds[k] === 1 ? 'Polygon' : 'Line' });
  }
  return out;
}

/** The file without some of its lines and faces. CAD layers keep their numbers, so what is switched off stays off. */
export function withoutItems(l: LinesLayer, drop: Iterable<number>): Pick<LinesLayer, 'xyz' | 'starts' | 'kinds' | 'group' | 'bbox'> {
  const gone = new Set(drop), keep: number[] = [];
  for (let k = 0; k < l.starts.length - 1; k++) if (!gone.has(k)) keep.push(k);
  const starts = new Uint32Array(keep.length + 1), box: Box3 = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  keep.forEach((k, i) => { starts[i + 1] = starts[i] + l.starts[k + 1] - l.starts[k]; });
  const xyz = new Float64Array(3 * starts[keep.length]);
  keep.forEach((k, i) => xyz.set(l.xyz.subarray(3 * l.starts[k], 3 * l.starts[k + 1]), 3 * starts[i]));
  for (let i = 0; i < xyz.length; i++) { const d = i % 3; if (xyz[i] < box[d]) box[d] = xyz[i]; if (xyz[i] > box[d + 3]) box[d + 3] = xyz[i]; }
  if (box[2] > box[5]) { box[2] = 0; box[5] = 0; } // every height came from the ground
  return { xyz, starts, kinds: Uint8Array.from(keep, (k) => l.kinds[k]), group: Uint16Array.from(keep, (k) => l.group[k]), bbox: box };
}
