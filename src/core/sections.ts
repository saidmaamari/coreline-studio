// Vertical sections: where a point falls on one, and sets of them at a fixed spacing.
import type { SavedSection, SectionDef } from './types';

/** Distance along the line from its middle, elevation, and distance off the line (positive to the right, looking from A to A'). */
export function onSection(s: SectionDef): (x: number, y: number, z: number) => [number, number, number] {
  const a = (s.azimuth * Math.PI) / 180, sa = Math.sin(a), ca = Math.cos(a);
  return (x, y, z) => { const dx = x - s.cx, dy = y - s.cy; return [dx * sa + dy * ca, z, dx * ca - dy * sa]; };
}
/** The point on the line this far from its middle. */
export function alongSection(s: SectionDef, u: number): [number, number] {
  const a = (s.azimuth * Math.PI) / 180;
  return [s.cx + u * Math.sin(a), s.cy + u * Math.cos(a)];
}
/** The same section moved sideways. */
export function shifted(s: SectionDef, by: number): SectionDef {
  const a = (s.azimuth * Math.PI) / 180;
  return { ...s, cx: s.cx + Math.cos(a) * by, cy: s.cy - Math.sin(a) * by };
}
/** A section beside this one, through a point, and long enough to reach it. It is a new one, not the saved one it came from. */
export function through(s: SectionDef, x: number, y: number): SectionDef {
  const [u, , w] = onSection(s)(x, y, 0);
  return { ...shifted(s, w), id: undefined, halfLength: Math.max(s.halfLength, Math.abs(u) + s.halfWidth) };
}
/** A section at right angles to this one, with the point in its middle. */
export const crossing = (s: SectionDef, x: number, y: number): SectionDef => ({ ...s, id: undefined, cx: x, cy: y, azimuth: (s.azimuth + 90) % 360 });
export const square = (azimuth: number): 'E' | 'N' | null => { const q = ((azimuth % 180) + 180) % 180; return Math.abs(q - 90) < 0.05 ? 'E' : q < 0.05 || q > 179.95 ? 'N' : null; };

/** Name by where it is: a section that runs east to west has one northing, one that runs north to south one easting. Null for any other direction. */
export function placeName(s: SectionDef): string | null {
  const way = square(s.azimuth);
  return way === 'E' ? `${Math.round(s.cy)} N` : way === 'N' ? `${Math.round(s.cx)} E` : null;
}
/** A name nobody uses yet. */
export function freeName(want: string, used: Iterable<string>): string {
  const all = new Set([...used].map((q) => q.toLowerCase()));
  if (!all.has(want.toLowerCase())) return want;
  let n = 2;
  while (all.has(`${want} (${n})`.toLowerCase())) n++;
  return `${want} (${n})`;
}

export const MOST_SECTIONS = 200;
export interface SeriesWish { spacing: number; /** Total width of each. */ width: number; /** How many on either side of the first one; null = as many as reach all the points. */ sides: [number, number] | null; /** Make every section long enough for all the points. */ whole: boolean }
/** Sections beside each other, from left to right looking from A to A'. `base` is one of them. */
export function seriesOf(base: SectionDef, points: Iterable<[number, number]>, w: SeriesWish): SectionDef[] {
  const at = onSection(base);
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity;
  for (const [x, y] of points) { const [u, , d] = at(x, y, 0); u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, d); w1 = Math.max(w1, d); }
  const any = Number.isFinite(u0), half = w.width / 2;
  // The outermost sections still have a point in their width, or in the gap up to the next one.
  const reach = Math.max(half, w.spacing / 2), [before, after] = w.sides ?? (any ? [Math.max(0, Math.ceil((-w0 - reach) / w.spacing - 1e-9)), Math.max(0, Math.ceil((w1 - reach) / w.spacing - 1e-9))] : [0, 0]);
  let line: SectionDef = { ...base, halfWidth: half };
  delete line.id;
  if (w.whole && any) { const pad = Math.max(5, (u1 - u0) * 0.03), [cx, cy] = alongSection(base, (u0 + u1) / 2); line = { ...line, cx, cy, halfLength: (u1 - u0) / 2 + pad }; }
  const n = Math.min(MOST_SECTIONS, before + after + 1), first = -Math.min(before, n - 1);
  return Array.from({ length: n }, (_, i) => shifted(line, (first + i) * w.spacing));
}

/** The neighbour of a saved section in its own series, left (-1) or right (+1); null at the end or when it is in none. */
export function neighbour(all: SavedSection[], id: string | undefined, dir: number): SavedSection | null {
  const me = all.find((q) => q.id === id);
  if (!me?.series) return null;
  const at = onSection(me), l = all.filter((q) => q.series === me.series).map((q) => ({ q, d: at(q.cx, q.cy, 0)[2] * dir })).filter((x) => x.d > 1e-6).sort((a, b) => a.d - b.d);
  return l[0]?.q ?? null;
}
