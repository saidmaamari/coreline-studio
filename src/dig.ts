// The dig blocks of a project, counted on the block model chosen for them. Used by the tool, the map, 3D and the layouts.
import { digStats, type DigKind, type DigStats, type FieldBlock } from './core/digBlocks';
import { classOf, polyArea, volumeByClass, type Pt, type Range } from './core/mine';
import type { Area } from './core/types';
import { through } from './models';
import { state, type ModelEntry } from './state';

export const digAreas = (): (Area & { dig: DigKind })[] => state.areas.filter((a): a is Area & { dig: DigKind } => !!a.dig);
/** Models that can say what is ore: they have a column of numbers. */
export const digModels = (): ModelEntry[] => state.builtModels().filter((m) => m.attrs.some((a) => a.kind === 'grade'));

export interface DigSetup { base: ModelEntry | null; /** The same model through the chosen column. */ m: ModelEntry | null; unit: string; label: string; from: number; density: number | 'model' | null }
/** What the blocks are counted on: the choice saved in the project, else what is on screen. */
export function digSetup(): DigSetup {
  const s = state.project?.settings, all = digModels(), lead = state.activeModel(), base = all.find((m) => m.id === s?.digModel) ?? all.find((m) => m === lead && m.visible) ?? all[0] ?? null;
  const cols = base?.attrs.filter((a) => a.kind === 'grade') ?? [], a = cols.find((q) => q.meta.field === s?.digField) ?? cols.find((q) => q.meta.field === base!.meta?.field) ?? cols[0];
  const typed = s?.density && s.density > 0 ? s.density : null;
  if (!base || !a) return { base: null, m: null, unit: '', label: '', from: 0, density: typed };
  return { base, m: through(base, a.meta.field), unit: a.meta.unit, label: a.meta.label, from: s?.digFrom !== undefined && s.digField === a.meta.field ? s.digFrom : state.materials(a.meta.field).breaks[0], density: own(base) ? 'model' : typed };
}
/** One column of a model as the thing to count on. Ore starts where the poorest material of that column ends, or at `from`. */
export function setupOf(base: ModelEntry, ref?: string, from?: number): DigSetup {
  const typed = state.project?.settings?.density, cols = base.attrs.filter((a) => a.kind === 'grade'), a = cols.find((q) => q.meta.field === ref) ?? cols.find((q) => q.meta.field === base.meta?.field) ?? cols[0];
  return { base, m: through(base, a.meta.field), unit: a.meta.unit, label: a.meta.label, from: from ?? state.materials(a.meta.field).breaks[0], density: own(base) ? 'model' : typed && typed > 0 ? typed : null };
}
const dense = new WeakMap<Float32Array, boolean>();
const own = (m: ModelEntry): boolean => { if (!m.density) return false; let v = dense.get(m.density); if (v === undefined) dense.set(m.density, (v = m.density.some((d) => d > 0))); return v; };

const kept = new Map<string, { v: unknown; key: string; s: DigStats }>();
/** Count one outline between two levels. Null without a block model. */
export function digCount(id: string, outline: Pt[], z: Range, set = digSetup()): DigStats | null {
  if (!set.m?.result) return null;
  const v = set.m.result.values, key = JSON.stringify([outline, z.lo, z.hi, set.from, set.density]), had = kept.get(id);
  if (had && had.v === v && had.key === key) return had.s;
  const s = digStats(volumeByClass({ grid: set.m.result.grid, values: v, density: set.density === 'model' ? set.m.density : null }, outline, z.lo, z.hi, [set.from]), set.density);
  if (kept.size > 3000) kept.clear();
  kept.set(id, { v, key, s });
  return s;
}
/** A block's own ground; an outline without a depth follows the picked level. */
export const digRange = (a: Area): Range => { const l = state.slice; return { lo: a.lo ?? l.lo, hi: a.hi ?? l.hi }; };
export const statsOf = (a: Area, set?: DigSetup): DigStats | null => digCount(a.id, a.outline as Pt[], digRange(a), set);

/** Waste has the colour of the poorest material; ore that of the material its average falls in, never the waste one. */
export function digColour(a: Area, set = digSetup()): string | null {
  if (!a.dig) return null;
  if (!set.m) return a.dig === 'ore' ? '#d9503f' : '#8d97a3';
  const { breaks, colors } = state.materials(set.m.meta!.field);
  return a.dig === 'waste' ? colors[0] : colors[Math.max(1, classOf(breaks, statsOf(a, set)?.grade ?? 0))] ?? colors[0];
}
/** Second line of a label: grade and tonnes. */
export function digLine(a: Area, set = digSetup()): string {
  const s = statsOf(a, set), out = [a.dig === 'ore' ? 'Ore' : 'Waste'];
  if (s?.grade != null) out.push(`${s.grade.toFixed(2)} ${set.unit}`.trim());
  if (s) out.push(s.tonnes !== null ? `${Math.round(s.tonnes).toLocaleString('en-US')} t` : `${Math.round(s.volume).toLocaleString('en-US')} m³`);
  return out.join(', ');
}
export const fieldBlocks = (list: Area[], set = digSetup()): FieldBlock[] => list.map((a) => ({ name: a.name, kind: a.dig!, outline: a.outline as Pt[], ...digRange(a), stats: statsOf(a, set), area: polyArea(a.outline as Pt[]) }));
