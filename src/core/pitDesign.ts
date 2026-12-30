// Pit design: benches going up from the outline of the pit bottom, with a face angle, a berm on every bench and a ramp that climbs round the wall.
import type { CrossSection, ManifoldToplevel } from 'manifold-3d';
import { using } from './kernel';
import { bbox, pointInPoly, polyArea, type Pt } from './mine';
import { addLine, makeSurface, type Strings, type Tin } from './tin';

export interface RampPlan { width: number; /** Metres up for every 100 m along. */ gradient: number; /** Turning seen from above while going up. */ way: 'cw' | 'ccw'; /** Where it leaves the pit bottom; the nearest place on the outline is used. */ start: Pt }
/** Everything a design is made from. Kept with its lines, so that it can be changed later. */
export interface PitPlan {
  /** Pit bottom. */
  outline: Pt[];
  floor: number;
  bench: number;
  /** Degrees from flat. */
  face: number;
  berm: number;
  ramp: RampPlan | null;
  /** Level where the design ends when it does not follow a surface. */
  top: number | null;
  /** Surface it is cut off at: the id of a layer, or 'topo' for the ground the app works out from the collars. */
  ground: string | null;
}
export interface PitLine { kind: 'toe' | 'crest' | 'ramp'; closed: boolean; line: Float64Array }
export interface Pit {
  tin: Tin;
  lines: PitLine[];
  /** Levels of the bench floors, lowest first. */
  levels: number[];
  /** Outer edge at the top. */
  rim: Pt[];
  /** Overall angle from the lowest toe to the highest crest without the ramp, and with it, in degrees. */
  slope: number; slopeWithRamp: number | null;
  /** Why there is no ramp although one was asked for. */
  noRamp: string | null;
  /** The ground was not reached, or is not known everywhere along the edge. */
  open: 'high' | 'unknown' | null;
}

const RAD = Math.PI / 180, MOST = 80;
const problem = (p: PitPlan): string | null => {
  if (p.outline.length < 3 || !(polyArea(p.outline) > 1)) return 'Draw the outline of the pit bottom first.';
  if (!(p.bench > 0)) return 'The bench height must be more than 0.';
  if (!(p.face >= 20 && p.face <= 90)) return 'The face angle must be between 20 and 90 degrees.';
  if (!(p.berm >= 0)) return 'The berm cannot be less than 0.';
  if (p.ramp && !(p.ramp.width > 0 && p.ramp.gradient > 0 && p.ramp.gradient <= 30)) return 'The ramp needs a width, and a gradient between 0 and 30%.';
  return null;
};
export class PlanError extends Error {}

