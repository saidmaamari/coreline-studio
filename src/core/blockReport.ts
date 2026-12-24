// What one block model holds, bench by bench: volumes per class of every column, and grades inside each rock type.
import { toGrid } from './grid';
import { bbox, classOf, clipArea, type ClassTotal, type Pt, type Range } from './mine';
import type { GridDef } from '../model/engine';

/** One column of a model, with the cut-offs its blocks are counted in. */
export interface Counted { values: Float32Array; breaks: number[] }

const none = (): ClassTotal => ({ volume: 0, metal: 0, mass: 0, massVolume: 0, massMetal: 0 });
const empty = (n: number): ClassTotal[] => Array.from({ length: n }, none);
function add(c: ClassTotal, vol: number, v: number, d: number | undefined) {
  c.volume += vol; c.metal += vol * v;
  if (d !== undefined && d > 0) { c.mass += vol * d; c.massVolume += vol; c.massMetal += vol * d * v; }
}

/** Every block, or the part of it, that lies inside the outline and a level. Without an outline the whole model counts. */
export function eachPiece(g: GridDef, outline: Pt[] | null, levels: Range[], put: (block: number, volume: number, level: number) => void): void {
  const ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2, ez = g.oz - g.dz / 2, poly = outline?.map(([x, y]) => toGrid(g, x, y));
  // Layers of blocks each level cuts, and how much of their height. Worked out once, because it is the same for every column of blocks.
  const cuts: { iz: number; h: number; level: number }[] = [];
  levels.forEach((l, level) => {
    for (let iz = Math.max(0, Math.floor((l.lo - ez) / g.dz)); iz < g.nz && ez + iz * g.dz < l.hi; iz++) {
      const h = Math.min(l.hi, ez + (iz + 1) * g.dz) - Math.max(l.lo, ez + iz * g.dz);
      if (h > 1e-9) cuts.push({ iz, h, level });
    }
  });
  let x0 = 0, x1 = g.nx - 1, y0 = 0, y1 = g.ny - 1;
  if (poly) {
    const [a, b, c, d] = bbox(poly);
    x0 = Math.max(0, Math.floor((a - ex) / g.dx)); x1 = Math.min(x1, Math.floor((c - ex) / g.dx));
    y0 = Math.max(0, Math.floor((b - ey) / g.dy)); y1 = Math.min(y1, Math.floor((d - ey) / g.dy));
  }
  for (let iy = y0; iy <= y1; iy++) for (let ix = x0; ix <= x1; ix++) {
    const area = poly ? clipArea(poly, ex + ix * g.dx, ey + iy * g.dy, ex + (ix + 1) * g.dx, ey + (iy + 1) * g.dy) : g.dx * g.dy;
    if (area <= 0) continue;
    for (const c of cuts) put((c.iz * g.ny + iy) * g.nx + ix, area * c.h, c.level);
  }
}

/** Totals per column, level and class. Blocks without a value in a column are not counted in that column. */
export function tallyLevels(g: GridDef, cols: Counted[], density: Float32Array | null | undefined, outline: Pt[] | null, levels: Range[]): ClassTotal[][][] {
  const out = cols.map((c) => levels.map(() => empty(c.breaks.length + 1)));
  eachPiece(g, outline, levels, (i, vol, l) => {
    for (let k = 0; k < cols.length; k++) { const v = cols[k].values[i]; if (!Number.isNaN(v)) add(out[k][l][classOf(cols[k].breaks, v)], vol, v, density?.[i]); }
  });
  return out;
}

/**
 * Grade classes inside each rock code. The last entry of every row is rock that has no grade, so a row always adds up to the
 * whole volume of its rock. The last row is ground with a grade but no rock code, so the columns add up as well. `codes` holds the number of the code of each block.
 */
export function tallyInside(g: GridDef, codes: Float32Array, count: number, grade: Counted, density: Float32Array | null | undefined, outline: Pt[] | null, level: Range): ClassTotal[][] {
  const n = grade.breaks.length + 1, out = Array.from({ length: count + 1 }, () => empty(n + 1));
  eachPiece(g, outline, [level], (i, vol) => {
    const v = grade.values[i], c = Number.isNaN(codes[i]) ? count : codes[i];
    if (c === count && Number.isNaN(v)) return;
    if (Number.isNaN(v)) add(out[c][n], vol, 0, density?.[i]); else add(out[c][classOf(grade.breaks, v)], vol, v, density?.[i]);
  });
  return out;
}
