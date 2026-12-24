import { describe, expect, it } from 'vitest';
import { aroundBlocks, link, raise, shiftLines, solidLayer } from '../src/core/makeSolid';
import { polyArea, volumeByClass, type Pt } from '../src/core/mine';
import { closedIn, solidsDxf, solidsOf, volumeBetween, volumeInSolid } from '../src/io/solids';
import { readLayerFile } from '../src/io/layers';
import type { ModelResult } from '../src/model/engine';

const E = 431800, N = 2620700; // as large as real mine coordinates
const at = (p: Pt[]): Pt[] => p.map(([x, y]) => [x + E, y + N]);
const only = (t: Float64Array) => { const s = solidsOf(solidLayer('s', 'S', t, '#fff', 'made here')); expect(s).toHaveLength(1); return s[0]; };
const square = at([[0, 0], [100, 0], [100, 100], [0, 100]]);
// An L with a corner in the middle of a straight side, and a comb with deep notches.
const shapes: Record<string, Pt[]> = {
  square, clockwise: [...square].reverse(),
  L: at([[0, 0], [50, 0], [100, 0], [100, 40], [40, 40], [40, 100], [0, 100]]),
  comb: at([[0, 0], [70, 0], [70, 50], [60, 5], [50, 50], [40, 5], [30, 50], [20, 5], [10, 50], [0, 50]]),
};

describe('solids made from outlines', () => {
  for (const [name, p] of Object.entries(shapes)) it(`${name} is closed and has the exact volume`, () => {
    const s = only(raise(p, 480, 490));
    expect(s.closed).toBe(true);
    expect(s.volume).toBeCloseTo(polyArea(p) * 10, 3);
  });
  it('joins two levels: a cut-off pyramid', () => {
    const top = at([[25, 25], [75, 25], [75, 75], [25, 75]]), s = only(link([{ outline: top, z: 530 }, { outline: square, z: 500 }]));
    expect(s.closed).toBe(true);
    expect(s.volume).toBeCloseTo((30 / 3) * (10000 + 2500 + 5000), 3);
  });
  it('joins outlines with different corners and directions over three levels', () => {
    const round = Array.from({ length: 13 }, (_, i): Pt => [E + 50 + 40 * Math.cos(-i * 0.48), N + 50 + 40 * Math.sin(-i * 0.48)]);
    const s = only(link([{ outline: square, z: 500 }, { outline: round, z: 510 }, { outline: shapes.L, z: 520 }]));
    expect(s.closed).toBe(true);
    expect(s.volume).toBeGreaterThan(5000 * 20); expect(s.volume).toBeLessThan(10000 * 20);
  });
});

const model = (rot?: number): ModelResult => {
  const g = { ox: E + 5, oy: N + 5, oz: 482.5, nx: 10, ny: 10, nz: 4, dx: 10, dy: 10, dz: 5, rot };
  return { kind: 'grade', grid: g, values: Float32Array.from({ length: 400 }, (_, i) => (i % 10 < 5 ? 0.1 : 1)), meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] };
};

describe('volume of blocks inside a solid', () => {
  it('agrees with the exact count inside the same outline, also in a turned model', () => {
    for (const rot of [undefined, 30]) {
      const r = model(rot), src = { grid: r.grid, values: r.values, density: new Float32Array(400).fill(2.7) }, p = at([[20, 10], [80, 25], [60, 90], [15, 60]]);
      const a = volumeByClass(src, p, 483, 497, [0.5]), b = volumeInSolid(src, only(raise(p, 483, 497)), -Infinity, Infinity, [0.5]);
      expect(b.total).toBeCloseTo(a.total, 3);
      a.classes.forEach((c, i) => { expect(Math.abs(b.classes[i].volume - c.volume)).toBeLessThan(a.total * 0.01); });
      expect(b.classes[1].mass / b.classes[1].volume).toBeCloseTo(2.7, 5);
    }
  });
  it('counts only the picked level, and says what has no blocks', () => {
    const r = model(), s = only(raise(square, 480, 520));
    expect(volumeBetween(s, 485, 495)).toBeCloseTo(100000, -2);
    const v = volumeInSolid({ grid: r.grid, values: r.values }, s, -Infinity, Infinity, [0.5]);
    expect(v.missing / v.total).toBeCloseTo(0.5, 2);
    expect(v.classes[0].volume / v.classes[1].volume).toBeCloseTo(1, 2);
  });
  it('makes a closed solid around the blocks above a cut-off', () => {
    const t = aroundBlocks(model(), { from: 0.5 })!, s = only(t);
    expect(s.closed).toBe(true);
    expect(s.volume).toBeGreaterThan(80000); expect(s.volume).toBeLessThan(125000); // the blocks hold 100,000
    expect(aroundBlocks(model(), { from: 5 })).toBeNull();
  });
});

describe('moving and saving solids', () => {
  it('moves and turns without changing the volume', () => {
    const l = solidLayer('s', 'S', raise(shapes.L, 480, 490), '#fff', 'x'), m = shiftLines(l, { dx: 100, dy: -20, dz: 5, turn: 90, at: [E, N] });
    expect(closedIn({ ...l, ...m })[0].volume).toBeCloseTo(polyArea(shapes.L) * 10, 3);
    // Turned 90° clockwise about the corner, what pointed east points south.
    [E + 100, N - 120, 485, E + 200, N - 20, 495].forEach((v, i) => expect(m.bbox[i]).toBeCloseTo(v, 6));
  });
  it('comes back from its own DXF with the same volume', async () => {
    const f = new File([solidsDxf([{ name: 'Main zone', tris: raise(shapes.comb, 480, 490) }, { name: 'Main zone', tris: raise(square, 0, 5) }])], 'a.dxf'), l = await readLayerFile(f, { crs: null, extent: null });
    if (l.kind !== 'lines') throw new Error('expected faces');
    expect(closedIn(l).map((s) => Math.round(s.volume))).toEqual([Math.round(polyArea(shapes.comb) * 10), 50000]);
    expect(l.groupNames).toEqual(['Main_zone', 'Main_zone_2']);
  });
});
