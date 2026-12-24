// The comparison itself: which models, which column of data, which outlines, which level. Used by the Compare screen, the layouts and the dig plan.
import { gridCorners } from './core/grid';
import { areaRange, bbox, classOf, clipConvex, densityPerClass, hasDepth, mergeTotals, polyArea, sumReports, volumeByClass, volumePair, type BlockSource, type ClassTotal, type Pt, type Range, type VolumeReport } from './core/mine';
import type { Area } from './core/types';
import { plainName, unitFactor, unitIn } from './io/blockModel';
import { attrOf, columnOf, sharedAttrs, through, type Shared } from './models';
import { state, type ModelEntry } from './state';

export interface Row { name: string; color: string | null; volume: [number, number]; grade: [number | null, number | null]; tonnes: [number | null, number | null]; /** Class of only one side, because the two hold different kinds of data. */ only?: 0 | 1 }
export interface Comparison {
  /** Both models seen through the compared column. */
  a: ModelEntry; b: ModelEntry; /** 'mixed': numbers on one side and codes on the other, so only volumes can be put side by side. */ kind: 'grade' | 'geology' | 'mixed'; /** Something to be aware of; never a reason to stop. */ note: string | null; areas: Area[]; whole: boolean; label: string; /** Only ground both models have is counted. */ fair: boolean; lo: number; hi: number; /** Words for the elevations covered. */ span: string; unit: string; field: string;
  reports: [VolumeReport, VolumeReport]; rows: Row[]; ore: Row; tonnesKnown: boolean; /** Tonnes shown, so grades are weighted by tonnes instead of volume. */ byTonnes: boolean;
}
export type Problem = 'no-model' | 'not-chosen' | 'nothing-shared' | 'no-overlap' | 'off-level';
/** What the two sides are called until the user writes their own words. */
export const SIDES: [string, string] = ['Reserve model', 'Grade control model'];
export const sideNames = (): [string, string] => state.compare.names ?? SIDES;
export interface Pick { areas: Area[]; whole: boolean; label: string }

/** A model's own name, cut to fit a table heading. */
export const shortName = (n: string, max = 16) => (n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n);

/** Fixed choices of one layout page; anything left out follows the Compare screen and the level bar. */
export interface Setup { area?: string; pick?: Pick; level?: Range | null; tonnes?: boolean; field?: string }

export interface Pair { a: ModelEntry | null; b: ModelEntry | null; attrs: Shared[]; /** Column of each model that is compared. */ field: string | null; fieldB: string | null; note: string | null }

/** Column of a model that comes closest to a column of another one: the same, else the same name, else the same kind of data. */
function closest(m: ModelEntry, to: ModelEntry): string {
  const same = attrOf(m, to.meta!.field);
  if (same) return same.meta.field;
  const kin = m.attrs.filter((q) => q.kind === to.kind), name = plainName(columnOf(to.meta!.field));
  return (kin.find((q) => plainName(columnOf(q.meta.field)) === name) ?? kin[0] ?? m.attrs[0]).meta.field;
}

/** What the user may want to know about the two columns they chose. The comparison runs either way. */
function noteOn(a: ModelEntry, b: ModelEntry): string | null {
  const x = a.meta!, y = b.meta!, name = (m: ModelEntry) => plainName(columnOf(m.meta!.field)), unit = (m: ModelEntry) => m.meta!.unit || unitIn(columnOf(m.meta!.field));
  if (a.id === b.id && x.field === y.field) return 'Both sides are the same model and the same data, so there is no difference to see.';
  if (a.kind !== b.kind) return `You are comparing two different things: ${x.label} and ${y.label}. One holds numbers and the other codes, so each keeps its own rows and only volumes are shown.`;
  if (x.field === y.field) return null;
  if (a.kind === 'geology') return name(a) === name(b) ? null : `You are comparing two different things: ${x.label} and ${y.label}. Codes line up only where both use the same code.`;
  const by = unitFactor(unit(a), unit(b));
  if (name(a) !== name(b)) return `You are comparing two different things: ${x.label} and ${y.label}. The cut-offs and colours of ${x.label} are used for both.`;
  if (unit(a) && unit(b) && unit(a) !== unit(b) && by !== 1) return `${x.label} is in ${unit(a)} and ${y.label} is in ${unit(b)}. The values are not converted.`;
  return null;
}

