// Made-up solids and surfaces for the tests.
import { makeSurface, type Strings, type Tin } from '../../src/core/tin';

export const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, inward = false): Float64Array => {
  const p = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return Float64Array.from(f.flatMap((t) => (inward ? [...t].reverse() : t).flatMap((i) => p[i])));
};
/** A surface over a square, with any height. */
export const plate = (x0: number, y0: number, x1: number, y1: number, n: number, z: (x: number, y: number) => number): Tin => {
  const s: Strings = { xyz: [], seg: [] };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = x0 + ((x1 - x0) * i) / n, y = y0 + ((y1 - y0) * j) / n; s.xyz.push(x, y, z(x, y)); }
  return makeSurface(s)!.tin;
};
