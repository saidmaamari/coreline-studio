import { describe, expect, it } from 'vitest';
import { runModel, type ModelRequest } from '../src/model/engine';

// Two units split by a plane dipping 30° to the east: unit 1 above, unit 0 below. Vertical holes on a 40 m grid.
function plane(x: number) { return 100 - Math.tan((30 * Math.PI) / 180) * x; }
function request(method: 'implicit' | 'indicator'): ModelRequest {
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [];
  let h = 0;
  for (let x = -120; x <= 120; x += 40) for (let y = -120; y <= 120; y += 40) {
    h++;
    for (let z = 200; z >= -100; z -= 4) { xs.push(x); ys.push(y); zs.push(z); vs.push(z > plane(x) ? 1 : 0); hs.push(h); }
  }
  const bs = 8;
  return {
    kind: 'geology', method: 'idw', xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(vs),
    categories: ['BELOW', 'ABOVE'], grid: { ox: -140, oy: -140, oz: -100, nx: 36, ny: 36, nz: 38, dx: bs, dy: bs, dz: bs },
    aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, neighbours: 16, power: 2, maxDist: 90, topCut: null, surface: null,
    isoLevels: [], smooth: 1, geoMethod: method, hole: Int32Array.from(hs), contactSmoothing: 0.05,
  };
}

function contactError(method: 'implicit' | 'indicator') {
  const req = request(method);
  const r = runModel(req, () => {});
  const g = req.grid;
  // For each block column halfway between holes, find the modelled contact height and compare with the true plane.
  let err = 0, n = 0;
  for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) {
    const x = g.ox + ix * g.dx;
    if (Math.abs(x) > 110 || Math.abs(g.oy + iy * g.dy) > 110) continue;
    let top = NaN;
    for (let iz = 0; iz < g.nz; iz++) { const v = r.values[(iz * g.ny + iy) * g.nx + ix]; if (v === 1) { top = g.oz + iz * g.dz; break; } }
    if (Number.isNaN(top)) continue;
    err += Math.abs(top - g.dz / 2 - plane(x)); n++;
  }
  return { mean: err / n, meshes: r.meshes };
}

describe('implicit geology model', () => {
  it('puts a dipping contact in the right place between holes', () => {
    const imp = contactError('implicit');
    expect(imp.mean).toBeLessThan(8); // within one block on average
    expect(imp.meshes.every((m) => m.indices.length > 0)).toBe(true);
  });
  it('is at least as accurate as the indicator model', () => {
    expect(contactError('implicit').mean).toBeLessThanOrEqual(contactError('indicator').mean + 0.5);
  });
  it('falls back to the indicator model when hole order is missing', () => {
    const req = request('implicit');
    delete req.hole;
    const r = runModel(req, () => {});
    expect(r.values.some((v) => v === 1)).toBe(true);
  });
});