/** `ground`: height of the ground, NaN where it is not known. Missing: the design goes up to `plan.top`. */
export function designPit(plan: PitPlan, ground?: ((x: number, y: number) => number) | null): Promise<Pit> {
  const why = problem(plan);
  if (why) return Promise.reject(new PlanError(why));
  return using((k, keep) => {
    // Worked out near zero, and mirrored for a ramp that goes the other way, so that it always runs anticlockwise here.
    const b0 = bbox(plan.outline), ox = Math.round((b0[0] + b0[2]) / 2), oy = Math.round((b0[1] + b0[3]) / 2), m = plan.ramp?.way === 'cw' ? -1 : 1;
    const here = ([x, y]: Pt): Pt => [(x - ox) * m, y - oy], there = ([x, y]: Pt): Pt => [x * m + ox, y + oy];
    const { bench: H, berm, floor } = plan, run = Math.max(0.1, H / Math.tan(plan.face * RAD)); // toe and crest of an upright face must stay apart
    let r = plan.ramp, noRamp: string | null = null;
    const foothold = (i: number, f: number) => (i ? Math.max(f * run, 0.04) : 0); // apart from the toe under it, also under an upright face
    const area = (p: Pt[]) => keep(k.CrossSection.nonZero([p]));
    const grow = (c: CrossSection, d: number) => (d > 1e-9 ? keep(c.offset(d, 'Round', 2, { minAngle: 10, minEdgeLength: 0.5 })) : c);
    const shrink = (c: CrossSection, d: number) => keep(c.offset(-d, 'Round', 2, { minAngle: 6, minEdgeLength: 0.5 }));
    /** The outer line only, anticlockwise: rock left standing in the middle of a pit is taken along. */
    const outer = (c: CrossSection): Pt[] => { const all = keep(c.simplify(0.01)).toPolygons() as Pt[][]; const p = all.reduce((a, b) => (polyArea(b) > polyArea(a) ? b : a), all[0]); return turn(p) < 0 ? [...p].reverse() : p; };
    const whole = (c: CrossSection) => area(outer(c));
    /** Inside corners rounded, so that a ramp of that width can follow them. */
    const soft = (c: CrossSection, d: number) => keep(c.add(shrink(whole(grow(c, d)), d)));
    const bend = r ? (r.width + run + berm) * 1.15 + 2 : 0;

    const build = (): Pit => {
      let T = area(plan.outline.map(here));
      if (r) T = whole(soft(T, bend));
      const s: Strings = { xyz: [], seg: [] }, lines: PitLine[] = [], levels: number[] = [];
      const draw = (p: Pt[], z: number | ((i: number) => number), kind: PitLine['kind'], closed: boolean, show = true) => {
        const at = Float64Array.from(p.flatMap((q, i) => [q[0], q[1], typeof z === 'number' ? z : z(i)]));
        addLine(s, at, closed);
        if (show) lines.push({ kind, closed, line: Float64Array.from(p.flatMap((q, i) => [...there(q), typeof z === 'number' ? z : z(i)])) });
      };
      let ring = outer(T), z = floor, at: Pt | null = r ? here(r.start) : null, facing: Pt | null = null, open: Pit['open'] = null, rim = ring;
      for (let n = 0; n < MOST; n++) {
        levels.push(z);
        const up = z + H, walk: Climb | null = r ? climb(ring, at!, facing, r, z, H, run, berm) : null;
        if (r) ring = walk!.ring;
        draw(ring, z, 'toe', true);
        let C = grow(T, run), A = whole(grow(T, run + berm)), N = A;
        if (r && walk) {
          const a: Step[] = walk.steps, w = r.width, wide = (d: (f: number) => number) => a.slice(1).map((q, i) => area([a[i].p, out(a[i], d(a[i].f)), out(q, d(q.f)), q.p]));
          const foot = n === 0 ? [area([a[0].p, out(a[0], w), out(a[1], w), a[1].p])] : [];
          if (!n) draw([a[0].p, out(a[0], w)], z, 'ramp', false);
          const strip = wide(() => run + berm + w);
          if (strip.reduce((v, q) => v + q.area(), 0) > 1.02 * keep(k.CrossSection.union(strip)).area() + 1) throw new NoRoom(`The ramp cannot turn round the wall at level ${Math.round(z * 100) / 100}, because the turn is too tight for its width. Use a larger or rounder pit bottom, or a narrower ramp.`);
          C = keep(k.CrossSection.union([C, ...wide((f) => run + f * berm + w), ...foot.map((q) => grow(q, run))]));
          A = whole(soft(A, bend));
          const X = keep(k.CrossSection.union([A, ...strip, ...foot.map((q) => grow(q, run + berm))]));
          const last: Step = a[a.length - 1], foot2: Pt = out(last, hit(outer(A), last, run + berm));
          // Rounding must not fill the corner where the ramp arrives: the next piece of ramp starts there.
          const fill = keep(soft(X, bend).subtract(X)).decompose().map(keep).filter((q) => (q.toPolygons() as Pt[][]).some((g) => fromLine(g, foot2) < 0.05));
          N = whole(fill.length ? keep(soft(X, bend).subtract(keep(k.CrossSection.union(fill)))) : soft(X, bend));
          draw(a.map((q, i) => out(q, foothold(i, q.f))), (i) => a[i].z, 'ramp', false); // where the wall below meets the ramp
          draw(a.map((q) => out(q, q.f * (run + berm) + w)), (i) => a[i].z, 'ramp', false);
          for (const q of a.slice(1)) addLine(s, [...out(q, foothold(1, q.f)), q.z, ...out(q, q.f * (run + berm) + w), q.z]); // level from side to side
          at = foot2; facing = last.n;
        }
        C = whole(C);
        const crest = outer(C);
        draw(crest, up, 'crest', true);
        rim = crest;
        // Up to the level asked for, or until the ground is below the edge all the way round.
        let done = !ground && up >= (plan.top ?? floor + H) - 1e-6;
        if (ground) { const g = crest.map((q) => ground(...there(q))), known = g.filter((v) => !Number.isNaN(v)); if (!known.length) { open = 'unknown'; done = true; } else if (known.every((v) => v <= up)) { done = true; if (known.length < g.length) open = 'unknown'; } }
        z = up;
        if (done) { levels.push(up); break; }
        if (n === MOST - 1) { open = 'high'; levels.push(up); break; }
        T = N; ring = outer(T);
      }
      const made = makeSurface(s, { edge: rim });
      if (!made) throw new PlanError('No surface can be made from this outline.');
      const xyz = made.tin.xyz;
      for (let i = 0; i < xyz.length; i += 3) { const [x, y] = there([xyz[i], xyz[i + 1]]); xyz[i] = x; xyz[i + 1] = y; }
      if (m < 0) for (let i = 0; i < made.tin.tri.length; i += 3) { const t = made.tin.tri[i]; made.tin.tri[i] = made.tin.tri[i + 1]; made.tin.tri[i + 1] = t; }
      const benches = levels.length - 1, rise = benches * H, flat = benches * run + (benches - 1) * berm, laps = r ? (rise / (r.gradient / 100)) / Math.max(1, length(rim) * 0.75) : 0;
      return { tin: made.tin, lines, levels, rim: rim.map(there), slope: Math.atan2(rise, flat) / RAD, slopeWithRamp: r ? Math.atan2(rise, flat + Math.ceil(laps) * r.width) / RAD : null, noRamp, open };
    };
    try { return build(); } catch (e) {
      if (!(e instanceof NoRoom)) throw e;
      noRamp = e.message; r = null;
      return build();
    }
  });
}

