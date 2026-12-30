import { inReach, positionAt } from './desurvey';
import type { CellValue, HolePath, Intercept, IntervalRow, IntervalTable, Sample3D } from './types';

/**
 * Number written as text. A comma is a thousands separator only where it can be one (1,250 or 12,500.5);
 * otherwise it is a decimal comma (0,45). `decimalComma`: the file is known to use decimal commas.
 */
export function parseNumber(s: string, decimalComma = false): number | null {
  let t = s.trim();
  if (/^[-+]?\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.'); // 1.250,5
  else if (!decimalComma && /^[-+]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(t) && !/^[-+]?0/.test(t)) t = t.replace(/,/g, '');
  else if (/^[-+]?\d*,\d+(e[-+]?\d+)?$/i.test(t)) t = t.replace(',', '.');
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function toNumber(v: CellValue | undefined): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (s === '') return null;
  // Below detection, "<0.01": half the limit. Above the lab's range, ">10": the limit itself, the least it can be.
  const n = parseNumber(s.replace(/^[<>]\s*/, ''));
  return n !== null && s[0] === '<' ? n / 2 : n;
}

export function groupByHole(rows: IntervalRow[]): Map<string, IntervalRow[]> {
  const m = new Map<string, IntervalRow[]>();
  for (const r of rows) {
    let a = m.get(r.holeId);
    if (!a) m.set(r.holeId, (a = []));
    a.push(r);
  }
  for (const a of m.values()) a.sort((p, q) => p.from - q.from);
  return m;
}

/** Midpoint 3D samples for a column of an interval table. */
export function samplesFor(table: IntervalTable, column: string, paths: Map<string, HolePath>): Sample3D[] {
  const out: Sample3D[] = [];
  for (const r of table.rows) {
    const p = paths.get(r.holeId);
    if (!p) continue;
    const v = r.values[column];
    if (v === null || v === undefined || v === '') continue;
    const pos = positionAt(p, (r.from + r.to) / 2);
    out.push({ holeId: r.holeId, from: r.from, to: r.to, ...pos, value: v });
  }
  return out;
}

/**
 * Length-weighted downhole composites of a numeric column.
 * Composites with less than `minCoverage` of sampled length are dropped.
 */
export function compositeNumeric(
  rows: IntervalRow[],
  column: string,
  length: number,
  minCoverage = 0.5,
): { from: number; to: number; value: number }[] {
  const out: { from: number; to: number; value: number }[] = [];
  if (rows.length === 0 || length <= 0) return out;
  const sorted = rows.filter((r) => inReach(r.from) && inReach(r.to)).sort((a, b) => a.from - b.from);
  if (!sorted.length) return out;
  const start = Math.floor(sorted[0].from / length) * length;
  const end = Math.max(...sorted.map((r) => r.to));
  let j0 = 0;
  for (let a = start; a < end - 1e-9; a += length) {
    const b = a + length;
    let wsum = 0;
    let vsum = 0;
    while (j0 < sorted.length && sorted[j0].to <= a) j0++;
    for (let j = j0; j < sorted.length && sorted[j].from < b; j++) {
      const r = sorted[j];
      const v = toNumber(r.values[column]);
      if (v === null) continue;
      const ov = Math.min(b, r.to) - Math.max(a, r.from);
      if (ov <= 0) continue;
      wsum += ov;
      vsum += ov * v;
    }
    if (wsum >= length * minCoverage) out.push({ from: a, to: b, value: vsum / wsum });
  }
  return out;
}

/** Ground that belongs together along a hole, such as one logged rock type. */
export interface Run { from: number; to: number; code: number }

/**
 * Composites that never cross from one run into the next. Each run is cut into equal pieces as close to `length` as they can be,
 * so a thin run gives one short piece instead of being lost.
 */
export function compositeInRuns(rows: IntervalRow[], column: string, runs: Run[], length: number, minCoverage = 0.5): { from: number; to: number; value: number; code: number }[] {
  const out: { from: number; to: number; value: number; code: number }[] = [];
  if (length <= 0) return out;
  const known = rows.flatMap((r) => { const v = toNumber(r.values[column]); return v !== null && inReach(r.from) && inReach(r.to) && r.to > r.from ? [{ from: r.from, to: r.to, v }] : []; }).sort((a, b) => a.from - b.from);
  let first = 0;
  for (const run of [...runs].sort((a, b) => a.from - b.from)) {
    const n = Math.max(1, Math.round((run.to - run.from) / length)), step = (run.to - run.from) / n;
    if (!(step > 1e-6)) continue;
    for (let i = 0; i < n; i++) {
      const a = run.from + i * step, b = a + step;
      let w = 0, sum = 0;
      while (first < known.length && known[first].to <= a) first++;
      for (let j = first; j < known.length && known[j].from < b; j++) { const o = Math.min(b, known[j].to) - Math.max(a, known[j].from); if (o > 0) { w += o; sum += o * known[j].v; } }
      if (w >= step * minCoverage) out.push({ from: a, to: b, value: sum / w, code: run.code });
    }
  }
  return out;
}

/**
 * Logged units cut into pieces of at most `length`. Every piece is one unit and every logged contact is kept,
 * so a thin unit is never outvoted by the thicker ones around it.
 */
export function compositeCategorical(
  rows: IntervalRow[],
  column: string,
  length: number,
): { from: number; to: number; value: string }[] {
  const runs: { from: number; to: number; value: string }[] = [];
  if (length <= 0) return runs;
  let end = -Infinity;
  for (const r of rows.filter((q) => inReach(q.from) && inReach(q.to)).sort((a, b) => a.from - b.from)) {
    const v = r.values[column], from = Math.max(r.from, end); // ground logged twice counts once
    if (v === null || v === undefined || v === '' || r.to - from <= 1e-6) continue;
    const last = runs[runs.length - 1];
    if (last && last.value === String(v) && from - last.to < 0.01) last.to = r.to;
    else runs.push({ from, to: r.to, value: String(v) });
    end = r.to;
  }
  return runs.flatMap(({ from, to, value }) => {
    const n = Math.max(1, Math.ceil((to - from) / length - 1e-6)), step = (to - from) / n;
    return Array.from({ length: n }, (_, i) => ({ from: from + i * step, to: from + (i + 1) * step, value }));
  });
}

export interface InterceptParams {
  cutoff: number;
  minLength: number;
  maxDilution: number; // max consecutive metres below cutoff allowed inside an intercept
  includeCutoff: number | null; // optional higher-grade "including" cutoff
}

interface Seg {
  from: number;
  to: number;
  v: number | null;
}

/**
 * Runs of ore. Ground without a result counts as zero grade and as dilution. A run is only carried on over
 * dilution while its average stays at or above the cut-off, so poor ground never costs a run that stands alone.
 */
function aggregate(segs: Seg[], p: { cutoff: number; minLength: number; maxDilution: number }): Omit<Intercept, 'holeId' | 'includes'>[] {
  const res: Omit<Intercept, 'holeId' | 'includes'>[] = [];
  let i = 0;
  while (i < segs.length) {
    if (segs[i].v === null || (segs[i].v as number) < p.cutoff) {
      i++;
      continue;
    }
    // Start of a run.
    const from = segs[i].from;
    let lastGood = i, dil = 0, end = from, sum = 0, metal = 0, to = segs[i].to;
    for (let j = i; j < segs.length; j++) {
      const s = segs[j], start = Math.max(s.from, end); // overlapping results are not counted twice
      if (start - end > 0.01) dil += start - end;
      if (dil > p.maxDilution + 1e-9) break;
      const l = Math.max(0, s.to - start);
      end = Math.max(end, s.to);
      if (s.v !== null) sum += l * s.v;
      if (s.v !== null && s.v >= p.cutoff) {
        dil = 0;
        if (sum >= p.cutoff * (end - from) - 1e-9) { lastGood = j; metal = sum; to = end; }
      } else dil += l;
      if (dil > p.maxDilution + 1e-9) break;
    }
    if (to - from >= p.minLength - 1e-9 && to > from) res.push({ from, to, length: to - from, grade: metal / (to - from), gramMetres: metal });
    i = lastGood + 1;
  }
  return res;
}

/** Significant-intercept calculator (like ASX/TSX drill result tables). */
export function calcIntercepts(table: IntervalTable, column: string, params: InterceptParams): Intercept[] {
  const out: Intercept[] = [];
  for (const [holeId, rows] of groupByHole(table.rows)) {
    const segs: Seg[] = rows.map((r) => ({ from: r.from, to: r.to, v: toNumber(r.values[column]) }));
    for (const it of aggregate(segs, params)) {
      const includes: Intercept[] = [];
      if (params.includeCutoff !== null && params.includeCutoff > params.cutoff) {
        const inner = segs.filter((s) => s.from >= it.from - 1e-9 && s.to <= it.to + 1e-9);
        for (const sub of aggregate(inner, {
          cutoff: params.includeCutoff,
          minLength: Math.max(1, params.minLength / 2),
          maxDilution: Math.min(params.maxDilution, 2),
        })) {
          if (sub.length < it.length - 1e-6) includes.push({ ...sub, holeId, includes: [] });
        }
      }
      out.push({ ...it, holeId, includes });
    }
  }
  return out.sort((a, b) => b.gramMetres - a.gramMetres);
}

/** `wide`: the estimated true width, where the direction of the body is known. */
export function fmtIntercept(it: Intercept, unit: string, decimals = 2, wide: number | null = null): string {
  const f = (n: number) => (Math.abs(n - Math.round(n)) < 1e-6 ? n.toFixed(0) : n.toFixed(1));
  let s = `${f(it.length)}m${wide === null ? '' : ` (true width ${wide.toFixed(1)}m)`} @ ${it.grade.toFixed(decimals)}${unit ? ' ' + unit : ''} from ${f(it.from)}m`;
  for (const inc of it.includes) s += `, incl. ${f(inc.length)}m @ ${inc.grade.toFixed(decimals)}${unit ? ' ' + unit : ''} from ${f(inc.from)}m`;
  return s;
}

export function numericStats(values: number[]): { n: number; min: number; max: number; mean: number; p50: number; p90: number; p97: number } {
  if (values.length === 0) return { n: 0, min: 0, max: 0, mean: 0, p50: 0, p90: 0, p97: 0 };
  const s = values.slice().sort((a, b) => a - b);
  const q = (p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  return { n: s.length, min: s[0], max: s[s.length - 1], mean, p50: q(0.5), p90: q(0.9), p97: q(0.97) };
}
