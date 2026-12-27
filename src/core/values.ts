// The imported data of each interval, as the text written beside it. Nothing is averaged or split into metres here:
// every text says over which depths its values were measured.
import { toNumber } from './intervals';
import type { CellValue, IntervalRow, IntervalTable } from './types';

/** A piece of a text: the value of column `col`, or the depths when that is -1. */
export interface ValuePart { col: number; text: string }
/** One text: written half-way between depths `a` and `b`. */
export interface HoleValue { a: number; b: number; text: string; parts: ValuePart[] }
/** A chosen column with the rows of one hole, sorted by depth. `name` is written before numbers; words such as rock types speak for themselves. */
export interface ValueColumn { table: string; column: string; name: string; numeric: boolean; rows: IntervalRow[] }

const EPS = 1e-6;
const has = (v: CellValue | undefined) => v !== null && v !== undefined && String(v).trim() !== '';

/** A value as it was imported; only long decimals are shortened, to four figures. */
export function valueText(v: CellValue): string {
  if (typeof v !== 'number') return String(v ?? '').trim();
  return v ? String(+v.toFixed(Math.min(20, Math.max(0, 3 - Math.floor(Math.log10(Math.abs(v))))))) : '0';
}

/** Between two pieces of a text. */
export const SPACE = '  ';

const depth = (d: number) => String(+d.toFixed(2));

/**
 * What to write along one hole. The table with the shortest intervals leads; wider intervals, such as logging, are
 * written beside its samples, and by themselves where it has none. Where a sample crosses a boundary both sides are named.
 */
export function holeValues(cols: ValueColumn[], depths: boolean): HoleValue[] {
  const tables = [...new Set(cols.map((c) => c.table))].map((id) => {
    const own = cols.filter((c) => c.table === id), rows = own[0].rows.filter((r) => r.to - r.from > EPS && own.some((c) => has(r.values[c.column])));
    return { id, rows, mean: rows.reduce((s, r) => s + r.to - r.from, 0) / rows.length, at: 0 };
  }).filter((t) => t.rows.length).sort((p, q) => p.mean - q.mean);
  const out: HoleValue[] = [];
  let done: [number, number][] = []; // depths already written, in order
  tables.forEach((t, i) => {
    for (const o of tables) o.at = 0;
    let g = 0;
    for (const r of t.rows) {
      while (g < done.length && done[g][1] <= r.from + EPS) g++;
      const free: [number, number][] = [];
      let a = r.from;
      for (let k = g; k < done.length && done[k][0] < r.to - EPS; k++) { if (done[k][0] - a > EPS) free.push([a, done[k][0]]); a = Math.max(a, done[k][1]); }
      if (r.to - a > EPS) free.push([a, r.to]);
      for (const [from, to] of free) {
        const rows = new Map([[t.id, [r]]]);
        for (const o of tables.slice(i + 1)) {
          while (o.at < o.rows.length && o.rows[o.at].to <= from + EPS) o.at++;
          const l: IntervalRow[] = [];
          for (let k = o.at; k < o.rows.length && o.rows[k].from < to - EPS; k++) if (o.rows[k].to > from + EPS) l.push(o.rows[k]);
          rows.set(o.id, l);
        }
        const parts: ValuePart[] = depths ? [{ col: -1, text: `${depth(r.from)}–${depth(r.to)} m` }] : [];
        cols.forEach((c, col) => {
          const v = [...new Set((rows.get(c.table) ?? []).map((q) => q.values[c.column]).filter(has).map((q) => valueText(q!)))];
          if (v.length) parts.push({ col, text: `${c.numeric || v.every((q) => toNumber(q) !== null) ? `${c.name} ` : ''}${v.join(' / ')}` });
        });
        out.push({ a: from, b: to, text: parts.map((q) => q.text).join(SPACE), parts });
      }
    }
    done = joined([...done, ...t.rows.map((r): [number, number] => [r.from, r.to])]);
  });
  return out.sort((p, q) => p.a - q.a);
}

function joined(l: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [a, b] of l.sort((p, q) => p[0] - q[0])) { const last = out[out.length - 1]; if (last && a <= last[1] + EPS) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}

/** Names for columns written side by side: without their unit, unless that would make two of them the same. */
export function shortNames(fields: { column: string; table: Pick<IntervalTable, 'name'> }[]): string[] {
  const apart = (l: string[]) => new Set(l.map((s) => s.toLowerCase())).size === l.length;
  const full = fields.map((f) => f.column), short = full.map((n) => n.replace(/[\s_(\[-]+(pct|percent|%|ppm|ppb|gpt|g[/_]?t)[)\]]?$/i, '') || n);
  return apart(short) ? short : apart(full) ? full : fields.map((f) => `${f.table.name} ${f.column}`);
}

/** Which of `n` colours each shown column gets: its own by its place among all columns, or the next one free, so no two are alike while there are enough. */
export function columnColours(all: string[], shown: string[], n: number): number[] {
  const used = new Set<number>();
  return shown.map((ref) => {
    let i = Math.max(0, all.indexOf(ref)) % n;
    if (used.size < n) while (used.has(i)) i = (i + 1) % n;
    used.add(i);
    return i;
  });
}
