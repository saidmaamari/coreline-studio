// Read a block model CSV (Leapfrog and plain centroid files) into a regular grid.
import { fromGrid } from '../core/grid';
import type { GridDef } from '../model/engine';
import { findTurn, halfTurn, tryTurn, type Turned } from './turn';

export interface BlockCsv { headers: string[]; delimiter: string; /** Where data rows start in `text`. */ start: number; preamble: string; text: string; /** Length of the data rows. */ size: number; sample: string[][]; /** Rows from all over the file, to see what each column holds. */ spread: string[][] }
/** The same for a file that is not in memory as a whole. */
export type BlockFile = Omit<BlockCsv, 'text'>;
export interface BlockMap { x: number; y: number; z: number; dx: number; dy: number; dz: number; density: number; /** Columns of data to read. */ attrs: AttrColumn[] } // column index, -1 = not in the file
export interface AttrColumn { col: number; kind: 'numeric' | 'categorical'; /** Numbers are multiplied by this, to change units. */ factor?: number }
export interface ReadAttr extends AttrColumn { values: Float32Array; /** Rock codes; a block holds the index, or -1. */ categories: string[] }
export interface ReadBlocks { grid: GridDef; attrs: ReadAttr[]; density: Float32Array | null; rows: number; negatives: number; overlaps: number; subBlocked: boolean; /** Azimuth written in the file when the blocks themselves lie at another one. */ otherAzimuth: number | null; /** Smallest blocks in the file, when they were combined into larger ones. */ joinedFrom: [number, number, number] | null }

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

export const cells = (line: string, d: string) => line.split(d).map((c) => c.trim().replace(/^"|"$/g, ''));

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
      const f: BlockCsv = { headers, delimiter, start: Math.min(text.length, e + 1), preamble: text.slice(0, pos), text, size: Math.max(0, text.length - e - 1), sample: [], spread: [] };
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

export function autoBlockMap(f: BlockFile): BlockMap {
  const find = (r: RegExp) => f.headers.findIndex((q) => r.test(q));
  const m: BlockMap = { x: find(NAMES.x), y: find(NAMES.y), z: find(NAMES.z), dx: find(NAMES.dx), dy: find(NAMES.dy), dz: find(NAMES.dz), density: find(NAMES.density), attrs: [] };
  m.attrs = dataColumns(f, m);
  return m;
}

