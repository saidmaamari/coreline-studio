// Data analysis helpers: join a grade field to a grouping field (e.g. Cu by lithology),
// group statistics, correlations and automatic "insights".
import { groupByHole, toNumber } from './intervals';
import type { CellValue, IntervalRow, IntervalTable } from './types';

export interface JoinedSample {
  holeId: string;
  from: number;
  to: number;
  value: number;
  group: string | null;
}

/** Category at a depth in a hole's (sorted) interval list. */
function categoryAt(rows: IntervalRow[], column: string, depth: number): string | null {
  let lo = 0, hi = rows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = rows[mid];
    if (depth < r.from) hi = mid - 1;
    else if (depth >= r.to) lo = mid + 1;
    else {
      const v: CellValue | undefined = r.values[column];
      return v === null || v === undefined || v === '' ? null : String(v);
    }
  }
  return null;
}

/**
 * Each numeric sample gets the group (category) logged at its mid-depth.
 * Works when grade and category are in different tables (assays vs logging).
 */
export function joinSamples(gradeTable: IntervalTable, gradeColumn: string, groupTable: IntervalTable | null, groupColumn: string | null): JoinedSample[] {
  const out: JoinedSample[] = [];
  const groupRows = groupTable && groupColumn ? groupByHole(groupTable.rows) : null;
  for (const r of gradeTable.rows) {
    const v = toNumber(r.values[gradeColumn]);
    if (v === null) continue;
    let g: string | null = null;
    if (groupTable && groupColumn) {
      if (groupTable === gradeTable) {
        const c = r.values[groupColumn];
        g = c === null || c === undefined || c === '' ? null : String(c);
      } else {
        const rows = groupRows!.get(r.holeId);
        g = rows ? categoryAt(rows, groupColumn, (r.from + r.to) / 2) : null;
      }
    }
    out.push({ holeId: r.holeId, from: r.from, to: r.to, value: v, group: g });
  }
  return out;
}

export interface GroupStats {
  group: string;
  n: number;
  metres: number;
  mean: number; // length-weighted
  median: number;
  p10: number;
  p25: number;
  p75: number;
  p90: number;
  min: number;
  max: number;
  aboveCut: number; // fraction of metres >= cutoff
  metalShare: number; // share of total (value × metres) in this group
}

function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const pos = (sorted.length - 1) * q;
  const i = Math.floor(pos);
  const f = pos - i;
  return i + 1 < sorted.length ? sorted[i] * (1 - f) + sorted[i + 1] * f : sorted[i];
}

export function groupStats(samples: JoinedSample[], cutoff: number | null): GroupStats[] {
  const by = new Map<string, JoinedSample[]>();
  let totalMetal = 0;
  for (const s of samples) {
    const k = s.group ?? '(not logged)';
    let a = by.get(k);
    if (!a) by.set(k, (a = []));
    a.push(s);
    totalMetal += s.value * Math.max(0, s.to - s.from);
  }
  const out: GroupStats[] = [];
  for (const [group, arr] of by) {
    const vals = arr.map((s) => s.value).sort((a, b) => a - b);
    let m = 0, vm = 0, above = 0;
    for (const s of arr) {
      const l = Math.max(0, s.to - s.from);
      m += l;
      vm += l * s.value;
      if (cutoff !== null && s.value >= cutoff) above += l;
    }
    out.push({
      group, n: arr.length, metres: m,
      mean: m > 0 ? vm / m : vals.reduce((a, b) => a + b, 0) / vals.length,
      median: quantile(vals, 0.5), p10: quantile(vals, 0.1), p25: quantile(vals, 0.25), p75: quantile(vals, 0.75), p90: quantile(vals, 0.9),
      min: vals[0], max: vals[vals.length - 1],
      aboveCut: m > 0 ? above / m : 0,
      metalShare: totalMetal > 0 ? vm / totalMetal : 0,
    });
  }
  return out.sort((a, b) => b.mean - a.mean);
}

/** Pearson correlation of log10 values for two numeric columns in the same table. */
export function logCorrelation(t: IntervalTable, a: string, b: string): { r: number; n: number } {
  const xs: number[] = [], ys: number[] = [];
  for (const row of t.rows) {
    const x = toNumber(row.values[a]), y = toNumber(row.values[b]);
    if (x === null || y === null || x <= 0 || y <= 0) continue;
    xs.push(Math.log10(x)); ys.push(Math.log10(y));
  }
  const n = xs.length;
  if (n < 10) return { r: NaN, n };
  const mx = xs.reduce((p, c) => p + c, 0) / n, my = ys.reduce((p, c) => p + c, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx, dy = ys[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
  return { r: sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN, n };
}

export function histogram(values: number[], bins: number, log: boolean): { edges: number[]; counts: number[] } {
  const vals = values.filter((v) => Number.isFinite(v) && (!log || v > 0));
  if (!vals.length) return { edges: [0, 1], counts: [0] };
  const tf = (v: number) => (log ? Math.log10(v) : v);
  let lo = Infinity, hi = -Infinity;
  for (const v of vals) { const t = tf(v); if (t < lo) lo = t; if (t > hi) hi = t; }
  if (hi === lo) hi = lo + 1;
  const counts = new Array<number>(bins).fill(0);
  for (const v of vals) counts[Math.min(bins - 1, Math.floor(((tf(v) - lo) / (hi - lo)) * bins))]++;
  const edges = Array.from({ length: bins + 1 }, (_, i) => { const t = lo + ((hi - lo) * i) / bins; return log ? Math.pow(10, t) : t; });
  return { edges, counts };
}
