import { toNumber } from '../core/intervals';
import { unitIn } from './blockModel';
import { normaliseDips } from '../core/desurvey';
import type { CellValue, Collar, ColumnKind, IntervalRow, IntervalTable, SurveyStation } from '../core/types';
import type { RawTable } from './parse';

export type TableKind = 'collar' | 'survey' | 'assay' | 'lithology' | 'interval' | 'ignore';

export type FieldKey = 'holeId' | 'x' | 'y' | 'z' | 'depth' | 'azimuth' | 'dip' | 'from' | 'to';

export interface TableMapping {
  kind: TableKind;
  name: string;
  fields: Partial<Record<FieldKey, number>>; // column index
  dataColumns: number[]; // for interval tables
  kinds: ColumnKind[]; // per header
}

const norm = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, '').replace(/[^a-z0-9]/g, '');

const PATTERNS: Record<FieldKey, RegExp> = {
  holeId: /^(holeid|bhid|hole|holeno|holename|holenumber|drillhole|dhid|dh|siteid|holecode|hid)$/,
  x: /^(x|east|easting|eastings|e|utme|xcoord|xcollar|mgae|mga94e|eastutm|collarx|collareast|xutm)$/,
  y: /^(y|north|northing|northings|n|utmn|ycoord|ycollar|mgan|mga94n|northutm|collary|collarnorth|yutm)$/,
  z: /^(z|rl|elev|elevation|height|alt|altitude|collarrl|zcoord|zcollar|collarz|ahd|mrl|rlm)$/,
  depth: /^(depth|eoh|maxdepth|totaldepth|td|holedepth|finaldepth|depthm|length|eohdepth|surveydepth|md|at|distance|dist)$/,
  azimuth: /^(az|azi|azim|azimuth|azm|bearing|brg|azimuthtrue|azimuthgrid|azgrid|aztrue|azimuthmag)$/,
  dip: /^(dip|incl|inclination|angle|dipdeg|plunge)$/,
  from: /^(from|depthfrom|fromm|mfrom|start|top|fromdepth|sampfrom|intervalfrom|f)$/,
  to: /^(to|depthto|tom|mto|end|bottom|base|todepth|sampto|intervalto|t)$/,
};

const LITH_HEADER = /(lith|rock|geol|unit|formation|strat|lcode|rocktype|weath|alter|alt|min|code|desc|zone|domain|ox)/;

export function guessField(headers: string[], key: FieldKey, exclude: Set<number>): number | undefined {
  const hs = headers.map(norm);
  for (let i = 0; i < hs.length; i++) if (!exclude.has(i) && PATTERNS[key].test(hs[i])) return i;
  const at = (re: RegExp | undefined) => (re ? hs.findIndex((q, i) => !exclude.has(i) && re.test(q)) : -1);
  if (key === 'holeId') { const i = at(/^id$/); if (i >= 0) return i; } // often just a row number, so only when nothing says hole
  // looser contains-match
  const loose: Partial<Record<FieldKey, RegExp>> = {
    holeId: /hole|bhid|dhid/,
    x: /east/,
    y: /north/,
    z: /elev|rl$/,
    azimuth: /azi/,
    dip: /dip|incl/,
    from: /from/,
    to: /^to(m|depth)?$|to$/,
    depth: /depth|eoh/,
  };
  let i = at(loose[key]);
  // Longitude and latitude only when the file has no metres.
  if (i < 0) i = at(key === 'x' ? /^(longitude|lon|long)$/ : key === 'y' ? /^(latitude|lat)$/ : undefined);
  return i < 0 ? undefined : i;
}

export function columnKinds(t: RawTable): ColumnKind[] {
  return t.headers.map((_, j) => {
    let num = 0;
    let n = 0;
    for (let i = 0; i < Math.min(t.rows.length, 2000); i++) {
      const v = t.rows[i][j];
      if (v === null) continue;
      n++;
      if (toNumber(v) !== null) num++;
    }
    return n > 0 && num / n >= 0.8 ? 'numeric' : 'categorical';
  });
}

export function autoMap(t: RawTable): TableMapping {
  const kinds = columnKinds(t);
  const used = new Set<number>();
  const take = (k: FieldKey) => {
    const i = guessField(t.headers, k, used);
    if (i !== undefined) used.add(i);
    return i;
  };
  const fields: Partial<Record<FieldKey, number>> = {};
  fields.holeId = take('holeId');
  // From and To only count as a pair of numbers: "Total_Depth" or a start date is neither.
  const from = guessField(t.headers, 'from', used), to = guessField(t.headers, 'to', new Set([...used, from ?? -1]));
  const interval = from !== undefined && to !== undefined && kinds[from] === 'numeric' && kinds[to] === 'numeric';
  const baseName = t.source.replace(/\.(csv|txt|tsv|xlsx)$/i, '').split('›').pop()!.trim();
  const lname = baseName.toLowerCase();

  if (interval) {
    used.add(from).add(to);
    fields.from = from;
    fields.to = to;
    // Skip ID-like text columns (sample numbers etc.) by default
    const idLike = (i: number) => {
      if (kinds[i] !== 'categorical') return false;
      const vals = new Set<string>();
      let n = 0;
      for (const r of t.rows) { const v = r[i]; if (v !== null) { vals.add(String(v)); n++; } }
      return n > 30 && vals.size / n > 0.5;
    };
    const dataColumns = t.headers.map((_, i) => i).filter((i) => !used.has(i) && !idLike(i));
    const catCols = dataColumns.filter((i) => kinds[i] === 'categorical');
    const numCols = dataColumns.filter((i) => kinds[i] === 'numeric');
    let kind: TableKind = 'interval';
    if (/lith|geol|log|rock/.test(lname) || (catCols.some((i) => LITH_HEADER.test(norm(t.headers[i]))) && numCols.length <= catCols.length)) kind = 'lithology';
    else if (/assay|geochem|grade|sample|chem/.test(lname) || numCols.length >= 1) kind = 'assay';
    const name = kind === 'lithology' ? (/lith|geol/.test(lname) ? baseName : 'Lithology') : kind === 'assay' ? (/assay/.test(lname) ? baseName : baseName || 'Assays') : baseName;
    return { kind, name, fields, dataColumns, kinds };
  }

  const x = take('x');
  const y = take('y');
  if (x !== undefined && y !== undefined) {
    fields.x = x;
    fields.y = y;
    fields.z = take('z');
    fields.depth = take('depth');
    fields.azimuth = take('azimuth');
    fields.dip = take('dip');
    return { kind: 'collar', name: 'Collars', fields, dataColumns: t.headers.map((_, i) => i).filter((i) => !used.has(i)), kinds };
  }

  const depth = take('depth');
  const az = take('azimuth');
  const dip = take('dip');
  if (depth !== undefined && dip !== undefined) {
    fields.depth = depth;
    fields.azimuth = az;
    fields.dip = dip;
    return { kind: 'survey', name: 'Surveys', fields, dataColumns: [], kinds };
  }
  return { kind: 'ignore', name: baseName, fields, dataColumns: [], kinds };
}

