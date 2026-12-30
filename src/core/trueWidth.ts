// Estimated true width: how thick a body is across, when a hole cuts it at an angle.
import { eigen3 } from '../model/engine';
import { positionAt } from './desurvey';
import { dipToNormal, normalToDip } from './structures';
import type { HolePath, Intercept } from './types';

export interface Plane { dip: number; dipDir: number }

/** The distance between two planes of this direction, one through each end of the interval. */
export function trueWidth(path: HolePath, from: number, to: number, plane: Plane): number {
  const a = positionAt(path, from), b = positionAt(path, to), n = dipToNormal(plane.dip, plane.dipDir);
  return Math.abs((b.x - a.x) * n[0] + (b.y - a.y) * n[1] + (b.z - a.z) * n[2]);
}

/**
 * The plane that lies closest to a set of points. `off` is the usual distance of a point from it.
 * Null when there are too few points, or when they lie along one line: many planes hold a line.
 */
export function fitPlane(points: { x: number; y: number; z: number }[]): (Plane & { off: number }) | null {
  const n = points.length;
  if (n < 3) return null;
  const m = [0, 0, 0];
  for (const p of points) { m[0] += p.x / n; m[1] += p.y / n; m[2] += p.z / n; }
  const c = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of points) { const d = [p.x - m[0], p.y - m[1], p.z - m[2]]; for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i][j] += (d[i] * d[j]) / n; }
  const { values, vectors } = eigen3(c), o = [0, 1, 2].sort((a, b) => values[b] - values[a]);
  const [big, mid, small] = o.map((i) => Math.max(0, values[i]));
  if (!(big > 0) || mid < big * 0.0025 || mid < small * 1.5) return null;
  return { ...normalToDip(vectors[o[2]] as [number, number, number]), off: Math.sqrt(small) };
}

/** The middle of the best intercept of each hole. */
export function bestMiddles(list: Intercept[], paths: Map<string, HolePath>): { x: number; y: number; z: number }[] {
  const best = new Map<string, Intercept>();
  for (const i of list) if (!best.has(i.holeId) || best.get(i.holeId)!.gramMetres < i.gramMetres) best.set(i.holeId, i);
  return [...best.values()].flatMap((i) => { const p = paths.get(i.holeId); return p ? [positionAt(p, (i.from + i.to) / 2)] : []; });
}
