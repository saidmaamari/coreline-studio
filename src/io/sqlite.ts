// The part of the SQLite file format that GeoPackage needs: read whole tables, and write new files.
// Follows https://www.sqlite.org/fileformat2.html (the format is in the public domain). There is no query language here.

export type SqlValue = number | string | Uint8Array | null;
export interface SqlTable { name: string; columns: string[]; rows: SqlValue[][] }

// ---------------------------------------------------------------- reading

const utf8 = new TextDecoder(), enc = new TextEncoder();
export const isSqlite = (b: Uint8Array): boolean => utf8.decode(b.subarray(0, 15)) === 'SQLite format 3';

export class SqliteFile {
  private view: DataView;
  private size: number;
  private usable: number;
  private text: TextDecoder;
  /** Name, first page and the text that made it. */
  readonly tables: { name: string; root: number; sql: string }[] = [];

  constructor(private b: Uint8Array) {
    if (!isSqlite(b)) throw new Error('This is not a GeoPackage file.');
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const s = this.view.getUint16(16);
    this.size = s === 1 ? 65536 : s;
    if (this.size < 512 || this.size & (this.size - 1)) throw new Error('This GeoPackage is damaged.');
    this.usable = this.size - b[20];
    const e = this.view.getUint32(56);
    this.text = new TextDecoder(e === 2 ? 'utf-16le' : e === 3 ? 'utf-16be' : 'utf-8');
    for (const [, r] of this.walk(1)) if (r[0] === 'table' && typeof r[1] === 'string' && typeof r[3] === 'number') this.tables.push({ name: r[1], root: r[3], sql: String(r[4] ?? '') });
  }

  /** All rows of a table. An INTEGER PRIMARY KEY is kept as the row number, and put back here. */
  read(name: string): SqlTable | null {
    const t = this.tables.find((q) => q.name.toLowerCase() === name.toLowerCase());
    if (!t) return null;
    const { columns, key } = columnsOf(t.sql), rows: SqlValue[][] = [];
    for (const [id, r] of this.walk(t.root)) {
      while (r.length < columns.length) r.push(null);
      if (key >= 0 && r[key] === null) r[key] = id;
      rows.push(r);
    }
    return { name: t.name, columns, rows };
  }

  private varint(at: number): [number, number] {
    let v = 0;
    for (let i = 0; i < 8; i++) { const c = this.b[at + i]; v = v * 128 + (c & 127); if (c < 128) return [v, at + i + 1]; }
    // Nine bytes hold all 64 bits, so this is where negative row numbers are.
    return [Number(big(this.b, at)), at + 9];
  }

  private *walk(root: number): Generator<[number, SqlValue[]]> {
    const todo = [root], seen = new Set<number>();
    while (todo.length) {
      const no = todo.pop()!, start = (no - 1) * this.size, head = start + (no === 1 ? 100 : 0);
      if (no < 1 || start + this.size > this.b.length || seen.has(no)) throw new Error('This GeoPackage is damaged or not completely copied.');
      seen.add(no);
      const type = this.b[head], n = this.view.getUint16(head + 3);
      if (type === 5) {
        const kids: number[] = [];
        for (let i = 0; i < n; i++) kids.push(this.view.getUint32(start + this.view.getUint16(head + 12 + i * 2)));
        kids.push(this.view.getUint32(head + 8));
        for (let i = kids.length - 1; i >= 0; i--) todo.push(kids[i]);
      } else if (type === 13) {
        for (let i = 0; i < n; i++) yield this.cell(start + this.view.getUint16(head + 8 + i * 2));
      } else throw new Error('This GeoPackage is damaged.');
    }
  }

