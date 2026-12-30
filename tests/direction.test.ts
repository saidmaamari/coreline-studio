// The direction of the grade, on made-up drilling where the right answer is known.
import { describe, expect, it, vi } from 'vitest';
import { runModel, type ModelRequest } from '../src/model/engine';

vi.setConfig({ testTimeout: 20_000 }); // each search takes a few seconds, more when other tests run beside it

const random = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;
type Body = (x: number, y: number, z: number) => boolean;
const layer = (dipDir: number, dip: number, mid: number, thick: number): Body => {
  const a = (dipDir * Math.PI) / 180, d = (dip * Math.PI) / 180;
  return (x, y, z) => Math.abs((z + mid) * Math.cos(d) + ((x - 150) * Math.sin(a) + (y - 150) * Math.cos(a)) * Math.sin(d)) < thick / 2;
};

/** Vertical holes every 50 m, turned by `turn` degrees and moved by up to `off` metres. */
function drill(body: Body, off = 0, turn = 0, inclined = 0, grade?: (r: () => number, ore: boolean) => number): ModelRequest {
  const r = random(7), xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [], t = (turn * Math.PI) / 180, s = (inclined * Math.PI) / 180;
  let h = 0;
  for (let a = -200; a <= 200; a += 50) for (let b = -200; b <= 200; b += 50) {
    const cx = 150 + a * Math.cos(t) - b * Math.sin(t) + (r() - 0.5) * 2 * off, cy = 150 + a * Math.sin(t) + b * Math.cos(t) + (r() - 0.5) * 2 * off;
    if (cx < -20 || cx > 320 || cy < -20 || cy > 320) continue;
    h++;
    for (let d = 1; d < 200; d += 2) { const x = cx - d * Math.sin(s), z = -d * Math.cos(s), ore = body(x, cy, z); xs.push(x); ys.push(cy); zs.push(z); vs.push(grade ? grade(r, ore) : ore ? 0.4 + 1.2 * r() : 0.02 + 0.1 * r()); hs.push(h); }
  }
  return { kind: 'grade', method: 'ok', xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(vs), categories: [], hole: Int32Array.from(hs), grid: { ox: 5, oy: 5, oz: -177.5, nx: 30, ny: 30, nz: 36, dx: 10, dy: 10, dz: 5 }, aniso: null, neighbours: 12, perHole: 3, power: 2, maxDist: 55, topCut: null, surface: null, isoLevels: [], smooth: 0 };
}
function check(body: Body, q: ModelRequest) {
  const r = runModel(q, () => {}), g = q.grid;
  let ore = 0, found = 0, waste = 0;
  r.values.forEach((v, i) => {
    if (Number.isNaN(v)) return;
    const o = body(g.ox + (i % g.nx) * g.dx, g.oy + (Math.floor(i / g.nx) % g.ny) * g.dy, g.oz + Math.floor(i / (g.nx * g.ny)) * g.dz);
    if (o) { ore++; if (v >= 0.3) found++; } else if (v >= 0.3) waste++;
  });
  return { found: found / ore, waste: waste / ore, aniso: r.aniso!, unsure: !!r.notes?.some((q) => q.includes('direction')) };
}

describe('direction of the grade', () => {
  for (const [name, dd, dip, off, turn] of [['along the grid', 90, 6, 0, 0], ['along the grid', 90, 20, 0, 0], ['along the grid', 0, 35, 0, 0], ['across the grid', 135, 20, 0, 0], ['on a turned grid', 120, 20, 0, 30], ['with scattered holes', 90, 20, 8, 0], ['flat', 0, 0, 0, 0]] as const) {
    it(`finds a layer dipping ${dip}° ${name}`, () => {
      const body = layer(dd, dip, 90, 20), c = check(body, drill(body, off, turn));
      expect(c.found).toBeGreaterThan(0.9);
      expect(c.waste).toBeLessThan(0.45);
      expect(c.unsure).toBeFalsy();
    });
  }
  it('finds a layer only 8 m thick', () => {
    const body = layer(90, 20, 90, 8), c = check(body, drill(body));
    expect(c.found).toBeGreaterThan(0.9);
  });
  it('still finds a steep body drilled with inclined holes', () => {
    const body = layer(90, 75, 90, 30), c = check(body, drill(body, 0, 0, 35));
    expect(c.found).toBeGreaterThan(0.8);
    expect(c.unsure).toBeFalsy();
  });
  it('says so when the holes do not show a direction', () => {
    const body: Body = () => false, c = check(body, drill(body, 0, 0, 0, (r) => r()));
    expect(c.unsure).toBe(true);
  });
});
