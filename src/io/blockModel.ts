// Read a block model CSV (Leapfrog and plain centroid files) into a regular grid.
import { fromGrid } from '../core/grid';
import type { GridDef } from '../model/engine';
import { findTurn, halfTurn, tryTurn, type Turned } from './turn';

export interface BlockCsv { headers: string[]; delimiter: string; /** Character offset where data rows start. */ start: number; preamble: string; text: string; sample: string[][]; /** Rows from all over the file, to see what each column holds. */ spread: string[][] }
export interface BlockMap { x: number; y: number; z: number; dx: number; dy: number; dz: number; density: number; /** Columns of data to read. */ attrs: AttrColumn[] } // column index, -1 = not in the file
export interface AttrColumn { col: number; kind: 'numeric' | 'categorical'; /** Numbers are multiplied by this, to change units. */ factor?: number }
export interface ReadAttr extends AttrColumn { values: Float32Array; /** Rock codes; a block holds the index, or -1. */ categories: string[] }
export interface ReadBlocks { grid: GridDef; attrs: ReadAttr[]; density: Float32Array | null; rows: number; negatives: number; overlaps: number; subBlocked: boolean; /** Azimuth written in the file when the blocks themselves lie at another one. */ otherAzimuth: number | null }

const MAX_CELLS = 12_000_000, MAX_VALUES = 60_000_000, MAX_CODES = 250;
const EMPTY = /^(|-+|n\/?a|nan|null|none|-99(\.0+)?|-999(\.0+)?|-9999(\.0+)?)$/i;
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
      const f: BlockCsv = { headers, delimiter, start: Math.min(text.length, e + 1), preamble: text.slice(0, pos), text, sample: [], spread: [] };
      let p = f.start;
      for (let k = 0; k < 40 && p < text.length; k++) { let q = text.indexOf('\n', p); if (q < 0) q = text.length; const c = cells(text.slice(p, q), delimiter); if (c.length > 3) f.sample.push(c); p = q + 1; }
      for (let k = 0; k < 400; k++) { // whole lines at even steps
        let q = k ? text.indexOf('\n', f.start + Math.floor(((text.length - f.start) * k) / 400)) + 1 : f.start;
        if (k && !q) break;
        q = Math.max(q, f.start);
        let e2 = text.indexOf('\n', q); if (e2 < 0) e2 = text.length;
        const c = cells(text.slice(q, e2), delimiter);
        if (c.length > 3) f.spread.push(c);
      }
      return f;
    }
    pos = e + 1;
  }
  return null;
}

export function autoBlockMap(f: BlockCsv): BlockMap {
  const find = (r: RegExp) => f.headers.findIndex((q) => r.test(q));
  const m: BlockMap = { x: find(NAMES.x), y: find(NAMES.y), z: find(NAMES.z), dx: find(NAMES.dx), dy: find(NAMES.dy), dz: find(NAMES.dz), density: find(NAMES.density), attrs: [] };
  m.attrs = dataColumns(f, m);
  return m;
}

/** Every column that describes the rock: grades as numbers, logging as codes. Whole numbers under a name like Rock or Zone are codes. */
export function dataColumns(f: BlockCsv, m: Omit<BlockMap, 'attrs'>): AttrColumn[] {
  const used = new Set([m.x, m.y, m.z, m.dx, m.dy, m.dz, m.density]);
  return f.headers.flatMap((name, col): AttrColumn[] => {
    if (used.has(col) || !name || /^(i|j|k|ijk|record|index|id|block_?id|parent.*|volume|vol|tonnes|tonnage)$/i.test(name)) return [];
    const v = f.spread.map((r) => r[col] ?? '').filter((q) => !EMPTY.test(q));
    if (!v.length) return [];
    const nums = v.every((q) => Number.isFinite(Number(q)));
    const codes = !nums || (/lith|rock|geol|weath|oxid|zone|dom|code|class|categ|cat$|type|slope/i.test(name) && v.every((q) => Number.isInteger(Number(q))));
    return !codes ? [{ col, kind: 'numeric' }] : new Set(v).size <= MAX_CODES ? [{ col, kind: 'categorical' }] : [];
  });
}

