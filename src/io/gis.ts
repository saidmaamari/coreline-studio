// Files of QGIS and Google Earth: shapefile, GeoPackage, KML and KMZ, read and written here in the browser.
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import proj4 from 'proj4';
import { defFor, mineOf, projector, systemNamed, transformer, crsName } from '../core/crs';
import type { CellValue } from '../core/types';
import { isSqlite, SqliteFile, writeSqlite, type NewTable, type SqlValue } from './sqlite';

export type Values = Record<string, CellValue>;
/** One thing on a map. Each part is x, y, z, x, y, z…; z is NaN when the file has none. */
export interface Feature { kind: 'point' | 'line' | 'area'; parts: number[][]; values: Values }
/** `crs`: an EPSG key, "proj4:" and a definition, or null when the file does not say. */
export interface GisSet { name: string; crs: string | null; features: Feature[]; note?: string }

export const isGisFile = (name: string): boolean => /\.(shp|zip|gpkg|kml|kmz)$/i.test(name);
/** The files a shapefile is made of, next to the .shp. */
export const isShapePart = (name: string): boolean => /\.(dbf|shx|prj|cpg|sbn|sbx|qpj|qmd|qix)$/i.test(name) || /\.shp\.xml$/i.test(name);
export const GIS_ACCEPT = '.shp,.dbf,.shx,.prj,.cpg,.zip,.gpkg,.kml,.kmz';

const stem = (n: string) => n.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '');
const key = (n: string) => n.replace(/\.[^.]+$/, '').toLowerCase();

/** Everything in these files. A shapefile may come as a .zip, or as its loose parts chosen together. */
export async function readGis(files: File[]): Promise<GisSet[]> {
  const out: GisSet[] = [], loose = new Map<string, Uint8Array>();
  for (const f of files) {
    if (f.size > 400e6) throw new Error(`${f.name} is ${Math.round(f.size / 1e6)} MB, too large to open here. Save only the part you need.`);
    const b = new Uint8Array(await f.arrayBuffer());
    if (/\.gpkg$/i.test(f.name)) out.push(...readGeoPackage(b));
    else if (/\.kml$/i.test(f.name)) out.push(...readKml(strFromU8(b), stem(f.name)));
    else if (/\.(kmz|zip)$/i.test(f.name)) out.push(...readZip(b, stem(f.name)));
    else loose.set(f.name, b);
  }
  out.push(...shapesIn(loose));
  return out;
}

/** The most that is unpacked from one zip: a small file can be made to unpack to more than the memory holds. */
const UNPACK_MAX = 800e6;
function readZip(b: Uint8Array, name: string): GisSet[] {
  let total = 0;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(b, { filter: (f) => {
      if (/(^|\/)(__MACOSX|\.)/.test(f.name) || !/\.(shp|dbf|prj|cpg|kml|gpkg)$/i.test(f.name)) return false;
      total += f.originalSize;
      if (total > UNPACK_MAX) throw new Error('too large');
      return true;
    } });
  } catch (e) { throw new Error(e instanceof Error && e.message === 'too large' ? 'This zip holds too much to open here. Save only the part you need.' : 'This zip could not be opened. It may be damaged.'); }
  const all = Object.entries(files), out = shapesIn(new Map(all));
  for (const [n, d] of all) { if (/\.kml$/i.test(n)) out.push(...readKml(strFromU8(d), /^doc\.kml$/i.test(n) ? name : stem(n))); if (/\.gpkg$/i.test(n)) out.push(...readGeoPackage(d)); }
  if (!out.length) throw new Error('There is no shapefile, GeoPackage or KML in this zip.');
  return out;
}

function shapesIn(files: Map<string, Uint8Array>): GisSet[] {
  const by = new Map([...files].map(([n, b]) => [n.toLowerCase(), b])), out: GisSet[] = [];
  for (const [n, b] of files) {
    if (!/\.shp$/i.test(n)) continue;
    const at = key(n), dbf = by.get(`${at}.dbf`), prj = by.get(`${at}.prj`), cpg = by.get(`${at}.cpg`);
    const s = readShapefile(b, dbf, prj && strFromU8(prj), cpg && strFromU8(cpg));
    out.push({ ...s, name: stem(n), note: dbf ? undefined : 'the .dbf file was not chosen with it, so names and values are missing' });
  }
  return out;
}

// ---------------------------------------------------------------- shapefile

