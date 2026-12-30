// Blast pattern: rows of holes on a bench, and the explosive in them.
import { patternPoints, type Pt } from './mine';

export interface Blast {
  id: string; name: string; outline: Pt[];
  /** Bench floor and bench top. */
  lo: number; hi: number;
  /** Hole diameter, mm. */
  diameter: number;
  /** Between the rows, and between the holes of a row. */
  burden: number; spacing: number;
  /** Every second row moved by half a spacing. */
  stagger: boolean;
  /** Direction of the rows, degrees from north. */
  rows: number;
  /** Metres drilled below the bench floor. */
  sub: number;
  /** Top of the hole without explosive. */
  stemming: number;
  /** Density of the explosive, t/m³. */
  explosive: number;
  /** Holes start at the bench top, or on the ground where it lies there. */
  collar: 'top' | 'ground';
  color: string;
}
export interface Shot { x: number; y: number; z: number; depth: number }
export interface Charge { /** Metres of hole with explosive. */ length: number; kg: number }

/** Azimuth of the longest side, from 0 to 180. */
export function longSide(o: Pt[]): number {
  let best = -1, az = 90;
  o.forEach((a, i) => { const b = o[(i + 1) % o.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); if (l > best + 1e-6) { best = l; az = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 180; } });
  return Math.round(az * 10) / 10;
}
export function shots(b: Blast, ground?: (x: number, y: number) => number): Shot[] {
  const r = (v: number) => Math.round(v * 100) / 100;
  return patternPoints(b.outline, b.spacing, b.burden, b.rows - 90, b.stagger).flatMap(([x, y]) => {
    const g = b.collar === 'ground' && ground ? ground(x, y) : b.hi, z = r(Number.isFinite(g) ? g : b.hi), depth = r(z - b.lo + b.sub);
    return depth > 0 ? [{ x: r(x), y: r(y), z, depth }] : [];
  });
}
export function charge(b: Pick<Blast, 'diameter' | 'stemming' | 'explosive'>, depth: number): Charge {
  const length = Math.max(0, depth - b.stemming);
  return { length, kg: (Math.PI / 4) * (b.diameter / 1000) ** 2 * length * b.explosive * 1000 };
}
/** Usual first guess for a hole diameter: 30 diameters of burden for medium rock with ANFO, the rest in proportion. */
export function suggest(diameter: number): Pick<Blast, 'burden' | 'spacing' | 'sub' | 'stemming'> {
  const r = (v: number) => Math.round(v * 10) / 10, burden = r((30 * diameter) / 1000);
  return { burden, spacing: r(burden * 1.15), sub: r(burden * 0.3), stemming: r(burden * 0.8) };
}
/** What is unusual about a pattern, in plain words. `perM3`: kg of explosive for each m³ of rock. */
export function unusual(b: Blast, perM3: number): string[] {
  const H = b.hi - b.lo, d = b.diameter / 1000, out: string[] = [];
  if (b.stemming >= H + b.sub) return ['The stemming fills the whole hole, so there is no room for explosive.'];
  if (b.stemming < 0.6 * b.burden) out.push('Little stemming for this burden: more flying rock and noise.');
  if (b.burden > 40 * d) out.push('The rows are far apart for this hole diameter: large blocks are likely.');
  if (b.burden < 20 * d) out.push('The rows are close together for this hole diameter: much explosive for the rock.');
  if (b.spacing < b.burden * 0.95) out.push('The holes of a row are closer together than the rows. Usually it is the other way round.');
  if (b.spacing > b.burden * 1.6) out.push('The holes of a row are far apart compared with the rows.');
  if (H < 1.5 * b.burden) out.push('The bench is low for this burden: rock breaks poorly and flies more. A smaller hole diameter fits better.');
  if (perM3 > 1.5) out.push('More than 1.5 kg of explosive for each m³ is a lot.');
  return out;
}
