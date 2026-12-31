// Closed wireframes (ore zones, rock units) turned into blocks, so a reserve model that arrives as a DXF or OBJ can be measured.
import type { LinesLayer } from '../core/types';
import { toGrid } from '../core/grid';
import { classOf, type BlockSource, type VolumeReport } from '../core/mine';
import type { GridDef } from '../model/engine';

export interface Solid { name: string; color: string; /** Three corners per triangle, x y z each. */ tris: Float64Array; /** Every edge joins exactly two triangles, so inside and outside are certain. */ closed: boolean; volume: number; box: [number, number, number, number, number, number]; /** Edges that do not join exactly two triangles: where it is open. */ gaps: number }

const MM = 1000;

/** One solid per layer name that has faces. Faces with more than three corners are split. */
export function solidsOf(l: LinesLayer): Solid[] {
  const by = l.groupNames.map(() => [] as number[]);
  for (let k = 0; k < l.starts.length - 1; k++) {
    if (l.kinds[k] !== 2) continue;
    const a = l.starts[k], out = by[l.group[k]];
    for (let i = a + 1; i + 1 < l.starts[k + 1]; i++) for (const q of [a, i, i + 1]) out.push(l.xyz[3 * q], l.xyz[3 * q + 1], l.xyz[3 * q + 2]);
  }
  return by.flatMap((t, g) => (t.length ? [solidFrom(l.groupNames[g], l.groupColors[g], Float64Array.from(t))] : []));
}

