// Finds how far a block model is turned about the vertical, from the positions of its blocks.
import type { Pt } from '../core/mine';

export interface Turned { /** Degrees clockwise from north to the grid's Y axis, above -90 and up to 90. */ rot: number; /** Point the grid is turned back about. */ pivot: Pt; /** Positions turned back, relative to the pivot. */ u: Float64Array; v: Float64Array }
interface Cloud { x: Float64Array; y: Float64Array; z: Float64Array; /** Block sizes, when the file has them. */ dx: Float64Array | null; dy: Float64Array | null }

const D2R = Math.PI / 180;
/** Farthest a block may be off its place, as a part of a block: for a turn found from the blocks, and for one that is only supposed. */
const OFF = 0.1, STRICT = 0.02;
/** Positions closer than this are the same row: files round to centimetres or decimetres. */
const SAME = 0.15;

const smallest = (a: Float64Array) => { let m = Infinity; for (const v of a) if (v > 0 && v < m) m = v; return m; };
/** An angle brought into the range above -90 and up to 90; half a turn gives the same rows. */
export const halfTurn = (a: number) => { const r = ((a % 180) + 180) % 180; return r > 90 ? r - 180 : r; };

function turnBack(c: Cloud, rot: number, p: Pt): { u: Float64Array; v: Float64Array } {
  const n = c.x.length, u = new Float64Array(n), v = new Float64Array(n), cs = Math.cos(rot * D2R), sn = Math.sin(rot * D2R);
  for (let i = 0; i < n; i++) { const x = c.x[i] - p[0], y = c.y[i] - p[1]; u[i] = x * cs - y * sn; v[i] = x * sn + y * cs; }
  return { u, v };
}

/** Distance between rows when only centres are known; NaN when the positions do not fall in rows. */
function rowStep(a: Float64Array): number {
  const s = a.slice().sort(), rows: number[] = [];
  for (let i = 0, from = 0; i < s.length; i++) if (i === s.length - 1 || s[i + 1] - s[i] > SAME) { if (s[i] - s[from] > 2 * SAME) return NaN; rows.push((s[i] + s[from]) / 2); from = i + 1; }
  let d = Infinity;
  for (let i = 1; i < rows.length; i++) d = Math.min(d, rows[i] - rows[i - 1]);
  if (!Number.isFinite(d)) return NaN;
  for (const r of rows) { const k = Math.round((r - rows[0]) / d); if (k) d = (r - rows[0]) / k; } // sharper with every row further out
  const tidy = Math.round(d * 1000) / 1000;
  return (Math.abs(tidy - d) / d) * (rows[rows.length - 1] - rows[0]) < 0.05 ? tidy : d;
}

/** Move the sides of the blocks onto whole steps. False when one is too far off, so the turn is not right. */
function settle(a: Float64Array, size: Float64Array | null, off: number): boolean {
  const step = size ? smallest(size) : rowStep(a), side = (i: number) => (size ? (size[i] - size[0]) / 2 : 0);
  if (!(step > 0) || !Number.isFinite(step)) return false;
  const slack = Math.max(off * step, Math.min(0.08, OFF * step)); // files that round to decimetres are 7 cm out at an angle
  for (let i = 0; i < a.length; i++) { const s = side(i), q = Math.round((a[i] - s) / step) * step + s; if (Math.abs(q - a[i]) > slack) return false; a[i] = q; }
  return true;
}

/** Turn the blocks back by an angle; null when they do not form straight rows then. */
export function tryTurn(c: Cloud, rot: number, off = STRICT): Turned | null {
  const pivot: Pt = [c.x[0], c.y[0]], { u, v } = turnBack(c, rot, pivot);
  return settle(u, c.dx, off) && settle(v, c.dy, off) ? { rot, pivot, u, v } : null;
}

