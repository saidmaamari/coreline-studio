// Thin rock units, on made-up logging where the true volume and place are known.
import { describe, expect, it } from 'vitest';
import { compositeCategorical } from '../src/core/intervals';
import { cutMesh } from '../src/views/shells';
import { autoAnisotropy, runModel, type GridDef } from '../src/model/engine';

type Unit = { name: string; top: (x: number, y: number) => number; thick: (x: number, y: number) => number };
const random = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;

/** Vertical holes every 40 m over 240 x 240 m, logged with the units cut into HOST; `depth` metres deep. */
function model(units: Unit[], o: { inclined?: number; dz?: number; dx?: number; hosts?: string[]; depth?: number; surface?: boolean; off?: number } = {}) {
  const cats: string[] = [...(o.hosts ?? ['HOST'])], xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [], ls: number[] = [], s = ((o.inclined ?? 0) * Math.PI) / 180, depth = o.depth ?? 120;
  for (const u of units) if (!cats.includes(u.name)) cats.push(u.name);
  const truth = (x: number, y: number, z: number) => { const u = units.find((q) => -z >= q.top(x, y) && -z < q.top(x, y) + q.thick(x, y)); return u ? cats.indexOf(u.name) : o.hosts && -z > units[0].top(x, y) ? 1 : 0; };
  const r = random(5); let h = 0;
  for (let a = 0; a <= 240; a += 40) for (let b = 0; b <= 240; b += 40) {
    const cx = a + (r() - 0.5) * 2 * (o.off ?? 0), cy = b + (r() - 0.5) * 2 * (o.off ?? 0), at = (d: number): [number, number, number] => [cx - d * Math.sin(s), cy, -d * Math.cos(s)], rows: { holeId: string; from: number; to: number; values: { L: string } }[] = [];
    h++;
    for (let d = 0, step = 0.05; d < depth; d += step) { const c = cats[truth(...at(d + step / 2))], l = rows[rows.length - 1]; if (l && l.values.L === c) l.to = d + step; else rows.push({ holeId: 'h', from: d, to: d + step, values: { L: c } }); }
    for (const q of compositeCategorical(rows, 'L', 2)) { const p = at((q.from + q.to) / 2); xs.push(p[0]); ys.push(p[1]); zs.push(p[2]); vs.push(cats.indexOf(q.value)); hs.push(h); ls.push(q.to - q.from); }
  }
  const [X, Y, Z] = [xs, ys, zs].map((q) => Float64Array.from(q)), V = Float32Array.from(vs), dx = o.dx ?? 6, dz = o.dz ?? 0.5;
  const grid: GridDef = { ox: dx / 2, oy: dx / 2, oz: -depth + dz / 2, nx: Math.round(240 / dx), ny: Math.round(240 / dx), nz: Math.round(depth / dz), dx, dy: dx, dz };
  const res = runModel({ kind: 'geology', method: 'ok', geoMethod: 'implicit', categories: cats, xs: X, ys: Y, zs: Z, values: V, hole: Int32Array.from(hs), len: Float32Array.from(ls), grid, aniso: autoAnisotropy(X, Y, Z, V.map((v) => (v ? 1 : 0)), 20), neighbours: 12, power: 2, maxDist: 44, topCut: null, surface: o.surface ? new Float32Array(grid.nx * grid.ny) : null, isoLevels: [], smooth: 2, implicitReach: 3.75, contactSmoothing: 0.03 }, () => {});
  return Object.assign(res, { of: (name: string) => {
    const c = cats.indexOf(name); let is = 0, was = 0, both = 0;
    res.values.forEach((v, i) => { const t = truth(grid.ox + (i % grid.nx) * dx, grid.oy + (Math.floor(i / grid.nx) % grid.ny) * dx, grid.oz + Math.floor(i / (grid.nx * grid.ny)) * dz) === c; if (t) was++; if (v === c) is++; if (t && v === c) both++; });
    return { volume: is / was, found: both / was, solid: volume(res.meshes[c]) };
  } });
}
function volume({ positions: p, indices: t }: { positions: Float32Array; indices: Uint32Array }) { let v = 0; for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; v += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6; } return v; }

