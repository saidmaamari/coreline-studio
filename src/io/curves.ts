// Geophysics curves: LAS files, and tables with one depth per row. Both become rows with From and To, like every other table of a hole.
import { toNumber } from '../core/intervals';
import type { CellValue } from '../core/types';
import type { RawTable } from './parse';

export const isLas = (name: string) => /\.las$/i.test(name);
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(^|[a-z])0+(?=\d)/g, '$1');

const shapes = new Map<string, RegExp>();
/** How a hole name may be written in a text: other signs between letters and numbers, and more or fewer zeros in front of a number. */
export function holeShape(id: string): RegExp {
  let r = shapes.get(id);
  if (!r) {
    const parts = id.match(/[a-z]+|\d+/gi) ?? [];
    shapes.set(id, (r = parts.length ? new RegExp(`(?<![a-z0-9])${parts.map((p) => (/\d/.test(p) ? `0*${p.replace(/^0+(?=\d)/, '')}` : p)).join('[^a-z0-9]*')}(?!\\d)`, 'i') : /$^/));
  }
  return r;
}
/** The hole a text is about: the longest known name in it. */
export function holeIn(text: string, holes: string[]): string | null {
  let best: string | null = null;
  for (const h of holes) if ((!best || h.length > best.length) && holeShape(h).test(text)) best = h;
  return best;
}

interface Las { well: string; curves: { name: string; unit: string }[]; rows: (number | null)[][] }
/** A LAS 1.2 or 2.0 file. The first curve is the depth, in metres here whatever the file uses. */
export function readLas(text: string): Las {
  let sec = '', wrap = false, old = false, none = -999.25, well = '', comma = false;
  const curves: Las['curves'] = [], nums: number[][] = [], flat: number[] = [];
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    if (line[0] === '~') { sec = line[1]?.toUpperCase() ?? ''; continue; }
    if (sec === 'A') {
      const v = line.split(comma ? /\s*,\s*/ : /[\s,]+/).map((q) => (q === '' ? NaN : Number(q)));
      if (wrap) flat.push(...v); else nums.push(v);
      continue;
    }
    const m = /^([^.]*?)\s*\.(\S*)\s*(.*?)\s*(?::([^:]*))?$/.exec(line);
    if (!m) continue;
    const key = m[1].trim().toUpperCase(), value = m[3].trim(), after = (m[4] ?? '').trim();
    if (sec === 'V') { if (key === 'VERS') old = parseFloat(value) < 2; if (key === 'WRAP') wrap = /^y/i.test(value); if (key === 'DLM') comma = /^comma/i.test(value); }
    else if (sec === 'W') { if (key === 'NULL' && Number.isFinite(parseFloat(value))) none = parseFloat(value); if (key === 'WELL') well = (old && after ? after : value) || well; else if (!well && key === 'UWI') well = old && after ? after : value; }
    else if (sec === 'C') curves.push({ name: m[1].trim(), unit: m[2] });
  }
  if (curves.length < 2) throw new Error('This LAS file has no curves in it.');
  if (wrap) for (let i = 0; i + curves.length <= flat.length; i += curves.length) nums.push(flat.slice(i, i + curves.length));
  const u = curves[0].unit.toLowerCase(), by = /^f/.test(u) ? 0.3048 : 1;
  const rows = nums.map((r) => curves.map((_, i): number | null => { const v = r[i]; return v === undefined || !Number.isFinite(v) || Math.abs(v - none) < 1e-6 ? null : i ? v : +(v * by).toFixed(4); })).filter((r) => r[0] !== null);
  if (!rows.length) throw new Error('This LAS file has no measurements in it.');
  return { well, curves, rows };
}

