import type { Collar, HolePath, SurveyStation, Vec3 } from './types';

const D2R = Math.PI / 180;

/** Deepest measured depth that is drawn. The deepest hole ever drilled is about 12 km (40,000 ft); more is a typing error, and following it would freeze the app. */
export const MAX_DEPTH = 50000;
export const inReach = (d: number): boolean => Math.abs(d) <= MAX_DEPTH;

/** Unit direction vector from azimuth (deg, clockwise from north) and dip (deg, negative = down). */
export function dirVector(azimuth: number, dip: number): Vec3 {
  const a = azimuth * D2R;
  const d = dip * D2R;
  return { x: Math.cos(d) * Math.sin(a), y: Math.cos(d) * Math.cos(a), z: Math.sin(d) };
}

/** Direction part-way along the circular arc that turns a into b. */
function alongArc(a: Vec3, b: Vec3, t: number): Vec3 {
  const beta = Math.acos(Math.min(1, Math.max(-1, a.x * b.x + a.y * b.y + a.z * b.z))), s = Math.sin(beta);
  const [p, q] = s < 1e-6 ? [1 - t, t] : [Math.sin((1 - t) * beta) / s, Math.sin(t * beta) / s];
  const v = { x: a.x * p + b.x * q, y: a.y * p + b.y * q, z: a.z * p + b.z * q }, l = Math.hypot(v.x, v.y, v.z);
  return l > 1e-9 ? { x: v.x / l, y: v.y / l, z: v.z / l } : a;
}

/**
 * Minimum-curvature desurvey. Surveys are densified to <= `step` metres along the arc between
 * stations, so the stations land exactly where the minimum-curvature formula puts them.
 */
export function desurveyHole(collar: Collar, surveys: SurveyStation[], step = 5): HolePath {
  let st = surveys
    .filter((s) => s.depth >= 0 && inReach(s.depth) && Number.isFinite(s.depth) && Number.isFinite(s.azimuth) && Number.isFinite(s.dip))
    .sort((a, b) => a.depth - b.depth);
  const surveyedTo = st.length ? st[st.length - 1].depth : null;
  const depth = Math.max(inReach(collar.depth) ? collar.depth || 0 : 0, st.length ? st[st.length - 1].depth : 0);

  if (st.length === 0) {
    const az = collar.azimuth ?? 0;
    const dip = collar.dip ?? -90;
    st = [{ holeId: collar.holeId, depth: 0, azimuth: az, dip }];
  }
  // Ensure a station at depth 0 (copy first) and at EOH (copy last).
  if (st[0].depth > 0) st.unshift({ ...st[0], depth: 0 });
  // A hole of unknown depth still gets a second point, so anything logged in it follows its direction.
  if (st[st.length - 1].depth < depth || st.length === 1) st.push({ ...st[st.length - 1], depth: Math.max(depth, 1) });

  // Densify.
  const md: number[] = [];
  const dir: Vec3[] = [];
  for (let i = 0; i < st.length; i++) {
    const s = st[i];
    if (i === 0) {
      md.push(s.depth);
      dir.push(dirVector(s.azimuth, s.dip));
      continue;
    }
    const p = st[i - 1];
    const len = s.depth - p.depth;
    if (len <= 0) continue;
    const n = Math.max(1, Math.ceil(len / step)), v0 = dirVector(p.azimuth, p.dip), v1 = dirVector(s.azimuth, s.dip);
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      md.push(p.depth + len * t);
      dir.push(alongArc(v0, v1, t));
    }
  }

  const n = md.length;
  const X = new Float64Array(n);
  const Y = new Float64Array(n);
  const Z = new Float64Array(n);
  X[0] = collar.x;
  Y[0] = collar.y;
  Z[0] = collar.z;
  for (let i = 1; i < n; i++) {
    const v1 = dir[i - 1], v2 = dir[i];
    const dmd = md[i] - md[i - 1];
    const cosB = Math.min(1, Math.max(-1, v1.x * v2.x + v1.y * v2.y + v1.z * v2.z));
    const beta = Math.acos(cosB);
    const rf = beta > 1e-7 ? (2 / beta) * Math.tan(beta / 2) : 1;
    const h = (dmd / 2) * rf;
    X[i] = X[i - 1] + h * (v1.x + v2.x);
    Y[i] = Y[i - 1] + h * (v1.y + v2.y);
    Z[i] = Z[i - 1] + h * (v1.z + v2.z);
  }
  return { holeId: collar.holeId, md: Float64Array.from(md), x: X, y: Y, z: Z, depth, surveyedTo };
}

