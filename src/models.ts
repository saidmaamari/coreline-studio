// A block model holds several columns of data on the same blocks: copper, gold, rock type, weathering...
// One column is on screen at a time; `kind`, `result` and `meta` of the entry always mirror that one.
import type { ModelEntry, ModelMeta } from './state';
import type { ModelResult } from './model/engine';

export interface ModelAttr { kind: 'grade' | 'geology'; result: ModelResult; meta: ModelMeta }

/** Columns that exist only in block models, not in the drill data, are named model::<name>. */
export const MODEL_ONLY = 'model::';
export const isModelOnly = (ref: string) => ref.startsWith(MODEL_ONLY);
export const modelOnlyRef = (name: string) => MODEL_ONLY + name.trim();
/** Plain column name of a field reference. */
export const columnOf = (ref: string) => ref.slice(ref.indexOf('::') + 2);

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

/** What is written to storage: every column once, and which one was on screen. */
export const packed = (m: ModelEntry): ModelEntry => ({ ...m, shown: m.meta?.field, result: null, meta: null });

export const attrOf = (m: ModelEntry, field: string): ModelAttr | null => m.attrs.find((a) => a.meta.field === field) ?? null;

/** The same model seen through one of its columns, or null when it does not have it. The model itself is not changed. */
export function through(m: ModelEntry, field: string): ModelEntry | null {
  const a = attrOf(m, field);
  return a ? { ...m, kind: a.kind, result: a.result, meta: a.meta } : null;
}

export interface Shared { field: string; name: string; inA: boolean; inB: boolean; /** Same data in both, so the two can be compared. */ ok: boolean }
/** Every column of two models, and whether each can be compared. A name used for numbers in one and codes in the other does not count. */
export function sharedAttrs(a: ModelEntry, b: ModelEntry): Shared[] {
  const refs = [...new Set([...a.attrs, ...b.attrs].map((x) => x.meta.field))];
  return refs.map((field) => {
    const x = attrOf(a, field), y = attrOf(b, field);
    return { field, name: columnOf(field), inA: !!x, inB: !!y, ok: !!x && !!y && x.kind === y.kind };
  });
}
