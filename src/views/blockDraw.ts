// Draw the blocks of one grade or geology model at one elevation.
import type { GridDef } from '../model/engine';
import { state, type ModelEntry } from '../state';

export function levelIndex(g: GridDef, rl: number): number {
  const i = Math.floor((rl - (g.oz - g.dz / 2)) / g.dz + 1e-9);
  return i >= 0 && i < g.nz ? i : -1;
}

/** Colour lookup without a field search per block. */
export function blockColour(m: ModelEntry): (v: number) => string | null {
  const ref = m.meta!.field;
  if (m.kind === 'geology') {
    const map = state.project!.style.categoryColors[ref] ?? {}, cols = m.result!.categories.map((c) => map[c] ?? '#999999');
    return (v) => (v >= 0 ? cols[v] : null);
  }
  const { breaks, colors } = state.materials(ref);
  return (v) => { if (Number.isNaN(v)) return null; let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return colors[i]; };
}

export function drawBlocks(ctx: CanvasRenderingContext2D, m: ModelEntry, rl: number, sx: (x: number) => number, sy: (y: number) => number, win: [number, number, number, number], gap = true) {
  const g = m.result!.grid, iz = levelIndex(g, rl);
  if (iz < 0) return;
  const col = blockColour(m), v = m.result!.values;
  const ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2;
  const i0 = Math.max(0, Math.floor((win[0] - ex) / g.dx)), i1 = Math.min(g.nx - 1, Math.floor((win[2] - ex) / g.dx));
  const j0 = Math.max(0, Math.floor((win[1] - ey) / g.dy)), j1 = Math.min(g.ny - 1, Math.floor((win[3] - ey) / g.dy));
  const w = gap && Math.abs(sx(ex + g.dx) - sx(ex)) > 5 ? 1 : 0;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = col(v[(iz * g.ny + j) * g.nx + i]);
    if (!c) continue;
    const x0 = Math.round(sx(ex + i * g.dx)), x1 = Math.round(sx(ex + (i + 1) * g.dx)), y0 = Math.round(sy(ey + (j + 1) * g.dy)), y1 = Math.round(sy(ey + j * g.dy));
    ctx.fillStyle = c;
    ctx.fillRect(x0, y0, Math.max(1, x1 - x0 - w), Math.max(1, y1 - y0 - w));
  }
}

/** The whole level as a picture with its corners in project coordinates, for the map. */
export function levelImage(m: ModelEntry, rl: number, lines: boolean): { url: string; bounds: [number, number, number, number] } | null {
  const g = m.result!.grid;
  if (levelIndex(g, rl) < 0) return null;
  const k = lines ? Math.max(1, Math.min(12, Math.floor(4096 / Math.max(g.nx, g.ny)))) : 1;
  const cv = document.createElement('canvas');
  cv.width = g.nx * k; cv.height = g.ny * k;
  const b: [number, number, number, number] = [g.ox - g.dx / 2, g.oy - g.dy / 2, g.ox + (g.nx - 0.5) * g.dx, g.oy + (g.ny - 0.5) * g.dy];
  drawBlocks(cv.getContext('2d')!, m, rl, (x) => ((x - b[0]) / g.dx) * k, (y) => ((b[3] - y) / g.dy) * k, b);
  return { url: cv.toDataURL('image/png'), bounds: b };
}

export function gradeAt(m: ModelEntry, x: number, y: number, z: number): number | null {
  const g = m.result!.grid, iz = levelIndex(g, z);
  const ix = Math.floor((x - g.ox) / g.dx + 0.5), iy = Math.floor((y - g.oy) / g.dy + 0.5);
  if (iz < 0 || ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) return null;
  const v = m.result!.values[(iz * g.ny + iy) * g.nx + ix];
  return Number.isNaN(v) ? null : v;
}

