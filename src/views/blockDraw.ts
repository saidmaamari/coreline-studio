// Draw the blocks of one grade or geology model at one elevation.
import { gridBox, toGrid, windowInGrid } from '../core/grid';
import type { GridDef } from '../model/engine';
import { state, type ModelEntry } from '../state';

export function levelIndex(g: GridDef, rl: number): number {
  const i = Math.floor((rl - (g.oz - g.dz / 2)) / g.dz + 1e-9);
  return i >= 0 && i < g.nz ? i : -1;
}

/** Colour lookup without a field search per block. `all` ignores classes switched off in the layer list. */
export function blockColour(m: ModelEntry, all = false): (v: number) => string | null {
  const ref = m.meta!.field;
  if (m.kind === 'geology') {
    const map = state.project!.style.categoryColors[ref] ?? {}, cols = m.result!.categories.map((c) => (all || state.classShown(ref, c) ? map[c] ?? '#999999' : null));
    return (v) => (v >= 0 ? cols[v] : null);
  }
  const { breaks, colors } = state.materials(ref), cols = colors.map((c, i) => (all || state.classShown(ref, i) ? c : null));
  return (v) => { if (Number.isNaN(v)) return null; let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return cols[i]; };
}

/** Colour of one column of blocks: at a level, or the first shown block seen from above. */
function columnColour(m: ModelEntry, iz: number | null, col: (v: number) => string | null): (i: number, j: number) => string | null {
  const g = m.result!.grid, v = m.result!.values, n = g.nx * g.ny;
  if (iz !== null) return (i, j) => col(v[iz * n + j * g.nx + i]);
  return (i, j) => { for (let k = g.nz - 1, p = k * n + j * g.nx + i; k >= 0; k--, p -= n) { const c = col(v[p]); if (c) return c; } return null; };
}

/** `sx` and `sy` place project coordinates on the picture. For a turned model both must have the same scale. */
export function drawBlocks(ctx: CanvasRenderingContext2D, m: ModelEntry, rl: number | null, sx: (x: number) => number, sy: (y: number) => number, win: [number, number, number, number], gap = true, all = false) {
  const g = m.result!.grid, iz = rl === null ? null : levelIndex(g, rl);
  if (iz !== null && iz < 0) return;
  const at = columnColour(m, iz, blockColour(m, all));
  const ex = g.ox - g.dx / 2, ey = g.oy - g.dy / 2;
  if (g.rot) {
    // Turn the paper about the first block, then draw as if the model were square to it.
    const a = (g.rot * Math.PI) / 180, X = sx(g.ox), Y = sy(g.oy), fx = sx, fy = sy;
    ctx.save();
    ctx.transform(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), X, Y);
    sx = (x) => fx(x) - X; sy = (y) => fy(y) - Y;
    win = windowInGrid(g, win);
  }
  const i0 = Math.max(0, Math.floor((win[0] - ex) / g.dx)), i1 = Math.min(g.nx - 1, Math.floor((win[2] - ex) / g.dx));
  const j0 = Math.max(0, Math.floor((win[1] - ey) / g.dy)), j1 = Math.min(g.ny - 1, Math.floor((win[3] - ey) / g.dy));
  const w = gap && Math.abs(sx(ex + g.dx) - sx(ex)) > 5 ? 1 : 0, lap = g.rot && !w ? 0.6 : 0; // slanted sides are blended, which would leave hairlines between blocks
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const c = at(i, j);
    if (!c) continue;
    const x0 = Math.round(sx(ex + i * g.dx)), x1 = Math.round(sx(ex + (i + 1) * g.dx)), y0 = Math.round(sy(ey + (j + 1) * g.dy)), y1 = Math.round(sy(ey + j * g.dy));
    ctx.fillStyle = c;
    ctx.fillRect(x0, y0, Math.max(1, x1 - x0 - w) + lap, Math.max(1, y1 - y0 - w) + lap);
  }
  if (g.rot) ctx.restore();
}

/** The whole level as a picture with its corners in project coordinates, for the map. */
export function levelImage(m: ModelEntry, rl: number | null, lines: boolean): { url: string; bounds: [number, number, number, number] } | null {
  const g = m.result!.grid;
  if (rl !== null && levelIndex(g, rl) < 0) return null;
  const k = lines ? Math.max(1, Math.min(12, Math.floor(4096 / Math.max(g.nx, g.ny)))) : 1;
  const cv = document.createElement('canvas');
  if (g.rot) {
    // The picture is square to north, so it needs several dots per block to show slanted sides.
    const b = gridBox(g), w = b[2] - b[0], q = b[3] - b[1], s = Math.min((lines ? 12 : 4) / Math.min(g.dx, g.dy), 4096 / Math.max(w, q));
    cv.width = Math.max(1, Math.round(w * s)); cv.height = Math.max(1, Math.round(q * s));
    drawBlocks(cv.getContext('2d')!, m, rl, (x) => (x - b[0]) * s, (y) => (b[3] - y) * s, b);
    return { url: cv.toDataURL('image/png'), bounds: b };
  }
  cv.width = g.nx * k; cv.height = g.ny * k;
  const b: [number, number, number, number] = [g.ox - g.dx / 2, g.oy - g.dy / 2, g.ox + (g.nx - 0.5) * g.dx, g.oy + (g.ny - 0.5) * g.dy];
  drawBlocks(cv.getContext('2d')!, m, rl, (x) => ((x - b[0]) / g.dx) * k, (y) => ((b[3] - y) / g.dy) * k, b);
  return { url: cv.toDataURL('image/png'), bounds: b };
}

/** Value of the block at a point; z null = the top block there. `shown` leaves out blocks that are not drawn. */
export function gradeAt(m: ModelEntry, x: number, y: number, z: number | null, shown: (v: number) => boolean = () => true): number | null {
  const g = m.result!.grid;
  [x, y] = toGrid(g, x, y);
  const ix = Math.floor((x - g.ox) / g.dx + 0.5), iy = Math.floor((y - g.oy) / g.dy + 0.5);
  if (ix < 0 || iy < 0 || ix >= g.nx || iy >= g.ny) return null;
  const V = m.result!.values, empty = (v: number) => (m.kind === 'grade' ? Number.isNaN(v) : !(v >= 0)) || !shown(v);
  const at = (iz: number) => V[(iz * g.ny + iy) * g.nx + ix];
  if (z !== null) { const iz = levelIndex(g, z); if (iz < 0) return null; const v = at(iz); return empty(v) ? null : v; }
  for (let k = g.nz - 1; k >= 0; k--) { const v = at(k); if (!empty(v)) return v; }
  return null;
}

