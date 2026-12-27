// The imported data of each interval, as the text written beside it. Nothing is averaged or split into metres here:
// every text says over which depths its values were measured.
import type { CellValue, IntervalRow, IntervalTable } from './types';

/** One text: written half-way between depths `a` and `b`. */
export interface HoleValue { a: number; b: number; text: string }
/** A chosen column with the rows of one hole, sorted by depth. `name` is written before the value; '' leaves it out. */
export interface ValueColumn { table: string; column: string; name: string; rows: IntervalRow[] }

const EPS = 1e-6;
const has = (v: CellValue | undefined) => v !== null && v !== undefined && String(v).trim() !== '';

/** A value as it was imported; only long decimals are shortened, to four figures. */
export function valueText(v: CellValue): string {
  if (typeof v !== 'number') return String(v ?? '').trim();
  return v ? String(+v.toFixed(Math.min(20, Math.max(0, 3 - Math.floor(Math.log10(Math.abs(v))))))) : '0';
}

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
      const parts: [number, number][] = [];
      let a = r.from;
      for (let k = g; k < done.length && done[k][0] < r.to - EPS; k++) { if (done[k][0] - a > EPS) parts.push([a, done[k][0]]); a = Math.max(a, done[k][1]); }
      if (r.to - a > EPS) parts.push([a, r.to]);
      for (const [from, to] of parts) {
        const rows = new Map([[t.id, [r]]]);
        for (const o of tables.slice(i + 1)) {
          while (o.at < o.rows.length && o.rows[o.at].to <= from + EPS) o.at++;
          const l: IntervalRow[] = [];
          for (let k = o.at; k < o.rows.length && o.rows[k].from < to - EPS; k++) if (o.rows[k].to > from + EPS) l.push(o.rows[k]);
          rows.set(o.id, l);
        }
        const texts = cols.flatMap((c) => {
          const v = [...new Set((rows.get(c.table) ?? []).map((q) => q.values[c.column]).filter(has).map((q) => valueText(q!)))].join(' / ');
          return v ? [c.name ? `${c.name} ${v}` : v] : [];
        });
        out.push({ a: from, b: to, text: [...(depths ? [`${depth(r.from)}–${depth(r.to)} m`] : []), ...texts].join('  ') });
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