  private cell(at: number): [number, SqlValue[]] {
    const [size, a] = this.varint(at), [id, body] = this.varint(a), U = this.usable;
    if (size > this.b.length) throw new Error('This GeoPackage is damaged.');
    let data: Uint8Array;
    if (size <= U - 35) data = this.b.subarray(body, body + size);
    else {
      const M = Math.floor(((U - 12) * 32) / 255) - 23, K = M + ((size - M) % (U - 4)), local = K <= U - 35 ? K : M;
      data = new Uint8Array(size);
      data.set(this.b.subarray(body, body + local));
      let next = this.view.getUint32(body + local), done = local;
      while (next && done < size) {
        const p = (next - 1) * this.size, k = Math.min(U - 4, size - done);
        if (p + 4 + k > this.b.length) throw new Error('This GeoPackage is damaged or not completely copied.');
        data.set(this.b.subarray(p + 4, p + 4 + k), done);
        done += k;
        next = this.view.getUint32(p);
      }
    }
    return [id, this.record(data)];
  }

  private record(d: Uint8Array): SqlValue[] {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength), out: SqlValue[] = [];
    const int = (at: number): [number, number] => { let x = 0; for (let i = 0; i < 9; i++) { const c = d[at + i]; if (i === 8) return [x * 256 + c, at + 9]; x = x * 128 + (c & 127); if (c < 128) return [x, at + i + 1]; } return [x, at]; };
    let [end, h] = int(0), at = end;
    while (h < end) {
      const [t, next] = int(h);
      h = next;
      if (t === 0) out.push(null);
      else if (t === 8 || t === 9) out.push(t - 8);
      else if (t === 7) { out.push(v.getFloat64(at)); at += 8; }
      else if (t <= 6) {
        const n = [0, 1, 2, 3, 4, 6, 8][t];
        let x = v.getInt8(at);
        for (let i = 1; i < n; i++) x = x * 256 + d[at + i];
        out.push(x); at += n;
      } else {
        const n = Math.floor((t - 12) / 2), part = d.subarray(at, at + n);
        out.push(t % 2 ? this.text.decode(part) : part); at += n;
      }
    }
    return out;
  }
}

/** The signed 64-bit number of a nine-byte varint. */
function big(b: Uint8Array, at: number): bigint {
  let v = 0n;
  for (let i = 0; i < 8; i++) v = (v << 7n) | BigInt(b[at + i] & 127);
  return BigInt.asIntN(64, (v << 8n) | BigInt(b[at + 8]));
}

/** Column names out of a CREATE TABLE text, and which column is the row number (-1: none). */
export function columnsOf(sql: string): { columns: string[]; key: number } {
  const from = /^\s*create\s+(?:temp\w*\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]|'[^']*'|[^\s(]+)\s*\(/i.exec(sql)?.[0].length ?? sql.indexOf('(') + 1, body = sql.slice(from, sql.lastIndexOf(')')), parts: string[] = [];
  let deep = 0, quote = '', now = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quote) { now += c; if (c === quote) quote = ''; continue; }
    if (c === '-' && body[i + 1] === '-') { while (i < body.length && body[i] !== '\n') i++; continue; }
    if (c === '/' && body[i + 1] === '*') { i = body.indexOf('*/', i) + 1; if (!i) break; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c; else if (c === '[') quote = ']';
    if (c === '(') deep++;
    if (c === ')') deep--;
    if (c === ',' && !deep) { parts.push(now); now = ''; } else now += c;
  }
  parts.push(now);
  const columns: string[] = [], types: string[] = [];
  let key = -1;
  for (const p of parts) {
    const m = /^\s*(?:"((?:[^"]|"")*)"|`([^`]*)`|\[([^\]]*)\]|'([^']*)'|([^\s"'`[(]+))([\s\S]*)$/.exec(p);
    if (!m) continue;
    if (m[5] && /^(constraint|primary|unique|check|foreign)$/i.test(m[5])) {
      const only = /^\s*(?:constraint\s+\S+\s+)?primary\s+key\s*\(\s*["`[]?([^"`\],)]+)["`\]]?\s*\)/i.exec(p);
      const at = only ? columns.findIndex((c) => c.toLowerCase() === only[1].trim().toLowerCase()) : -1;
      if (at >= 0 && /^\s*integer\b/i.test(types[at] ?? '')) key = at;
      continue;
    }
    columns.push((m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]).replace(/""/g, '"'));
    types.push(m[6]);
    if (/^\s*integer\b[\s\S]*\bprimary\s+key\b/i.test(m[6])) key = columns.length - 1;
  }
  return { columns, key };
}