/** https://www.esri.com/content/dam/esrisites/sitecore-archive/Files/Pdfs/library/whitepapers/pdfs/shapefile.pdf */
export function readShapefile(shp: Uint8Array, dbf?: Uint8Array, prj?: string, cpg?: string): Omit<GisSet, 'name'> {
  const d = new DataView(shp.buffer, shp.byteOffset, shp.byteLength);
  if (shp.length < 100 || d.getInt32(0) !== 9994) throw new Error('This is not a shapefile, or it is damaged.');
  const table = dbf ? readDbf(dbf, cpg) : [], features: Feature[] = [];
  let at = 100;
  for (let no = 0; at + 12 <= shp.length; no++) {
    const len = d.getInt32(at + 4) * 2, p = at + 8, end = p + len;
    if (len < 4 || end > shp.length) break;
    at = end;
    const type = d.getInt32(p, true), row = table[no], base = type % 10, hasZ = type >= 11 && type <= 18;
    if (!type || row === null) continue; // no shape, or a row that was deleted
    const values = row ?? {};
    const no1e38 = (z: number) => (z < -1e38 ? NaN : z);
    if (base === 1) features.push({ kind: 'point', parts: [[d.getFloat64(p + 4, true), d.getFloat64(p + 12, true), hasZ ? no1e38(d.getFloat64(p + 20, true)) : NaN]], values });
    else if (base === 8) {
      const n = d.getInt32(p + 36, true), z = p + 40 + n * 16 + 16;
      if (n < 0 || p + 40 + n * 16 > end) continue;
      for (let i = 0; i < n; i++) features.push({ kind: 'point', parts: [[d.getFloat64(p + 40 + i * 16, true), d.getFloat64(p + 48 + i * 16, true), hasZ && z + i * 8 + 8 <= end ? no1e38(d.getFloat64(z + i * 8, true)) : NaN]], values });
    } else if (base === 3 || base === 5) {
      const k = d.getInt32(p + 36, true), n = d.getInt32(p + 40, true), pts = p + 44 + k * 4, z = pts + n * 16 + 16;
      if (k < 1 || n < 1 || pts + n * 16 > end) continue;
      const parts: number[][] = [];
      for (let j = 0; j < k; j++) {
        const a = Math.max(0, d.getInt32(p + 44 + j * 4, true)), b = j + 1 < k ? Math.min(n, d.getInt32(p + 48 + j * 4, true)) : n, l: number[] = [];
        for (let i = a; i < b; i++) l.push(d.getFloat64(pts + i * 16, true), d.getFloat64(pts + 8 + i * 16, true), hasZ && z + i * 8 + 8 <= end ? no1e38(d.getFloat64(z + i * 8, true)) : NaN);
        if (l.length >= 6) parts.push(l);
      }
      if (parts.length) features.push({ kind: base === 3 ? 'line' : 'area', parts, values });
    } else throw new Error('This shapefile holds solids (multipatch), which cannot be read here. Save them as DXF or OBJ.');
  }
  return { crs: prj ? crsOfWkt(prj) : null, features };
}

/** Rows of the attribute table. A deleted row is null, so that the others stay beside their shapes. */
export function readDbf(b: Uint8Array, cpg?: string): (Values | null)[] {
  const d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 33) return [];
  const n = d.getUint32(4, true), head = d.getUint16(8, true), size = d.getUint16(10, true), cols: { name: string; type: string; at: number; len: number }[] = [];
  const page = (cpg ?? '').trim().replace(/^(ansi|cp)?\s*(125\d)$/i, 'windows-$2').replace(/^88591$/, 'iso-8859-1');
  let text = new TextDecoder(cpg ? 'utf-8' : 'windows-1252');
  if (page) try { text = new TextDecoder(page); } catch { /* an unknown name: read as UTF-8 */ }
  let at = 1;
  for (let p = 32; p + 32 <= head && b[p] !== 13; p += 32) {
    const raw = b.subarray(p, p + 11), stop = raw.indexOf(0), len = b[p + 16];
    cols.push({ name: text.decode(stop < 0 ? raw : raw.subarray(0, stop)).trim(), type: String.fromCharCode(b[p + 11]), at, len });
    at += len;
  }
  const out: (Values | null)[] = [];
  for (let i = 0; i < n; i++) {
    const r = head + i * size;
    if (r + size > b.length + 1) break;
    if (b[r] === 0x2a) { out.push(null); continue; }
    const v: Values = {};
    for (const c of cols) {
      const s = text.decode(b.subarray(r + c.at, r + c.at + c.len)).replace(/\0/g, '').trim();
      v[c.name] = !s || /^\*+$/.test(s) ? null : c.type === 'N' || c.type === 'F' ? (Number.isFinite(Number(s)) ? Number(s) : null) : c.type === 'D' && /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : c.type === 'L' ? (/[ty]/i.test(s) ? 'TRUE' : /[fn]/i.test(s) ? 'FALSE' : null) : s;
    }
    out.push(v);
  }
  return out;
}

/** The parts of one shapefile: .shp, .shx, .dbf, .prj, .cpg. All features are of one kind. */
export function writeShapefile(set: GisSet): Record<string, Uint8Array> {
  const kind = set.features[0]?.kind ?? 'point', type = kind === 'point' ? 11 : kind === 'line' ? 13 : 15;
  const z0 = (v: number) => (Number.isFinite(v) ? v : 0), box = [Infinity, Infinity, -Infinity, -Infinity, Infinity, -Infinity];
  const recs = set.features.map((f) => {
    const b = [Infinity, Infinity, -Infinity, -Infinity, Infinity, -Infinity];
    const parts = kind === 'area' ? rings(f.parts) : f.parts, pts = parts.flat();
    for (let i = 0; i < pts.length; i += 3) { const [x, y, z] = [pts[i], pts[i + 1], z0(pts[i + 2])]; b[0] = Math.min(b[0], x); b[1] = Math.min(b[1], y); b[2] = Math.max(b[2], x); b[3] = Math.max(b[3], y); b[4] = Math.min(b[4], z); b[5] = Math.max(b[5], z); }
    for (const i of [0, 1, 4]) box[i] = Math.min(box[i], b[i]);
    for (const i of [2, 3, 5]) box[i] = Math.max(box[i], b[i]);
    if (kind === 'point') {
      const r = new DataView(new ArrayBuffer(36));
      r.setInt32(0, type, true); r.setFloat64(4, pts[0], true); r.setFloat64(12, pts[1], true); r.setFloat64(20, z0(pts[2]), true); r.setFloat64(28, -1e39, true);
      return new Uint8Array(r.buffer);
    }
    const m = pts.length / 3, r = new DataView(new ArrayBuffer(44 + parts.length * 4 + m * 16 + 16 + m * 8));
    r.setInt32(0, type, true);
    for (let i = 0; i < 4; i++) r.setFloat64(4 + i * 8, b[i], true);
    r.setInt32(36, parts.length, true); r.setInt32(40, m, true);
    let o = 44, sum = 0;
    for (const p of parts) { r.setInt32(o, sum, true); o += 4; sum += p.length / 3; }
    for (let i = 0; i < pts.length; i += 3) { r.setFloat64(o, pts[i], true); r.setFloat64(o + 8, pts[i + 1], true); o += 16; }
    r.setFloat64(o, b[4], true); r.setFloat64(o + 8, b[5], true); o += 16;
    for (let i = 2; i < pts.length; i += 3) { r.setFloat64(o, z0(pts[i]), true); o += 8; }
    return new Uint8Array(r.buffer);
  });
  const size = recs.reduce((s, r) => s + r.length + 8, 100), shp = new Uint8Array(size), shx = new Uint8Array(100 + recs.length * 8), a = new DataView(shp.buffer), x = new DataView(shx.buffer);
  for (const [v, len] of [[a, size], [x, shx.length]] as const) {
    v.setInt32(0, 9994); v.setInt32(24, len / 2); v.setInt32(28, 1000, true); v.setInt32(32, type, true);
    if (recs.length) box.forEach((q, i) => v.setFloat64(36 + i * 8, q, true));
  }
  let at = 100;
  recs.forEach((r, i) => { a.setInt32(at, i + 1); a.setInt32(at + 4, r.length / 2); shp.set(r, at + 8); x.setInt32(100 + i * 8, at / 2); x.setInt32(104 + i * 8, r.length / 2); at += r.length + 8; });
  const wkt = set.crs ? esriWkt(set.crs) : null;
  return { shp, shx, dbf: writeDbf(set.features.map((f) => f.values)), cpg: strToU8('UTF-8'), ...(wkt ? { prj: strToU8(wkt) } : {}) };
}

