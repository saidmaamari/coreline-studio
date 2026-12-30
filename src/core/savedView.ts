// A view the user saved by name: where they looked from, the level, the columns that give the colours, and what was on.
// Only what was on is kept, so a view looks the same later, whatever was added since.
import type { HolesWithModel, SectionDef } from './types';
import type { BlockFilter } from './blockFilter';

type P3 = [number, number, number];
/** Where each view on screen was looking, in project coordinates. */
export interface Looks { /** Ground on the map: min x, min y, max x, max y. */ map?: [number, number, number, number]; '3d'?: { eye: P3; at: P3 }; section?: { level: boolean; u: number; v: number; w: number; h: number } }
export interface ViewModel { id: string; field: string; opacity: number; blocks: boolean; filters?: BlockFilter[] }
export interface SavedView {
  id: string; name: string;
  view: 'map' | '3d' | 'section'; split?: boolean; /** Not called look: history.ts keeps that word for itself. */ from: Looks;
  stretch: number; /** Only the section in 3D. */ corridor?: boolean;
  level: { lo: number; hi: number } | null; cut?: { above: number; below: number }; section: SectionDef | null;
  // Colours: which columns are shown. The cut-offs and colours themselves belong to the project.
  colour: string | null; strip: string | null; holes: HolesWithModel; hidden: string[];
  // What is on.
  models: ViewModel[]; lead: string | null;
  sets: string[]; layers: { id: string; off?: number[] }[]; areas: string[];
  planned: boolean; names: boolean; ground: boolean; box: boolean; structures: string[]; sectionLines: boolean;
  values: { on: boolean; fields: string[] | null; depths: boolean };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nums = (v: unknown, n: number): v is number[] => Array.isArray(v) && v.length === n && v.every(isNum);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((q): q is string => typeof q === 'string') : []);
const word = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const clamp = (v: unknown, lo: number, hi: number, or: number) => (isNum(v) ? Math.min(hi, Math.max(lo, v)) : or);

/** Read a view from a file: what does not fit is left out. Null when there is no view in it. */
export function readView(raw: unknown, filters: (v: unknown) => BlockFilter[] | undefined): SavedView | null {
  if (!isObj(raw) || !word(raw.id) || !['map', '3d', 'section'].includes(raw.view as string)) return null;
  const k = isObj(raw.from) ? raw.from : {}, look: Looks = {}, c = k['3d'], s = k.section, d = raw.section, l = raw.level, v = isObj(raw.values) ? raw.values : {};
  if (nums(k.map, 4) && k.map[2] > k.map[0] && k.map[3] > k.map[1]) look.map = [...k.map] as [number, number, number, number];
  if (isObj(c) && nums(c.eye, 3) && nums(c.at, 3) && Math.hypot(...c.eye.map((q, i) => q - (c.at as number[])[i])) > 0) look['3d'] = { eye: [...c.eye] as P3, at: [...c.at] as P3 };
  if (isObj(s) && isNum(s.u) && isNum(s.v) && isNum(s.w) && isNum(s.h) && s.w > 0 && s.h > 0) look.section = { level: s.level === true, u: s.u, v: s.v, w: s.w, h: s.h };
  const objs = (q: unknown) => (Array.isArray(q) ? q.filter((o): o is Obj => isObj(o) && !!word(o.id)) : []), yes = (q: unknown, or: boolean) => (typeof q === 'boolean' ? q : or);
  return {
    id: raw.id as string, name: word(raw.name) ?? 'View', view: raw.view as SavedView['view'], ...(raw.split === true ? { split: true } : {}), from: look,
    stretch: clamp(raw.stretch, 0.1, 20, 1), ...(raw.corridor === true ? { corridor: true } : {}),
    level: isObj(l) && isNum(l.lo) && isNum(l.hi) && l.hi > l.lo ? { lo: l.lo, hi: l.hi } : null, ...(isObj(raw.cut) ? { cut: { above: clamp(raw.cut.above, 0, 1e5, 0), below: clamp(raw.cut.below, 0, 1e5, 0) } } : {}),
    section: isObj(d) && isNum(d.cx) && isNum(d.cy) && isNum(d.azimuth) && isNum(d.halfLength) && isNum(d.halfWidth) && d.halfLength > 0 && d.halfWidth > 0 ? { cx: d.cx, cy: d.cy, azimuth: d.azimuth, halfLength: d.halfLength, halfWidth: d.halfWidth, ...(word(d.id) ? { id: d.id as string } : {}) } : null,
    colour: word(raw.colour), strip: word(raw.strip), holes: raw.holes === 'model' || raw.holes === 'other' ? raw.holes : 'off', hidden: texts(raw.hidden),
    models: objs(raw.models).map((m) => { const f = filters(m.filters); return { id: m.id as string, field: word(m.field) ?? '', opacity: clamp(m.opacity, 0.05, 1, 0.75), blocks: m.blocks === true, ...(f?.length ? { filters: f } : {}) }; }), lead: word(raw.lead),
    sets: texts(raw.sets), layers: objs(raw.layers).map((q) => ({ id: q.id as string, ...(Array.isArray(q.off) ? { off: q.off.filter((n) => Number.isInteger(n) && (n as number) >= 0) as number[] } : {}) })), areas: texts(raw.areas),
    planned: yes(raw.planned, true), names: yes(raw.names, true), ground: yes(raw.ground, true), box: yes(raw.box, true), structures: texts(raw.structures), sectionLines: yes(raw.sectionLines, true),
    values: { on: v.on === true, fields: Array.isArray(v.fields) ? texts(v.fields) : null, depths: yes(v.depths, true) },
  };
}