/**
 * Models and data to compare. The two models are always the user's own choice, and so is the data: any column can be set against
 * any other. Until they choose, the first column both models hold is offered.
 */
export function pickPair(want: string | null | undefined = state.compare.field): Pair {
  const all = state.builtModels(), a = all.find((m) => m.id === state.compare.a) ?? null, b = all.find((m) => m.id === state.compare.b) ?? null;
  if (!a || !b) return { a: a && want ? through(a, want) ?? a : a, b, attrs: [], field: null, fieldB: null, note: null };
  const attrs = sharedAttrs(a, b), both = attrs.filter((s) => s.ok), has = (m: ModelEntry, f: string | null | undefined) => (f && attrOf(m, f) ? f : null);
  const field = has(a, want) ?? both.find((s) => s.field === state.modelMeta?.field)?.field ?? both[0]?.field ?? a.attrs[0].meta.field, x = through(a, field)!;
  const fieldB = (want === state.compare.field ? has(b, state.compare.fieldB) : null) ?? closest(b, x), own = through(b, fieldB)!;
  // Two number columns are put in the same classes, so the second is seen with the cut-offs and colours of the first.
  const y = x.kind === 'grade' && own.kind === 'grade' && fieldB !== field ? { ...own, meta: { ...own.meta!, field, own: fieldB } } : own;
  return { a: x, b: y, attrs, field, fieldB, note: noteOn(x, own) };
}

/** Columns of a model that can be chosen, with the zones it can work out when the other model has them. */
export function columnsOf(m: ModelEntry, other: ModelEntry | null): { field: string; label: string }[] {
  const own = m.attrs.map((q) => q.meta.field), more = (other?.attrs ?? []).map((q) => q.meta.field).filter((f) => !own.includes(f) && attrOf(m, f));
  return [...own, ...more].map((field) => ({ field, label: attrOf(m, field)!.meta.label }));
}