/** Rings as shapefiles want them: closed, the outer one clockwise and holes the other way. */
function rings(parts: number[][]): number[][] {
  return parts.map((p, i) => {
    const r = p.slice(), n = r.length;
    if (r[0] !== r[n - 3] || r[1] !== r[n - 2]) r.push(r[0], r[1], r[2]);
    const inside = parts.reduce((c, q, j) => c + (j !== i && q.length >= 9 && within(r[0], r[1], q) ? 1 : 0), 0);
    return turning(r) > 0 === (inside % 2 === 0) ? backwards(r) : r;
  });
}
const backwards = (r: number[]) => { const o: number[] = []; for (let i = r.length - 3; i >= 0; i -= 3) o.push(r[i], r[i + 1], r[i + 2]); return o; };
/** Twice the area, positive when the ring runs anticlockwise. */
function turning(r: number[]): number { let s = 0; for (let i = 0; i + 5 < r.length; i += 3) s += (r[i] - r[0]) * (r[i + 4] - r[1]) - (r[i + 3] - r[0]) * (r[i + 1] - r[1]); return s; }
function within(x: number, y: number, r: number[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 3; i < r.length; j = i, i += 3) if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  return c;
}

/** Columns of a set of features, in the order they first appear, and whether each holds numbers only. */
function columnsIn(rows: Values[]): { name: string; numeric: boolean; whole: boolean }[] {
  const m = new Map<string, { numeric: boolean; whole: boolean; any: boolean }>();
  for (const r of rows) for (const [k, v] of Object.entries(r)) {
    const c = m.get(k) ?? { numeric: true, whole: true, any: false };
    if (v !== null) { c.any = true; if (typeof v !== 'number') c.numeric = false; else if (!Number.isInteger(v) || Math.abs(v) >= 2 ** 31) c.whole = false; }
    m.set(k, c);
  }
  return [...m].map(([name, c]) => ({ name, numeric: c.numeric && c.any, whole: c.whole }));
}

/** Names in a .dbf are at most 10 letters long. Shortened ones stay different from each other. */
export function shortNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n) => {
    const base = n.normalize('NFKD').replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'field';
    let s = base.slice(0, 10);
    for (let i = 1; used.has(s.toLowerCase()); i++) s = `${base.slice(0, 10 - String(i).length)}${i}`;
    used.add(s.toLowerCase());
    return s;
  });
}

function writeDbf(rows: Values[]): Uint8Array {
  const enc = new TextEncoder();
  let cols = columnsIn(rows);
  if (!cols.length) { cols = [{ name: 'id', numeric: true, whole: true }]; rows = rows.map((_, i) => ({ id: i + 1 })); }
  const cut = (s: string) => { let b = enc.encode(s); while (b.length > 254) { s = s.slice(0, -1); b = enc.encode(s); } return b; };
  const names = shortNames(cols.map((c) => c.name)), data = cols.map((c) => rows.map((r) => {
    const v = r[c.name] ?? null;
    if (v === null) return new Uint8Array(0);
    return c.numeric ? enc.encode(numText(v as number)) : cut(String(v));
  }));
  const len = data.map((d, i) => Math.max(cols[i].numeric ? 12 : 1, d.reduce((m, b) => Math.max(m, b.length), 0)));
  const head = 33 + cols.length * 32, size = 1 + len.reduce((a, b) => a + b, 0), out = new Uint8Array(head + size * rows.length + 1).fill(32), d = new DataView(out.buffer), now = new Date();
  out.fill(0, 0, head);
  out[0] = 3; out[1] = now.getFullYear() - 1900; out[2] = now.getMonth() + 1; out[3] = now.getDate();
  d.setUint32(4, rows.length, true); d.setUint16(8, head, true); d.setUint16(10, size, true);
  cols.forEach((c, i) => { const p = 32 + i * 32; out.set(enc.encode(names[i]), p); out[p + 11] = (c.numeric ? 'N' : 'C').charCodeAt(0); out[p + 16] = len[i]; out[p + 17] = c.numeric && !c.whole ? 6 : 0; });
  out[head - 1] = 13;
  rows.forEach((_, r) => { let p = head + r * size + 1; cols.forEach((c, i) => { const b = data[i][r]; out.set(b, c.numeric ? p + len[i] - b.length : p); p += len[i]; }); });
  out[out.length - 1] = 26;
  return out;
}
const numText = (v: number) => (Number.isInteger(v) && Math.abs(v) < 1e15 ? String(v) : Math.abs(v) >= 1e12 ? v.toExponential(8) : v.toFixed(6));