const NEAT: Record<string, string> = { gapi: 'API', 'g/c3': 'g/cm³', 'g/cc': 'g/cm³', 'g/cm3': 'g/cm³', 'ohm.m': 'ohm m', ohmm: 'ohm m', k: '' };
/** All chosen LAS files as one table with a hole name and a depth, for `depthSteps`. */
export function lasTable(files: { name: string; text: string }[], known: string[]): RawTable {
  const heads: string[] = [], rows: CellValue[][] = [];
  for (const f of files) {
    const l = readLas(f.text), file = f.name.replace(/\.las$/i, ''), hole = known.find((k) => plain(k) === plain(l.well)) ?? (l.well ? holeIn(l.well, known) : null) ?? holeIn(file, known) ?? (l.well || file);
    const at = l.curves.slice(1).map((c) => { const unit = NEAT[c.unit.toLowerCase()] ?? c.unit, n = unit ? `${c.name} (${unit})` : c.name; let i = heads.indexOf(n); if (i < 0) i = heads.push(n) - 1; return i; });
    for (const r of l.rows) { const o: CellValue[] = [hole, r[0]]; at.forEach((i, k) => { o[i + 2] = r[k + 1]; }); rows.push(o); }
  }
  for (const r of rows) for (let i = 0; i < heads.length + 2; i++) r[i] ??= null;
  return { source: files.length === 1 ? files[0].name : `${files.length} LAS files`, headers: ['HoleID', 'Depth', ...heads], rows };
}

/** Finest step kept, by the number of rows: a log reads the same at 10 cm as at 1 cm. */
const STEPS = [0.1, 0.2, 0.25, 0.5, 1];
/** A row with one depth stands for the stretch halfway to its neighbours. Very dense readings are averaged. */
export function depthSteps(t: RawTable, hole: number, depth: number, most = 250_000): RawTable {
  const byHole = new Map<string, { d: number; r: CellValue[] }[]>(), rest = t.headers.map((_, i) => i).filter((i) => i !== hole && i !== depth);
  for (const r of t.rows) { const id = r[hole], d = toNumber(r[depth]); if (id === null || d === null || d < 0) continue; const k = String(id).trim(); let a = byHole.get(k); if (!a) byHole.set(k, (a = [])); a.push({ d, r }); }
  const gaps: number[] = [];
  let metres = 0;
  for (const a of byHole.values()) { a.sort((x, y) => x.d - y.d); metres += a[a.length - 1].d - a[0].d; for (let i = 1; i < a.length && gaps.length < 5000; i++) if (a[i].d > a[i - 1].d) gaps.push(a[i].d - a[i - 1].d); }
  gaps.sort((x, y) => x - y);
  const step = gaps[gaps.length >> 1] || 1, to = step >= 0.095 && metres / step <= most ? 0 : STEPS.find((s) => s >= step && metres / s <= most) ?? 1, r3 = (v: number) => Math.round(v * 1000) / 1000;
  const rows: CellValue[][] = [];
  for (const [id, a] of byHole) {
    if (to) {
      const bins = new Map<number, CellValue[][]>();
      for (const q of a) { const b = Math.floor(q.d / to + 1e-6); let l = bins.get(b); if (!l) bins.set(b, (l = [])); l.push(q.r); }
      for (const [b, l] of bins) rows.push([id, r3(b * to), r3((b + 1) * to), ...rest.map((i): CellValue => { const n = l.map((r) => r[i]).filter((v) => v !== null), v = n.map(toNumber).filter((x): x is number => x !== null); return v.length ? +(v.reduce((x, y) => x + y, 0) / v.length).toPrecision(6) : n[0] ?? null; })]);
    } else a.forEach((q, i) => {
      // A gap in the readings stays a gap.
      const up = i ? Math.min(q.d - a[i - 1].d, step * 1.5) : step, down = i + 1 < a.length ? Math.min(a[i + 1].d - q.d, step * 1.5) : 0;
      if (up + down > 0) rows.push([id, r3(Math.max(0, q.d - up / 2)), r3(q.d + down / 2), ...rest.map((k) => q.r[k])]);
    });
  }
  return { source: t.source, headers: [t.headers[hole], 'From', 'To', ...rest.map((i) => t.headers[i])], rows, curve: true };
}
