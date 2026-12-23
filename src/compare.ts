// The comparison itself: which models, which column of data, which outlines, which level. Used by the Compare screen, the layouts and the dig plan.
import { areaRange, bbox, classOf, densityPerClass, hasDepth, mergeTotals, sumReports, volumeByClass, volumePair, type BlockSource, type ClassTotal, type Pt, type Range, type VolumeReport } from './core/mine';
import type { Area } from './core/types';
import { sharedAttrs, through, type Shared } from './models';
import { state, type ModelEntry } from './state';

export interface Row { name: string; color: string | null; volume: [number, number]; grade: [number | null, number | null]; tonnes: [number | null, number | null] }
export interface Comparison {
  /** Both models seen through the compared column. */
  a: ModelEntry; b: ModelEntry; kind: 'grade' | 'geology'; areas: Area[]; whole: boolean; label: string; /** Only ground both models have is counted. */ fair: boolean; lo: number; hi: number; /** Words for the elevations covered. */ span: string; unit: string; field: string;
  reports: [VolumeReport, VolumeReport]; rows: Row[]; ore: Row; tonnesKnown: boolean; /** Tonnes shown, so grades are weighted by tonnes instead of volume. */ byTonnes: boolean;
}
export type Problem = 'no-model' | 'one-model' | 'nothing-shared' | 'no-overlap' | 'off-level';
export interface Pick { areas: Area[]; whole: boolean; label: string }

/** A model's own name, cut to fit a table heading. */
export const shortName = (n: string, max = 16) => (n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n);

/** Fixed choices of one layout page; anything left out follows the Compare screen and the level bar. */
export interface Setup { area?: string; pick?: Pick; level?: Range | null; tonnes?: boolean; field?: string }

export interface Pair { a: ModelEntry | null; b: ModelEntry | null; others: ModelEntry[]; attrs: Shared[]; /** Column both models have; null when there is none. */ field: string | null }

/**
 * Models and data to compare: the user's choice, else the imported model against the newest other one.
 * Only a column that both models hold is ever returned, so copper can never be set against rock types.
 */
export function pickPair(want: string | null | undefined = state.compare.field): Pair {
  const all = state.builtModels();
  const a = all.find((m) => m.id === state.compare.a) ?? state.reserveModel() ?? all.find((m) => m.imported) ?? all[0] ?? null;
  const others = a ? all.filter((m) => m !== a) : [];
  const b = others.find((m) => m.id === state.compare.b) ?? others.find((m) => m.role === 'gc') ?? [...others].reverse().find((m) => sharedAttrs(a!, m).some((s) => s.ok)) ?? others[others.length - 1] ?? null;
  if (!a || !b) return { a: a && want ? through(a, want) ?? a : a, b: null, others, attrs: [], field: null };
  const attrs = sharedAttrs(a, b), ok = (f: string | null | undefined) => (f && attrs.some((s) => s.ok && s.field === f) ? f : null);
  const field = ok(want) ?? ok(state.modelMeta?.field) ?? attrs.find((s) => s.ok)?.field ?? null;
  return { a: field ? through(a, field) : a, b: field ? through(b, field) : b, others, attrs, field };
}

