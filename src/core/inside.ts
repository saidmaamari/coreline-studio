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
