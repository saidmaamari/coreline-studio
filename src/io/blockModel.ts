// Read a block model CSV (Leapfrog and plain centroid files) into a regular grid.
import type { GridDef } from '../model/engine';

export interface BlockCsv { headers: string[]; delimiter: string; /** Character offset where data rows start. */ start: number; preamble: string; text: string; sample: string[][] }
export interface BlockMap { x: number; y: number; z: number; dx: number; dy: number; dz: number; value: number; density: number } // column index, -1 = not in the file
export interface ReadBlocks { grid: GridDef; values: Float32Array; density: Float32Array | null; rows: number; negatives: number; overlaps: number; subBlocked: boolean }

const MAX_CELLS = 12_000_000;
const NAMES: Record<'x' | 'y' | 'z' | 'dx' | 'dy' | 'dz' | 'density', RegExp> = {
  x: /^(x|xc|x_?cent(re|er|roid)?|cent(re|er|roid)_?x|mid_?x|x_?mid|east(ing)?)$/i,
  y: /^(y|yc|y_?cent(re|er|roid)?|cent(re|er|roid)_?y|mid_?y|y_?mid|north(ing)?)$/i,
  z: /^(z|zc|z_?cent(re|er|roid)?|cent(re|er|roid)_?z|mid_?z|z_?mid|rl|elev(ation)?)$/i,
  dx: /^(dx|xinc|x_?(size|dim|length|len)|(size|dim)_?x|block_?size_?x)$/i,
  dy: /^(dy|yinc|y_?(size|dim|length|len)|(size|dim)_?y|block_?size_?y)$/i,
  dz: /^(dz|zinc|z_?(size|dim|length|len)|(size|dim)_?z|block_?size_?z)$/i,
  density: /^(density|dens|sg|bulk_?density|bd)([_ (].*)?$/i,
};

const cells = (line: string, d: string) => line.split(d).map((c) => c.trim().replace(/^"|"$/g, ''));

/** Find the header row (skipping any description lines on top). Returns null when the file has no X, Y, Z columns. */
export function openBlockCsv(raw: string): BlockCsv | null {
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  let pos = 0;
  for (let n = 0; n < 200 && pos < text.length; n++) {
    let e = text.indexOf('\n', pos);
    if (e < 0) e = text.length;
    const line = text.slice(pos, e).replace(/\r$/, '').replace(/^#\s*/, '');
    const delimiter = [',', ';', '\t'].map((d) => ({ d, n: line.split(d).length })).sort((a, b) => b.n - a.n)[0].d;
    const headers = cells(line, delimiter);
    const has = (r: RegExp) => headers.some((q) => r.test(q));
    if (headers.length >= 4 && has(NAMES.x) && has(NAMES.y) && has(NAMES.z)) {
      const f: BlockCsv = { headers, delimiter, start: Math.min(text.length, e + 1), preamble: text.slice(0, pos), text, sample: [] };
      let p = f.start;
      for (let k = 0; k < 40 && p < text.length; k++) { let q = text.indexOf('\n', p); if (q < 0) q = text.length; const c = cells(text.slice(p, q), delimiter); if (c.length > 3) f.sample.push(c); p = q + 1; }
      return f;
    }
    pos = e + 1;
  }
  return null;
}

export function autoBlockMap(f: BlockCsv): BlockMap {
  const find = (r: RegExp) => f.headers.findIndex((q) => r.test(q));
  const m: BlockMap = { x: find(NAMES.x), y: find(NAMES.y), z: find(NAMES.z), dx: find(NAMES.dx), dy: find(NAMES.dy), dz: find(NAMES.dz), density: find(NAMES.density), value: -1 };
  m.value = valueColumns(f, m)[0] ?? -1;
  return m;
}

/** Numeric columns that can be a grade. */
export function valueColumns(f: BlockCsv, m: BlockMap): number[] {
  const used = new Set([m.x, m.y, m.z, m.dx, m.dy, m.dz, m.density]);
  return f.headers.map((_, i) => i).filter((i) => !used.has(i) && !/^(i|j|k|ijk|index|id|parent.*|volume|vol)$/i.test(f.headers[i]) && f.sample.some((r) => r[i] !== '' && Number.isFinite(Number(r[i]))));
}

/** Drill data files also have X, Y, Z sometimes; a block model has no hole ID or From/To. */
export function looksLikeBlockModel(f: BlockCsv | null): boolean {
  if (!f || f.headers.some((q) => /^(from|to|depth|hole.*|bhid|dhid|collar.*)$/i.test(q))) return false;
  const m = autoBlockMap(f);
  if (m.dx >= 0 && m.dy >= 0) return true;
  const xs = new Set(f.sample.map((r) => r[m.x])), zs = new Set(f.sample.map((r) => r[m.z]));
  return f.sample.length > 20 && Math.min(xs.size, zs.size) < f.sample.length / 3; // centroids repeat along rows and columns
}

const ROT = /(azimuth|bearing|dip|plunge|pitch|rotation)[^\d\n-]{0,40}(-?\d+(?:\.\d+)?)/gi;
/** Non-zero rotation written in a description header or its .txt companion. */
export function statedRotation(header: string): string | null {
  for (const m of header.matchAll(ROT)) if (Math.abs(parseFloat(m[2])) > 1e-6) return `${m[1].toLowerCase()} ${m[2]}`;
  return null;
}

function spacing(v: Float64Array): number {
  const u = Float64Array.from(new Set(Array.from(v, (q) => Math.round(q * 1000) / 1000))).sort();
  let d = Infinity;
  for (let i = 1; i < u.length; i++) d = Math.min(d, u[i] - u[i - 1]);
  return d;
}

export function readBlocks(f: BlockCsv, m: BlockMap): ReadBlocks {
  const rot = statedRotation(f.preamble);
  if (rot) throw new Error(`This block model is rotated (${rot}). Only unrotated models can be read for now.`);
  if (m.x < 0 || m.y < 0 || m.z < 0 || m.value < 0) throw new Error('Choose the X, Y, Z and grade columns.');
  let n = 0;
  for (let p = f.start; p < f.text.length;) { let e = f.text.indexOf('\n', p); if (e < 0) e = f.text.length; if (e > p + 1) n++; p = e + 1; }
  const cols = [m.x, m.y, m.z, m.dx, m.dy, m.dz].map((c) => (c >= 0 ? new Float64Array(n) : null));
  const val = new Float32Array(n), den = m.density >= 0 ? new Float32Array(n) : null;
  let k = 0, negatives = 0;
  const num = (s: string | undefined) => (s === undefined || s === '' ? NaN : Number(s));
  for (let p = f.start; p < f.text.length;) {
    let e = f.text.indexOf('\n', p);
    if (e < 0) e = f.text.length;
    const c = e > p + 1 ? cells(f.text.slice(p, e), f.delimiter) : null;
    p = e + 1;
    if (!c || !Number.isFinite(num(c[m.x])) || !Number.isFinite(num(c[m.y])) || !Number.isFinite(num(c[m.z]))) continue;
    [m.x, m.y, m.z, m.dx, m.dy, m.dz].forEach((q, i) => { const a = cols[i]; if (a) a[k] = num(c[q]); });
    let v = num(c[m.value]);
    if (v < 0) { negatives++; v = NaN; } // -99, -999 and similar mean "no estimate"
    val[k] = v;
    if (den) { const d = num(c[m.density]); den[k] = d > 0 ? d : NaN; }
    k++;
  }
  if (k < 2) throw new Error('No blocks found in this file.');
  const [X, Y, Z] = cols.slice(0, 3).map((a) => a!.subarray(0, k));
  const axis = (pos: Float64Array, size: Float64Array | null) => {
    let cell = Infinity, big = 0;
    if (size) for (let i = 0; i < k; i++) { if (size[i] > 0) { cell = Math.min(cell, size[i]); big = Math.max(big, size[i]); } }
    else { cell = spacing(pos); big = cell; }
    if (!Number.isFinite(cell) || cell <= 0) throw new Error('Could not work out the block size. Export the model with its block sizes (dX, dY, dZ columns).');
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < k; i++) { const s = (size ? size[i] : cell) / 2; lo = Math.min(lo, pos[i] - s); hi = Math.max(hi, pos[i] + s); }
    return { cell, big, lo, n: Math.round((hi - lo) / cell) };
  };
  const ax = axis(X, cols[3]?.subarray(0, k) ?? null), ay = axis(Y, cols[4]?.subarray(0, k) ?? null), az = axis(Z, cols[5]?.subarray(0, k) ?? null);
  const total = ax.n * ay.n * az.n;
  if (total > MAX_CELLS) throw new Error(`This model covers ${Math.round(total / 1e6)} million cells of ${ax.cell} × ${ay.cell} × ${az.cell} m, more than a browser can hold. Export only the blocks around your pit and try again.`);
  const grid: GridDef = { ox: ax.lo + ax.cell / 2, oy: ay.lo + ay.cell / 2, oz: az.lo + az.cell / 2, nx: ax.n, ny: ay.n, nz: az.n, dx: ax.cell, dy: ay.cell, dz: az.cell };
  const values = new Float32Array(total).fill(NaN), density = den ? new Float32Array(total).fill(NaN) : null;
  const seen = new Uint8Array(total);
  let bad = 0, overlaps = 0;
  const span = (pos: number, size: number, a: { lo: number; cell: number }): [number, number] => {
    const s = (pos - size / 2 - a.lo) / a.cell, c = size / a.cell, i = Math.round(s), q = Math.round(c);
    if (Math.abs(s - i) > 0.05 || Math.abs(c - q) > 0.05 || q < 1) bad++;
    return [i, Math.max(1, q)];
  };
  for (let i = 0; i < k; i++) {
    const [i0, ni] = span(X[i], cols[3] ? cols[3][i] : ax.cell, ax), [j0, nj] = span(Y[i], cols[4] ? cols[4][i] : ay.cell, ay), [l0, nl] = span(Z[i], cols[5] ? cols[5][i] : az.cell, az);
    for (let l = l0; l < Math.min(az.n, l0 + nl); l++) for (let j = j0; j < Math.min(ay.n, j0 + nj); j++) for (let q = i0; q < Math.min(ax.n, i0 + ni); q++) {
      const at = (l * ay.n + j) * ax.n + q;
      if (seen[at]) overlaps++;
      seen[at] = 1;
      values[at] = val[i];
      if (density && den) density[at] = den[i];
    }
  }
  if (bad) throw new Error('These blocks do not sit on one straight grid. The model is probably rotated, or its sub-blocks have free heights. Export it unrotated, with regular or octree blocks.');
  const known = density?.some((d) => d > 0) ?? false;
  return { grid, values, density: known ? density : null, rows: k, negatives, overlaps, subBlocked: ax.big > ax.cell * 1.01 || ay.big > ay.cell * 1.01 || az.big > az.cell * 1.01 };
}