// ---------------------------------------------------------------- writing

/** `unique`: columns, by number, of each PRIMARY KEY or UNIQUE in the text, in the order they are written. SQLite keeps an index for each. */
export interface NewTable { name: string; sql: string; /** The column that is the INTEGER PRIMARY KEY: SQLite keeps it as the row number. */ key?: number; rows: SqlValue[][]; unique?: number[][] }

const PAGE = 4096;
class Bytes {
  b: Uint8Array = new Uint8Array(256); n = 0;
  room(k: number) { if (this.n + k > this.b.length) { const c = new Uint8Array(Math.max(this.b.length * 2, this.n + k)); c.set(this.b); this.b = c; } }
  put(a: Uint8Array) { this.room(a.length); this.b.set(a, this.n); this.n += a.length; }
  varint(v: number) {
    const a: number[] = [];
    if (v < 0) { let q = BigInt.asUintN(64, BigInt(v)); a.push(Number(q & 255n)); q >>= 8n; for (let i = 0; i < 8; i++) { a.unshift(Number(q & 127n) | 128); q >>= 7n; } this.put(Uint8Array.from(a)); return; }
    do { a.unshift((v % 128) | (a.length ? 128 : 0)); v = Math.floor(v / 128); } while (v > 0);
    this.put(Uint8Array.from(a));
  }
  get done() { return this.b.slice(0, this.n); }
}

function record(values: SqlValue[]): Uint8Array {
  const types = new Bytes(), body = new Bytes();
  for (const v of values) {
    if (v === null || (typeof v === 'number' && !Number.isFinite(v))) types.varint(0);
    else if (typeof v === 'number') {
      const b = new Uint8Array(8), d = new DataView(b.buffer);
      if (Number.isInteger(v) && Math.abs(v) < 2 ** 31) { d.setInt32(0, v); types.varint(4); body.put(b.subarray(0, 4)); }
      else { d.setFloat64(0, v); types.varint(7); body.put(b); }
    } else { const a = typeof v === 'string' ? enc.encode(v) : v; types.varint(a.length * 2 + (typeof v === 'string' ? 13 : 12)); body.put(a); }
  }
  const out = new Bytes(), size = types.n + 1 < 128 ? types.n + 1 : types.n + 2;
  out.varint(size); out.put(types.done); out.put(body.done);
  return out.done;
}