const rolling = (x: number, y: number) => 50 + 6 * Math.sin(x / 60) + 5 * Math.cos(y / 45);
const near = (v: number, by = 0.1) => { expect(v).toBeGreaterThan(1 - by); expect(v).toBeLessThan(1 + by); };
describe('thin rock units', () => {
  for (const t of [0.5, 2]) it(`keeps a rolling ${t} m unit, whatever the block size`, () => {
    const m = model([{ name: 'VEIN', top: rolling, thick: () => t }], { dz: t < 1 ? 0.5 : 1 }), v = m.of('VEIN');
    near(v.volume);
    near(v.solid / (240 * 240 * t));
    expect(m.notes?.[0]).toContain('VEIN (about');
  }, 20000);
  it('keeps a steep vein drilled with inclined holes', () => near(model([{ name: 'VEIN', top: (x) => (x - 60) * 2.14, thick: () => 4.7 }], { inclined: 40, depth: 160, dz: 1 }).of('VEIN').volume, 0.12), 20000);
  it('lets a vein pinch out where the holes miss it', () => near(model([{ name: 'VEIN', top: rolling, thick: (x) => Math.max(0, 3 - x / 50) }]).of('VEIN').volume, 0.15), 20000);
  it('keeps two veins between different rocks, and the rocks themselves', () => {
    const m = model([{ name: 'V', top: rolling, thick: () => 1.5 }, { name: 'W', top: (x, y) => rolling(x, y) + 12, thick: () => 1 }], { hosts: ['UP', 'DOWN'] });
    for (const q of ['V', 'W', 'UP', 'DOWN']) near(m.of(q).volume, 0.05);
  }, 20000);
  it('does not join scattered spots into a sheet, and says they are missing', () => {
    const m = model([{ name: 'SPOT', top: (x, y) => Math.abs(Math.sin(x * 7 + y * 3)) * 90, thick: (x, y) => (Math.sin(x * 5 + y) > 0 ? 1 : 0) }]);
    expect(m.notes?.join()).toContain('too scattered to show in this model: SPOT');
  }, 20000);
});

describe('a solid cut by a section', () => {
  it('gives the outline on the plane', () => {
    const positions = Float32Array.from([0, 0, 0, 2, 0, 0, 0, 2, 0, 0, 0, 2]), indices = Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]);
    const cut = cutMesh({ positions, indices }, (x, y, z) => [x, y, z - 1]), length = cut.reduce((s, [a, b]) => s + Math.hypot(a[0] - b[0], a[1] - b[1]), 0);
    expect(cut).toHaveLength(3); expect(length).toBeCloseTo(2 + Math.SQRT2, 5);
  });
});

describe('logged units cut into pieces', () => {
  const row = (from: number, to: number, L: string) => ({ holeId: 'A', from, to, values: { L } });
  it('keeps every logged contact and never mixes units', () => {
    expect(compositeCategorical([row(0, 5, 'A'), row(5, 5.4, 'B'), row(5.4, 7, 'A'), row(7, 7.4, 'A')], 'L', 2)).toEqual([
      ...[0, 1, 2].map((i) => ({ from: (i * 5) / 3, to: ((i + 1) * 5) / 3, value: 'A' })), { from: 5, to: 5.4, value: 'B' }, { from: 5.4, to: 7.4, value: 'A' }]);
  });
  it('leaves gaps open and counts ground logged twice once', () => {
    expect(compositeCategorical([row(0, 2, 'A'), row(1, 3, 'B'), row(5, 6, 'B')], 'L', 2)).toEqual([{ from: 0, to: 2, value: 'A' }, { from: 2, to: 3, value: 'B' }, { from: 5, to: 6, value: 'B' }]);
  });
});
