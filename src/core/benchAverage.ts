// Weighted averages by level. Samples count by the metres of hole inside the level, blocks by the volume or tonnes inside it.
import { eachPiece } from './blockReport';
import { inReach, positionAt } from './desurvey';
import { toNumber } from './intervals';
import type { Range } from './mine';
import type { HolePath, IntervalRow } from './types';
import type { GridDef } from '../model/engine';

/** One column on one level: an average for numbers, the share of each code for text. */
export interface Average { /** Metres, m³ or tonnes that have a value. */ weight: number; mean: number | null; /** Codes with their part of the weight, 0 to 1, the largest first. */ shares: [string, number][] }
/** A straight stretch of one interval, with the elevation of both ends. */
export interface Stretch { row: number; za: number; zb: number; length: number }
export interface SampleColumn { name: string; numeric: boolean }
/** Values per block: numbers, or the index of a code. */
export interface BlockColumn { values: ArrayLike<number>; codes: string[] | null }

/** Shorter than this is rounding at a level boundary, not ground. */
const CRUMB = 1e-6;

class Sum {
  weight = 0; total = 0; parts = new Map<string, number>();
  add(w: number, v: number) { this.weight += w; this.total += w * v; }
  addCode(w: number, c: string) { this.weight += w; this.parts.set(c, (this.parts.get(c) ?? 0) + w); }
  done(): Average {
    if (this.weight <= CRUMB) return { weight: 0, mean: null, shares: [] };
    const shares = [...this.parts].map(([c, w]): [string, number] => [c, w / this.weight]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    return { weight: this.weight, mean: shares.length ? null : this.total / this.weight, shares };
  }
}

/** Where each interval goes. Holes bend, so an interval is cut at every point of its path. */
export function stretchesOf(rows: IntervalRow[], paths: Map<string, HolePath>): Stretch[] {
  const out: Stretch[] = [];
  rows.forEach((r, row) => {
    const p = paths.get(r.holeId);
    if (!p || !(r.to > r.from) || !inReach(r.from) || !inReach(r.to)) return;
    let d = r.from, za = positionAt(p, d).z;
    const go = (to: number) => { const zb = positionAt(p, to).z; out.push({ row, za, zb, length: to - d }); d = to; za = zb; };
    let lo = 0, hi = p.md.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (p.md[m] > r.from) hi = m; else lo = m + 1; }
    for (let i = lo; i < p.md.length && p.md[i] < r.to; i++) go(p.md[i]);
    go(r.to);
  });
  return out;
}

/** Averages of drill hole samples: one list per level, one entry per column. Levels run from the top down and do not overlap. */
export function averageSamples(rows: IntervalRow[], stretches: Stretch[], columns: SampleColumn[], levels: Range[]): Average[][] {
  const sums = levels.map(() => columns.map(() => new Sum()));
  for (const s of stretches) {
    const top = Math.max(s.za, s.zb), low = Math.min(s.za, s.zb), flat = top - low < 1e-9;
    let a = 0, b = levels.length; // the first level whose floor is below the top of this stretch
    while (a < b) { const m = (a + b) >> 1; if (flat ? levels[m].lo <= top : levels[m].lo < top) b = m; else a = m + 1; }
    for (let l = a; l < levels.length && (flat ? levels[l].hi > top : levels[l].hi > low); l++) {
      const metres = flat ? s.length : (s.length * (Math.min(top, levels[l].hi) - Math.max(low, levels[l].lo))) / (top - low);
      if (!(metres > 0)) continue;
      columns.forEach((c, k) => {
        const raw = rows[s.row].values[c.name];
        if (raw === null || raw === undefined || raw === '') return;
        if (!c.numeric) { sums[l][k].addCode(metres, String(raw)); return; }
        const v = toNumber(raw);
        if (v !== null) sums[l][k].add(metres, v);
      });
      if (flat) break;
    }
  }
  return sums.map((l) => l.map((s) => s.done()));
}

/** The same for a block model. With a density, blocks count by tonnes and those without a density are left out. */
export function averageBlocks(g: GridDef, columns: BlockColumn[], density: Float32Array | null, levels: Range[]): Average[][] {
  const sums = levels.map(() => columns.map((c) => ({ sum: new Sum(), parts: c.codes ? new Float64Array(c.codes.length) : null })));
  eachPiece(g, null, levels, (i, volume, l) => {
    const d = density ? density[i] : 1;
    if (!(d > 0)) return;
    for (let k = 0; k < columns.length; k++) {
      const v = columns[k].values[i], to = sums[l][k];
      if (Number.isNaN(v)) continue;
      if (!to.parts) to.sum.add(volume * d, v); else if (v >= 0 && v < to.parts.length) to.parts[v] += volume * d;
    }
  });
  return sums.map((l) => l.map(({ sum, parts }, k) => { parts?.forEach((w, c) => { if (w > 0) sum.addCode(w, columns[k].codes![c]); }); return sum.done(); }));
}
