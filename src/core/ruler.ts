// Lengths, slopes and angles between points in the ground, in metres.
export type P3 = [number, number, number];
const DEG = 180 / Math.PI;

export interface Leg { /** Straight through the ground. */ length: number; /** Along the level. */ flat: number; /** Positive upwards. */ rise: number; /** Degrees from level, positive upwards. */ slope: number; /** Rise per 100 m along the level; null when straight up or down. */ percent: number | null; /** Direction from north, clockwise; null when straight up or down. */ azimuth: number | null }

export function leg(a: P3, b: P3): Leg {
  const dx = b[0] - a[0], dy = b[1] - a[1], rise = b[2] - a[2], flat = Math.hypot(dx, dy), upright = flat < 1e-6 * Math.max(1, Math.abs(rise));
  return { length: Math.hypot(flat, rise), flat, rise, slope: flat || rise ? Math.atan2(rise, flat) * DEG : 0, percent: upright ? null : (rise / flat) * 100, azimuth: upright ? null : (Math.atan2(dx, dy) * DEG + 360) % 360 };
}
/** Angle at `b` between the lines to `a` and `c`, 0 to 180 degrees. */
export function corner(a: P3, b: P3, c: P3): number {
  const u = a.map((v, i) => v - b[i]), v = c.map((q, i) => q - b[i]), d = Math.hypot(...u) * Math.hypot(...v);
  return d ? Math.acos(Math.max(-1, Math.min(1, u.reduce((s, q, i) => s + q * v[i], 0) / d))) * DEG : 0;
}
export const total = (p: P3[]): number => p.reduce((s, q, i) => (i ? s + leg(p[i - 1], q).length : 0), 0);

export const metres = (v: number): string => `${v < 100 ? v.toFixed(2) : v < 10000 ? v.toFixed(1) : Math.round(v).toLocaleString('en-US')} m`;
const rises = (v: number) => (Math.abs(v) < 0.005 ? 'level' : `${v > 0 ? 'up' : 'down'} ${metres(Math.abs(v))}`);
const slopeText = (l: Leg) => (l.percent === null ? 'straight ' + (l.rise < 0 ? 'down' : 'up') : `slope ${Math.abs(l.slope).toFixed(1)}° (${Math.abs(l.percent).toFixed(l.percent && Math.abs(l.percent) < 10 ? 1 : 0)}%)`);

/** What was measured, in words. With several points: the whole length, then the last piece and the angle at the corner before it. */
export function rulerText(p: P3[]): string {
  if (p.length < 2) return '';
  const n = p.length, l = leg(p[n - 2], p[n - 1]);
  const one = [`${metres(l.flat)} across`, rises(l.rise), slopeText(l), ...(l.azimuth === null ? [] : [`direction ${String(Math.round(l.azimuth) % 360).padStart(3, '0')}°`])].join('   ');
  return n === 2 ? `${metres(l.length)}   ${one}` : `Total ${metres(total(p))}\nLast piece ${metres(l.length)}   ${one}   angle ${corner(p[n - 3], p[n - 2], p[n - 1]).toFixed(1)}°`;
}
