// What a planned hole should meet: the blocks of a model along a straight line, to the exact depth where it goes from one into the next.
import type { GridDef } from '../model/engine';
import { toGrid } from './grid';
import { plannedToe } from './mine';
import type { PlannedHole } from './types';

/** Part of a hole in one block; block -1 is outside the model. */
export interface Piece { from: number; to: number; block: number }
/** Neighbouring pieces with the same answer. */
export interface Run<T> { from: number; to: number; is: T }

export function blocksAlong(g: GridDef, h: PlannedHole): Piece[] {
  const toe = plannedToe(h), a = toGrid(g, h.x, h.y), b = toGrid(g, toe[0], toe[1]), L = h.depth;
  if (!(L > 0)) return [];
  const p = [a[0], a[1], h.z], d = [b[0] - a[0], b[1] - a[1], toe[2] - h.z], e = [g.ox - g.dx / 2, g.oy - g.dy / 2, g.oz - g.dz / 2], s = [g.dx, g.dy, g.dz], n = [g.nx, g.ny, g.nz];
  const cuts: number[] = []; // as parts of the length
  for (let k = 0; k < 3; k++) {
    if (Math.abs(d[k]) < 1e-9) continue;
    const u = (p[k] - e[k]) / s[k], v = u + d[k] / s[k];
    for (let i = Math.max(0, Math.ceil(Math.min(u, v))); i <= Math.min(n[k], Math.floor(Math.max(u, v))); i++) cuts.push((e[k] + i * s[k] - p[k]) / d[k]);
  }
  const t = [0, ...cuts.filter((q) => q > 0 && q < 1).sort((x, y) => x - y), 1], out: Piece[] = [];
  for (let i = 1; i < t.length; i++) {
    if ((t[i] - t[i - 1]) * L < 1e-6) continue;
    const m = (t[i] + t[i - 1]) / 2, at = p.map((q, k) => Math.floor((q + d[k] * m - e[k]) / s[k])), inside = at.every((q, k) => q >= 0 && q < n[k]);
    const block = inside ? (at[2] * g.ny + at[1]) * g.nx + at[0] : -1, last = out[out.length - 1];
    if (last && last.block === block) last.to = t[i] * L; else out.push({ from: last ? last.to : t[i - 1] * L, to: t[i] * L, block });
  }
  return out;
}

export function runsOf<T>(pieces: Piece[], is: (block: number) => T): Run<T>[] {
  const out: Run<T>[] = [];
  for (const p of pieces) { const v = is(p.block), l = out[out.length - 1]; if (l && l.is === v) l.to = p.to; else out.push({ from: p.from, to: p.to, is: v }); }
  return out;
}

/** Metres and mean value, by length, of the pieces for which `where` holds. Pieces without a value count in neither. */
export function meanOf(pieces: Piece[], values: Float32Array, where: (p: Piece) => boolean = () => true): { metres: number; mean: number | null } {
  let m = 0, s = 0;
  for (const p of pieces) { const v = p.block < 0 ? NaN : values[p.block]; if (Number.isNaN(v) || !where(p)) continue; m += p.to - p.from; s += v * (p.to - p.from); }
  return { metres: m, mean: m > 0 ? s / m : null };
}
/** Pieces cut to a stretch of the hole. */
export const within = (pieces: Piece[], from: number, to: number): Piece[] => pieces.flatMap((p) => { const a = Math.max(p.from, from), b = Math.min(p.to, to); return b - a > 1e-9 ? [{ from: a, to: b, block: p.block }] : []; });
