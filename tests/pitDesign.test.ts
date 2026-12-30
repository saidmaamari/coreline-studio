import { describe, expect, it } from 'vitest';
import { cutSurfaces } from '../src/core/kernel';
import { polyArea, type Pt } from '../src/core/mine';
import { designPit, underGround, type Pit, type PitPlan } from '../src/core/pitDesign';
import { heightOn } from '../src/core/tin';
import { plate } from './help/shapes';

const OX = 500000, OY = 2500000;
const sq = (a: number, b = a): Pt[] => [[OX - a, OY - b], [OX + a, OY - b], [OX + a, OY + b], [OX - a, OY + b]];
const plan = (o: Partial<PitPlan> = {}): PitPlan => ({ outline: sq(60), floor: 0, bench: 10, face: 70, berm: 5, ramp: null, top: 30, ground: null, ...o });
const ramp = { width: 15, gradient: 10, way: 'ccw' as const, start: [OX - 60, OY - 60] as Pt };
/** Hardly any face is steeper than asked for, and none hangs over or is missing. */
function check(p: Pit, face: number) {
  const { xyz, tri } = p.tin;
  let flat = 0, over = 0;
  for (let k = 0; k < tri.length; k += 3) {
    const [a, b, c] = [3 * tri[k], 3 * tri[k + 1], 3 * tri[k + 2]], u = [0, 1, 2].map((d) => xyz[b + d] - xyz[a + d]), v = [0, 1, 2].map((d) => xyz[c + d] - xyz[a + d]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
    if (Math.abs(n[2]) / 2 < 0.05) continue;
    flat += Math.abs(n[2]) / 2;
    if ((Math.acos(Math.min(1, Math.abs(n[2]) / l)) * 180) / Math.PI > face + 2) over += l / 2;
  }
  expect(Math.abs(flat - polyArea(p.rim)) / flat).toBeLessThan(0.002);
  expect(over / flat).toBeLessThan(0.001);
}

describe('pit design', () => {
  it('has the right width on every bench and the right volume without a ramp', async () => {
    const p = await designPit(plan()), run = 10 / Math.tan((70 * Math.PI) / 180), z = heightOn(p.tin);
    expect(p.levels).toEqual([0, 10, 20, 30]);
    expect(z(OX, OY)).toBeCloseTo(0, 6);
    expect(z(OX + 60 + run / 2, OY)).toBeCloseTo(5, 1);
    expect(z(OX + 60 + run + 2, OY)).toBeCloseTo(10, 6);
    expect(Math.max(...p.rim.map((q) => q[0])) - OX).toBeCloseTo(60 + 3 * run + 10, 1);
    check(p, 70);
    expect(p.slope).toBeCloseTo((Math.atan2(30, 3 * run + 10) * 180) / Math.PI, 6);
  });
  for (const [name, o] of Object.entries({
    'both ways round, anticlockwise': { ramp }, 'clockwise': { ramp: { ...ramp, way: 'cw' as const } },
    'from the middle of a side': { ramp: { ...ramp, start: [OX, OY + 60] as Pt } },
    'a long pit bottom': { outline: sq(120, 25), top: 60, ramp: { ...ramp, start: [OX - 120, OY - 25] as Pt } },
    'an outline with a corner inwards': { outline: [[OX - 90, OY - 60], [OX + 90, OY - 60], [OX + 90, OY], [OX, OY], [OX, OY + 80], [OX - 90, OY + 80]] as Pt[], top: 50, ramp: { ...ramp, start: [OX + 90, OY - 60] as Pt } },
    'low benches and a wide ramp': { bench: 5, top: 40, face: 60, berm: 3, ramp: { ...ramp, width: 25 } },
    'upright faces': { face: 90, ramp },
    'no berm': { berm: 0, ramp },
  })) it(`ramp: ${name}`, async () => {
    const q = plan(o), p = await designPit(q);
    expect(p.noRamp).toBeNull();
    check(p, q.face);
    // Drive up the middle of the ramp: it climbs without a jump, at no more than its gradient, and ends at the top.
    const z = heightOn(p.tin), r = p.lines.filter((l) => l.kind === 'ramp' && l.line.length > 6), start = r.map((l) => l.line[2]);
    expect(Math.min(...start)).toBeCloseTo(q.floor, 6);
    let last: number[] | null = null;
    for (let k = 0; k < r.length; k += 2) {
      const a = r[k].line, b = r[k + 1].line;
      expect(a.length).toBe(b.length);
      for (let i = 0; i < a.length; i += 3) {
        const w = Math.hypot(b[i] - a[i], b[i + 1] - a[i + 1]);
        expect(w).toBeGreaterThan(q.ramp!.width - 0.1);
        const c = [b[i] + ((a[i] - b[i]) / w) * (q.ramp!.width / 2), b[i + 1] + ((a[i + 1] - b[i + 1]) / w) * (q.ramp!.width / 2), a[i + 2]];
        expect(Math.abs(z(c[0], c[1]) - c[2])).toBeLessThan(0.35);
        if (last) { const l = Math.hypot(c[0] - last[0], c[1] - last[1]); expect((c[2] - last[2]) / Math.max(l, 0.5)).toBeLessThan(q.ramp!.gradient / 100 + 0.02); expect(l).toBeLessThan(12); }
        last = c;
      }
    }
    expect(last![2]).toBeCloseTo(q.top!, 6);
  });
  it('says when a ramp does not fit, and gives the pit without it', async () => {
    const p = await designPit(plan({ outline: sq(10), ramp }));
    expect(p.noRamp).toMatch(/wall is only/); expect(p.levels.length).toBe(4);
  });
  it('goes on until it is above the ground, and is cut off there', async () => {
    const g = (x: number) => 25 + (x - OX) / 20, ground = plate(OX - 400, OY - 400, OX + 400, OY + 400, 8, g), z = heightOn(ground);
    const p = await designPit(plan({ ramp, ground: 'g', top: null }), z);
    expect(p.levels[p.levels.length - 1]).toBeGreaterThanOrEqual(30); expect(p.open).toBeNull();
    const cut = (await cutSurfaces(p.tin, ground, 'below'))!;
    for (let i = 0; i < cut.tris.length; i += 3) expect(cut.tris[i + 2]).toBeLessThan(g(cut.tris[i]) + 0.02);
    expect(cut.walls).toBe(false);
    const parts = p.lines.flatMap((l) => underGround(l, z));
    for (const l of parts) for (let i = 0; i < l.line.length; i += 3) expect(l.line[i + 2]).toBeLessThan(g(l.line[i]) + 0.02);
    const rock = (await cutSurfaces(p.tin, ground, 'between'))!;
    expect(rock.volume).toBeGreaterThan(120 * 120 * 25);
  });
});