/** Classes that blocks are counted in: material classes for numbers, rock codes for logging. The same list serves every model given. */
export interface Classes { breaks: number[]; names: string[]; colors: string[]; keys: string[]; /** Index of the first class that counts in the total. */ from: number; total: string; order: number[]; /** Side each class belongs to, when the two hold different kinds of data. */ only?: (0 | 1)[]; source: (m: ModelEntry) => BlockSource }
const remapped = new WeakMap<Float32Array, { key: string; values: Float32Array }>();
export function classesOf(...models: ModelEntry[]): Classes {
  if (models[1] && models[1].kind !== models[0].kind) return mixedClasses(models[0], models[1]);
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
/** Numbers against codes: the classes of the first model, then those of the second, each filled by its own model only. */
function mixedClasses(a: ModelEntry, b: ModelEntry): Classes {
  const [x, y] = [classesOf(a), classesOf(b)], n = x.names.length, names = [...x.names, ...y.names];
  const pick = (k: Classes, from: number) => k.order.map((i) => i + from);
  return {
    breaks: names.slice(1).map((_, i) => i + 0.5), names, colors: [...x.colors, ...y.colors], keys: names.map((_, i) => String(i)), from: 0, total: 'All ground', order: [...pick(x, 0), ...pick(y, n)], only: names.map((_, i) => (i < n ? 0 : 1)),
    source: (m) => {
      const second = m.result!.values === b.result!.values, k = second ? y : x, src = k.source(m), key = `mixed ${second ? n : 0} ${k.breaks.join()}`;
      let r = mixed.get(src.values as Float32Array);
      if (r?.key !== key) { r = { key, values: Float32Array.from(src.values, (v) => (Number.isNaN(v) ? NaN : classOf(k.breaks, v) + (second ? n : 0))) }; mixed.set(src.values as Float32Array, r); }
      return { ...src, values: r.values };
    },
  };
}
const mixed = new WeakMap<Float32Array, { key: string; values: Float32Array }>();
/** The class most of the volume is in. */
export const mainClass = (r: VolumeReport): number => r.classes.reduce((best, c, i) => (c.volume > r.classes[best].volume ? i : best), 0);
/** Name of a block value: its material, or its rock code. */
export const nameOf = (m: ModelEntry, v: number): string => (m.kind === 'geology' ? m.result!.categories[v] ?? '' : ((q) => q.names[classOf(q.breaks, v)])(state.materials(m.meta!.field)));

export function chosenAreas(a: ModelEntry, b: ModelEntry, sel = state.compare.area): Pick | null {
  const list = state.areas;
  if (sel === 'all' && list.length) return { areas: list, whole: false, label: `All ${list.length} areas` };
  const one = list.find((x) => x.id === sel);
  if (one) return { areas: [one], whole: false, label: one.name };
  const outline = clipConvex(gridCorners(a.result!.grid), gridCorners(b.result!.grid));
  const tall = (m: ModelEntry) => { const g = m.result!.grid; return [g.oz - g.dz / 2, g.oz + (g.nz - 0.5) * g.dz]; }, [za, zb] = [tall(a), tall(b)], lo = Math.max(za[0], zb[0]), hi = Math.min(za[1], zb[1]);
  if (outline.length < 3 || polyArea(outline) < 1e-6 || hi <= lo) return null;
  return { areas: [{ id: '*', name: 'Where both models overlap', outline, lo, hi }], whole: true, label: 'Where both models overlap' };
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
  const { a, b, field, note } = pickPair(set.field);
  if (!state.builtModels().length) return 'no-model';
  if (!a || !b || !field) return 'not-chosen';
  if (set.field && field !== set.field) return 'nothing-shared'; // a layout table that counts a column the first model does not have
  const pick = set.pick ?? chosenAreas(a, b, set.area);
  if (!pick) return 'no-overlap';
  const lv = set.level === undefined ? state.picked : set.level, level = lv ?? state.fullRange(), k = classesOf(a, b), kind = a.kind === b.kind ? a.kind : 'mixed';
  const fair = !state.compare.allGround;
  const [ra, rb] = fair ? countBoth(a, b, pick.areas, level, k) : [countAreas(a, pick.areas, level, k), countAreas(b, pick.areas, level, k)], cover = coverOf(pick.areas, level);
  if (!ra || !rb || !cover) return 'off-level';
  if (fair && ra.missing >= ra.total - 1e-6) return 'no-overlap';
  // Tonnes need real density: the model's own, or for a model without any, the other model's average for the same class.
  const own = (r: VolumeReport) => mergeTotals(r.classes).massVolume > 0;
  // Classes of one kind say nothing about the density of the other, so numbers against codes need it in both.
  const known = kind !== 'mixed' || (own(ra) && own(rb));
  const da = !known ? null : own(ra) ? densityPerClass(ra) : own(rb) ? densityPerClass(rb) : null, db = !known ? null : own(rb) ? densityPerClass(rb) : own(ra) ? densityPerClass(ra) : null;
  const t = (r: VolumeReport, d: (number | null)[] | null, i: number) => (d && d[i] !== null ? r.classes[i].volume * d[i]! : null);
  const byTonnes = (set.tonnes ?? state.compare.tonnes) && !!da, graded = kind === 'grade';
  const grade = (c: ClassTotal) => (!graded ? null : byTonnes && c.mass > 0 ? c.massMetal / c.mass : meanGrade(c));
  const rows: Row[] = k.order.map((i) => ({ name: k.names[i], color: k.colors[i], volume: [ra.classes[i].volume, rb.classes[i].volume], grade: [grade(ra.classes[i]), grade(rb.classes[i])], tonnes: [t(ra, da, i), t(rb, db, i)], ...(k.only ? { only: k.only[i] } : {}) }));
  const above = (r: VolumeReport) => mergeTotals(r.classes.slice(k.from)), oa = above(ra), ob = above(rb), counted = rows.filter((_, n) => k.order[n] >= k.from);
  const ts = (q: 0 | 1) => (da ? counted.reduce((s, r) => s + (r.tonnes[q] ?? 0), 0) : null);
  const og = (q: 0 | 1, c: ClassTotal) => {
    if (!graded) return null;
    const sum = ts(q);
    return byTonnes && sum ? counted.reduce((s, r) => s + (r.tonnes[q] ?? 0) * (r.grade[q] ?? 0), 0) / sum : meanGrade(c);
  };
  const f = state.field(field), other = b.meta!.own ?? b.meta!.field, name = columnOf(field), second = columnOf(other);
  return {
    a, b, kind, note, ...pick, fair, ...cover, span: spanText(pick.areas, lv, level), unit: kind === 'mixed' ? '' : f?.unit ?? a.meta!.unit, field: other === field || name === second ? f?.column ?? name : `${name} and ${second}`, reports: [ra, rb], rows, tonnesKnown: !!da, byTonnes,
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
