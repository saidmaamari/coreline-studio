import { describe, expect, it, vi } from 'vitest';
import type { GridDef, MeshData } from '../src/model/engine';

vi.useFakeTimers({ toFake: ['setTimeout'] });
vi.stubGlobal('window', globalThis);
const { state } = await import('../src/state');
const { buildDemoProject, geology, E0, N0 } = await import('../src/demo/synth');
const { fitContinuity, makeTransform, planeAniso, runModel } = await import('../src/model/engine');
const { classSolids } = await import('../src/views/shells');
const { compositeNumeric } = await import('../src/core/intervals');
const { positionAt } = await import('../src/core/desurvey');

/** Volume enclosed by a closed mesh. */
const volume = (m: MeshData) => { const p = m.positions, t = m.indices; let v = 0; const [ox, oy, oz] = [p[0], p[1], p[2]]; for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; const A = [p[a] - ox, p[a + 1] - oy, p[a + 2] - oz], B = [p[b] - ox, p[b + 1] - oy, p[b + 2] - oz], C = [p[c] - ox, p[c + 1] - oy, p[c + 2] - oz]; v += (A[0] * (B[1] * C[2] - B[2] * C[1]) - A[1] * (B[0] * C[2] - B[2] * C[0]) + A[2] * (B[0] * C[1] - B[1] * C[0])) / 6; } return Math.abs(v); };

describe('solids per class', () => {
  it('gives waste a hole where the ore is, so the solids add up to the ground instead of overlapping', () => {
    const n = 30, g: GridDef = { ox: 0, oy: 0, oz: 0, nx: n, ny: n, nz: n, dx: 1, dy: 1, dz: 1 }, values = new Float32Array(n ** 3).fill(NaN);
    for (let k = 0; k < n; k++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const d = Math.hypot(i - 14.5, j - 14.5, k - 14.5); if (d < 14) values[(k * n + j) * n + i] = Math.max(0, 1 - d / 10); }
    const s = classSolids({ kind: 'grade', grid: g, values, meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] }, [0.3, 0.6]).map(volume), ball = (r: number) => (4 / 3) * Math.PI * r ** 3;
    expect(s[2] / ball(4)).toBeGreaterThan(0.8); expect(s[2] / ball(4)).toBeLessThan(1.1);
    expect(s[1] / (ball(7) - ball(4))).toBeGreaterThan(0.9); expect(s[1] / (ball(7) - ball(4))).toBeLessThan(1.1);
    expect(s[0] / (ball(14) - ball(7))).toBeGreaterThan(0.9); expect(s[0] / (ball(14) - ball(7))).toBeLessThan(1.1);
  });
});

describe('grade estimate', () => {
  it('turns a plane into axes: across the plane is the short direction', () => {
    const T = makeTransform(planeAniso(140, 68, 30, 0.6, 0.2)), o = new Float64Array(3), r = Math.PI / 180;
    T(Math.sin(140 * r) * Math.sin(68 * r), Math.cos(140 * r) * Math.sin(68 * r), Math.cos(68 * r), o, 0); // the plane's normal
    expect(Math.hypot(...o)).toBeCloseTo(5, 1);
    T(-Math.cos(140 * r), Math.sin(140 * r), 0, o, 0); // along strike stays far cheaper
    expect(Math.hypot(...o)).toBeLessThan(1.7);
  });

  const p = buildDemoProject();
  state.setProject(p);
  const S = { x: [] as number[], y: [] as number[], z: [] as number[], v: [] as number[], h: [] as number[] };
  p.collars.filter((c) => c.team !== 'gc').forEach((c, h) => { for (const q of compositeNumeric(state.rowsFor('assays::Cu_pct', c.holeId), 'Cu_pct', 2)) { const a = positionAt(state.paths.get(c.holeId)!, (q.from + q.to) / 2); S.x.push(a.x); S.y.push(a.y); S.z.push(a.z); S.v.push(q.value); S.h.push(h); } });
  const [xs, ys, zs] = [S.x, S.y, S.z].map((q) => Float64Array.from(q)), values = Float32Array.from(S.v), hole = Int32Array.from(S.h);

  it('finds the dip of the demo shoots from the holes alone', () => {
    const a = fitContinuity(xs, ys, zs, values, hole, 48), T = makeTransform(a), o = new Float64Array(3), r = Math.PI / 180;
    T(Math.sin(140 * r) * Math.sin(68 * r), Math.cos(140 * r) * Math.sin(68 * r), Math.cos(68 * r), o, 0);
    expect(Math.hypot(...o) * a.ratioMinor).toBeGreaterThan(0.95); // true normal and found normal within about 15 degrees
  }, 60000);

  it('puts ore where the made-up deposit has ore, and nothing beyond reach of a sample', () => {
    const grid: GridDef = { ox: E0 - 200, oy: N0 - 200, oz: 305, nx: 40, ny: 40, nz: 12, dx: 10, dy: 10, dz: 10 };
    const r = runModel({ kind: 'grade', method: 'ok', xs, ys, zs, values, categories: [], grid, aniso: null, neighbours: 12, perHole: 3, power: 2, maxDist: 48, topCut: null, surface: null, isoLevels: [], smooth: 0, hole }, () => {});
    let n = 0, a = 0, b = 0, aa = 0, bb = 0, ab = 0;
    for (let i = 0; i < r.values.length; i++) {
      const x = grid.ox + (i % 40) * 10, y = grid.oy + (Math.floor(i / 40) % 40) * 10, z = grid.oz + Math.floor(i / 1600) * 10, v = r.values[i];
      if (i % 97 === 0) { let near = Infinity; for (let s = 0; s < xs.length; s++) near = Math.min(near, Math.hypot(xs[s] - x, ys[s] - y, zs[s] - z)); expect(Number.isNaN(v)).toBe(near > 48); }
      if (Number.isNaN(v)) continue;
      const t = geology(x - E0, y - N0, z, 0).cu;
      n++; a += t; b += v; aa += t * t; bb += v * v; ab += t * v;
    }
    expect((ab / n - (a / n) * (b / n)) / Math.sqrt((aa / n - (a / n) ** 2) * (bb / n - (b / n) ** 2))).toBeGreaterThan(0.75);
    expect(b / a).toBeGreaterThan(0.85); expect(b / a).toBeLessThan(1.15);
  }, 60000);
});
