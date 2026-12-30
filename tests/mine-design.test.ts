import { expect, it } from 'vitest';
import { onOutline, polyArea, type Pt } from '../src/core/mine';
import { designPit, type PitPlan } from '../src/core/pitDesign';
import { heightOn } from '../src/core/tin';
import { sanitiseProject } from '../src/store/sanitise';
import { fewer, pointColumns, pointText } from '../src/ui/surfaceTools';

const plan: PitPlan = { outline: [[0, 0], [100, 0], [100, 60], [0, 60]], floor: 100, bench: 10, face: 70, berm: 5, ramp: { width: 15, gradient: 10, way: 'cw', start: [20, 0] }, top: 150, ground: null };
const lines = (more: object) => ({ id: 'l', kind: 'lines', name: 'P', visible: true, opacity: 1, xyz: new Float64Array(6), starts: new Uint32Array([0, 2]), kinds: new Uint8Array([0]), group: new Uint16Array([0]), groupNames: ['a'], groupColors: ['#111111'], bbox: [0, 0, 0, 1, 1, 1], ...more });
const project = (o: object) => sanitiseProject({ id: 'p', name: 'P', created: 1, collars: [], surveys: [], tables: [], style: {}, ...o });

it('odd pit bottoms keep their area, their wall angle and a ramp that can be driven', async () => {
  let seed = 11, drawn = 0;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let c = 0; c < 20; c++) {
    const n = 3 + Math.floor(R() * 9), r = 40 + R() * 180, outline = Array.from({ length: n }, (_, i): Pt => { const a = (2 * Math.PI * (i + 0.6 * R())) / n, q = r * (0.35 + 0.65 * R()); return [400000 + q * Math.cos(a), 2e6 + q * Math.sin(a)]; });
    const q: PitPlan = { ...plan, outline, bench: [5, 10, 15][c % 3], face: 50 + R() * 38, berm: R() * 8, ramp: { width: 8 + R() * 25, gradient: 7 + R() * 6, way: R() < 0.5 ? 'cw' : 'ccw', start: outline[0] } };
    q.top = 100 + q.bench * 6;
    const p = await designPit(q);
    if (p.noRamp) continue;
    drawn++;
    let flat = 0, steep = 0;
    const { xyz, tri } = p.tin;
    for (let k = 0; k < tri.length; k += 3) {
      const [a, b, d] = [3 * tri[k], 3 * tri[k + 1], 3 * tri[k + 2]], u = [0, 1, 2].map((i) => xyz[b + i] - xyz[a + i]), v = [0, 1, 2].map((i) => xyz[d + i] - xyz[a + i]);
      const m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...m);
      flat += Math.abs(m[2]) / 2;
      if ((Math.acos(Math.min(1, Math.abs(m[2]) / l)) * 180) / Math.PI > q.face + 3) steep += l / 2;
    }
    expect(Math.abs(flat - polyArea(p.rim)) / flat).toBeLessThan(0.002);
    expect(steep / flat).toBeLessThan(0.006);
    const z = heightOn(p.tin);
    expect(z(outline[0][0] * 0.5 + outline[1][0] * 0.5, outline[0][1] * 0.5 + outline[1][1] * 0.5)).toBeGreaterThanOrEqual(99.9);
  }
  expect(drawn).toBeGreaterThan(15);
}, 30000);

it('snaps the ramp start to the outline', () => {
  expect(onOutline(plan.outline, [40, -7])).toEqual([40, 0]);
  expect(onOutline(plan.outline, [130, 90])).toEqual([100, 60]);
});

it('reads survey points however they are written', () => {
  const t = pointText('a.xyz', '# survey\n500000.1  2600000.5  431.2 TOE\n500010.0   2600010.0 432.0 TOE\n500020 2600020 433 CREST')[0], c = pointColumns(t);
  expect(c).toEqual([0, 1, 2]);
  const n = pointColumns(pointText('b.csv', 'Point,Northing,Easting,Elevation\n1,2600000,500000,431\n2,2600010,500010,432')[0]);
  expect(n).toEqual([2, 1, 3]);
  expect(fewer(Array.from({ length: 3000 }, (_, i) => (i % 3 === 2 ? 5 : i)), 100).length).toBeLessThanOrEqual(330);
});

it('keeps a good design, contour heights and blast patterns, and drops broken ones without losing the lines', () => {
  const blast = { id: 'b', name: 'B1', outline: plan.outline, lo: 90, hi: 100, diameter: 115, burden: 4, spacing: 5, stagger: true, rows: 90, sub: 1, stemming: 3, explosive: 0.85, collar: 'top', color: '#112233' };
  const p = project({ mapLayers: [lines({ pit: plan, heights: true }), lines({ id: 'm', pit: { ...plan, bench: 0 }, heights: 'x' })], blasts: [blast, { ...blast, spacing: -1 }, { id: 'c' }] });
  const [a, b] = p.mapLayers as unknown as { pit?: PitPlan; heights?: boolean }[];
  expect(a.pit).toEqual(plan); expect(a.heights).toBe(true);
  expect(b.pit).toBeUndefined(); expect(b.heights).toBeUndefined();
  expect(p.blasts).toEqual([blast]);
});
