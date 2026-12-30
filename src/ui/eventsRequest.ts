// What the Geology model tool sends to the engine: the logging as rocks of events, and the lines that guide them.
import { positionAt } from '../core/desurvey';
import { isDrawn, linesOf } from '../core/drawn';
import { guessOrder, nameOf, type EventSetup, type Logged } from '../core/eventOrder';
import { compositeCategorical } from '../core/intervals';
import type { GridDef, ModelRequest } from '../model/engine';
import type { GeoEvent } from '../model/events';
import { state } from '../state';
import { uses } from './modelRequest';

/** Logging of each hole, as stretches of one code. */
function logging(ref: string, team: string, step = Infinity) {
  const f = state.field(ref);
  if (!f || !state.project) return [];
  return state.project.collars.filter((c) => uses({ team, holePrefix: '' }, c.holeId)).flatMap((c) => { const path = state.paths.get(c.holeId), rows = path ? compositeCategorical(state.rowsFor(ref, c.holeId), f.column, step) : []; return path && rows.length ? [{ id: c.holeId, path, rows }] : []; });
}
export function guess(ref: string, team: string) { return guessOrder(logging(ref, team).map((h) => h.rows.map((r): Logged => ({ code: r.value, from: r.from, to: r.to })))); }
/** Metres logged of each code. */
export function metresOf(ref: string, team: string): Map<string, number> { const out = new Map<string, number>(); for (const h of logging(ref, team)) for (const r of h.rows) out.set(r.value, (out.get(r.value) ?? 0) + r.to - r.from); return out; }
export const drawings = () => state.mapLayers.filter(isDrawn);

export function eventSamples(s: EventSetup) {
  const rocks = s.list.filter((e) => e.kind !== 'fault'), unit = new Map(rocks.flatMap((e, i) => [e.code, ...(e.also ?? [])].map((c): [string, number] => [c, i]))), points = new Map(s.list.filter((e) => e.kind === 'fault' && e.code).map((e): [string, number[]] => [e.code, []]));
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], vals: number[] = [], hole: number[] = [], len: number[] = [], ends: number[] = [];
  const holes = logging(s.ref, s.team, Math.max(2, Math.min(10, s.reach / 10)));
  holes.forEach(({ path, rows }, h) => rows.forEach((r, i) => {
    const a = positionAt(path, r.from), m = positionAt(path, (r.from + r.to) / 2), b = positionAt(path, r.to);
    // A fault that was logged is somewhere in its zone: the middle of the stretch.
    if (points.has(r.value) && rows[i - 1]?.value !== r.value) { let e = i; while (rows[e + 1]?.value === r.value && rows[e + 1].from - rows[e].to < 0.01) e++; const q = positionAt(path, (r.from + rows[e].to) / 2); points.get(r.value)!.push(q.x, q.y, q.z); }
    xs.push(m.x); ys.push(m.y); zs.push(m.z); vals.push(unit.get(r.value) ?? -1); hole.push(h); len.push(r.to - r.from); ends.push(a.x, a.y, a.z, b.x, b.y, b.z);
  }));
  const list: GeoEvent[] = s.list.map((e) => {
    const l = e.lines ? drawings().find((q) => q.id === e.lines) : undefined;
    return { kind: e.kind, name: nameOf(e), unit: rocks.indexOf(e), ...(l ? { lines: linesOf(l).map((q) => ({ xyz: q.pts.flat(), closed: q.closed })) } : {}), ...(e.kind === 'fault' && e.code ? { points: points.get(e.code) } : {}), ...(e.dip !== undefined ? { dip: e.dip, dipDir: e.dipDir } : {}) };
  });
  return { xs, ys, zs, vals, hole, len, ends, list, holes: holes.length, names: rocks.map((e) => e.code) };
}
export type EventSamples = ReturnType<typeof eventSamples>;
/** Places the model must cover: every sample and every guiding line. */
export function covers(q: EventSamples) {
  const g = q.list.filter((e) => e.kind !== 'fault').flatMap((e) => (e.lines ?? []).flatMap((l) => Array.from(l.xyz))), pick = (own: number[], k: number) => Float64Array.from([...own, ...g.filter((_, i) => i % 3 === k)]);
  return { xs: pick(q.xs, 0), ys: pick(q.ys, 1), zs: pick(q.zs, 2) };
}
export const eventRequest = (s: EventSetup, q: EventSamples, grid: GridDef, surface: Float32Array): ModelRequest => ({
  kind: 'geology', method: 'ok', xs: Float64Array.from(q.xs), ys: Float64Array.from(q.ys), zs: Float64Array.from(q.zs), values: Float32Array.from(q.vals), categories: q.names, hole: Int32Array.from(q.hole), len: Float32Array.from(q.len),
  grid, aniso: null, neighbours: 12, power: 2, maxDist: s.reach, topCut: null, surface, isoLevels: [], smooth: 2, implicitReach: 3.75, contactSmoothing: 0.03, events: { list: q.list, ends: Float64Array.from(q.ends) },
});