class NoRoom extends Error {}
const turn = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + (a[0] - p[0][0]) * (b[1] - p[0][1]) - (b[0] - p[0][0]) * (a[1] - p[0][1]); }, 0);
const length = (p: Pt[]) => p.reduce((s, a, i) => { const b = p[(i + 1) % p.length]; return s + Math.hypot(b[0] - a[0], b[1] - a[1]); }, 0);

/** One place along the ramp: where it is on the toe line, which way is outwards, how far up the bench it is (0 to 1), and its level. */
interface Step { p: Pt; n: Pt; f: number; z: number }
interface Climb { ring: Pt[]; steps: Step[] }
const out = (s: Step, d: number): Pt => [s.p[0] + s.n[0] * d, s.p[1] + s.n[1] * d];
const outward = (a: Pt, b: Pt): Pt => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, -(b[0] - a[0]) / l]; };

/** Follow the toe line for as long as the ramp needs to climb one bench. `ring` comes back starting at the ramp. `facing`: outwards at the start, when it goes on from the bench below. */
function climb(ring: Pt[], from: Pt, facing: Pt | null, r: RampPlan, z: number, H: number, run: number, berm: number): Climb {
  // Start at the nearest place on the line.
  let best = Infinity, seg = 0, spot = ring[0];
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((from[0] - a[0]) * dx + (from[1] - a[1]) * dy) / l)) : 0, q: Pt = [a[0] + t * dx, a[1] + t * dy], d = Math.hypot(q[0] - from[0], q[1] - from[1]); if (d < best - 1e-9) { best = d; seg = i; spot = q; } });
  const p: Pt[] = [spot], apart = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.2;
  for (let i = 1; i <= ring.length; i++) { const q = ring[(seg + i) % ring.length]; if (apart(q, p[p.length - 1]) && apart(q, spot)) p.push(q); }
  const need = H / (r.gradient / 100), round = length(p), reach = run + berm + r.width;
  if (need + r.width > round) throw new NoRoom(`The ramp needs ${Math.ceil(need + r.width)} m to climb one bench, but the wall is only ${Math.floor(round)} m around. Use a larger pit bottom, a lower bench or a steeper ramp.`);
  const n = p.length, face = p.map((a, i) => { const o = outward(a, p[(i + 1) % n]); return Math.atan2(o[1], o[0]); }), turnAt = face.map((a, i) => { let d = a - face[(i + n - 1) % n]; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; });
  const along = [0];
  for (let i = 0; i < n; i++) along.push(along[i] + Math.hypot(p[(i + 1) % n][0] - p[i][0], p[(i + 1) % n][1] - p[i][1]));
  // The sharp corner behind the start is where the ramp below ended.
  // In an inside bend the line is made of short straight pieces: the turn is spread over some length, so that the outer edge never runs backwards.
  const inside = turnAt.flatMap((d, i) => (d < -1e-6 && d > -0.7 ? [{ s: along[i], d }, { s: along[i] - round, d }, { s: along[i] + round, d }] : []));
  const looks = (s: number, i: number, add = 0): Pt => { let a = face[i] + add; for (const c of inside) { const l = -c.d * reach * 1.15, t = (s - c.s) / l + 0.5; if (t > 0 && t < 1) a += c.d * (t - (s > c.s ? 1 : 0)); } return [Math.cos(a), Math.sin(a)]; };
  const steps: Step[] = [{ p: p[0], n: facing ?? outward(p[0], p[1]), f: 0, z }], dz = r.gradient / 100;
  const go = (q: Pt, o: Pt): boolean => {
    const l = steps[steps.length - 1], edge = out(l, reach), e: Pt = [q[0] + o[0] * reach, q[1] + o[1] * reach];
    // Where the outer edge would still run backwards it stays where it is.
    const ahead: Pt = [-(l.n[1] + o[1]), l.n[0] + o[0]];
    if ((e[0] - edge[0]) * ahead[0] + (e[1] - edge[1]) * ahead[1] < 0) { const d = Math.hypot(edge[0] - q[0], edge[1] - q[1]) || 1; o = [(edge[0] - q[0]) / d, (edge[1] - q[1]) / d]; }
    // The slope holds along the shorter edge of the ramp, which is the steepest way.
    const a = out(l, l.f * (run + berm)), outer = Math.hypot(q[0] + o[0] * reach - edge[0], q[1] + o[1] * reach - edge[1]), len = (f: number) => Math.min(outer, Math.hypot(q[0] + o[0] * f * (run + berm) - a[0], q[1] + o[1] * f * (run + berm) - a[1]));
    let f = l.f;
    for (let c = 0; c < 6; c++) f = l.f + (len(Math.min(1, f)) * dz) / H;
    if (f < 1 - 1e-9) { steps.push({ p: q, n: o, f, z: z + f * H }); return true; }
    // The bench ends within this step.
    const g = f > l.f ? (1 - l.f) / (f - l.f) : 1, mix: Pt = [l.n[0] + (o[0] - l.n[0]) * g, l.n[1] + (o[1] - l.n[1]) * g], s = Math.hypot(...mix) || 1;
    steps.push({ p: [l.p[0] + (q[0] - l.p[0]) * g, l.p[1] + (q[1] - l.p[1]) * g], n: [mix[0] / s, mix[1] / s], f: 1, z: z + H });
    return false;
  };
  const stride = Math.max(2, Math.min(6, need / 30));
  for (let i = 0, t = 0; i < n;) {
    const a = p[i], b = p[(i + 1) % n], l = along[i + 1] - along[i];
    t = Math.min(l, t + stride);
    if (l - t < stride / 2) t = l;
    if (!go([a[0] + ((b[0] - a[0]) * t) / l, a[1] + ((b[1] - a[1]) * t) / l], looks(along[i] + t - 1e-9, i))) break;
    if (t < l) continue;
    // Round an outside corner in small turns, with the ramp fanning out from it.
    i++; t = 0;
    if (i >= n) break;
    const parts = turnAt[i] > 0 ? Math.ceil(turnAt[i] / (8 * RAD)) : 0;
    let stop = false;
    for (let q = 1; q <= parts && !stop; q++) stop = !go(b, looks(along[i] + 1e-9, i, turnAt[i] * (q / parts - 1)));
    if (stop) break;
  }
  if (steps[steps.length - 1].f < 1) throw new NoRoom('The ramp does not fit round this wall. Use a larger pit bottom, a lower bench or a steeper ramp.');
  return { ring: p, steps };
}