/** Every column that describes the rock: grades as numbers, logging as codes. Whole numbers under a name like Rock or Zone are codes. */
export function dataColumns(f: BlockFile, m: Omit<BlockMap, 'attrs'>): AttrColumn[] {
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
export function columnsThatFit(f: BlockFile): number {
  const lines = f.sample.length ? f.sample.reduce((n, r) => n + r.join(',').length + 1, 0) / f.sample.length : 1;
  return Math.max(1, Math.floor(MAX_VALUES / (1.5 * Math.max(1, f.size / lines))));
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

/** Smaller blocks than a browser can hold can be combined into larger ones. */
export interface Combine { cells: number; /** Size of the smallest blocks in the file. */ from: [number, number, number]; to: [number, number, number]; toCells: number; /** Columns that would fit without combining; 0 when none would. */ columns: number }
/** Thrown when a model does not fit. `combine`: how it would. */
export class TooBig extends Error { constructor(message: string, readonly combine: Combine) { super(message); } }

/** Reads one number the way Number() does, without making text of it: large models hold a hundred million of them. */
export function numberAt(b: Uint8Array, s: number, e: number): number {
  if (s >= e) return NaN;
  const from = s, minus = b[s] === 45;
  if (minus) s++;
  let m = 0, digits = 0, point = -1;
  for (; s < e; s++) {
    const c = b[s] - 48;
    if (c >= 0 && c <= 9) { m = m * 10 + c; if (m) digits++; } else if (b[s] === 46 && point < 0) point = s; else break;
  }
  const decimals = point < 0 ? 0 : s - point - 1;
  if (s < e || digits > 15 || decimals > 22 || s - from - (minus ? 1 : 0) - (point < 0 ? 0 : 1) < 1) return Number(textAt(b, from, e));
  if (decimals) m /= 10 ** decimals; // both are exact, so this rounds as Number() does
  return minus ? -m : m;
}
const utf8 = new TextDecoder();
function textAt(b: Uint8Array, s: number, e: number): string {
  let t = '';
  for (let i = s; i < e; i++) { if (b[i] > 127) return utf8.decode(b.subarray(s, e)); t += String.fromCharCode(b[i]); }
  return t;
}
const NL = 10, QUOTE = 34;

/** Takes the rows of a block model piece by piece and keeps only the chosen columns, so the file never has to fit in memory. */
export class BlockReader {
  private room: number;
  private k = 0;
  private negatives = 0;
  private cols: (Float64Array | null)[];
  private vals: Float32Array[];
  private den: Float32Array | null;
  private codes: Map<string, number>[];
  private rest = new Uint8Array(0);
  /** For each column of the file, its place among the chosen ones, or -1. */
  private slot: Int32Array;
  private at: Int32Array;
  private wanted: number[];
  private grade: boolean[];

  /** `f.size` and its sample say how many rows to expect. */
  constructor(private f: Pick<BlockCsv, 'headers' | 'delimiter' | 'preamble' | 'size' | 'sample'>, private m: BlockMap, private side = '') {
    if (m.x < 0 || m.y < 0 || m.z < 0) throw new Error('Choose the X, Y and Z columns.');
    if (!m.attrs.length) throw new Error('Choose at least one column of data.');
    const line = f.sample.length ? f.sample.reduce((n, r) => n + r.join(',').length + 1, 0) / f.sample.length : 40, n = (this.room = Math.ceil((f.size / line) * 1.05) + 100);
    this.cols = [m.x, m.y, m.z, m.dx, m.dy, m.dz].map((c) => (c >= 0 ? new Float64Array(n) : null));
    this.vals = m.attrs.map(() => new Float32Array(n));
    this.codes = m.attrs.map(() => new Map());
    this.den = m.density >= 0 ? new Float32Array(n) : null;
    this.grade = m.attrs.map((a) => isGrade(f.headers[a.col]));
    this.wanted = [...new Set([m.x, m.y, m.z, m.dx, m.dy, m.dz, m.density, ...m.attrs.map((a) => a.col)].filter((c) => c >= 0))].sort((a, b) => a - b);
    this.slot = new Int32Array(this.wanted[this.wanted.length - 1] + 1).fill(-1);
    this.wanted.forEach((c, i) => { this.slot[c] = i; });
    this.at = new Int32Array(this.wanted.length * 2);
  }

  /** The next bytes of the file, cut anywhere. */
  push(piece: Uint8Array): void {
    let b = piece;
    if (this.rest.length) { // finish the row the last piece was cut in
      b = new Uint8Array(this.rest.length + piece.length);
      b.set(this.rest); b.set(piece, this.rest.length);
    }
    const end = b.lastIndexOf(NL) + 1;
    this.rows(b, end);
    this.rest = b.slice(end);
  }

  private grow(): void {
    const n = (this.room = Math.ceil(this.room * 1.3) + 100), more = <T extends Float32Array | Float64Array>(a: T): T => { const q = new (a.constructor as new (n: number) => T)(n); q.set(a); return q; };
    this.cols = this.cols.map((a) => a && more(a));
    for (let i = 0; i < this.vals.length; i++) this.vals[i] = more(this.vals[i]); // one at a time: each frees the last
    this.den &&= more(this.den);
  }

  private rows(b: Uint8Array, end: number): void {
    const { slot, at, m, codes, grade } = this, last = slot.length - 1, d = this.f.delimiter.charCodeAt(0);
    const places = [m.x, m.y, m.z, m.dx, m.dy, m.dz].map((c) => (c >= 0 ? slot[c] * 2 : -1)), dAt = m.density >= 0 ? slot[m.density] * 2 : -1, aAt = m.attrs.map((a) => slot[a.col] * 2);
    const num = (q: number) => numberAt(b, at[q], at[q + 1]);
    // Codes come in long runs, so the last one of each column is tried first.
    const before = m.attrs.map(() => ({ s: 0, e: -1, v: -1 }));
    for (let p = 0; p < end;) {
      const from = p;
      at.fill(0);
      for (let c = 0; c <= last; c++) {
        let e = p;
        while (e < end && b[e] !== d && b[e] !== NL) e++;
        if (slot[c] >= 0) {
          let s = p, q = e;
          while (s < q && b[s] <= 32) s++;
          while (q > s && b[q - 1] <= 32) q--;
          if (s < q && b[s] === QUOTE) s++;
          if (s < q && b[q - 1] === QUOTE) q--;
          at[slot[c] * 2] = s; at[slot[c] * 2 + 1] = q;
        }
        p = e;
        if (e >= end || b[e] === NL) break;
        if (c < last) p++;
      }
      p = b[p] === NL && p < end ? p + 1 : ((q) => (q < 0 || q >= end ? end : q + 1))(b.indexOf(NL, p));
      if (p - from < 3) continue;
      const x = num(places[0]), y = num(places[1]), z = num(places[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
      if (this.k >= this.room) this.grow();
      const { cols, vals, den, k } = this;
      cols[0]![k] = x; cols[1]![k] = y; cols[2]![k] = z;
      for (let i = 3; i < 6; i++) if (places[i] >= 0) cols[i]![k] = num(places[i]);
      for (let i = 0; i < aAt.length; i++) {
        const a = m.attrs[i], s = at[aAt[i]], e = at[aAt[i] + 1];
        if (a.kind === 'numeric') {
          let v = numberAt(b, s, e);
          if (v < 0 && (grade[i] || v === -99 || v === -999 || v === -9999)) { this.negatives++; v = NaN; } // -99, -999 and similar mean "no estimate"; a loss or a level below zero is real
          vals[i][k] = v * (a.factor ?? 1);
          continue;
        }
        const w = before[i];
        let same = e - s === w.e - w.s;
        for (let q = 0; same && q < e - s; q++) same = b[s + q] === b[w.s + q];
        if (!same) {
          const t = textAt(b, s, e);
          let q = EMPTY.test(t) ? -1 : codes[i].get(t);
          if (q === undefined) codes[i].set(t, (q = codes[i].size));
          if (q >= MAX_CODES) throw new Error(`"${this.f.headers[a.col]}" has more than ${MAX_CODES} different codes. Read it as numbers, or leave it out.`);
          w.v = q; w.s = s; w.e = e;
        }
        vals[i][k] = w.v;
      }
      if (den) { const q = num(dAt); den[k] = q > 0 ? q : NaN; }
      this.k++;
    }
  }

  /** Everything read, as a grid. `combine`: put blocks together until they fit, instead of throwing TooBig. Can be called again after TooBig. */
  finish(combine = false): ReadBlocks {
    if (this.rest.length) { const b = new Uint8Array(this.rest.length + 1); b.set(this.rest); b[this.rest.length] = NL; this.rest = new Uint8Array(0); this.rows(b, b.length); }
    const { k, m, cols, den, codes } = this;
    if (k < 2) throw new Error('No blocks found in this file.');
    const [x, y, Z] = cols.slice(0, 3).map((a) => a!.subarray(0, k)), header = `${this.f.preamble}\n${this.side}`;
    const turned = turnOf({ x, y, z: Z, dx: cols[3]?.subarray(0, k) ?? null, dy: cols[4]?.subarray(0, k) ?? null }, header), X = turned?.u ?? x, Y = turned?.v ?? y;
    const axis = (pos: Float64Array, size: Float64Array | null) => {
      let cell = Infinity, big = 0, parent = 0;
      if (size) for (let i = 0; i < k; i++) { if (size[i] > 0) { cell = Math.min(cell, size[i]); if (size[i] > big) { big = size[i]; parent = i; } } }
      else { cell = spacing(pos); big = cell; }
      if (!Number.isFinite(cell) || cell <= 0) throw new Error('Could not work out the block size. Export the model with its block sizes (dX, dY, dZ columns).');
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < k; i++) { const s = (size ? size[i] : cell) / 2; lo = Math.min(lo, pos[i] - s); hi = Math.max(hi, pos[i] + s); }
      return { pos, size, cell, big, lo, n: Math.round((hi - lo) / cell), /** Steps from the first cell to the side of a largest block. */ side: Math.round((pos[parent] - big / 2 - lo) / cell) };
    };
    type Axis = ReturnType<typeof axis>;
    const axes: [Axis, Axis, Axis] = [axis(X, cols[3]?.subarray(0, k) ?? null), axis(Y, cols[4]?.subarray(0, k) ?? null), axis(Z, cols[5]?.subarray(0, k) ?? null)];
    // The place of every block, counted in smallest cells.
    let bad = 0;
    const spans = axes.map((a) => {
      const first = new Int32Array(k), count = new Int32Array(k);
      for (let i = 0; i < k; i++) {
        const size = a.size ? a.size[i] : a.cell, s = (a.pos[i] - size / 2 - a.lo) / a.cell, c = size / a.cell, q = Math.round(c);
        first[i] = Math.round(s); count[i] = Math.max(1, q);
        if (Math.abs(s - first[i]) > 0.05 || Math.abs(c - q) > 0.05 || q < 1) bad++;
      }
      return { first, count };
    });
    if (bad) throw new Error('These blocks do not sit on one straight grid. The model is probably tilted (rotated by dip, plunge or pitch), or its sub-blocks have free heights. Export it without tilt, with regular or octree blocks.');

    const fits = (n: number) => n <= MAX_CELLS && n * m.attrs.length <= MAX_VALUES, fine = axes[0].n * axes[1].n * axes[2].n;
    let by: number[] = [1, 1, 1];
    /** The grid when `by` cells are put together along each axis. Their sides stay on the sides of the largest blocks. */
    const coarse = () => axes.map((a, i) => { const skip = (by[i] - (a.side % by[i])) % by[i]; return { skip, n: Math.ceil((a.n + skip) / by[i]), cell: a.cell * by[i], lo: a.lo - skip * a.cell }; });
    let g = coarse();
    if (!fits(fine)) {
      // Sub-blocks first grow to whole parent blocks, then parents are put together.
      const step = (a: Axis, q: number) => { const r = Math.max(1, Math.round(a.big / a.cell)); if (q >= r) return r * Math.ceil(q / r); while (r % q) q++; return q; };
      for (let q = 2; !fits(g[0].n * g[1].n * g[2].n); q++) { by = axes.map((a) => step(a, q)); g = coarse(); }
      const size = (l: { cell: number }[]) => l.map((a) => Math.round(a.cell * 1000) / 1000) as [number, number, number], M = (n: number) => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} million`;
      const about: Combine = { cells: fine, from: size(axes), to: size(g), toCells: g[0].n * g[1].n * g[2].n, columns: fine <= MAX_CELLS ? Math.floor(MAX_VALUES / fine) : 0 };
      if (!combine) throw new TooBig(about.columns ? `${m.attrs.length} columns on ${M(fine)} cells is more than a browser can hold.` : `This model covers ${M(fine)} cells of ${about.from.join(' × ')} m, more than a browser can hold.`, about);
    }
    const [ax, ay, az] = g, total = ax.n * ay.n * az.n, joined = by.some((q) => q > 1);
    const grid: GridDef = { ox: ax.lo + ax.cell / 2, oy: ay.lo + ay.cell / 2, oz: az.lo + az.cell / 2, nx: ax.n, ny: ay.n, nz: az.n, dx: ax.cell, dy: ay.cell, dz: az.cell };
    if (turned) { const [px, py] = turned.pivot; [grid.ox, grid.oy] = fromGrid({ ox: px, oy: py, rot: turned.rot }, px + grid.ox, py + grid.oy); grid.rot = turned.rot; }

    /** Calls back for each cell a block lies in, with how many of the smallest cells it fills there. */
    const each = (fn: (block: number, cell: number, part: number) => void) => {
      const [sx, sy, sz] = spans, [bx, by_, bz] = by;
      for (let i = 0; i < k; i++) {
        const x0 = sx.first[i] + ax.skip, x1 = x0 + sx.count[i], y0 = sy.first[i] + ay.skip, y1 = y0 + sy.count[i], z0 = sz.first[i] + az.skip, z1 = z0 + sz.count[i];
        for (let l = Math.floor(z0 / bz); l * bz < z1 && l < az.n; l++) {
          const pz = Math.min(z1, (l + 1) * bz) - Math.max(z0, l * bz);
          for (let j = Math.floor(y0 / by_); j * by_ < y1 && j < ay.n; j++) {
            const py = Math.min(y1, (j + 1) * by_) - Math.max(y0, j * by_), row = (l * ay.n + j) * ax.n;
            for (let q = Math.floor(x0 / bx); q * bx < x1 && q < ax.n; q++) fn(i, row + q, pz * py * (Math.min(x1, (q + 1) * bx) - Math.max(x0, q * bx)));
          }
        }
      }
    };
    let overlaps = 0;
    const whole = by[0] * by[1] * by[2], filled = new Uint32Array(total);
    each((_, c, part) => { if (filled[c] + part > whole) overlaps++; filled[c] += part; });
    let density: Float32Array | null = null, known = false;
    if (den) for (let i = 0; i < k && !known; i++) known = den[i] > 0;
    if (den && known) {
      density = new Float32Array(total).fill(NaN);
      const to = density;
      if (!joined) each((i, c) => { to[c] = den[i]; });
      else { // over the whole cell, so tonnes stay as they are where a cell is only partly filled
        const sum = new Float64Array(total);
        each((i, c, part) => { if (den[i] > 0) sum[c] += den[i] * part; });
        for (let c = 0; c < total; c++) if (sum[c] > 0) to[c] = sum[c] / Math.max(whole, filled[c]);
      }
    }
    const attrs = m.attrs.map((a, n): ReadAttr => {
      const from = this.vals[n], values = new Float32Array(total).fill(a.kind === 'numeric' ? NaN : -1);
      if (!joined) each((i, c) => { values[c] = from[i]; });
      else if (a.kind === 'numeric') { // by tonnes, so metal stays as it is; blocks without a density hardly count next to those with one
        const sum = new Float64Array(total), weight = new Float64Array(total);
        each((i, c, part) => { const v = from[i]; if (Number.isNaN(v)) return; const w = part * (known ? (den![i] > 0 ? den![i] : 1e-9) : 1); sum[c] += v * w; weight[c] += w; });
        for (let c = 0; c < total; c++) if (weight[c] > 0) values[c] = sum[c] / weight[c];
      } else { // the code that fills most of the cell
        const size = codes[n].size, part = new Float32Array(total), best = new Float32Array(total);
        let parts = 0;
        const count = new Int32Array(size + 1);
        each((i) => { if (from[i] >= 0) { parts++; count[from[i] + 1]++; } });
        for (let q = 0; q < size; q++) count[q + 1] += count[q];
        const cell = new Int32Array(parts), amount = new Float32Array(parts), put = count.slice();
        each((i, c, p) => { if (from[i] >= 0) { const q = put[from[i]]++; cell[q] = c; amount[q] = p; } });
        for (let q = 0; q < size; q++) {
          for (let i = count[q]; i < count[q + 1]; i++) part[cell[i]] += amount[i];
          for (let i = count[q]; i < count[q + 1]; i++) { const c = cell[i]; if (part[c] > best[c]) { best[c] = part[c]; values[c] = q; } }
          for (let i = count[q]; i < count[q + 1]; i++) part[cell[i]] = 0;
        }
      }
      this.vals[n] = new Float32Array(0); // done with this column
      return { ...a, values, categories: [...codes[n].keys()] };
    });
    const said = statedAzimuth(header), differs = turned && said !== null && offSquare(said - turned.rot) > 0.05 && offSquare(said + turned.rot) > 0.05;
    return { otherAzimuth: differs ? said : null, grid, attrs, density, rows: k, negatives: this.negatives, overlaps, subBlocked: axes.some((a) => a.big > a.cell * 1.01), joinedFrom: joined ? axes.map((a) => Math.round(a.cell * 1000) / 1000) as [number, number, number] : null };
  }
}

/** Read a file that is already in memory. `side`: text of the description file that came with the CSV. */
export function readBlocks(f: BlockCsv, m: BlockMap, side = '', combine = false): ReadBlocks {
  const r = new BlockReader(f, m, side);
  r.push(new TextEncoder().encode(f.text.slice(f.start)));
  return r.finish(combine);
}