/** A new database with these tables. `appId` and `version` go in the header, where GeoPackage readers look for them. */
export function writeSqlite(tables: NewTable[], appId = 0, version = 0): Uint8Array {
  const pages: Uint8Array<ArrayBuffer>[] = [new Uint8Array(PAGE)];
  const page = () => { pages.push(new Uint8Array(PAGE)); return pages.length; };
  const u32 = (b: Uint8Array, at: number, v: number) => new DataView(b.buffer).setUint32(at, v);
  /** The part of a record that stays in its page; the rest goes to pages of its own. `most`: how much fits. */
  const split = (r: Uint8Array, most: number): Uint8Array => {
    if (r.length <= most) return r;
    const M = Math.floor(((PAGE - 12) * 32) / 255) - 23, K = M + ((r.length - M) % (PAGE - 4)), local = K <= most ? K : M;
    const out = new Uint8Array(local + 4);
    out.set(r.subarray(0, local));
    let at = local, into = out, slot = local;
    while (at < r.length) {
      const no = page(), b = pages[no - 1];
      u32(into, slot, no);
      b.set(r.subarray(at, at + PAGE - 4), 4);
      at += PAGE - 4; into = b; slot = 0;
    }
    return out;
  };
  const fill = (no: number, type: number, cells: Uint8Array[], right = 0) => {
    const b = pages[no - 1], d = new DataView(b.buffer), head = no === 1 ? 100 : 0, top = type === 5 ? 12 : 8;
    let end = PAGE;
    b[head] = type;
    d.setUint16(head + 3, cells.length);
    cells.forEach((c, i) => { end -= c.length; b.set(c, end); d.setUint16(head + top + i * 2, end); });
    d.setUint16(head + 5, end);
    if (type === 5) d.setUint32(head + 8, right);
  };
  /** Rows in order of their number, in as many pages as they need. The top one is `root`. */
  const tree = (root: number, rows: { id: number; rec: Uint8Array }[]) => {
    const room = PAGE - 12 - (root === 1 ? 100 : 0);
    let level: { no: number; last: number }[] = [], cells: Uint8Array[] = [], size = 0, last = 0;
    const leaves: { cells: Uint8Array[]; last: number }[] = [];
    for (const { id, rec } of rows) {
      const c = new Bytes();
      c.varint(rec.length); c.varint(id); c.put(split(rec, PAGE - 35));
      if (cells.length && size + c.n + 2 > room) { leaves.push({ cells, last }); cells = []; size = 0; }
      cells.push(c.done); size += c.n + 2; last = id;
    }
    leaves.push({ cells, last });
    if (leaves.length === 1) { fill(root, 13, leaves[0].cells); return; }
    for (const l of leaves) { const no = page(); fill(no, 13, l.cells); level.push({ no, last: l.last }); }
    const fan = 300;
    const inner = (no: number, kids: typeof level) => fill(no, 5, kids.slice(0, -1).map((k) => { const c = new Bytes(), p = new Uint8Array(4); u32(p, 0, k.no); c.put(p); c.varint(k.last); return c.done; }), kids[kids.length - 1].no);
    while (level.length > fan) {
      const up: typeof level = [];
      // An inner page with a single child would be one too few, so the last two share what is left.
      for (let i = 0; i < level.length;) { const left = level.length - i, k = left <= fan ? left : left < fan + 2 ? fan - 2 : fan, kids = level.slice(i, i + k), no = page(); inner(no, kids); up.push({ no, last: kids[k - 1].last }); i += k; }
      level = up;
    }
    inner(root, level);
  };

  const list: { id: number; rec: Uint8Array }[] = [], add = (v: SqlValue[]) => list.push({ id: list.length + 1, rec: record(v) });
  for (const t of tables) {
    const root = page();
    tree(root, t.rows.map((r, i) => ({ id: t.key === undefined ? i + 1 : Number(r[t.key]), rec: record(t.key === undefined ? r : r.map((v, k) => (k === t.key ? null : v))) })).sort((a, b) => a.id - b.id));
    add(['table', t.name, t.name, root, t.sql]);
    (t.unique ?? []).forEach((cols, i) => {
      const no = page(), keyed = t.rows.map((r, k) => [...cols.map((c) => r[c]), k + 1]);
      keyed.sort((a, b) => { for (let k = 0; k < a.length; k++) { const c = order(a[k], b[k]); if (c) return c; } return 0; });
      const cells = keyed.map((k) => { const c = new Bytes(), r = record(k); c.varint(r.length); c.put(r); return c.done; });
      if (cells.reduce((s, c) => s + c.length + 2, 8) > PAGE) throw new Error('Too many layers for one file.');
      fill(no, 10, cells);
      add(['index', `sqlite_autoindex_${t.name}_${i + 1}`, t.name, no, null]);
    });
  }
  tree(1, list);
  const h = pages[0], d = new DataView(h.buffer);
  h.set(enc.encode('SQLite format 3\0'));
  d.setUint16(16, PAGE);
  h.set([1, 1, 0, 64, 32, 32], 18);
  d.setUint32(24, 1); d.setUint32(28, pages.length); d.setUint32(40, 1); d.setUint32(44, 4); d.setUint32(56, 1);
  d.setUint32(60, version); d.setUint32(68, appId); d.setUint32(92, 1); d.setUint32(96, 3045000);
  const out = new Uint8Array(pages.length * PAGE);
  pages.forEach((p, i) => out.set(p, i * PAGE));
  return out;
}
/** SQLite's own order for the values used in keys: numbers, then text by its bytes. */
function order(a: SqlValue, b: SqlValue): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i] - y[i];
  return x.length - y.length;
}