const fromLine = (g: Pt[], [x, y]: Pt) => g.reduce((m, a, i) => { const b = g[(i + 1) % g.length], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l)) : 0; return Math.min(m, Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y)); }, Infinity);
/** Distance from a step, straight outwards, to a line; `about` when it is not met near there. */
function hit(ring: Pt[], s: Step, about: number): number {
  let best = about, off = Infinity;
  ring.forEach((a, i) => { const b = ring[(i + 1) % ring.length], dx = b[0] - a[0], dy = b[1] - a[1], w = s.n[0] * dy - s.n[1] * dx; if (Math.abs(w) < 1e-12) return; const px = a[0] - s.p[0], py = a[1] - s.p[1], d = (px * dy - py * dx) / w, t = (px * s.n[1] - py * s.n[0]) / w; if (t >= -1e-9 && t <= 1 + 1e-9 && Math.abs(d - about) < off) { off = Math.abs(d - about); best = d; } });
  return best;
}

/** Parts of a line under the ground, cut where it comes out. */
export function underGround(l: PitLine, ground: (x: number, y: number) => number): PitLine[] {
  const n = l.line.length / 3, p = Array.from({ length: n + (l.closed ? 1 : 0) }, (_, i) => { const k = 3 * (i % n); return [l.line[k], l.line[k + 1], l.line[k + 2]]; }), over = p.map(([x, y, z]) => ground(x, y) - z);
  if (over.every((v) => v >= 0)) return [l];
  const out: number[][] = [];
  let cur: number[] | null = null;
  for (let i = 0; i < p.length; i++) {
    const on = over[i] >= 0;
    if (i && on !== over[i - 1] >= 0 && Number.isFinite(over[i] + over[i - 1])) {
      const t = over[i - 1] / (over[i - 1] - over[i]), q = p[i].map((v, d) => p[i - 1][d] + t * (v - p[i - 1][d]));
      if (on) out.push((cur = [...q])); else { cur!.push(...q); cur = null; }
    }
    if (!on) { cur = null; continue; }
    if (!cur) out.push((cur = []));
    cur.push(...p[i]);
  }
  // A closed line was opened at its first corner: join the two ends there again.
  if (l.closed && out.length > 1 && over[0] >= 0) { const last = out.pop()!; out[0] = [...last.slice(0, -3), ...out[0]]; }
  return out.filter((q) => q.length > 3).map((q) => ({ kind: l.kind, closed: false, line: Float64Array.from(q) }));
}

export type { ManifoldToplevel };
export const insidePit = (p: Pit, x: number, y: number) => pointInPoly(x, y, p.rim);
