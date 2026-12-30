// The blocks of a model cut by a vertical section, as a picture that is stretched to its place.
import { hexToRgb } from '../core/color';
import { toGrid } from '../core/grid';
import { alongSection } from '../core/sections';
import type { SectionDef } from '../core/types';
import type { ModelEntry } from '../state';
import { blockColour } from './blockDraw';

export interface Slice { img: HTMLCanvasElement; u0: number; u1: number; v0: number; v1: number }

/** `world` gives the point in the ground of each cell of the picture. */
export function sliceImage(m: ModelEntry, nu: number, nv: number, world: (i: number, j: number) => [number, number, number], alpha: number, all = false): HTMLCanvasElement | null {
  const r = m.result!, g = r.grid, cv = document.createElement('canvas');
  cv.width = nu; cv.height = nv;
  const ctx = cv.getContext('2d')!, img = ctx.createImageData(nu, nv), colour = blockColour(m, all), seen = new Map<string, [number, number, number]>();
  let any = false;
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const [x, y, z] = world(i, j), [gx, gy] = toGrid(g, x, y), ix = Math.round((gx - g.ox) / g.dx), iy = Math.round((gy - g.oy) / g.dy), iz = Math.round((z - g.oz) / g.dz);
    if (ix < 0 || iy < 0 || iz < 0 || ix >= g.nx || iy >= g.ny || iz >= g.nz) continue;
    const hex = colour(r.values[(iz * g.ny + iy) * g.nx + ix]);
    if (!hex) continue;
    let rgb = seen.get(hex);
    if (!rgb) seen.set(hex, (rgb = hexToRgb(hex)));
    const o = (j * nu + i) * 4;
    img.data[o] = rgb[0]; img.data[o + 1] = rgb[1]; img.data[o + 2] = rgb[2]; img.data[o + 3] = alpha;
    any = true;
  }
  if (!any) return null;
  ctx.putImageData(img, 0, 0);
  return cv;
}

export function sectionSlice(m: ModelEntry, s: SectionDef, alpha: number, all = false, fine = 1): Slice | null {
  const g = m.result!.grid, st = Math.min(g.dx, g.dy) / 2 / fine, u0 = -s.halfLength, u1 = s.halfLength, v0 = g.oz - g.dz / 2, v1 = g.oz + (g.nz - 0.5) * g.dz;
  const nu = Math.max(1, Math.min(1500 * fine, Math.ceil((u1 - u0) / st))), nv = Math.max(1, Math.min(1000, Math.ceil((v1 - v0) / (g.dz / 2))));
  const img = sliceImage(m, nu, nv, (i, j) => { const [x, y] = alongSection(s, u0 + ((i + 0.5) / nu) * (u1 - u0)); return [x, y, v1 - ((j + 0.5) / nv) * (v1 - v0)]; }, alpha, all);
  return img && { img, u0, u1, v0, v1 };
}