const str = (v: CellValue): string => (v === null ? '' : String(v).trim());
const num = (v: CellValue | undefined): number | null => (v === undefined ? null : toNumber(v));

export function buildCollars(t: RawTable, m: TableMapping): { collars: Collar[]; dipFlipped: boolean } {
  const f = m.fields;
  const out: Collar[] = [];
  for (const r of t.rows) {
    const id = f.holeId !== undefined ? str(r[f.holeId]) : '';
    if (!id) continue;
    const x = f.x !== undefined ? num(r[f.x]) : null;
    const y = f.y !== undefined ? num(r[f.y]) : null;
    if (x === null || y === null) continue;
    const extra: Record<string, CellValue> = {};
    for (const i of m.dataColumns) extra[t.headers[i]] = r[i];
    out.push({
      holeId: id,
      x,
      y,
      z: (f.z !== undefined ? num(r[f.z]) : null) ?? 0,
      depth: (f.depth !== undefined ? num(r[f.depth]) : null) ?? 0,
      azimuth: f.azimuth !== undefined ? num(r[f.azimuth]) : null,
      dip: f.dip !== undefined ? num(r[f.dip]) : null,
      extra,
    });
  }
  const { rows, flipped } = normaliseDips(out);
  return { collars: rows, dipFlipped: flipped };
}

/** A station without an azimuth takes that of the nearest station in its hole, else the collar's. */
export function buildSurveys(t: RawTable, m: TableMapping, collars: Collar[] = []): { surveys: SurveyStation[]; dipFlipped: boolean } {
  const f = m.fields;
  const out: SurveyStation[] = [], blank: SurveyStation[] = [], known = new Map<string, SurveyStation[]>();
  for (const r of t.rows) {
    const id = f.holeId !== undefined ? str(r[f.holeId]) : '';
    const d = f.depth !== undefined ? num(r[f.depth]) : null;
    const dip = f.dip !== undefined ? num(r[f.dip]) : null;
    if (!id || d === null || dip === null) continue;
    const az = f.azimuth !== undefined ? num(r[f.azimuth]) : null, s: SurveyStation = { holeId: id, depth: d, azimuth: az ?? 0, dip };
    out.push(s);
    if (az === null) blank.push(s); else known.set(id, [...(known.get(id) ?? []), s]);
  }
  const collarAz = new Map(collars.map((c) => [c.holeId, c.azimuth]));
  for (const s of blank) {
    let near: SurveyStation | null = null;
    for (const q of known.get(s.holeId) ?? []) if (!near || Math.abs(q.depth - s.depth) < Math.abs(near.depth - s.depth)) near = q;
    s.azimuth = near?.azimuth ?? collarAz.get(s.holeId) ?? 0;
  }
  const { rows, flipped } = normaliseDips(out);
  return { surveys: rows as SurveyStation[], dipFlipped: flipped };
}

export function unitFromHeader(h: string): string | undefined {
  return unitIn(h) ?? (/(^|[^a-z])gt([^a-z]|$)/i.test(h) ? 'g/t' : undefined);
}

export function buildIntervalTable(t: RawTable, m: TableMapping, id: string): IntervalTable {
  const f = m.fields;
  const rows: IntervalRow[] = [];
  for (const r of t.rows) {
    const holeId = f.holeId !== undefined ? str(r[f.holeId]) : '';
    const from = f.from !== undefined ? num(r[f.from]) : null;
    const to = f.to !== undefined ? num(r[f.to]) : null;
    if (!holeId || from === null || to === null) continue;
    const values: Record<string, CellValue> = {};
    for (const i of m.dataColumns) {
      const v = r[i];
      values[t.headers[i]] = m.kinds[i] === 'numeric' ? num(v) : v === null ? null : String(v);
    }
    rows.push({ holeId, from, to, values });
  }
  return {
    id,
    name: m.name,
    role: m.kind === 'lithology' ? 'lithology' : m.kind === 'assay' ? 'assay' : 'other',
    columns: m.dataColumns.map((i) => ({ name: t.headers[i], kind: m.kinds[i], unit: m.kinds[i] === 'numeric' ? unitFromHeader(t.headers[i]) : undefined })),
    rows,
  };
}
