// Small CAD files for tests.
import type { LinesLayer } from '../../src/core/types';

export type P = [number, number, number];
/** Items: [kind, group, points]. */
export function cad(items: [0 | 1 | 2, number, P[]][], extra: Partial<LinesLayer> = {}): LinesLayer {
  const starts = [0], xyz: number[] = [];
  for (const [, , p] of items) { for (const q of p) xyz.push(...q); starts.push(xyz.length / 3); }
  const d = (k: number) => xyz.filter((_, i) => i % 3 === k), n = Math.max(1, ...items.map((q) => q[1] + 1));
  return { id: 'L', kind: 'lines', name: 'File', visible: true, opacity: 1, xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts), kinds: Uint8Array.from(items.map((q) => q[0])), group: Uint16Array.from(items.map((q) => q[1])), groupNames: Array.from({ length: n }, (_, i) => `G${i}`), groupColors: Array(n).fill('#123456'), draped: false, bbox: [Math.min(...d(0)), Math.min(...d(1)), Math.min(...d(2)), Math.max(...d(0)), Math.max(...d(1)), Math.max(...d(2))], ...extra } as LinesLayer;
}
/** A closed box as twelve triangles, or without its lid. */
export function boxAt([x, y, z]: P, [a, b, c]: P, group = 0, lid = true): [2, number, P[]][] {
  const v = (i: number): P => [x + (i & 1 ? a : 0), y + (i & 2 ? b : 0), z + (i & 4 ? c : 0)];
  const quads = [[0, 2, 3, 1], [0, 1, 5, 4], [1, 3, 7, 5], [3, 2, 6, 7], [2, 0, 4, 6], ...(lid ? [[4, 5, 7, 6]] : [])];
  return quads.flatMap((q) => [[q[0], q[1], q[2]], [q[0], q[2], q[3]]]).map((t) => [2, group, t.map(v)]);
}