/** Classes that blocks are counted in: material classes for numbers, rock codes for logging. The same list serves every model given. */
export interface Classes { breaks: number[]; names: string[]; colors: string[]; keys: string[]; /** Index of the first class that counts in the total. */ from: number; total: string; order: number[]; source: (m: ModelEntry) => BlockSource }
const remapped = new WeakMap<Float32Array, { key: string; values: Float32Array }>();
export function classesOf(...models: ModelEntry[]): Classes {
  const ref = models[0].meta!.field;
  if (models[0].kind === 'grade') {
    const m = state.materials(ref), n = m.names.length;
    return { ...m, keys: m.names.map((_, i) => String(i)), from: 1, total: `All above ${m.breaks[0]}`, order: Array.from({ length: n }, (_, i) => n - 1 - i), source };
  }
  const codes = [...new Set(models.flatMap((m) => m.result!.categories))], map = state.project!.style.categoryColors[ref] ?? {}, key = codes.join('|');
  return {
    breaks: codes.slice(1).map((_, i) => i + 0.5), names: codes, keys: codes, colors: codes.map((c) => map[c] ?? '#999999'), from: 0, total: 'All rock', order: codes.map((_, i) => i),
    source: (m) => {
      const v = m.result!.values;
      let r = remapped.get(v);
      if (r?.key !== key) { const to = m.result!.categories.map((c) => codes.indexOf(c)); r = { key, values: Float32Array.from(v, (q) => (q >= 0 ? to[q] : NaN)) }; remapped.set(v, r); }
      return { grid: m.result!.grid, values: r.values, density: m.density };
    },
  };
}
/** The class most of the volume is in. */
export const mainClass = (r: VolumeReport): number => r.classes.reduce((best, c, i) => (c.volume > r.classes[best].volume ? i : best), 0);
/** Name of a block value: its material, or its rock code. */
export const nameOf = (m: ModelEntry, v: number): string => (m.kind === 'geology' ? m.result!.categories[v] ?? '' : ((q) => q.names[classOf(q.breaks, v)])(state.materials(m.meta!.field)));

export function chosenAreas(a: ModelEntry, b: ModelEntry, sel = state.compare.area): Pick | null {
  const list = state.areas;
  if (sel === 'all' && list.length) return { areas: list, whole: false, label: `All ${list.length} areas` };
  const one = list.find((x) => x.id === sel);
  if (one) return { areas: [one], whole: false, label: one.name };
  const box = (m: ModelEntry) => { const g = m.result!.grid; return [g.ox - g.dx / 2, g.oy - g.dy / 2, g.ox + (g.nx - 0.5) * g.dx, g.oy + (g.ny - 0.5) * g.dy]; };
  const p = box(a), q = box(b);
  const x0 = Math.max(p[0], q[0]), y0 = Math.max(p[1], q[1]), x1 = Math.min(p[2], q[2]), y1 = Math.min(p[3], q[3]);
  const tall = (m: ModelEntry) => { const g = m.result!.grid; return [g.oz - g.dz / 2, g.oz + (g.nz - 0.5) * g.dz]; }, [za, zb] = [tall(a), tall(b)], lo = Math.max(za[0], zb[0]), hi = Math.min(za[1], zb[1]);
  if (x1 <= x0 || y1 <= y0 || hi <= lo) return null;
  return { areas: [{ id: '*', name: 'Where both models overlap', outline: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], lo, hi }], whole: true, label: 'Where both models overlap' };
}

export const source = (m: ModelEntry): BlockSource => ({ grid: m.result!.grid, values: m.result!.values, density: m.density });
export const meanGrade = (c: ClassTotal): number | null => (c.volume > 0 ? c.metal / c.volume : null);