/** What some triangles make together: whether they close around ground, and how much of it. */
export function solidFrom(name: string, color: string, t: Float64Array): Solid {
  const ids = new Map<string, number>(), box: Solid['box'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const at = (i: number, p = t) => { const k = `${Math.round(p[i] * MM)},${Math.round(p[i + 1] * MM)},${Math.round(p[i + 2] * MM)}`; let v = ids.get(k); if (v === undefined) ids.set(k, (v = ids.size)); return v; };
  const edges = new Map<string, number>(), keep: number[] = [];
  for (let i = 0; i < t.length; i += 9) {
    const v = [at(i), at(i + 3), at(i + 6)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue; // a face squashed to a line
    keep.push(i);
    for (const [a, b] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]) { const k = a < b ? `${a},${b}` : `${b},${a}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
  }
  const tris = new Float64Array(keep.length * 9);
  keep.forEach((i, n) => tris.set(t.subarray(i, i + 9), n * 9));
  for (let i = 0; i < tris.length; i++) { const d = i % 3; box[d] = Math.min(box[d], tris[i]); box[d + 3] = Math.max(box[d + 3], tris[i]); }
  let gaps = 0;
  for (const n of edges.values()) if (n % 2) gaps++;
  const closed = keep.length > 3 && !gaps;
  return { name, color, tris, closed, gaps, volume: closed ? exact(tris, at) ?? enclosed(tris) : 0, box };
}

/** Exact volume of closed bodies whose faces all look the same way; null when they do not, or when one body may lie inside another. */
function exact(t: Float64Array, id: (i: number, p: Float64Array) => number): number | null {
  const way = new Map<string, number>(), up = new Map<number, number>();
  const root = (a: number): number => { let r = a; while ((up.get(r) ?? r) !== r) r = up.get(r)!; up.set(a, r); return r; };
  const parts: { at: number; i: number; six: number }[] = [];
  for (let i = 0; i < t.length; i += 9) {
    const v = [id(i, t), id(i + 3, t), id(i + 6, t)];
    for (const [a, b] of [[v[0], v[1]], [v[1], v[2]], [v[2], v[0]]]) { const k = a < b ? `${a},${b}` : `${b},${a}`; way.set(k, (way.get(k) ?? 0) + (a < b ? 1 : -1)); up.set(root(a), root(b)); }
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = Array.from(t.subarray(i, i + 9), (q, k) => q - t[k % 3]); // from a near origin: mine coordinates are large
    parts.push({ at: v[0], i, six: ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx) });
  }
  for (const n of way.values()) if (n) return null;
  const by = new Map<number, { six: number; b: number[] }>();
  for (const q of parts) {
    const r = root(q.at);
    let c = by.get(r);
    if (!c) by.set(r, (c = { six: 0, b: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] }));
    c.six += q.six;
    for (let k = 0; k < 9; k++) { const d = k % 3; c.b[d] = Math.min(c.b[d], t[q.i + k]); c.b[d + 3] = Math.max(c.b[d + 3], t[q.i + k]); }
  }
  const all = [...by.values()];
  if (all.length > 60 || all.some((a, i) => all.some((c, j) => j > i && [0, 1, 2].every((d) => a.b[d] < c.b[d + 3] - 1e-6 && c.b[d] < a.b[d + 3] - 1e-6)))) return null;
  return all.reduce((v, c) => v + Math.abs(c.six) / 6, 0);
}

/** Volume by even-odd columns of 1/200 of its width, which holds whatever way round the faces were drawn. */
function enclosed(t: Float64Array): number {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i += 3) { b[0] = Math.min(b[0], t[i]); b[1] = Math.min(b[1], t[i + 1]); b[2] = Math.max(b[2], t[i]); b[3] = Math.max(b[3], t[i + 1]); }
  const n = 200, dx = (b[2] - b[0]) / n, dy = (b[3] - b[1]) / n;
  let v = 0;
  columns(t, { ox: b[0] + dx / 2, oy: b[1] + dy / 2, dx, dy, nx: n, ny: n }, (_c, z) => { for (let i = 0; i + 1 < z.length; i += 2) v += z[i + 1] - z[i]; });
  return v * dx * dy;
}

/** Heights at which the vertical line through each column centre crosses the surface, sorted. */
function columns(t: Float64Array, g: { ox: number; oy: number; dx: number; dy: number; nx: number; ny: number }, each: (column: number, z: number[]) => void) {
  const hits = new Map<number, number[]>(), ex = g.dx * 1.234e-5, ey = g.dy * 2.345e-5; // a hair off centre, so no line runs exactly along an edge
  for (let i = 0; i < t.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = t.subarray(i, i + 9), area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(area) < 1e-12) continue; // vertical face
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - g.ox) / g.dx)), i1 = Math.min(g.nx - 1, Math.ceil((Math.max(ax, bx, cx) - g.ox) / g.dx));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - g.oy) / g.dy)), j1 = Math.min(g.ny - 1, Math.ceil((Math.max(ay, by, cy) - g.oy) / g.dy));
    for (let j = j0; j <= j1; j++) for (let q = i0; q <= i1; q++) {
      const x = g.ox + q * g.dx + ex, y = g.oy + j * g.dy + ey;
      const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (u < 0 || w < 0 || u + w > 1) continue;
      const k = j * g.nx + q, z = az + u * (bz - az) + w * (cz - az), h = hits.get(k);
      if (h) h.push(z); else hits.set(k, [z]);
    }
  }
  for (const [k, z] of hits) each(k, z.sort((p, q) => p - q));
}

/** Says for any point whether it is inside a closed solid. Faces are sorted by place first, so many points are quick. */
export function insideOf(s: Solid): (x: number, y: number, z: number) => boolean {
  const t = s.tris, [x0, y0, z0, x1, y1, z1] = s.box, n = Math.max(1, Math.min(200, Math.ceil(Math.sqrt(t.length / 18)))), dx = (x1 - x0) / n || 1, dy = (y1 - y0) / n || 1, cells: number[][] = Array.from({ length: n * n }, () => []);
  const at = (v: number, o: number, d: number) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / d)));
  for (let i = 0; i < t.length; i += 9) {
    const a = at(Math.min(t[i], t[i + 3], t[i + 6]), x0, dx), b = at(Math.max(t[i], t[i + 3], t[i + 6]), x0, dx), c = at(Math.min(t[i + 1], t[i + 4], t[i + 7]), y0, dy), d = at(Math.max(t[i + 1], t[i + 4], t[i + 7]), y0, dy);
    for (let j = c; j <= d; j++) for (let k = a; k <= b; k++) cells[j * n + k].push(i);
  }
  const ex = dx * 1.234e-6, ey = dy * 2.345e-6; // a hair off, so no line runs exactly along an edge
  return (px, py, z) => {
    if (px < x0 || px > x1 || py < y0 || py > y1 || z < z0 || z > z1) return false;
    const x = px + ex, y = py + ey;
    let above = 0;
    for (const i of cells[at(py, y0, dy) * n + at(px, x0, dx)]) {
      const ax = t[i], ay = t[i + 1], bx = t[i + 3], by = t[i + 4], cx = t[i + 6], cy = t[i + 7], area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(area) < 1e-12) continue; // upright face
      const u = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area, w = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
      if (u >= 0 && w >= 0 && u + w <= 1 && t[i + 2] + u * (t[i + 5] - t[i + 2]) + w * (t[i + 8] - t[i + 2]) > z) above++;
    }
    return above % 2 === 1;
  };
}

/** Blocks around solids, on whole multiples of the block size. */
export function gridAround(s: Solid[], size: number): GridDef {
  const lo = [0, 1, 2].map((d) => Math.floor(Math.min(...s.map((q) => q.box[d])) / size) * size), hi = [0, 1, 2].map((d) => Math.ceil(Math.max(...s.map((q) => q.box[d + 3])) / size) * size);
  const n = lo.map((v, d) => Math.max(1, Math.round((hi[d] - v) / size)));
  return { ox: lo[0] + size / 2, oy: lo[1] + size / 2, oz: lo[2] + size / 2, nx: n[0], ny: n[1], nz: n[2], dx: size, dy: size, dz: size };
}

/**
 * Code of the solid each block centre is in, -1 for none. Solids inside others win, because the small ones are put in last.
 * `code[i]` is the code of solid i.
 */
export function blocksFrom(s: Solid[], code: number[], g: GridDef): Float32Array {
  const out = new Float32Array(g.nx * g.ny * g.nz).fill(-1), n = g.nx * g.ny;
  for (const i of s.map((_, k) => k).sort((a, b) => s[b].volume - s[a].volume)) {
    if (!s[i].closed || code[i] < 0) continue;
    const t = g.rot ? s[i].tris.slice() : s[i].tris;
    if (g.rot) for (let q = 0; q < t.length; q += 3) [t[q], t[q + 1]] = toGrid(g, t[q], t[q + 1]);
    columns(t, g, (c, z) => {
      for (let q = 0; q + 1 < z.length; q += 2) for (let k = Math.max(0, Math.ceil((z[q] - g.oz) / g.dz)); k <= Math.min(g.nz - 1, Math.floor((z[q + 1] - g.oz) / g.dz)); k++) out[k * n + c] = code[i];
    });
  }
  return out;
}

/** Wavefront OBJ as a layer of faces, one group per object. */
export function linesFromObj(text: string, name: string, id: string, palette: string[]): LinesLayer {
  const v: number[] = [], xyz: number[] = [], starts = [0], group: number[] = [], names: string[] = [];
  let g = -1;
  const use = (s: string) => { const q = s.trim() || 'Solid'; g = names.indexOf(q); if (g < 0) g = names.push(q) - 1; };
  for (const raw of text.split('\n')) {
    const p = raw.trim().split(/\s+/);
    if (p[0] === 'v') v.push(+p[1], +p[2], +p[3]);
    else if (p[0] === 'o' || p[0] === 'g') use(p.slice(1).join(' '));
    else if (p[0] === 'f' && p.length > 3) {
      if (g < 0) use('Solid');
      for (const q of p.slice(1)) { const i = parseInt(q, 10), k = (i < 0 ? v.length / 3 + i : i - 1) * 3; xyz.push(v[k], v[k + 1], v[k + 2]); }
      starts.push(xyz.length / 3); group.push(g);
    }
  }
  if (!group.length || xyz.some((q) => !Number.isFinite(q))) throw new Error('No faces found in this OBJ');
  const b: LinesLayer['bbox'] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let i = 0; i < xyz.length; i++) { const d = i % 3; b[d] = Math.min(b[d], xyz[i]); b[d + 3] = Math.max(b[d + 3], xyz[i]); }
  return { id, kind: 'lines', name: name.replace(/\.[^.]+$/, ''), source: name, visible: true, opacity: 1, xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts), kinds: new Uint8Array(group.length).fill(2), group: Uint16Array.from(group), groupNames: names, groupColors: names.map((_, i) => palette[i % palette.length]), draped: false, bbox: b };
}

const known = new WeakMap<Float64Array, Solid[]>();
/** Solids of a dataset, worked out once for each shape. */
export function solidsIn(l: LinesLayer): Solid[] {
  if (l.draped) return [];
  let s = known.get(l.xyz);
  if (!s) known.set(l.xyz, (s = l.kinds.includes(2) ? solidsOf(l) : []));
  return s;
}
export const closedIn = (l: LinesLayer): Solid[] => solidsIn(l).filter((s) => s.closed);

/** Volume of a solid between two elevations: exact when it lies between them, otherwise from 200 × 200 upright lines. */
export function volumeBetween(s: Solid, lo: number, hi: number): number {
  if (lo <= s.box[2] + 1e-9 && hi >= s.box[5] - 1e-9) return s.volume;
  const n = 200, dx = (s.box[3] - s.box[0]) / n, dy = (s.box[4] - s.box[1]) / n;
  let v = 0;
  columns(s.tris, { ox: s.box[0] + dx / 2, oy: s.box[1] + dy / 2, dx, dy, nx: n, ny: n }, (_c, z) => { for (let i = 0; i + 1 < z.length; i += 2) v += Math.max(0, Math.min(hi, z[i + 1]) - Math.max(lo, z[i])); });
  return v * dx * dy;
}

/**
 * Volumes per class of a block model inside a closed solid, between two elevations. Upright lines cut the solid, at least 150 across
 * it, and each block counts for the length of line inside it. Heights are exact; what is left of the sideways error is taken out by
 * scaling to the volume of the solid when blocks fill it.
 */
export function volumeInSolid(m: BlockSource, s: Solid, lo: number, hi: number, breaks: number[]): VolumeReport {
  const g = m.grid, classes = Array.from({ length: breaks.length + 1 }, () => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 })), total = volumeBetween(s, lo, hi);
  const t = s.tris.slice(), b = [Infinity, Infinity, -Infinity, -Infinity], ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2, ez = g.oz - g.dz / 2;
  for (let i = 0; i < t.length; i += 3) {
    [t[i], t[i + 1]] = toGrid(g, t[i], t[i + 1]);
    b[0] = Math.min(b[0], t[i]); b[1] = Math.min(b[1], t[i + 1]); b[2] = Math.max(b[2], t[i]); b[3] = Math.max(b[3], t[i + 1]);
  }
  const i0 = Math.max(0, Math.floor((b[0] - ex) / g.dx)), i1 = Math.min(g.nx - 1, Math.floor((b[2] - ex) / g.dx)), j0 = Math.max(0, Math.floor((b[1] - ey) / g.dy)), j1 = Math.min(g.ny - 1, Math.floor((b[3] - ey) / g.dy));
  const nx = i1 - i0 + 1, ny = j1 - j0 + 1;
  if (nx < 1 || ny < 1) return { classes, total, missing: total };
  const across = Math.min((b[2] - b[0]) / g.dx, (b[3] - b[1]) / g.dy), k = Math.max(1, Math.min(Math.ceil(150 / Math.max(across, 0.1)), Math.floor(Math.sqrt(4e6 / (nx * ny))))), dx = g.dx / k, dy = g.dy / k;
  let covered = 0;
  columns(t, { ox: ex + i0 * g.dx + dx / 2, oy: ey + j0 * g.dy + dy / 2, dx, dy, nx: nx * k, ny: ny * k }, (c, z) => {
    const ix = i0 + Math.floor((c % (nx * k)) / k), iy = j0 + Math.floor(Math.floor(c / (nx * k)) / k);
    for (let q = 0; q + 1 < z.length; q += 2) {
      const from = Math.max(lo, z[q]), to = Math.min(hi, z[q + 1]);
      for (let iz = Math.max(0, Math.floor((from - ez) / g.dz)); iz < g.nz && ez + iz * g.dz < to; iz++) {
        const h = Math.min(to, ez + (iz + 1) * g.dz) - Math.max(from, ez + iz * g.dz), i = (iz * g.ny + iy) * g.nx + ix, v = m.values[i];
        if (h <= 0 || Number.isNaN(v)) continue;
        const vol = h * dx * dy, o = classes[classOf(breaks, v)], d = m.density?.[i];
        o.volume += vol; o.metal += vol * v; covered += vol;
        if (d !== undefined && d > 0) { o.mass += vol * d; o.massVolume += vol; o.massMetal += vol * d * v; }
      }
    }
  });
  if (covered > 0 && Math.abs(covered / total - 1) < 0.01) {
    const f = total / covered;
    for (const o of classes) { o.volume *= f; o.metal *= f; o.mass *= f; o.massVolume *= f; o.massMetal *= f; }
    covered = total;
  }
  return { classes, total, missing: Math.max(0, total - covered) };
}

export interface DxfPart { name: string; tris?: Float64Array; lines?: { xyz: ArrayLike<number>; closed: boolean }[] }
/** DXF R12 with a 3DFACE for each triangle and a 3D polyline for each line, one CAD layer per part. Mining and CAD packages read it as wireframes and strings. */
export function solidsDxf(list: DxfPart[]): string {
  const o: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'], used = new Set<string>();
  for (const s of list) {
    const base = s.name.normalize('NFKD').replace(/[^\w$-]+/g, '_').slice(0, 26) || 'SOLID';
    let name = base;
    for (let n = 2; used.has(name.toUpperCase()); n++) name = `${base}_${n}`;
    used.add(name.toUpperCase());
    const t = s.tris ?? [];
    for (let i = 0; i < t.length; i += 9) {
      o.push('0', '3DFACE', '8', name);
      [0, 3, 6, 6].forEach((k, c) => { for (let d = 0; d < 3; d++) o.push(String((d + 1) * 10 + c), t[i + k + d].toFixed(4)); });
    }
    for (const l of s.lines ?? []) {
      o.push('0', 'POLYLINE', '8', name, '66', '1', '10', '0', '20', '0', '30', '0', '70', l.closed ? '9' : '8');
      for (let i = 0; i < l.xyz.length; i += 3) o.push('0', 'VERTEX', '8', name, '10', l.xyz[i].toFixed(4), '20', l.xyz[i + 1].toFixed(4), '30', (Number.isFinite(l.xyz[i + 2]) ? l.xyz[i + 2] : 0).toFixed(4), '70', '32');
      o.push('0', 'SEQEND', '8', name);
    }
  }
  return `${[...o, '0', 'ENDSEC', '0', 'EOF'].join('\r\n')}\r\n`;
}
/** Everything in a dataset, one part for each of its groups. */
export function partsOf(l: LinesLayer): DxfPart[] {
  const out = l.groupNames.map((g): DxfPart & { t: number[] } => ({ name: l.groupNames.length > 1 ? `${l.name}_${g}` : l.name, t: [], lines: [] }));
  for (let k = 0; k < l.starts.length - 1; k++) {
    const p = out[l.group[k]], a = l.starts[k], b = l.starts[k + 1];
    if (l.kinds[k] !== 2) p.lines!.push({ xyz: l.xyz.subarray(3 * a, 3 * b), closed: l.kinds[k] === 1 });
    else for (let i = a + 1; i + 1 < b; i++) for (const q of [a, i, i + 1]) p.t.push(l.xyz[3 * q], l.xyz[3 * q + 1], l.xyz[3 * q + 2]);
  }
  return out.filter((p) => p.t.length || p.lines!.length).map(({ name, t, lines }) => ({ name, tris: Float64Array.from(t), lines }));
}
