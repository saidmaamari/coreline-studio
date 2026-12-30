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

/** Weights that give each cell of ground the same say, however many samples were taken in it. They add up to the number of samples. */
export function declusterWeights(pts: { x: number; y: number; z: number; len: number }[], size: number, shifts = 8): Float64Array {
  const w = new Float64Array(pts.length);
  if (!pts.length || !(size > 0)) return w.fill(1);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); z0 = Math.min(z0, p.z); }
  // Where the cells start should not matter, so several starts are averaged.
  for (let s = 0; s < shifts; s++) {
    const o = (s / shifts) * size, cells = new Map<string, number>(), keys = pts.map((p) => {
      const k = `${Math.floor((p.x - x0 + o) / size)},${Math.floor((p.y - y0 + o) / size)},${Math.floor((p.z - z0 + o) / size)}`;
      cells.set(k, (cells.get(k) ?? 0) + p.len);
      return k;
    });
    pts.forEach((p, i) => { w[i] += p.len / cells.get(keys[i])! / cells.size; });
  }
  const f = pts.length / shifts;
  return w.map((v) => v * f);
}

/** Mean at a run of cell sizes, and the size at which it moves furthest from the plain mean: the usual choice. */
export function declusterSizes(pts: { x: number; y: number; z: number; len: number; v: number }[], steps = 16): { sizes: { size: number; mean: number }[]; plain: number; best: number } | null {
  if (pts.length < 10) return null;
  let a = [Infinity, Infinity], b = [-Infinity, -Infinity], sl = 0, sv = 0;
  for (const p of pts) { a = [Math.min(a[0], p.x), Math.min(a[1], p.y)]; b = [Math.max(b[0], p.x), Math.max(b[1], p.y)]; sl += p.len; sv += p.len * p.v; }
  const wide = Math.max(b[0] - a[0], b[1] - a[1]), plain = sv / sl;
  if (!(wide > 0) || !(sl > 0)) return null;
  const lo = wide / 60, hi = wide / 2, two = (v: number) => Number(v.toPrecision(2));
  const sizes = Array.from({ length: steps }, (_, i) => two(lo * (hi / lo) ** (i / (steps - 1)))).map((size) => ({ size, mean: weightedMean(pts.map((p) => p.v), declusterWeights(pts, size, 4)) }));
  return { sizes, plain, best: sizes.reduce((q, s) => (Math.abs(s.mean - plain) > Math.abs(q.mean - plain) ? s : q)).size };
}

export function weightedMean(v: number[], w: ArrayLike<number>): number {
  let s = 0, t = 0;
  v.forEach((x, i) => { s += x * w[i]; t += w[i]; });
  return t > 0 ? s / t : NaN;
}

/** Values in order with the share of the weight below each, for probability plots and quantiles. `i` is the place in the list given. */
export function cumulative(v: number[], w?: ArrayLike<number>): { i: number; v: number; p: number }[] {
  const o = v.map((x, i) => ({ i, v: x, p: 0 })).sort((a, b) => a.v - b.v);
  let t = 0, s = 0;
  for (const q of o) t += w ? w[q.i] : 1;
  for (const q of o) { const k = w ? w[q.i] : 1; q.p = (s + k / 2) / t; s += k; }
  return o;
}
export function quantileOf(c: { v: number; p: number }[], p: number): number {
  if (!c.length) return NaN;
  const i = c.findIndex((q) => q.p >= p);
  if (i < 0) return c[c.length - 1].v;
  if (i === 0) return c[0].v;
  const a = c[i - 1], b = c[i];
  return a.v + ((p - a.p) / (b.p - a.p || 1)) * (b.v - a.v);
}

/** Standard normal quantile (Acklam's approximation, good to 1e-9 relative). */
export function normalScore(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239], b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783], d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  if (!(p > 0)) return -Infinity;
  if (!(p < 1)) return Infinity;
  const tail = (q: number) => (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)));
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)));
  const q = p - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Values of two numeric columns at the same place of a hole. Columns of two tables meet at the middle of the first one's interval. */
export function pairs(at: IntervalTable, a: string, bt: IntervalTable, b: string): { holeId: string; from: number; to: number; a: number; b: number }[] {
  const other = at === bt ? null : groupByHole(bt.rows);
  return at.rows.flatMap((r) => {
    const x = toNumber(r.values[a]);
    if (x === null) return [];
    const m = (r.from + r.to) / 2, q = other ? other.get(r.holeId)?.find((s) => m >= s.from && m < s.to) : r, y = q ? toNumber(q.values[b]) : null;
    return y === null ? [] : [{ holeId: r.holeId, from: r.from, to: r.to, a: x, b: y }];
  });
}

/** Straight-line correlation of two lists. */
export function correlation(x: number[], y: number[]): number {
  const n = x.length, mx = x.reduce((s, v) => s + v, 0) / n, my = y.reduce((s, v) => s + v, 0) / n;
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < n; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
  return n > 2 && b > 0 && c > 0 ? a / Math.sqrt(b * c) : NaN;
}
