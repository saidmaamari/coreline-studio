// Which holes, and which parts of them, are inside an area.
import { bbox, pointInPoly, type Pt } from './mine';
import { positionAt } from './desurvey';
import type { Area, HolePath } from './types';

export interface Scope {
  area: Area;
  /** Holes that pass through the area. */
  holes: Set<string>;
  /** Depths along each hole that are inside it, from and to. */
  runs: Map<string, [number, number][]>;
  /** The middle of this interval is inside. */
  has(holeId: string, from: number, to: number): boolean;
}

export function scopeOf(area: Area, paths: Map<string, HolePath>): Scope {
  const o = area.outline as Pt[], [x0, y0, x1, y1] = bbox(o), lo = area.lo ?? -Infinity, hi = area.hi ?? Infinity;
  const inside = (p: { x: number; y: number; z: number }) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && p.z >= lo && p.z <= hi && pointInPoly(p.x, p.y, o);
  const runs = new Map<string, [number, number][]>();
  for (const [id, path] of paths) {
    const end = path.md[path.md.length - 1] ?? 0, list: [number, number][] = [];
    const n = Math.max(1, Math.ceil(end / 0.5)); // every half metre
    let from: number | null = null;
    for (let i = 0; i <= n; i++) {
      const d = (i / n) * end, on = inside(positionAt(path, d));
      if (on && from === null) from = d;
      if (!on && from !== null) { list.push([from, d]); from = null; }
    }
    if (from !== null) list.push([from, end]);
    if (list.length) runs.set(id, list);
  }
  return { area, runs, holes: new Set(runs.keys()), has: (id, from, to) => { const p = paths.get(id); return !!p && runs.has(id) && inside(positionAt(p, (from + to) / 2)); } };
}

/**
 * Stretches of a hole, between two depths, where every limit is zero or more. Limits are flat planes (a section corridor, a level),
 * and the hole is straight between its points, so the ends are exact.
 */
export function runsWithin(path: HolePath, from: number, to: number, limits: ((x: number, y: number, z: number) => number)[]): [number, number][] {
  const out: [number, number][] = [];
  if (!(to > from)) return out;
  const stops = [from, ...Array.from(path.md).filter((d) => d > from && d < to), to];
  const at = (d: number) => { const p = positionAt(path, d); return limits.map((f) => f(p.x, p.y, p.z)); };
  let a = at(from);
  for (let i = 1; i < stops.length; i++) {
    const b = at(stops[i]);
    let t0 = 0, t1 = 1;
    for (let k = 0; k < limits.length; k++) {
      if (a[k] < 0 && b[k] < 0) { t1 = -1; break; }
      if (a[k] < 0) t0 = Math.max(t0, a[k] / (a[k] - b[k])); else if (b[k] < 0) t1 = Math.min(t1, a[k] / (a[k] - b[k]));
    }
    a = b;
    if (t1 < t0) continue;
    const L = stops[i] - stops[i - 1], d0 = stops[i - 1] + t0 * L, d1 = stops[i - 1] + t1 * L, last = out[out.length - 1];
    if (last && d0 - last[1] < 1e-6) last[1] = d1; else out.push([d0, d1]);
  }
  return out.filter(([p, q]) => q - p > 1e-6);
}