/** Directions, 0 to 90, in which neighbouring blocks of one size lie, commonest first, and the usual distance to the next block both ways. */
function neighbours(c: Cloud): { rot: number; du: number; dv: number }[] {
  const n = c.x.length, take = Math.min(n, Math.max(24, Math.min(200, Math.floor(4e7 / n)))), pick = Array.from({ length: take }, (_, k) => Math.floor(((k + 0.5) / take) * n));
  const alike = (i: number, j: number) => Math.abs(c.z[i] - c.z[j]) < 0.02 && (!c.dx || Math.abs(c.dx[i] - c.dx[j]) < 1e-6) && (!c.dy || Math.abs(c.dy[i] - c.dy[j]) < 1e-6);
  const angles: number[] = [];
  for (const i of pick) {
    let best = Infinity, a = 0;
    for (let j = 0; j < n; j++) { const x = c.x[j] - c.x[i], y = c.y[j] - c.y[i], d = x * x + y * y; if (d < best && d > SAME * SAME && alike(i, j)) { best = d; a = Math.atan2(-y, x) / D2R; } }
    if (Number.isFinite(best)) angles.push(((a % 90) + 90) % 90);
  }
  const apart = (a: number, b: number) => ((((a - b) % 90) + 135) % 90) - 45, out: { rot: number; votes: number }[] = [];
  for (const a of angles) {
    if (out.some((q) => Math.abs(apart(a, q.rot)) < 1)) continue;
    const near = angles.map((b) => apart(b, a)).filter((d) => Math.abs(d) < 1.5);
    out.push({ rot: a + near.reduce((s, d) => s + d, 0) / near.length, votes: near.length });
  }
  const middle = (a: number[]) => a.sort((p, q) => p - q)[Math.floor(a.length / 2)] ?? NaN;
  return out.sort((a, b) => b.votes - a.votes).slice(0, 4).map(({ rot }) => {
    const cs = Math.cos(rot * D2R), sn = Math.sin(rot * D2R), du: number[] = [], dv: number[] = [];
    for (const i of pick) {
      let a = Infinity, b = Infinity;
      for (let j = 0; j < n; j++) {
        const x = c.x[j] - c.x[i], y = c.y[j] - c.y[i], u = Math.abs(x * cs - y * sn), v = Math.abs(x * sn + y * cs);
        if (u > SAME && u < a && v < 0.1 * u && alike(i, j)) a = u;
        if (v > SAME && v < b && u < 0.1 * v && alike(i, j)) b = v;
      }
      if (Number.isFinite(a)) du.push(a);
      if (Number.isFinite(b)) dv.push(b);
    }
    return { rot, du: middle(du), dv: middle(dv) };
  });
}

/** Sharpen a rough turn: fit it to the blocks close by, then to ever more of them, so the far side of a large model is right too. */
function sharpen(c: Cloud, start: number, du: number, dv: number): number {
  const n = c.x.length, free = !c.dx || !c.dy, [px, py] = [c.x[0], c.y[0]];
  let rot = start, su = du, sv = dv, far = 0;
  for (let i = 0; i < n; i++) far = Math.max(far, Math.hypot(c.x[i] - px, c.y[i] - py));
  for (let r = 6 * Math.max(su, sv); ; r *= 2.5) {
    for (let again = 0; again < 2; again++) {
      const cs = Math.cos(rot * D2R), sn = Math.sin(rot * D2R);
      let m = 0, mx = 0, my = 0, mp = 0, mq = 0;
      const near: number[] = [];
      for (let i = 0; i < n; i++) {
        const x = c.x[i] - px, y = c.y[i] - py;
        if (x * x + y * y > r * r) continue;
        const p = Math.round((x * cs - y * sn) / su) * su, q = Math.round((x * sn + y * cs) / sv) * sv;
        near.push(x, y, p, q); m++; mx += x; my += y; mp += p; mq += q;
      }
      if (m < 2) break;
      mx /= m; my /= m; mp /= m; mq /= m;
      let dot = 0, cross = 0;
      for (let i = 0; i < near.length; i += 4) { const x = near[i] - mx, y = near[i + 1] - my, p = near[i + 2] - mp, q = near[i + 3] - mq; dot += p * x + q * y; cross += q * x - p * y; }
      if (dot || cross) rot = Math.atan2(cross, dot) / D2R;
      if (!free) continue;
      // The step itself is only known roughly from the nearest blocks.
      const c2 = Math.cos(rot * D2R), s2 = Math.sin(rot * D2R);
      let pp = 0, pu = 0, qq = 0, qv = 0;
      for (let i = 0; i < near.length; i += 4) { const x = near[i] - mx, y = near[i + 1] - my, p = near[i + 2] - mp, q = near[i + 3] - mq; pp += p * p; pu += p * (x * c2 - y * s2); qq += q * q; qv += q * (x * s2 + y * c2); }
      if (pp > 0) su *= pu / pp;
      if (qq > 0) sv *= qv / qq;
    }
    if (r >= far) break;
  }
  // A round angle, when it puts every block in the same place.
  for (const k of [1, 10, 100, 1000]) { const tidy = Math.round(rot * k) / k; if (Math.abs(tidy - rot) * D2R * far < 0.02) return tidy; }
  return rot;
}

/** The turn that puts all blocks on one straight grid, or null. `stated`: an azimuth from the file, which settles which axis is X. */
export function findTurn(c: Cloud, stated: number | null): Turned | null {
  const from = halfTurn(stated ?? 0), off = (a: number) => Math.abs(halfTurn(a - from));
  for (const q of neighbours(c)) {
    // Centres of blocks and sub-blocks lie on halves of the smallest size. Without sizes, a model one row wide has no distance to a next row.
    const du = c.dx ? smallest(c.dx) / 2 : q.du, dv = c.dy ? smallest(c.dy) / 2 : q.dv;
    const ways = [{ rot: q.rot, du, dv }, c.dx && c.dy ? { rot: q.rot - 90, du, dv } : { rot: q.rot - 90, du: q.dv, dv: q.du }];
    for (const w of ways.sort((a, b) => off(a.rot) - off(b.rot))) {
      if (!(w.du > 0) || !(w.dv > 0)) continue;
      const t = tryTurn(c, halfTurn(sharpen(c, w.rot, w.du, w.dv)), OFF);
      if (t) return t;
    }
  }
  return null;
}
