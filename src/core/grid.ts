// Where the blocks of a grid are. A grid may be turned about the vertical; everything that needs a block's position goes through here.
import type { GridDef } from '../model/engine';
import type { Pt } from './mine';

const D2R = Math.PI / 180;
/** Cosine and sine of the turn. */
const turn = (g: Pick<GridDef, 'rot'>): [number, number] => [Math.cos((g.rot ?? 0) * D2R), Math.sin((g.rot ?? 0) * D2R)];

/**
 * A point in the frame of the grid: turned back about the centre of the first block, so blocks lie at ox + i × dx and oy + j × dy
 * as if the grid had never been turned.
 */
export function toGrid(g: Pick<GridDef, 'ox' | 'oy' | 'rot'>, x: number, y: number): Pt {
  if (!g.rot) return [x, y];
  const [c, s] = turn(g), u = x - g.ox, v = y - g.oy;
  return [g.ox + u * c - v * s, g.oy + u * s + v * c];
}
/** The way back: from the frame of the grid to project coordinates. */
export function fromGrid(g: Pick<GridDef, 'ox' | 'oy' | 'rot'>, x: number, y: number): Pt {
  if (!g.rot) return [x, y];
  const [c, s] = turn(g), u = x - g.ox, v = y - g.oy;
  return [g.ox + u * c + v * s, g.oy - u * s + v * c];
}
/** Centre of a block in project coordinates. */
export const blockCentre = (g: GridDef, ix: number, iy: number): Pt => fromGrid(g, g.ox + ix * g.dx, g.oy + iy * g.dy);

/** Outer corners of the grid on the map, anticlockwise. */
export function gridCorners(g: GridDef): Pt[] {
  const x0 = g.ox - g.dx / 2, y0 = g.oy - g.dy / 2, x1 = g.ox + (g.nx - 0.5) * g.dx, y1 = g.oy + (g.ny - 0.5) * g.dy;
  return ([[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as Pt[]).map(([x, y]) => fromGrid(g, x, y));
}
/** West, south, east and north limits of the grid. */
export function gridBox(g: GridDef): [number, number, number, number] {
  const p = gridCorners(g), x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}
/** Limits, in the frame of the grid, of a window in project coordinates. */
export function windowInGrid(g: GridDef, w: [number, number, number, number]): [number, number, number, number] {
  if (!g.rot) return w;
  const p = [[w[0], w[1]], [w[2], w[1]], [w[2], w[3]], [w[0], w[3]]].map(([x, y]) => toGrid(g, x, y)), x = p.map((q) => q[0]), y = p.map((q) => q[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}
/** Words for a turned grid, empty for one that is square to north. */
export const turnText = (g: GridDef): string => (g.rot ? `turned to azimuth ${Math.round((((g.rot % 360) + 360) % 360) * 100) / 100}°` : '');
