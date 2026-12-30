// Lines and outlines the user draws. They are kept as an ordinary lines layer, so every view, file and older version can read them.
// Nothing here changes a layer in place: every edit gives new lists, which is what undo compares.
import { link } from './makeSolid';
import type { Pt } from './mine';
import type { P3 } from './ruler';
import { total } from './ruler';
import type { LinesLayer, MapLayer } from './types';

export const DRAWN = 'Drawn here';
export const isDrawn = (l: MapLayer): l is LinesLayer => l.kind === 'lines' && l.source === DRAWN && !l.kinds.includes(2);
export interface Drawn { pts: P3[]; closed: boolean }

export const linesOf = (l: LinesLayer): Drawn[] => Array.from({ length: l.starts.length - 1 }, (_, k) => ({
  closed: l.kinds[k] === 1, pts: Array.from({ length: l.starts[k + 1] - l.starts[k] }, (_, i): P3 => { const o = (l.starts[k] + i) * 3; return [l.xyz[o], l.xyz[o + 1], l.xyz[o + 2]]; }),
}));
export type Shape = Pick<LinesLayer, 'xyz' | 'starts' | 'kinds' | 'group' | 'bbox'>;
export function shapeOf(list: Drawn[]): Shape {
  const all = list.flatMap((q) => q.pts), starts = [0], lim = (k: number, f: (...v: number[]) => number) => all.reduce((m, p) => f(m, p[k]), all[0]?.[k] ?? 0);
  for (const q of list) starts.push(starts[starts.length - 1] + q.pts.length);
  return { xyz: Float64Array.from(all.flat()), starts: Uint32Array.from(starts), kinds: Uint8Array.from(list, (q) => (q.closed ? 1 : 0)), group: new Uint16Array(list.length),
    bbox: [lim(0, Math.min), lim(1, Math.min), lim(2, Math.min), lim(0, Math.max), lim(1, Math.max), lim(2, Math.max)] };
}
export const newDrawing = (id: string, name: string, color: string, list: Drawn[]): LinesLayer => ({ id, name, source: DRAWN, visible: true, opacity: 1, kind: 'lines', groupNames: [name], groupColors: [color], draped: false, ...shapeOf(list) });

export const withLine = (l: LinesLayer, q: Drawn): Shape => shapeOf([...linesOf(l), q]);
export const withoutLine = (l: LinesLayer, k: number): Shape => shapeOf(linesOf(l).filter((_, i) => i !== k));
const change = (l: LinesLayer, k: number, f: (p: P3[]) => P3[]): Shape => shapeOf(linesOf(l).map((q, i) => (i === k ? { ...q, pts: f(q.pts) } : q)));
export const moveCorner = (l: LinesLayer, k: number, i: number, to: P3): Shape => change(l, k, (p) => p.map((q, j) => (j === i ? to : q)));
/** A new corner after corner i. */
export const addCorner = (l: LinesLayer, k: number, i: number, at: P3): Shape => change(l, k, (p) => [...p.slice(0, i + 1), at, ...p.slice(i + 1)]);
/** Fewest corners a line can have. */
export const fewest = (closed: boolean) => (closed ? 3 : 2);
/** Null when the line would have too few corners left. */
export const dropCorner = (l: LinesLayer, k: number, i: number): Shape | null => { const q = linesOf(l)[k]; return !q || q.pts.length <= fewest(q.closed) ? null : change(l, k, (p) => p.filter((_, j) => j !== i)); };
export const lengthOf = (q: Drawn): number => total(q.closed ? [...q.pts, q.pts[0]] : q.pts);

/** Direction square to an outline, by the area it covers seen from each side. */
function square(p: P3[]): P3 {
  const n: P3 = [0, 0, 0], o = p[0];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length], u = [a[0] - o[0], a[1] - o[1], a[2] - o[2]], v = [b[0] - o[0], b[1] - o[1], b[2] - o[2]]; n[0] += u[1] * v[2] - u[2] * v[1]; n[1] += u[2] * v[0] - u[0] * v[2]; n[2] += u[0] * v[1] - u[1] * v[0]; });
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}
/**
 * Outlines drawn on sections beside each other, joined into one solid: triangles, or the reason why not.
 * Each outline is laid flat on its own section, so a corner taken from a hole beside the section moves by that much.
 */
export function joinOutlines(list: Drawn[]): Float64Array | string {
  const all = list.filter((q) => q.closed && q.pts.length >= 3).map((q) => q.pts);
  if (all.length < 2) return 'Draw at least two outlines first, on different sections or levels.';
  const W: P3 = [0, 0, 0], first = square(all[0]);
  for (const p of all) { const n = square(p), s = n[0] * first[0] + n[1] * first[1] + n[2] * first[2] < 0 ? -1 : 1; if (Math.abs(n[0] * first[0] + n[1] * first[1] + n[2] * first[2]) < 0.7) return 'These outlines do not face the same way. Join outlines from sections that run side by side.'; for (let k = 0; k < 3; k++) W[k] += n[k] * s; }
  const l = Math.hypot(...W), w: P3 = [W[0] / l, W[1] / l, W[2] / l], up: P3 = Math.abs(w[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1];
  const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], u0 = cross(up, w), ul = Math.hypot(...u0), u: P3 = [u0[0] / ul, u0[1] / ul, u0[2] / ul], v = cross(w, u), o = all[0][0];
  const dot = (p: P3, a: P3) => (p[0] - o[0]) * a[0] + (p[1] - o[1]) * a[1] + (p[2] - o[2]) * a[2];
  const rings = all.map((p) => ({ outline: p.map((q): Pt => [dot(q, u), dot(q, v)]), z: p.reduce((s, q) => s + dot(q, w), 0) / p.length })).sort((a, b) => a.z - b.z);
  if (rings.some((r, i) => i > 0 && r.z - rings[i - 1].z < 0.05)) return 'Two of these outlines are on the same section. Keep one outline on each section in this drawing.';
  const t = link(rings), out = new Float64Array(t.length);
  for (let i = 0; i < t.length; i += 3) for (let k = 0; k < 3; k++) out[i + k] = o[k] + t[i] * u[k] + t[i + 1] * v[k] + t[i + 2] * w[k];
  return out;
}
