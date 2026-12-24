// Counting blocks: which classes, inside which outlines, between which levels. Used by Query, the block model report and the layouts.
import { gridCorners } from './core/grid';
import { areaRange, bbox, hasDepth, sumReports, volumeByClass, type BlockSource, type ClassTotal, type Pt, type Range, type VolumeReport } from './core/mine';
import type { Area } from './core/types';
import { attrOf } from './models';
import { state, type ModelEntry } from './state';

export interface Pick { areas: Area[]; whole: boolean; label: string }

/** A model's own name, cut to fit a table heading. */
export const shortName = (n: string, max = 16) => (n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n);

/** Columns of a model that can be chosen. */
export const columnsOf = (m: ModelEntry): { field: string; label: string }[] => m.attrs.map((q) => ({ field: q.meta.field, label: attrOf(m, q.meta.field)!.meta.label }));

/** Classes that blocks are counted in: material classes for numbers, rock codes for logging. */
export interface Classes { breaks: number[]; names: string[]; colors: string[]; keys: string[]; /** Index of the first class that counts in the total. */ from: number; total: string; order: number[]; source: (m: ModelEntry) => BlockSource }
const coded = new WeakMap<Float32Array, Float32Array>();
export function classesOf(m: ModelEntry): Classes {
  const ref = m.meta!.field;
  if (m.kind === 'grade') {
    const k = state.materials(ref), n = k.names.length;
    return { ...k, keys: k.names.map((_, i) => String(i)), from: 1, total: `All above ${k.breaks[0]}`, order: Array.from({ length: n }, (_, i) => n - 1 - i), source };
  }
  const codes = m.result!.categories, map = state.project!.style.categoryColors[ref] ?? {};
  return {
    breaks: codes.slice(1).map((_, i) => i + 0.5), names: codes, keys: codes, colors: codes.map((c) => map[c] ?? '#999999'), from: 0, total: 'All rock', order: codes.map((_, i) => i),
    source: (q) => {
      const v = q.result!.values;
      let r = coded.get(v);
      if (!r) coded.set(v, r = Float32Array.from(v, (c) => (c >= 0 ? c : NaN))); // blocks without a code are not counted
      return { grid: q.result!.grid, values: r, density: q.density };
    },
  };
}
/** The class most of the volume is in. */
export const mainClass = (r: VolumeReport): number => r.classes.reduce((best, c, i) => (c.volume > r.classes[best].volume ? i : best), 0);

/** Ground to count a model on: one area of the project, all of them, or the whole model. */
export function chosenGround(m: ModelEntry, sel = '*'): Pick {
  const list = state.areas, one = list.find((x) => x.id === sel), g = m.result!.grid;
  if (sel === 'all' && list.length) return { areas: list, whole: false, label: `All ${list.length} areas` };
  if (one) return { areas: [one], whole: false, label: one.name };
  return { areas: [{ id: '*', name: m.name, outline: gridCorners(g), lo: g.oz - g.dz / 2, hi: g.oz + (g.nz - 0.5) * g.dz }], whole: true, label: `All of ${m.name}` };
}

export const source = (m: ModelEntry): BlockSource => ({ grid: m.result!.grid, values: m.result!.values, density: m.density });
export const meanGrade = (c: ClassTotal): number | null => (c.volume > 0 ? c.metal / c.volume : null);

/** Volumes of one model inside areas, each between its own top and bottom and never outside the level. Null when none of them has ground there. */
export function countAreas(m: ModelEntry, areas: Area[], level: Range, k: Classes): VolumeReport | null {
  const src = k.source(m), parts = areas.flatMap((x) => { const z = areaRange(x, level); return z ? [volumeByClass(src, x.outline as Pt[], z.lo, z.hi, k.breaks)] : []; });
  return parts.length ? sumReports(parts) : null;
}
/** Elevations that areas cover at a level, from the lowest to the highest. */
export function coverOf(areas: Area[], level: Range): Range | null {
  const z = areas.map((x) => areaRange(x, level)).filter((q): q is Range => !!q);
  return z.length ? { lo: Math.min(...z.map((q) => q.lo)), hi: Math.max(...z.map((q) => q.hi)) } : null;
}
export const spanText = (areas: Area[], level: Range | null, full: Range): string => {
  const c = coverOf(areas, level ?? full);
  return !c ? 'no ground at this level' : level || areas.some(hasDepth) ? levelText(c.lo, c.hi, true) : 'all levels';
};

export const levelText = (lo: number, hi: number, one = !!state.picked) => (one ? `${r2(lo)} to ${r2(hi)} m` : 'all levels');
export const r2 = (v: number) => String(Math.round(v * 100) / 100);
export const int = (v: number) => Math.round(v).toLocaleString('en-US');

/** Map window around outlines with a margin. */
export function windowOf(areas: Area[], pad = 0.08): [number, number, number, number] {
  const b = bbox(areas.flatMap((x) => x.outline as Pt[]));
  const m = Math.max(b[2] - b[0], b[3] - b[1]) * pad + 2;
  return [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
}
