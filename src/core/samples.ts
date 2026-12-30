// Samples taken at the surface: soil, rock chips, trenches. Points with values, and a picture of how a value changes between them.
import { toNumber } from './intervals';
import type { CellValue, IntervalTable, PointsLayer } from './types';

/** The samples as a table, so that styles, legends and statistics treat them as they treat assays. Each sample counts once. */
export const sampleTable = (l: PointsLayer): IntervalTable => ({ id: l.id, name: l.name, role: 'other', columns: l.columns, rows: l.rows.map((r) => ({ holeId: r.name, from: 0, to: 1, values: r.values })) });

export function sampleBounds(l: PointsLayer): [number, number, number, number] {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of l.rows) { if (r.x < a) a = r.x; if (r.y < b) b = r.y; if (r.x > c) c = r.x; if (r.y > d) d = r.y; }
  return [a, b, c, d];
}

/** Distance from a sample to its nearest neighbour, for the middle sample: what the grid and its reach start from. */
export function sampleSpacing(rows: { x: number; y: number }[]): number {
  if (rows.length < 2) return 50;
  const near = index(rows, Math.max(1e-6, Math.sqrt(area(rows) / rows.length))), step = Math.max(1, Math.floor(rows.length / 400)), d: number[] = [];
  for (let i = 0; i < rows.length; i += step) { const q = near(rows[i].x, rows[i].y, 2, Infinity).find((n) => n.d > 1e-3); if (q) d.push(q.d); }
  d.sort((x, y) => x - y);
  return d[d.length >> 1] ?? 50;
}
const area = (rows: { x: number; y: number }[]) => { let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; for (const r of rows) { a = Math.min(a, r.x); b = Math.min(b, r.y); c = Math.max(c, r.x); d = Math.max(d, r.y); } return Math.max((c - a) * (d - b), (c - a + d - b) ** 2 / 1e4, 1e-9); };

/** Finds the `n` samples nearest to a place, out to `reach`. */
function index(rows: { x: number; y: number }[], cell: number) {
  const m = new Map<string, number[]>(), at = (v: number) => Math.floor(v / cell);
  let most = 0;
  const x0 = rows[0]?.x ?? 0, y0 = rows[0]?.y ?? 0;
  rows.forEach((r, i) => { const a = at(r.x - x0), b = at(r.y - y0), k = `${a},${b}`; let l = m.get(k); if (!l) m.set(k, (l = [])); l.push(i); most = Math.max(most, Math.abs(a), Math.abs(b)); });
  return (x: number, y: number, n: number, reach: number): { i: number; d: number }[] => {
    const cx = at(x - x0), cy = at(y - y0), out: { i: number; d: number }[] = [], far = Math.min(Math.ceil(reach / cell) + 1, most + Math.max(Math.abs(cx), Math.abs(cy)) + 1);
    for (let ring = 0; ring <= far; ring++) {
      for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b += Math.abs(a) === ring ? 1 : 2 * ring || 1) for (const i of m.get(`${cx + a},${cy + b}`) ?? []) { const d = Math.hypot(rows[i].x - x, rows[i].y - y); if (d <= reach) out.push({ i, d }); }
      // Nothing further out can be nearer than the ring itself.
      if (out.length >= n) { out.sort((p, q) => p.d - q.d); if (out[n - 1].d <= ring * cell) break; }
    }
    return out.sort((p, q) => p.d - q.d).slice(0, n);
  };
}

export interface SampleGrid { x0: number; y0: number; d: number; nx: number; ny: number; /** Row 0 is the south edge. NaN: too far from any sample. */ v: Float64Array }
/**
 * Inverse distance squared from the nearest 12 samples within `reach`. `log`: average the logarithms, so that a few very high
 * samples do not spread over everything around them. Only for values above zero.
 */
export function gridSamples(rows: { x: number; y: number; v: number }[], d: number, reach: number, log = false): SampleGrid {
  let a = Infinity, b = Infinity, c = -Infinity, e = -Infinity;
  for (const r of rows) { a = Math.min(a, r.x); b = Math.min(b, r.y); c = Math.max(c, r.x); e = Math.max(e, r.y); }
  const x0 = a - reach / 2, y0 = b - reach / 2, nx = Math.max(1, Math.ceil((c - a + reach) / d)), ny = Math.max(1, Math.ceil((e - b + reach) / d)), v = new Float64Array(nx * ny).fill(NaN);
  if (!rows.length) return { x0: 0, y0: 0, d, nx: 1, ny: 1, v: new Float64Array([NaN]) };
  const near = index(rows, Math.max(d, reach / 2)), lift = log ? rows.map((r) => Math.log(Math.max(r.v, 1e-9))) : rows.map((r) => r.v);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const l = near(x0 + (i + 0.5) * d, y0 + (j + 0.5) * d, 12, reach);
    if (!l.length) continue;
    let s = 0, w = 0;
    for (const q of l) { const k = 1 / Math.max(q.d, d * 0.05) ** 2; s += k * lift[q.i]; w += k; }
    v[j * nx + i] = log ? Math.exp(s / w) : s / w;
  }
  return { x0, y0, d, nx, ny, v };
}

/** A cell size that shows the detail there is without making a picture larger than a screen. */
export const gridCell = (b: [number, number, number, number], spacing: number): number => { const long = Math.max(b[2] - b[0], b[3] - b[1], 1); return Math.max(spacing / 6, long / 900); };

export const sampleValues = (l: PointsLayer, column: string): { x: number; y: number; v: number }[] => l.rows.flatMap((r) => { const v = toNumber(r.values[column]); return v === null ? [] : [{ x: r.x, y: r.y, v }]; });

/** The column that colours the samples at first: the first grade, else the first code that repeats. */
export function firstColumn(l: Pick<PointsLayer, 'columns' | 'rows'>): string | undefined {
  const num = l.columns.filter((c) => c.kind === 'numeric' && !/^(id|fid|objectid|no|number|sample|date|year|zone|depth)\b/i.test(c.name));
  const few = l.columns.find((c) => { if (c.kind === 'numeric') return false; const s = new Set<CellValue>(); for (const r of l.rows) s.add(r.values[c.name] ?? null); return s.size > 1 && s.size <= Math.max(2, Math.min(40, l.rows.length / 2)); });
  return (num[0] ?? few ?? l.columns[0])?.name;
}