/** Volumes of one model inside areas, each between its own top and bottom and never outside the level. Null when none of them has ground there. */
export function countAreas(m: ModelEntry, areas: Area[], level: Range, k: Classes): VolumeReport | null {
  const src = k.source(m), parts = areas.flatMap((x) => { const z = areaRange(x, level); return z ? [volumeByClass(src, x.outline as Pt[], z.lo, z.hi, k.breaks)] : []; });
  return parts.length ? sumReports(parts) : null;
}
let last: { key: unknown[]; out: [VolumeReport | null, VolumeReport | null] } | null = null;
/** Volumes of both models on the ground they share. The last answer is kept, because several panels ask for it at once. */
function countBoth(a: ModelEntry, b: ModelEntry, areas: Area[], level: Range, k: Classes): [VolumeReport | null, VolumeReport | null] {
  const sa = k.source(a), sb = k.source(b), key = [sa.values, sb.values, k.breaks.join(), level.lo, level.hi, JSON.stringify(areas.map((x) => [x.outline, x.lo, x.hi]))];
  if (last && last.key.every((v, i) => v === key[i])) return last.out;
  const parts = areas.flatMap((x) => { const z = areaRange(x, level); return z ? [volumePair(sa, sb, x.outline as Pt[], z.lo, z.hi, k.breaks)] : []; });
  const out: [VolumeReport | null, VolumeReport | null] = parts.length ? [sumReports(parts.map((q) => q[0])), sumReports(parts.map((q) => q[1]))] : [null, null];
  last = { key, out };
  return out;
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

export function compareNow(set: Setup = {}): Comparison | Problem {
  const { a, b, field } = pickPair(set.field);
  if (!a) return 'no-model';
  if (!b) return 'one-model';
  if (!field || (set.field && field !== set.field)) return 'nothing-shared';
  const pick = set.pick ?? chosenAreas(a, b, set.area);
  if (!pick) return 'no-overlap';
  const lv = set.level === undefined ? state.picked : set.level, level = lv ?? state.fullRange(), k = classesOf(a, b);
  const fair = !state.compare.allGround;
  const [ra, rb] = fair ? countBoth(a, b, pick.areas, level, k) : [countAreas(a, pick.areas, level, k), countAreas(b, pick.areas, level, k)], cover = coverOf(pick.areas, level);
  if (!ra || !rb || !cover) return 'off-level';
  if (fair && ra.missing >= ra.total - 1e-6) return 'no-overlap';
  // Tonnes need real density: the model's own, or for a model without any, the other model's average for the same class.
  const own = (r: VolumeReport) => mergeTotals(r.classes).massVolume > 0;
  const da = own(ra) ? densityPerClass(ra) : own(rb) ? densityPerClass(rb) : null, db = own(rb) ? densityPerClass(rb) : own(ra) ? densityPerClass(ra) : null;
  const t = (r: VolumeReport, d: (number | null)[] | null, i: number) => (d && d[i] !== null ? r.classes[i].volume * d[i]! : null);
  const byTonnes = (set.tonnes ?? state.compare.tonnes) && !!da, graded = a.kind === 'grade';
  const grade = (c: ClassTotal) => (!graded ? null : byTonnes && c.mass > 0 ? c.massMetal / c.mass : meanGrade(c));
  const rows: Row[] = k.order.map((i) => ({ name: k.names[i], color: k.colors[i], volume: [ra.classes[i].volume, rb.classes[i].volume], grade: [grade(ra.classes[i]), grade(rb.classes[i])], tonnes: [t(ra, da, i), t(rb, db, i)] }));
  const above = (r: VolumeReport) => mergeTotals(r.classes.slice(k.from)), oa = above(ra), ob = above(rb), counted = rows.filter((_, n) => k.order[n] >= k.from);
  const ts = (q: 0 | 1) => (da ? counted.reduce((s, r) => s + (r.tonnes[q] ?? 0), 0) : null);
  const og = (q: 0 | 1, c: ClassTotal) => {
    if (!graded) return null;
    const sum = ts(q);
    return byTonnes && sum ? counted.reduce((s, r) => s + (r.tonnes[q] ?? 0) * (r.grade[q] ?? 0), 0) / sum : meanGrade(c);
  };
  const f = state.field(field);
  return {
    a, b, kind: a.kind, ...pick, fair, ...cover, span: spanText(pick.areas, lv, level), unit: f?.unit ?? a.meta!.unit, field: f?.column ?? '', reports: [ra, rb], rows, tonnesKnown: !!da, byTonnes,
    ore: { name: k.total, color: null, volume: [oa.volume, ob.volume], grade: [og(0, oa), og(1, ob)], tonnes: [ts(0), ts(1)] },
  };
}

export const levelText = (lo: number, hi: number, one = !!state.picked) => (one ? `${r2(lo)} to ${r2(hi)} m` : 'all levels');
export const r2 = (v: number) => String(Math.round(v * 100) / 100);
export const int = (v: number) => Math.round(v).toLocaleString('en-US');
export function change(a: number, b: number): string {
  if (Math.round(a) === 0) return Math.round(b) === 0 ? '0%' : 'new';
  const p = ((b - a) / a) * 100;
  return `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`;
}
export const signed = (v: number) => `${v >= 0 ? '+' : '−'}${int(Math.abs(v))}`;

/** Map window around outlines with a margin. */
export function windowOf(areas: Area[], pad = 0.08): [number, number, number, number] {
  const b = bbox(areas.flatMap((x) => x.outline as Pt[]));
  const m = Math.max(b[2] - b[0], b[3] - b[1]) * pad + 2;
  return [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
}