/** Depth from which the path is only a straight guess. Infinity when the whole path is known. */
export const guessedFrom = (path: HolePath): number => {
  if (path.surveyedTo === undefined) return Infinity;
  const d = path.surveyedTo ?? 0;
  return Math.max(path.depth, path.md[path.md.length - 1]) > d + 1e-6 ? d : Infinity;
};

/** What to tell someone about the position of an interval, or null when the hole is surveyed that deep. */
export function surveyWarning(path: HolePath | undefined, to: number): string | null {
  if (!path || path.surveyedTo === undefined) return null;
  if (path.surveyedTo === null) return 'Position is estimated: the hole has no survey';
  if (to <= path.surveyedTo + 1e-6) return null;
  return `Position is estimated: below the last survey at ${+path.surveyedTo.toFixed(2)} m`;
}

export interface Dash { from: number; to: number; thin: boolean }
/** Cut a stretch of hole where its path turns into a guess, and the guessed part into thick and thin dashes. Nothing is left out, so no interval disappears in a gap. */
export function dashes(from: number, to: number, guess: number, period: number): Dash[] {
  if (to <= guess + 1e-6 || !(period > 0) || !(to > from)) return [{ from, to, thin: false }];
  const out: Dash[] = [], half = period / 2;
  if (from < guess) out.push({ from, to: guess, thin: false });
  for (let a = Math.max(from, guess), k = Math.floor((a - guess) / half + 1e-9); a < to - 1e-9; k++) {
    const b = Math.min(to, guess + (k + 1) * half);
    out.push({ from: a, to: b, thin: k % 2 === 0 }); // thin first, so the change shows right at the last survey
    a = b;
  }
  return out;
}

/** Position at a measured depth (linear between densified stations; extrapolates past EOH). */
export function positionAt(path: HolePath, depth: number): Vec3 {
  const { md, x, y, z } = path;
  const n = md.length;
  if (n === 1) return { x: x[0], y: y[0], z: z[0] - depth };
  let lo = 0;
  let hi = n - 1;
  if (depth <= md[0]) {
    lo = 0;
    hi = 1;
  } else if (depth >= md[n - 1]) {
    lo = n - 2;
    hi = n - 1;
  } else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (md[mid] <= depth) lo = mid;
      else hi = mid;
    }
  }
  const span = md[hi] - md[lo];
  const t = span > 0 ? (depth - md[lo]) / span : 0;
  return {
    x: x[lo] + (x[hi] - x[lo]) * t,
    y: y[lo] + (y[hi] - y[lo]) * t,
    z: z[lo] + (z[hi] - z[lo]) * t,
  };
}

export function desurveyAll(collars: Collar[], surveys: SurveyStation[]): Map<string, HolePath> {
  const byHole = new Map<string, SurveyStation[]>();
  for (const s of surveys) {
    let arr = byHole.get(s.holeId);
    if (!arr) byHole.set(s.holeId, (arr = []));
    arr.push(s);
  }
  const out = new Map<string, HolePath>();
  for (const c of collars) out.set(c.holeId, desurveyHole(c, byHole.get(c.holeId) ?? []));
  return out;
}

/** Normalise dips so that negative = downward. Detects "positive-down" datasets. */
export function normaliseDips<T extends { dip: number | null }>(rows: T[]): { rows: T[]; flipped: boolean } {
  const vals = rows.map((r) => r.dip).filter((d): d is number => d !== null && Number.isFinite(d) && d !== 0);
  if (vals.length === 0) return { rows, flipped: false };
  const positive = vals.filter((d) => d > 0).length;
  if (positive / vals.length > 0.8) {
    return { rows: rows.map((r) => ({ ...r, dip: r.dip === null ? null : -r.dip })), flipped: true };
  }
  return { rows, flipped: false };
}
