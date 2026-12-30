// A block model holds several columns of data on the same blocks: copper, gold, rock type, weathering...
// One column is on screen at a time; `kind`, `result` and `meta` of the entry always mirror that one.
import type { ModelEntry, ModelMeta } from './state';
import type { ModelResult } from './model/engine';
import { asks, filterText, passing } from './core/blockFilter';

export interface ModelAttr { kind: 'grade' | 'geology'; result: ModelResult; meta: ModelMeta }

/** Columns that exist only in block models, not in the drill data, are named model::<name>. */
export const MODEL_ONLY = 'model::';
/** Grade zones drawn as solids: zones::<grade column>, holding material class names instead of numbers. */
export const ZONES = 'zones::';
export const isModelOnly = (ref: string) => ref.startsWith(MODEL_ONLY) || ref.startsWith(ZONES);
export const modelOnlyRef = (name: string) => MODEL_ONLY + name.trim();
/** Plain column name of a field reference. */
export const columnOf = (ref: string): string => (ref.startsWith(ZONES) ? `${columnOf(ref.slice(ZONES.length))} zones` : ref.slice(ref.indexOf('::') + 2));

/** Put one column of the model on screen. */
export function useAttr(m: ModelEntry, field: string | null | undefined): void {
  const a = m.attrs.find((x) => x.meta.field === field) ?? m.attrs[0];
  if (!a) { m.result = null; m.meta = null; return; }
  m.kind = a.kind; m.result = a.result; m.meta = a.meta;
}

/** Models saved before they could hold several columns become models with one. */
export function adopt(m: ModelEntry): ModelEntry {
  m.attrs = Array.isArray(m.attrs) && m.attrs.length ? m.attrs : m.result && m.meta ? [{ kind: m.kind, result: m.result, meta: m.meta }] : [];
  useAttr(m, m.shown ?? m.meta?.field);
  return m;
}

/** Open a model from storage. When the one-column version built it again after this one had saved it, that column is the newer one. */
export function reopen(m: ModelEntry): ModelEntry {
  if (m.attrs?.length && m.result && m.meta && !m.attrs.some((a) => a.result === m.result)) {
    const own: ModelAttr = { kind: m.kind, result: m.result, meta: m.meta }, same = (a: ModelAttr) => a.meta.field === own.meta.field;
    m.attrs = m.attrs.some(same) ? m.attrs.map((a) => (same(a) ? own : a)) : [...m.attrs, own];
  }
  return adopt(m);
}

/**
 * What is written to storage: every column, and which one was on screen. One column measured in the holes is also put
 * where the one-column version looks for it, so going back to that version keeps the model. It is the same object, so
 * browser storage holds its blocks only once.
 */
export function packed(m: ModelEntry): ModelEntry {
  const a = m.attrs.find((x) => x.meta.field === m.meta?.field && !isModelOnly(x.meta.field)) ?? m.attrs.find((x) => !isModelOnly(x.meta.field));
  return { ...m, shown: m.meta?.field, kind: a?.kind ?? m.kind, result: a?.result ?? null, meta: a?.meta ?? null };
}
/** For project files, where a column written twice would take twice the space. */
export const slim = (m: ModelEntry): ModelEntry => (m.attrs?.length ? { ...m, result: null, meta: null } : m);

/** Set by the store: material classes of a grade column. */
let classesFor: (ref: string) => { breaks: number[]; names: string[] } = () => ({ breaks: [], names: [] });
export const onClasses = (f: typeof classesFor) => { classesFor = f; };
const zoned = new WeakMap<Float32Array, { key: string; attr: ModelAttr }>();
/** A column of a model. Zones can also be read from a model that has the grade itself, by putting each block in its material class. */
export function attrOf(m: ModelEntry, field: string): ModelAttr | null {
  const own = m.attrs.find((a) => a.meta.field === field);
  if (own || !field.startsWith(ZONES)) return own ?? null;
  const from = m.attrs.find((a) => a.kind === 'grade' && a.meta.field === field.slice(ZONES.length));
  if (!from) return null;
  const { breaks, names } = classesFor(from.meta.field), key = [...breaks, ...names].join('|'), had = zoned.get(from.result.values);
  if (had?.key === key) return had.attr;
  const values = Float32Array.from(from.result.values, (v) => { if (Number.isNaN(v)) return -1; let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; });
  const attr: ModelAttr = { kind: 'geology', meta: { field, label: columnOf(field), unit: '', sg: 0, method: 'Material class of each block' }, result: { kind: 'geology', grid: from.result.grid, values, meshes: [], variogram: null, elapsedMs: 0, categories: names, proportions: [] } };
  zoned.set(from.result.values, { key, attr });
  return attr;
}

/** Conditions of a model that ask something about a column it has. */
export const activeFilters = (m: ModelEntry) => (m.filters ?? []).filter((f) => asks(f) && m.attrs.some((a) => a.meta.field === f.field));
export const filtersText = (m: ModelEntry): string => activeFilters(m).map((f) => filterText(f, m.attrs.find((a) => a.meta.field === f.field)!.meta.label)).join(' and ');

const masks = new WeakMap<ModelAttr, { key: string; of: ModelAttr[]; mask: Uint8Array | null }>();
/** Blocks that meet the conditions of a model, or null when it has none. */
export function blocksKept(m: ModelEntry): Uint8Array | null {
  const f = activeFilters(m);
  if (!f.length) return null;
  const key = JSON.stringify(f), had = masks.get(m.attrs[0]);
  if (had?.key === key && had.of.length === m.attrs.length && had.of.every((a, i) => a === m.attrs[i])) return had.mask;
  const mask = passing(m.attrs[0].result.values.length, f, (field) => { const a = m.attrs.find((q) => q.meta.field === field); return a ? { kind: a.kind, values: a.result.values, categories: a.result.categories } : null; });
  masks.set(m.attrs[0], { key, of: [...m.attrs], mask });
  return mask;
}
const cut = new WeakMap<Uint8Array, Map<Float32Array, ModelResult>>();
/** The model as it is drawn: blocks that do not meet its conditions are empty. The model itself is not changed. */
export function drawn(m: ModelEntry): ModelEntry {
  const mask = m.result ? blocksKept(m) : null, r = m.result;
  if (!mask || !r || mask.length !== r.values.length) return m;
  let made = cut.get(mask);
  if (!made) cut.set(mask, (made = new Map()));
  let result = made.get(r.values);
  if (!result) {
    const none = m.kind === 'geology' ? -1 : NaN;
    if (made.size > 1) made.clear(); // one column is on screen at a time
    made.set(r.values, (result = { ...r, values: r.values.map((v, i) => (mask[i] ? v : none)), meshes: [] }));
  }
  return { ...m, result };
}

/** The same model seen through one of its columns, or null when it does not have it. The model itself is not changed. */
export function through(m: ModelEntry, field: string): ModelEntry | null {
  const a = attrOf(m, field);
  return a ? { ...m, kind: a.kind, result: a.result, meta: a.meta } : null;
}
