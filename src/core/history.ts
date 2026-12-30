// What a project held at one moment, and the way back to it. Undo and redo are both "make these parts what they were":
// large data (blocks, grids, rows) is shared and never copied, so a step costs next to nothing.
import type { IntervalRow, Project } from './types';

type Obj = Record<string, unknown>;
const plain = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const heavy = (v: unknown): v is ArrayBufferView => ArrayBuffer.isView(v);

/** A copy that shares everything that is never changed in place: text, blocks, grids. */
export function copy<T>(v: T): T {
  if (Array.isArray(v)) return v.map(copy) as T;
  if (plain(v)) { const o: Obj = {}; for (const k of Object.keys(v)) o[k] = copy(v[k]); return o as T; }
  return v;
}
export function same(a: unknown, b: unknown): boolean {
  if (a === b || (a !== a && b !== b)) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  if (!plain(a) || !plain(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!same(a[k], b[k])) return false; // a missing key and undefined are the same
  return true;
}

/** Rows are kept as the list itself with its length, so rows added at its end later are not taken for the old ones. */
class Rows { constructor(readonly list: unknown[], readonly n: number) {} get back() { return this.list.length === this.n ? this.list : this.list.slice(0, this.n); } is(o: unknown) { return o instanceof Rows && o.list === this.list && o.n === this.n; } }
const rows = (l: unknown[] | undefined) => (l ? new Rows(l, l.length) : undefined);

/** Kept along, but no reason for a step by itself. */
class Aside { constructor(readonly v: unknown) {} }
/** Results of a model: the same object, never a copy. */
class Shared { constructor(readonly v: unknown) {} }

/** Choices about what is shown. They stay as they are when something is undone. */
const LOOKS: Obj = { visible: 1, hidden: 1, hiddenGroups: 1 };
const strip = (o: Obj): Obj => { const out: Obj = {}, look: Obj = {}; for (const k of Object.keys(o)) (LOOKS[k] ? look : out)[k] = copy(o[k]); out.look = new Aside(look); return out; };

export interface Model { id: string; attrs: { result: unknown; meta: unknown }[]; settings?: unknown }
/** Everything a step can bring back, by part. */
export type Snap = Record<string, unknown>;
export const PARTS = ['name', 'crs', 'settings', 'benching', 'collars', 'surveys', 'tables', 'structures', 'photos', 'qc', 'style', 'areas', 'planned', 'blasts', 'mapLayers', 'layers', 'holeSets', 'names', 'sections', 'views', 'grid', 'months', 'pit', 'schedule', 'models', 'section'] as const;
export type Part = (typeof PARTS)[number];
/** Parts that the drill holes are worked out from. */
export const DATA: Part[] = ['collars', 'surveys', 'tables', 'structures', 'settings', 'crs', 'grid', 'name'];

export function snap(p: Project, models: Model[], section: unknown): Snap {
  const o = p as unknown as Obj, s: Snap = {};
  for (const k of ['name', 'crs', 'settings', 'benching', 'style', 'planned', 'blasts', 'layers', 'holeSets', 'names', 'sections', 'views', 'grid', 'months', 'pit', 'schedule', 'photos']) s[k] = copy(o[k]);
  s.collars = rows(p.collars); s.surveys = rows(p.surveys);
  s.tables = p.tables.map((t) => ({ ...copy({ ...t, rows: undefined }), rows: rows(t.rows) }));
  s.structures = p.structures ? { ...p.structures, rows: rows(p.structures.rows) } : undefined;
  s.qc = p.qc ? { ...copy({ ...p.qc, samples: undefined }), samples: rows(p.qc.samples) } : undefined;
  s.areas = p.areas?.map((a) => strip(a as unknown as Obj)); s.mapLayers = p.mapLayers?.map((l) => (l.kind === 'points' ? { ...strip({ ...l, rows: undefined }), rows: rows(l.rows) } : strip(l as unknown as Obj)));
  // The column on screen is a choice of view, and the settings only follow when the blocks themselves change.
  s.models = models.map((m) => { const { visible, kind, result, meta, shown, attrs, settings, ...rest } = m as Model & Obj; return { ...copy(rest), attrs: attrs.map((a) => ({ ...a, result: new Shared(a.result), meta: copy(a.meta) })), settings: new Aside(copy(settings)), look: new Aside({ visible, kind, result: new Shared(result), meta: copy(meta), shown }) }; });
  s.section = copy(section);
  return s;
}

const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a instanceof Rows) return a.is(b);
  if (a instanceof Aside) return b instanceof Aside;
  if (a instanceof Shared) return b instanceof Shared && a.v === b.v;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => equal(v, b[i]));
  if (plain(a)) { if (!plain(b)) return false; for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!equal(a[k], b[k])) return false; return true; }
  return a !== a && b !== b;
};
const empty = (v: unknown) => v === undefined || v === null || (Array.isArray(v) && !v.length);
/** Parts that differ. An empty list and no list are the same. */
export const changed = (a: Snap, b: Snap): Part[] => PARTS.filter((k) => !(empty(a[k]) && empty(b[k])) && !equal(a[k], b[k]));