/** A grade: named after an element, or with a grade unit. */
export function isGrade(name: string): boolean {
  return unitIn(name) !== null || /grade/i.test(name) || /^(cu|au|ag|fe|s|as|zn|pb|mo|ni|co|cr|mn|mg|ca|al|si|ti|p|k|na|u|w|sn|sb|bi|cd|hg|pt|pd|li|copper|gold|silver|iron|zinc|lead|nickel|cobalt|sulphur|sulfur|arsenic|al2o3|sio2|cao|mgo|tio2|p2o5|loi)([^a-z0-9].*)?$/i.test(name);
}
/** How many of the columns a browser can hold for this many blocks. */
export function columnsThatFit(f: BlockCsv): number {
  const lines = f.sample.length ? f.sample.reduce((n, r) => n + r.join(',').length + 1, 0) / f.sample.length : 1;
  return Math.max(1, Math.floor(MAX_VALUES / (1.5 * Math.max(1, (f.text.length - f.start) / lines))));
}

/** Unit written in a column name, or null. */
export function unitIn(name: string): string | null {
  return /(pct|percent|perc|%)/i.test(name) ? '%' : /ppb/i.test(name) ? 'ppb' : /ppm/i.test(name) ? 'ppm' : /(g\/t|gpt|g_t)(?![a-z])/i.test(name) ? 'g/t' : null;
}
const PPM: Record<string, number> = { '%': 1e4, ppm: 1, 'g/t': 1, ppb: 1e-3 };
/** What to multiply by to go from one unit to another; null when either is not a known grade unit. */
export function unitFactor(from: string | null, to: string | null): number | null {
  const a = PPM[(from ?? '').toLowerCase().trim()], b = PPM[(to ?? '').toLowerCase().trim()];
  return a && b ? a / b : null;
}
const SAME: Record<string, string> = { copper: 'cu', gold: 'au', silver: 'ag', molybdenum: 'mo', zinc: 'zn', lead: 'pb', iron: 'fe', nickel: 'ni', cobalt: 'co', sulphur: 's', sulfur: 's', lithology: 'lith', rock: 'lith', rocktype: 'lith', rockcode: 'lith', geology: 'lith', geol: 'lith', lithcode: 'lith', weath: 'weathering', weathered: 'weathering', oxidation: 'weathering', oxide: 'weathering', oxid: 'weathering' };
/** Name without its unit, so Cu_pct, CU % and Copper all read as cu. */
export function plainName(name: string): string {
  const k = name.toLowerCase().replace(/(pct|percent|perc|%|ppm|ppb|g\/t|gpt|g_t$)/g, '').replace(/[^a-z0-9]/g, '');
  return SAME[k] ?? k;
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
/** Quarter turns leave the blocks square to north. */
const offSquare = (a: number) => Math.abs(a - Math.round(a / 90) * 90), square = (a: number) => offSquare(a) < 1e-6;
/** Rotation written in a description header or its .txt companion, other than quarter turns. */
export function statedRotation(header: string): string | null {
  for (const m of header.matchAll(ROT)) if (!square(parseFloat(m[2]))) return `${m[1].toLowerCase()} ${m[2]}`;
  return null;
}
/** The azimuth (bearing in Surpac and Vulcan) written there, in degrees. */
export function statedAzimuth(header: string): number | null {
  for (const m of header.matchAll(ROT)) if (/azimuth|bearing|rotation/i.test(m[1])) return parseFloat(m[2]);
  return null;
}

/**
 * How the blocks are turned about the vertical; null when they are square to north.
 * The positions decide, because programs do not agree on angles: a stated azimuth is tried first, either way round, and used only when all blocks fit it.
 */
function turnOf(c: Parameters<typeof tryTurn>[0], header: string): Turned | null {
  const said = statedRotation(header), az = statedAzimuth(header);
  // Turned by an odd quarter from what is stated, the same rows are found with X and Y swapped; block sizes tell which is right.
  if (az !== null && !square(az)) for (const a of [az, -az, az - 90, -az - 90]) { const t = tryTurn(c, halfTurn(a)); if (t) return t; }
  const found = tryTurn(c, 0) ?? findTurn(c, az);
  if (found?.rot === 0) {
    if (said) throw new Error(`The file says this model is rotated (${said}), but its blocks are listed in unrotated positions, so they cannot be put in the right place. Export it with real-world block centres.`);
    return null;
  }
  return found;
}

function spacing(v: Float64Array): number {
  const u = Float64Array.from(new Set(Array.from(v, (q) => Math.round(q * 1000) / 1000))).sort();
  let d = Infinity;
  for (let i = 1; i < u.length; i++) d = Math.min(d, u[i] - u[i - 1]);
  return d;
}

/** `side`: text of the description file that came with the CSV. */
export function readBlocks(f: BlockCsv, m: BlockMap, side = ''): ReadBlocks {
  if (m.x < 0 || m.y < 0 || m.z < 0) throw new Error('Choose the X, Y and Z columns.');
  if (!m.attrs.length) throw new Error('Choose at least one column of data.');
  let n = 0;
  for (let p = f.start; p < f.text.length;) { let e = f.text.indexOf('\n', p); if (e < 0) e = f.text.length; if (e > p + 1) n++; p = e + 1; }
  const cols = [m.x, m.y, m.z, m.dx, m.dy, m.dz].map((c) => (c >= 0 ? new Float64Array(n) : null));
  const vals = m.attrs.map(() => new Float32Array(n)), codes = m.attrs.map(() => new Map<string, number>()), den = m.density >= 0 ? new Float32Array(n) : null;
  let k = 0, negatives = 0;
  const grade = m.attrs.map((a) => isGrade(f.headers[a.col]));
  const num = (s: string | undefined) => (s === undefined || s === '' ? NaN : Number(s));
  for (let p = f.start; p < f.text.length;) {
    let e = f.text.indexOf('\n', p);
    if (e < 0) e = f.text.length;
    const c = e > p + 1 ? cells(f.text.slice(p, e), f.delimiter) : null;
    p = e + 1;
    if (!c || !Number.isFinite(num(c[m.x])) || !Number.isFinite(num(c[m.y])) || !Number.isFinite(num(c[m.z]))) continue;
    [m.x, m.y, m.z, m.dx, m.dy, m.dz].forEach((q, i) => { const a = cols[i]; if (a) a[k] = num(c[q]); });
    m.attrs.forEach((a, i) => {
      const s = c[a.col] ?? '';
      if (a.kind === 'numeric') {
        let v = num(s);
        if (v < 0 && (grade[i] || EMPTY.test(s))) { negatives++; v = NaN; } // -99, -999 and similar mean "no estimate"; a loss or a level below zero is real
        vals[i][k] = v * (a.factor ?? 1);
        return;
      }
      if (EMPTY.test(s)) { vals[i][k] = -1; return; }
      let q = codes[i].get(s);
      if (q === undefined) codes[i].set(s, (q = codes[i].size));
      if (q >= MAX_CODES) throw new Error(`"${f.headers[a.col]}" has more than ${MAX_CODES} different codes. Read it as numbers, or leave it out.`);
      vals[i][k] = q;
    });
    if (den) { const d = num(c[m.density]); den[k] = d > 0 ? d : NaN; }
    k++;
  }
  if (k < 2) throw new Error('No blocks found in this file.');
  const [x, y, Z] = cols.slice(0, 3).map((a) => a!.subarray(0, k)), header = `${f.preamble}\n${side}`;
  const turned = turnOf({ x, y, z: Z, dx: cols[3]?.subarray(0, k) ?? null, dy: cols[4]?.subarray(0, k) ?? null }, header), X = turned?.u ?? x, Y = turned?.v ?? y;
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
  if (total * m.attrs.length > MAX_VALUES) throw new Error(`${m.attrs.length} columns on ${Math.round(total / 1e6)} million cells is more than a browser can hold. Untick some columns and try again.`);
  const grid: GridDef = { ox: ax.lo + ax.cell / 2, oy: ay.lo + ay.cell / 2, oz: az.lo + az.cell / 2, nx: ax.n, ny: ay.n, nz: az.n, dx: ax.cell, dy: ay.cell, dz: az.cell };
  if (turned) { const [px, py] = turned.pivot; [grid.ox, grid.oy] = fromGrid({ ox: px, oy: py, rot: turned.rot }, px + grid.ox, py + grid.oy); grid.rot = turned.rot; }
  const values = m.attrs.map((a) => new Float32Array(total).fill(a.kind === 'numeric' ? NaN : -1)), density = den ? new Float32Array(total).fill(NaN) : null;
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
      for (let a = 0; a < vals.length; a++) values[a][at] = vals[a][i];
      if (density && den) density[at] = den[i];
    }
  }
  if (bad) throw new Error('These blocks do not sit on one straight grid. The model is probably tilted (rotated by dip, plunge or pitch), or its sub-blocks have free heights. Export it without tilt, with regular or octree blocks.');
  const known = density?.some((d) => d > 0) ?? false;
  const said = statedAzimuth(header), differs = turned && said !== null && offSquare(said - turned.rot) > 0.05 && offSquare(said + turned.rot) > 0.05;
  return { otherAzimuth: differs ? said : null, grid, attrs: m.attrs.map((a, i) => ({ ...a, values: values[i], categories: [...codes[i].keys()] })), density: known ? density : null, rows: k, negatives, overlaps, subBlocked: ax.big > ax.cell * 1.01 || ay.big > ay.cell * 1.01 || az.big > az.cell * 1.01 };
}