/** One zip holding a shapefile for each set; a set with points and lines becomes two. */
export function shapefileZip(sets: GisSet[]): Uint8Array {
  const files: Record<string, Uint8Array> = {}, used = new Set<string>();
  for (const s of sets) for (const one of perKind(s)) {
    const base = one.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') || 'layer';
    let n = base;
    for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base}_${i}`;
    used.add(n.toLowerCase());
    for (const [ext, b] of Object.entries(writeShapefile(one))) files[`${n}.${ext}`] = b;
  }
  return zipSync(files);
}
const KIND_WORD = { point: 'points', line: 'lines', area: 'areas' };
/** Shapefiles and GeoPackage tables hold one kind of shape each. */
export function perKind(s: GisSet): GisSet[] {
  const kinds = [...new Set(s.features.map((f) => f.kind))];
  return kinds.map((k) => ({ ...s, name: kinds.length > 1 ? `${s.name} ${KIND_WORD[k]}` : s.name, features: s.features.filter((f) => f.kind === k) }));
}

// ---------------------------------------------------------------- coordinate systems in WKT

/** The system a .prj or GeoPackage speaks of: an EPSG key when it can be told, else its definition. */
export function crsOfWkt(wkt: string): string | null {
  const text = wkt.trim();
  if (!text || /undefined|engineering|^local/i.test(text.slice(0, 60))) return null;
  const geographic = /^GEOG/i.test(text);
  const ids = [...text.matchAll(/(?:AUTHORITY\s*\[\s*"EPSG"\s*,\s*"?(\d+)"?|ID\s*\[\s*"EPSG"\s*,\s*(\d+))\s*\]\s*\]\s*$/gi)];
  if (ids.length) { const k = `EPSG:${ids[0][1] ?? ids[0][2]}`; if (defFor(k)) return k; }
  const name = /^\w+\s*\[\s*"([^"]*)"/.exec(text)?.[1] ?? '';
  if (geographic) return /wgs.?_?(19)?84/i.test(name) || /wgs.?_?1984/i.test(text) ? 'EPSG:4326' : defOf(text);
  const known = systemNamed(name);
  if (known) return known;
  const utm = /utm.*?zone[\s_]*(\d{1,2})[\s_]*([ns])?/i.exec(name);
  if (utm && /wgs[_ ]?(19)?84/i.test(name)) return `EPSG:32${/s/i.test(utm[2] ?? '') || /False_Northing"\s*,\s*10000000/i.test(text) ? 7 : 6}${utm[1].padStart(2, '0')}`;
  return defOf(text);
}
function defOf(wkt: string): string | null {
  try { proj4(wkt, 'WGS84').forward([0, 0]); return `proj4:${wkt}`; } catch { return null; }
}

/** The text of a .prj that QGIS and ArcGIS read, or null for a projection it cannot be written for here. */
export function esriWkt(crs: string): string | null {
  if (crs === 'EPSG:4326') return GEOGCS;
  const def = mineOf(crs) ? null : defFor(crs);
  if (!def || def.startsWith('PROJCS')) return null;
  const v = (k: string) => { const m = new RegExp(`\\+${k}=(\\S+)`).exec(def); return m ? m[1] : null; }, n = (k: string, d = 0) => Number(v(k) ?? d);
  // Another ellipsoid needs the shift to WGS 84, which this short form does not carry. Those are saved in longitude and latitude.
  if (v('datum') !== 'WGS84' && !(v('ellps') === 'GRS80' && /^(0,)*0$/.test(v('towgs84') ?? '0'))) return null;
  const geo = v('datum') === 'WGS84' ? GEOGCS : 'GEOGCS["GCS_GRS_1980",DATUM["D_GRS_1980",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
  const tm = (lon: number, lat: number, k: number, x: number, y: number, name: string) => `PROJCS["${name}",${geo},PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",${x}],PARAMETER["False_Northing",${y}],PARAMETER["Central_Meridian",${lon}],PARAMETER["Scale_Factor",${k}],PARAMETER["Latitude_Of_Origin",${lat}],UNIT["Meter",1.0]]`;
  const title = crsName(crs).replace(/["\s/]+/g, '_');
  if (v('proj') === 'utm') { const z = n('zone'), south = /\+south\b/.test(def); return tm(z * 6 - 183, 0, 0.9996, 500000, south ? 10000000 : 0, v('datum') === 'WGS84' ? `WGS_1984_UTM_Zone_${z}${south ? 'S' : 'N'}` : title); }
  if (v('proj') === 'tmerc') return tm(n('lon_0'), n('lat_0'), Number(v('k') ?? v('k_0') ?? 1), n('x_0'), n('y_0'), title);
  return null;
}
const GEOGCS = 'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

// ---------------------------------------------------------------- GeoPackage

/** https://www.geopackage.org/spec130/ */
export function readGeoPackage(b: Uint8Array): GisSet[] {
  if (!isSqlite(b)) throw new Error('This is not a GeoPackage, or it is damaged.');
  const db = new SqliteFile(b), out: GisSet[] = [];
  const rows = (name: string) => { const t = db.read(name); return t ? t.rows.map((r) => Object.fromEntries(t.columns.map((c, i) => [c.toLowerCase(), r[i]])) as Record<string, SqlValue>) : []; };
  const geo = rows('gpkg_geometry_columns'), names = new Map(rows('gpkg_contents').map((r) => [String(r.table_name), r])), srs = new Map(rows('gpkg_spatial_ref_sys').map((r) => [Number(r.srs_id), r]));
  if (!geo.length) throw new Error(names.size ? 'This GeoPackage holds pictures or plain tables, but no points, lines or areas.' : 'Nothing was found in this GeoPackage. If it is open in QGIS, close it there first, so that everything is written to the file.');
  for (const g of geo) {
    const t = db.read(String(g.table_name));
    if (!t) continue;
    const at = t.columns.findIndex((c) => c.toLowerCase() === String(g.column_name).toLowerCase()), s = srs.get(Number(g.srs_id)), features: Feature[] = [];
    if (at < 0) continue;
    for (const r of t.rows) {
      const blob = r[at];
      if (!(blob instanceof Uint8Array)) continue;
      const values: Values = {};
      t.columns.forEach((c, i) => { if (i !== at && !(c.toLowerCase() === 'fid')) { const v = r[i]; values[c] = v instanceof Uint8Array ? null : v; } });
      for (const q of readGeometry(blob)) features.push({ ...q, values });
    }
    const id = s ? `EPSG:${s.organization_coordsys_id}` : '', epsg = s && /^epsg$/i.test(String(s.organization));
    out.push({ name: String(names.get(t.name)?.identifier ?? t.name) || t.name, crs: epsg && defFor(id) ? id : s ? crsOfWkt(String(s.definition ?? '')) : null, features });
  }
  if (b[18] === 2 && !out.some((s) => s.features.length)) throw new Error('Nothing was found in this GeoPackage. If it is open in QGIS, close it there first, so that everything is written to the file.');
  return out;
}

function readGeometry(b: Uint8Array): { kind: Feature['kind']; parts: number[][] }[] {
  if (b.length < 8 || b[0] !== 0x47 || b[1] !== 0x50) return [];
  const out: { kind: Feature['kind']; parts: number[][] }[] = [], d = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let at = 8 + [0, 32, 48, 48, 64][(b[3] >> 1) & 7];
  const read = () => {
    const le = b[at] === 1, raw = d.getUint32(at + 1, le);
    at += 5;
    let t = raw & 0x0fffffff, z = !!(raw & 0x80000000), m = !!(raw & 0x40000000);
    if (raw & 0x20000000) at += 4;
    if (t >= 3000) { z = m = true; t -= 3000; } else if (t >= 2000) { m = true; t -= 2000; } else if (t >= 1000) { z = true; t -= 1000; }
    const pt = (l: number[]) => { l.push(d.getFloat64(at, le), d.getFloat64(at + 8, le), z ? d.getFloat64(at + 16, le) : NaN); at += 16 + (z ? 8 : 0) + (m ? 8 : 0); };
    const count = () => { const n = d.getUint32(at, le); at += 4; if (n > b.length) throw new RangeError(); return n; };
    const run = () => { const l: number[] = []; for (let n = count(); n > 0; n--) pt(l); return l; };
    if (t === 1) { const l: number[] = []; pt(l); if (Number.isFinite(l[0])) out.push({ kind: 'point', parts: [l] }); }
    else if (t === 2) { const l = run(); if (l.length >= 6) out.push({ kind: 'line', parts: [l] }); }
    else if (t === 3) { const parts: number[][] = []; for (let n = count(); n > 0; n--) { const l = run(); if (l.length >= 9) parts.push(l); } if (parts.length) out.push({ kind: 'area', parts }); }
    else if (t >= 4 && t <= 7) for (let n = count(); n > 0; n--) read();
    else throw new RangeError();
  };
  try { read(); } catch { /* curves and damaged shapes are left out */ }
  return out;
}

function writeGeometry(f: Feature, srs: number): Uint8Array {
  const parts = f.kind === 'area' ? f.parts.map((p) => { const n = p.length; return p[0] === p[n - 3] && p[1] === p[n - 2] ? p : [...p, p[0], p[1], p[2]]; }) : f.parts;
  const n = parts.reduce((s, p) => s + p.length / 3, 0), z0 = (v: number) => (Number.isFinite(v) ? v : 0);
  const groups = f.kind === 'area' ? polygons(parts) : [];
  const size = 8 + (f.kind === 'point' ? 0 : 32) + (f.kind === 'point' ? 5 : f.kind === 'line' ? 9 + parts.length * 9 : 9 + groups.length * 9 + parts.length * 4) + n * 24;
  const b = new Uint8Array(size), d = new DataView(b.buffer);
  b.set([0x47, 0x50, 0, f.kind === 'point' ? 1 : 3]);
  d.setInt32(4, srs, true);
  let at = 8;
  const head = (t: number) => { b[at] = 1; d.setUint32(at + 1, 1000 + t, true); at += 5; }, count = (k: number) => { d.setUint32(at, k, true); at += 4; };
  const pts = (p: number[]) => { for (let i = 0; i < p.length; i += 3) { d.setFloat64(at, p[i], true); d.setFloat64(at + 8, p[i + 1], true); d.setFloat64(at + 16, z0(p[i + 2]), true); at += 24; } };
  if (f.kind === 'point') { head(1); pts(parts[0]); return b; }
  const box = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of parts) for (let i = 0; i < p.length; i += 3) { box[0] = Math.min(box[0], p[i]); box[1] = Math.max(box[1], p[i]); box[2] = Math.min(box[2], p[i + 1]); box[3] = Math.max(box[3], p[i + 1]); }
  box.forEach((v) => { d.setFloat64(at, v, true); at += 8; });
  if (f.kind === 'line') { head(5); count(parts.length); for (const p of parts) { head(2); count(p.length / 3); pts(p); } }
  else { head(6); count(groups.length); for (const g of groups) { head(3); count(g.length); for (const p of g) { count(p.length / 3); pts(p); } } }
  return b;
}
/** Rings sorted into areas: each outer ring with the holes that lie in it. */
export function polygons(parts: number[][]): number[][][] {
  const depth = parts.map((p, i) => parts.reduce((c, q, j) => c + (j !== i && q.length >= 9 && within(p[0], p[1], q) ? 1 : 0), 0));
  const out = new Map<number, number[][]>(parts.flatMap((p, i) => (depth[i] % 2 ? [] : [[i, [p]] as [number, number[][]]])));
  parts.forEach((p, i) => { if (depth[i] % 2) { const j = parts.findIndex((q, k) => depth[k] === depth[i] - 1 && within(p[0], p[1], q)); if (out.has(j)) out.get(j)!.push(p); else out.set(i, [p]); } });
  return [...out.values()];
}

export function writeGeoPackage(sets: GisSet[], now = new Date()): Uint8Array {
  const srs = new Map<string, number>(), rows: SqlValue[][] = [['Undefined Cartesian', -1, 'NONE', -1, 'undefined', 'Local grid'], ['Undefined geographic', 0, 'NONE', 0, 'undefined', null], ['WGS 84', 4326, 'EPSG', 4326, 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433],AUTHORITY["EPSG","4326"]]', null]];
  const srsOf = (crs: string | null) => {
    if (!crs) return -1;
    if (crs === 'EPSG:4326') return 4326;
    const m = /^EPSG:(\d+)$/.exec(crs);
    if (!m) return -1;
    if (!srs.has(crs)) { srs.set(crs, +m[1]); rows.push([crsName(crs), +m[1], 'EPSG', +m[1], esriWkt(crs) ?? 'undefined', null]); }
    return +m[1];
  };
  const contents: SqlValue[][] = [], geo: SqlValue[][] = [], tables: NewTable[] = [], used = new Set<string>(), stamp = now.toISOString();
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  for (const s of sets.flatMap(perKind)) {
    const base = s.name.replace(/["\0]/g, '').trim() || 'Layer';
    let name = /^(gpkg|sqlite|rtree)_/i.test(base) ? `Layer ${base}` : base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base} ${i}`;
    used.add(name.toLowerCase());
    const id = srsOf(s.crs), cols = columnsIn(s.features.map((f) => f.values)), kind = s.features[0].kind, box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const f of s.features) for (const p of f.parts) for (let i = 0; i < p.length; i += 3) { box[0] = Math.min(box[0], p[i]); box[1] = Math.min(box[1], p[i + 1]); box[2] = Math.max(box[2], p[i]); box[3] = Math.max(box[3], p[i + 1]); }
    // Two columns whose names differ only in capitals are one to SQLite.
    const taken = new Set(['fid', 'geom']), names = cols.map((c) => { let n = c.name; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${c.name}_${i}`; taken.add(n.toLowerCase()); return n; });
    const type = kind === 'point' ? 'POINT' : kind === 'line' ? 'MULTILINESTRING' : 'MULTIPOLYGON';
    tables.push({ name, key: 0, sql: `CREATE TABLE ${q(name)} ("fid" INTEGER PRIMARY KEY NOT NULL, "geom" ${type}${cols.map((c, i) => `, ${q(names[i])} ${c.numeric ? (c.whole ? 'INTEGER' : 'REAL') : 'TEXT'}`).join('')})`, rows: s.features.map((f, i) => [i + 1, writeGeometry(f, id), ...cols.map((c) => { const v = f.values[c.name] ?? null; return v === null || c.numeric ? v : String(v); })]) });
    contents.push([name, 'features', name, '', stamp, ...box, id]);
    geo.push([name, 'geom', type, id, 1, 0]);
  }
  return writeSqlite([
    { name: 'gpkg_spatial_ref_sys', sql: 'CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT NOT NULL, srs_id INTEGER NOT NULL PRIMARY KEY, organization TEXT NOT NULL, organization_coordsys_id INTEGER NOT NULL, definition TEXT NOT NULL, description TEXT)', rows, key: 1 },
    { name: 'gpkg_contents', sql: "CREATE TABLE gpkg_contents (table_name TEXT NOT NULL PRIMARY KEY, data_type TEXT NOT NULL, identifier TEXT UNIQUE, description TEXT DEFAULT '', last_change DATETIME NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')), min_x DOUBLE, min_y DOUBLE, max_x DOUBLE, max_y DOUBLE, srs_id INTEGER, CONSTRAINT fk_gc_r_srs_id FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys(srs_id))", rows: contents, unique: [[0], [2]] },
    { name: 'gpkg_geometry_columns', sql: 'CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL, geometry_type_name TEXT NOT NULL, srs_id INTEGER NOT NULL, z TINYINT NOT NULL, m TINYINT NOT NULL, CONSTRAINT pk_geom_cols PRIMARY KEY (table_name, column_name), CONSTRAINT uk_gc_table_name UNIQUE (table_name), CONSTRAINT fk_gc_tn FOREIGN KEY (table_name) REFERENCES gpkg_contents(table_name), CONSTRAINT fk_gc_srs FOREIGN KEY (srs_id) REFERENCES gpkg_spatial_ref_sys (srs_id))', rows: geo, unique: [[0, 1], [0]] },
    ...tables,
  ], 0x47504b47, 10300);
}

// ---------------------------------------------------------------- KML

/** A small reader of XML: enough for KML, and the same in tests, where there is no page. */
interface Tag { name: string; attrs: Record<string, string>; kids: Tag[]; text: string }
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (s: string) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, d, x, n) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, d ? +d : parseInt(x, 16))) : ENTITY[n] ?? all));
function readXml(s: string): Tag {
  const root: Tag = { name: '', attrs: {}, kids: [], text: '' }, stack = [root], re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<[?!][^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const t: Tag = { name: m[3].replace(/^.*:/, ''), attrs: Object.fromEntries([...(m[4] ?? '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], plain(a[2] ?? a[3])])), kids: [], text: '' };
      top.kids.push(t);
      if (!m[5]) stack.push(t);
    } else if (m[6]) top.text += plain(m[6]);
  }
  return root;
}

/** Lines and points of a KML, one set per file. The folder of each is kept as a value. */
export function readKml(text: string, name: string): GisSet[] {
  const features: Feature[] = [], kid = (t: Tag, n: string) => t.kids.find((k) => k.name === n);
  const coords = (t: Tag | undefined): number[] => {
    const c = t && (kid(t, 'coordinates') ?? kid(kid(t, 'LinearRing') ?? t, 'coordinates')), out: number[] = [];
    for (const p of (c?.text ?? '').trim().split(/\s+/)) { const [x, y, z] = p.split(',').map(Number); if (Number.isFinite(x) && Number.isFinite(y)) out.push(x, y, Number.isFinite(z) ? z : NaN); }
    return out;
  };
  const shapes = (t: Tag, values: Values) => {
    // Google Earth writes a height of 0 for things that lie on the ground.
    const flat = (l: number[]) => { if (!/absolute/.test(kid(t, 'altitudeMode')?.text ?? '') && l.every((v, i) => i % 3 !== 2 || !v || Number.isNaN(v))) for (let i = 2; i < l.length; i += 3) l[i] = NaN; return l; };
    if (t.name === 'Point') { const l = flat(coords(t)); if (l.length) features.push({ kind: 'point', parts: [l.slice(0, 3)], values }); }
    else if (t.name === 'LineString' || t.name === 'LinearRing') { const l = flat(coords(t)); if (l.length >= 6) features.push({ kind: t.name === 'LinearRing' ? 'area' : 'line', parts: [l], values }); }
    else if (t.name === 'Polygon') { const parts = t.kids.filter((k) => /BoundaryIs$/.test(k.name)).map((k) => flat(coords(k))).filter((l) => l.length >= 9); if (parts.length) features.push({ kind: 'area', parts, values }); }
    else if (t.name === 'Track') { const l: number[] = []; for (const k of t.kids) if (k.name === 'coord') { const [x, y, z] = k.text.trim().split(/\s+/).map(Number); if (Number.isFinite(x) && Number.isFinite(y)) l.push(x, y, Number.isFinite(z) ? z : NaN); } if (l.length >= 6) features.push({ kind: 'line', parts: [flat(l)], values }); }
    else if (t.name === 'MultiGeometry' || t.name === 'MultiTrack') for (const k of t.kids) shapes(k, values);
  };
  const walk = (t: Tag, folder: string) => {
    if (t.name === 'Placemark') {
      const values: Values = {}, put = (k: string, v: string) => { const s = v.trim(); if (k && s) values[k] = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) && !/^[-+]?0\d/.test(s) ? Number(s) : s; };
      put('Name', kid(t, 'name')?.text ?? '');
      if (folder) values.Folder = folder;
      const note = (kid(t, 'description')?.text ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
      const ext = kid(t, 'ExtendedData');
      for (const e of ext?.kids ?? []) { if (e.name === 'Data') put(e.attrs.name, kid(e, 'value')?.text ?? ''); if (e.name === 'SchemaData') for (const q of e.kids) put(q.attrs.name, q.text); }
      if (!ext && note.length < 300) put('Description', note);
      for (const k of t.kids) shapes(k, values);
      return;
    }
    const own = t.name === 'Folder' ? (kid(t, 'name')?.text ?? '').trim() : '';
    for (const k of t.kids) walk(k, own || folder);
  };
  const root = readXml(text);
  if (!root.kids.some((k) => k.name === 'kml')) throw new Error('This is not a KML file, or it is damaged.');
  walk(root, '');
  if (!features.length && /<(\w+:)?NetworkLink>/.test(text)) throw new Error('This KML only holds a link to a file on the internet. In Google Earth, save the places themselves.');
  return [{ name, crs: 'EPSG:4326', features }];
}

const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
/** A set for Google Earth: how it is drawn, and which value names each place. */
export interface KmlSet extends GisSet { color?: string; label?: string; /** Colour of each feature, when they are not all the same. */ colors?: string[] }
const kmlColor = (hex: string) => { const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex); return m ? `ff${m[3]}${m[2]}${m[1]}`.toLowerCase() : 'ff3cb4ff'; };

/** Coordinates must be longitude and latitude. Everything lies on the ground: Google Earth hides what is below it. */
export function writeKml(title: string, sets: KmlSet[]): string {
  const styles = new Map<string, string>(), out: string[] = [];
  const style = (c: string) => { const k = kmlColor(c); if (!styles.has(k)) styles.set(k, `s${styles.size}`); return styles.get(k)!; };
  const co = (p: number[]) => { const l: string[] = []; for (let i = 0; i < p.length; i += 3) l.push(`${p[i].toFixed(8)},${p[i + 1].toFixed(8)}${Number.isFinite(p[i + 2]) ? `,${p[i + 2].toFixed(2)}` : ''}`); return `<coordinates>${l.join(' ')}</coordinates>`; };
  const closed = (p: number[]) => (p[0] === p[p.length - 3] && p[1] === p[p.length - 2] ? p : [...p, p[0], p[1], p[2]]);
  for (const s of sets) {
    out.push(`<Folder><name>${xml(s.name)}</name>`);
    s.features.forEach((f, i) => {
      const label = s.label ? f.values[s.label] : null, body = f.parts.length === 1 || f.kind !== 'line' ? '' : 'multi';
      const line = (p: number[]) => `<LineString><tessellate>1</tessellate>${co(p)}</LineString>`;
      const shape = f.kind === 'point' ? `<Point>${co(f.parts[0])}</Point>` : f.kind === 'line' ? (body ? `<MultiGeometry>${f.parts.map(line).join('')}</MultiGeometry>` : line(f.parts[0]))
        : `<MultiGeometry>${polygons(f.parts).map((g) => `<Polygon><tessellate>1</tessellate>${g.map((p, j) => `<${j ? 'inner' : 'outer'}BoundaryIs><LinearRing>${co(closed(p))}</LinearRing></${j ? 'inner' : 'outer'}BoundaryIs>`).join('')}</Polygon>`).join('')}</MultiGeometry>`;
      const data = Object.entries(f.values).filter(([, v]) => v !== null).map(([k, v]) => `<Data name="${xml(k)}"><value>${xml(String(v))}</value></Data>`).join('');
      out.push(`<Placemark>${label !== null && label !== undefined ? `<name>${xml(String(label))}</name>` : ''}<styleUrl>#${style(s.colors?.[i] ?? s.color ?? '#ffb43c')}</styleUrl>${data ? `<ExtendedData>${data}</ExtendedData>` : ''}${shape}</Placemark>`);
    });
    out.push('</Folder>');
  }
  const defs = [...styles].map(([c, id]) => `<Style id="${id}"><IconStyle><color>${c}</color><scale>0.7</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle><LabelStyle><scale>0.8</scale></LabelStyle><LineStyle><color>${c}</color><width>2</width></LineStyle><PolyStyle><color>40${c.slice(2)}</color></PolyStyle></Style>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${xml(title)}</name>${defs}\n${out.join('\n')}\n</Document></kml>\n`;
}

// ---------------------------------------------------------------- bringing sets into the project's system

type XY = (x: number, y: number) => [number, number];
/** The UTM zone (WGS 84) a place lies in. */
export const utmOf = (lon: number, lat: number): string => `EPSG:32${lat < 0 ? 7 : 6}${String(Math.min(60, Math.max(1, Math.floor((lon + 180) / 6) + 1))).padStart(2, '0')}`;
const firstPoint = (sets: GisSet[]) => { for (const s of sets) for (const f of s.features) if (f.parts[0]?.length) return f.parts[0]; return null; };

/** All sets in one system in metres: the project's, or the file's own when the project has none. `crs`: what they are in now. */
export function settle(sets: GisSet[], project: string | null, /** The project holds data on a local grid, so its place in the world is not known. */ local = false): { sets: GisSet[]; crs: string | null; notes: string[] } {
  const notes: string[] = [], from = (s: GisSet) => { if (s.crs) return s.crs; const p = firstPoint([s]); return p && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90 && s.features.every((f) => f.parts.every((q) => q.every((v, i) => i % 3 === 2 || Math.abs(v) <= 180))) ? 'EPSG:4326' : null; };
  const srcs = sets.map(from), degrees = (c: string) => /^EPSG:4326$|\+proj=longlat|^proj4:GEOG/i.test(c);
  let to = project;
  if (!to) {
    const metres = srcs.find((c): c is string => !!c && /^EPSG:/.test(c) && !degrees(c)), i = srcs.findIndex((c) => !!c);
    if (local && srcs.some((c) => c && degrees(c))) throw new Error('This file is in longitude and latitude, and this project is on a local grid. Set the coordinate system of the project first: click its name at the bottom of the window.');
    if (local) return { sets, crs: null, notes };
    if (metres) to = metres;
    else if (i >= 0) { const p = firstPoint([sets[i]]), w = p && lonLat(srcs[i]!)?.(p[0], p[1]); to = w ? utmOf(w[0], w[1]) : null; }
  }
  if (!to) return { sets, crs: null, notes };
  const out = sets.map((s, i) => {
    const src = srcs[i];
    if (!src) { notes.push(`${s.name} does not say its coordinate system, so it is taken to be in ${crsName(to)}.`); return s; }
    if (src === to) return s;
    const t = transformer(src, to!);
    if (!t) { notes.push(`${s.name}: its coordinate system is not known here, so it is taken to be in ${crsName(to)}.`); return s; }
    if (/^proj4:/.test(src) && !/TOWGS84/i.test(src) && !/wgs.?_?(19)?84|grs.?_?(19)?80/i.test(src)) notes.push(`${s.name}: the file does not say how its datum lies to WGS 84, so it can be off by up to a few hundred metres. Check it against something you know.`);
    notes.push(`${s.name} was converted ${src.startsWith('EPSG:') ? `from ${src === 'EPSG:4326' ? 'longitude and latitude' : crsName(src)} ` : ''}to ${crsName(to)}.`);
    return { ...s, crs: to, features: moved(s.features, t) };
  });
  return { sets: out, crs: to, notes: [...new Set(notes)] };
}
function lonLat(crs: string): XY | null { return crs === 'EPSG:4326' ? (x, y) => [x, y] : transformer(crs, 'EPSG:4326'); }
function moved(l: Feature[], t: XY): Feature[] {
  return l.map((f) => ({ ...f, parts: f.parts.map((p) => { const o = p.slice(); for (let i = 0; i < o.length; i += 3) [o[i], o[i + 1]] = t(o[i], o[i + 1]); return o; }).filter((p) => p.every((v, i) => i % 3 === 2 || Number.isFinite(v))) })).filter((f) => f.parts.length);
}
/** Sets in longitude and latitude, for Google Earth. Null on a local grid. */
export function toLonLat<T extends GisSet>(sets: T[], crs: string | null): T[] | null {
  const p = projector(crs);
  return p && sets.map((s) => ({ ...s, crs: 'EPSG:4326', features: moved(s.features, (x, y) => { const [lat, lon] = p.toLatLon(x, y); return [lon, lat]; }) }));
}