const thaw = (v: unknown): unknown => (v instanceof Rows ? v.back : v instanceof Shared ? v.v : v instanceof Aside ? thaw(v.v) : Array.isArray(v) ? v.map(thaw) : plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, thaw(x)])) : v);
/** Make `now` what it was. Things with an id stay the same object, and keep what is only about showing them. */
function put(now: unknown, was: unknown): unknown {
  if (Array.isArray(was) && was.length && was.every((q) => plain(q) && typeof q.id === 'string')) {
    const have = new Map((Array.isArray(now) ? now : []).map((q: Obj) => [q.id, q]));
    return was.map((q: Obj) => { const o = have.get(q.id) as Obj | undefined, { look, ...v } = thaw(q) as Obj; if (!o) return { ...v, ...(look as Obj) }; for (const k of Object.keys(o)) if (!(k in v) && !LOOKS[k] && !MODEL_VIEW[k]) delete o[k]; return Object.assign(o, v); });
  }
  if (plain(was) && plain(now)) { for (const k of Object.keys(now)) if (!(k in was)) delete now[k]; for (const [k, v] of Object.entries(was)) now[k] = put(now[k], v); return now; }
  return thaw(was);
}
const MODEL_VIEW: Obj = { kind: 1, result: 1, meta: 1, shown: 1 };

export interface Host { p: Project; models: Model[]; section: unknown }
/** Bring back the parts of `to`. Returns the new models and section, which are not part of the project itself. */
export function restore(host: Host, parts: Part[], to: Snap): Host {
  const o = host.p as unknown as Obj, out = { ...host };
  for (const k of parts) {
    if (k === 'models') out.models = put(host.models, to.models) as Model[];
    else if (k === 'section') out.section = thaw(to.section);
    else if (to[k] === undefined) { if (k === 'crs') o.crs = null; else delete o[k]; } else o[k] = put(o[k], to[k]);
  }
  return out;
}

/** Bytes a step keeps alive that the next state no longer uses. */
export function weight(before: Snap, after: Snap): number {
  const held = new Set<unknown>(), walk = (v: unknown, see: (q: object, n: number) => void) => { if (heavy(v)) see(v, v.byteLength); else if (v instanceof Rows) see(v.list, v.n * 150); else if (v instanceof Shared) walk(v.v, see); else if (Array.isArray(v)) v.forEach((q) => walk(q, see)); else if (plain(v)) Object.values(v).forEach((q) => walk(q, see)); };
  let n = 0;
  walk(after, (q) => held.add(q));
  walk(before, (q, b) => { if (!held.has(q)) { held.add(q); n += b; } });
  return n;
}

export interface Step { label: string; before: Snap; after: Snap; parts: Part[]; at: number; bytes: number; own: boolean }
const MOST = 60, ROOM = 400e6;
/** The steps of one project. `last` is always the state the next change is compared with. */
export class History {
  private steps: Step[] = [];
  private at = 0;
  constructor(public last: Snap) {}
  get canUndo() { return this.at > 0; }
  get canRedo() { return this.at < this.steps.length; }
  get next(): Step | null { return this.steps[this.at - 1] ?? null; }
  /** Take in what changed since the last step. Small changes to the same thing within `merge` ms are one step. `follows`: it came right with the step before, so it is part of it. */
  record(now: Snap, label: string | null, name: (p: Part[]) => string, time: number, follows = false, merge = 1200): Step | null {
    const parts = changed(this.last, now);
    if (!parts.length) { this.last = now; return null; }
    const own = label !== null, top = this.steps[this.at - 1];
    this.steps.length = this.at; // a new change ends what could be redone
    if (!own && top && (follows || (!top.own && time - top.at < merge && parts.join() === top.parts.join() && sizes(this.last, parts) === sizes(now, parts)))) { top.after = now; top.parts = PARTS.filter((k) => parts.includes(k) || top.parts.includes(k)); if (!follows) top.at = time; this.last = now; return top; }
    const s: Step = { label: label ?? name(parts), before: this.last, after: now, parts, at: time, own, bytes: weight(this.last, now) + weight(now, this.last) };
    this.steps.push(s);
    while (this.steps.length > 1 && (this.steps.length > MOST || this.steps.reduce((n, q) => n + q.bytes, 0) > ROOM)) this.steps.shift();
    this.at = this.steps.length;
    this.last = now;
    return s;
  }
  /** The step to go over, already counted as done. */
  back(): Step | null { return this.at ? this.steps[--this.at] : null; }
  forth(): Step | null { return this.at < this.steps.length ? this.steps[this.at++] : null; }
  /** The app itself set up the colours of a column: not something the user did, so not a step. `was` is how they were before. */
  absorb(kind: 'numericRanges' | 'categoryColors', ref: string, was: unknown, now: unknown) {
    const all = (this.last.style as Obj | undefined)?.[kind] as Obj | undefined;
    if (all && same(all[ref], was)) this.last = { ...this.last, style: { ...(this.last.style as Obj), [kind]: { ...all, [ref]: copy(now) } } };
  }
}
/** How many things are in the changed parts: adding two holes quickly is still two steps. */
const sizes = (s: Snap, parts: Part[]) => parts.map((k) => { const v = s[k]; return Array.isArray(v) ? v.length : v instanceof Rows ? v.n : -1; }).join();

/** Give the project its own rows before they are changed in place, so that earlier steps keep theirs. */
export function detach(p: Project) {
  p.collars = p.collars.map((c) => ({ ...c, extra: { ...c.extra } }));
  p.surveys = p.surveys.map((s) => ({ ...s }));
  for (const t of p.tables) t.rows = t.rows.map((r): IntervalRow => ({ ...r, values: { ...r.values } }));
}
