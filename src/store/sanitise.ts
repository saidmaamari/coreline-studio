// A project file can come from anyone, so nothing in it is trusted: what does not fit is repaired or left out.
// Everything the app draws as HTML or CSS from a project relies on the colours and pictures being checked here.
import { RAMP_NAMES } from '../core/color';
import type { BlockFilter } from '../core/blockFilter';
import { readView } from '../core/savedView';
import { toNumber } from '../core/intervals';
import type { CellValue, Project } from '../core/types';

type Obj = Record<string, unknown>;
const GREY = '#999999';
/** Blocks in one model; the importers stay well under this. */
const MAX_CELLS = 5e7;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v);
const objs = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, or: number): number => (typeof v === 'string' || typeof v === 'number' ? toNumber(v) ?? or : or);
const numOrNull = (v: unknown): number | null => (typeof v === 'string' || typeof v === 'number' ? toNumber(v) : null);
const text = (v: unknown, or = ''): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : or);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.map((s) => text(s)) : []);

/** #rgb, #rrggbb or #rrggbbaa; anything else becomes grey. */
export const safeColor = (v: unknown): string => (typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v) ? v : GREY);
/** Pictures must be inside the file: a web address would tell its owner that the project was opened. */
export const isInlinePicture = (v: unknown): v is string => typeof v === 'string' && /^data:image\/(png|jpeg|gif|webp|bmp);base64,[a-z0-9+/=\s]*$/i.test(v);

function cells(v: unknown): Record<string, CellValue> {
  if (!isObj(v)) return {};
  return Object.fromEntries(Object.entries(v).map(([k, c]) => [k, typeof c === 'string' || isNum(c) ? c : null]));
}

const colorMap = (v: unknown): Record<string, string> => (isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, c]) => [k, safeColor(c)])) : {});

function numericRange(s: unknown): boolean {
  if (!isObj(s) || !isNum(s.min) || !isNum(s.max) || !(RAMP_NAMES as unknown[]).includes(s.ramp)) return false; // the app picks a new one
  if (s.breaks !== undefined && !(Array.isArray(s.breaks) && s.breaks.every(isNum))) { delete s.breaks; delete s.colors; delete s.names; delete s.mode; }
  if (s.colors !== undefined) s.colors = Array.isArray(s.colors) ? s.colors.map(safeColor) : [];
  if (s.names !== undefined) s.names = texts(s.names);
  return true;
}

function columns(v: unknown): Obj[] {
  const out = objs(v).filter((c) => text(c.name));
  for (const c of out) {
    c.name = text(c.name);
    if (c.kind !== 'numeric') c.kind = 'categorical';
    if (c.unit !== undefined) c.unit = text(c.unit);
    if (c.formula !== undefined) c.formula = text(c.formula);
  }
  return out;
}

function mapLayer(l: Obj): boolean {
  l.name = text(l.name, 'Layer');
  l.source = text(l.source);
  l.opacity = Math.min(1, Math.max(0, num(l.opacity, 1)));
  if (l.note !== undefined) l.note = text(l.note);
  if (l.kind === 'image') return isInlinePicture(l.dataUrl) && [l.minX, l.minY, l.maxX, l.maxY].every(isNum);
  if (l.kind === 'dem') {
    if (l.color !== undefined) l.color = safeColor(l.color);
    if (!(RAMP_NAMES as unknown[]).includes(l.ramp)) delete l.ramp;
    if (l.plain !== true) delete l.plain;
    return l.z instanceof Float32Array && [l.ox, l.oy, l.dx, l.dy, l.zmin, l.zmax].every(isNum) && isNum(l.nx) && isNum(l.ny) && l.nx * l.ny === l.z.length;
  }
  if (l.kind === 'points') {
    l.columns = columns(l.columns);
    l.rows = objs(l.rows).filter((r) => isNum(r.x) && isNum(r.y)).map((r) => ({ name: text(r.name), x: r.x, y: r.y, z: numOrNull(r.z), values: cells(r.values) }));
    if (!(l.columns as Obj[]).some((c) => c.name === l.field)) delete l.field;
    if (l.size !== undefined) l.size = Math.min(5, Math.max(0.2, num(l.size, 1)));
    if (l.names !== true) delete l.names;
    return !!text(l.id);
  }
  if (l.kind !== 'lines' || !(l.xyz instanceof Float64Array && l.starts instanceof Uint32Array && l.kinds instanceof Uint8Array && l.group instanceof Uint16Array)) return false;
  l.groupNames = texts(l.groupNames);
  l.groupColors = Array.isArray(l.groupColors) ? l.groupColors.map(safeColor) : [];
  if (l.heights !== true) delete l.heights;
  if (l.pit !== undefined && !pitPlan(l.pit)) delete l.pit; // its lines stay
  return Array.isArray(l.bbox) && l.bbox.length === 6;
}

const outline = (o: unknown): boolean => Array.isArray(o) && o.length > 2 && o.every((q) => Array.isArray(q) && isNum(q[0]) && isNum(q[1]));
const above0 = (o: Obj, keys: string[]) => keys.every((k) => isNum(o[k]) && (o[k] as number) > 0);
/** The numbers a pit design was made from: all of them right, or the design becomes plain lines. */
function pitPlan(q: unknown): boolean {
  if (!isObj(q) || !outline(q.outline) || !isNum(q.floor) || !above0(q, ['bench', 'face']) || !isNum(q.berm) || q.berm < 0) return false;
  if (q.top !== null && !isNum(q.top)) q.top = null;
  if (typeof q.ground !== 'string') q.ground = null;
  const r = q.ramp;
  if (r === null) return true;
  return isObj(r) && above0(r, ['width', 'gradient']) && (r.way === 'cw' || r.way === 'ccw') && Array.isArray(r.start) && isNum(r.start[0]) && isNum(r.start[1]);
}

function modelResult(r: unknown): boolean {
  if (!isObj(r) || !isObj(r.grid) || !(r.values instanceof Float32Array)) return false;
  const g = r.grid;
  if (![g.ox, g.oy, g.oz].every(isNum) || ![g.dx, g.dy, g.dz].every((v) => isNum(v) && v > 0)) return false;
  if (![g.nx, g.ny, g.nz].every((v) => Number.isInteger(v) && (v as number) > 0)) return false;
  if (g.rot !== undefined && !isNum(g.rot)) delete g.rot;
  const n = (g.nx as number) * (g.ny as number) * (g.nz as number);
  if (n > MAX_CELLS || n !== r.values.length) return false;
  r.categories = texts(r.categories);
  r.meshes = objs(r.meshes).filter((m) => m.positions instanceof Float32Array && m.indices instanceof Uint32Array);
  for (const m of r.meshes as Obj[]) { m.label = text(m.label); if (m.thin !== true) delete m.thin; }
  if (!Array.isArray(r.proportions)) r.proportions = [];
  if (r.notes !== undefined) r.notes = texts(r.notes).slice(0, 10);
  return true;
}

function modelColumn(a: Obj): boolean {
  if (!isObj(a.meta) || !modelResult(a.result)) return false;
  for (const k of ['field', 'label', 'unit', 'method']) a.meta[k] = text(a.meta[k]);
  return true;
}

const blockFilters = (v: unknown): BlockFilter[] => objs(v).filter((f) => text(f.field)).map((f) => ({ field: text(f.field), ...(isNum(f.min) ? { min: f.min } : {}), ...(isNum(f.max) ? { max: f.max } : {}), ...(Array.isArray(f.codes) ? { codes: texts(f.codes) } : {}) }));

function model(m: Obj): boolean {
  m.name = text(m.name, 'Model');
  m.summary = text(m.summary);
  if (m.note !== undefined) m.note = text(m.note);
  if (m.filters !== undefined) m.filters = blockFilters(m.filters);
  if (Array.isArray(m.attrs) && m.attrs.length) {
    if ((m.result || m.meta) && !modelColumn(m)) { m.result = null; m.meta = null; }
    m.attrs = objs(m.attrs).filter(modelColumn);
    return (m.attrs as Obj[]).length > 0;
  }
  return modelColumn(m); // saved before models held several columns
}

/** Repair a project read from a file. Throws only when there is no project in it. */
export function sanitiseProject(raw: unknown): Project {
  if (!isObj(raw) || !Array.isArray(raw.collars) || !Array.isArray(raw.tables)) throw new Error('Project file is incomplete');
  const p = raw;
  p.name = text(p.name).trim() || 'Untitled project';
  p.crs = typeof p.crs === 'string' ? p.crs : null;
  if (p.grid !== undefined) {
    const g = p.grid as Obj;
    if (!isObj(g) || !text(g.base) || !Array.isArray(g.points)) delete p.grid;
    else p.grid = { base: text(g.base), points: objs(g.points).filter((q) => [q.x, q.y, q.e, q.n].every(isNum)).map((q) => ({ name: text(q.name), x: q.x, y: q.y, e: q.e, n: q.n })) };
  }
  p.created = num(p.created, Date.now());
  p.updated = num(p.updated, Date.now());

  p.collars = objs(p.collars).filter((c) => text(c.holeId) && numOrNull(c.x) !== null && numOrNull(c.y) !== null);
  for (const c of p.collars as Obj[]) {
    c.holeId = text(c.holeId);
    c.x = num(c.x, 0); c.y = num(c.y, 0); c.z = num(c.z, 0); c.depth = num(c.depth, 0);
    c.azimuth = numOrNull(c.azimuth); c.dip = numOrNull(c.dip);
    c.extra = cells(c.extra);
    if (c.set !== undefined) c.set = text(c.set) || undefined;
    if (c.team !== undefined && c.team !== 'gc' && c.team !== 'exp') delete c.team;
  }
  p.surveys = objs(p.surveys).filter((s) => numOrNull(s.depth) !== null && numOrNull(s.dip) !== null);
  for (const s of p.surveys as Obj[]) { s.holeId = text(s.holeId); s.depth = num(s.depth, 0); s.azimuth = num(s.azimuth, 0); s.dip = num(s.dip, 0); }
  p.tables = objs(p.tables).filter((t) => text(t.id));
  for (const t of p.tables as Obj[]) {
    t.id = text(t.id); t.name = text(t.name, 'Table');
    t.columns = columns(t.columns);
    t.rows = objs(t.rows).filter((r) => numOrNull(r.from) !== null && numOrNull(r.to) !== null);
    for (const r of t.rows as Obj[]) { r.holeId = text(r.holeId); r.from = num(r.from, 0); r.to = num(r.to, 0); r.values = cells(r.values); }
  }

  const st = isObj(p.style) ? p.style : (p.style = {} as Obj) as Obj;
  st.categoryColors = isObj(st.categoryColors) ? Object.fromEntries(Object.entries(st.categoryColors).map(([k, v]) => [k, colorMap(v)])) : {};
  st.numericRanges = isObj(st.numericRanges) ? Object.fromEntries(Object.entries(st.numericRanges).filter(([, v]) => numericRange(v))) : {};
  if (st.structureColors !== undefined) st.structureColors = colorMap(st.structureColors);
  if (st.ground !== undefined) st.ground = safeColor(st.ground);

  if (p.mapLayers !== undefined) p.mapLayers = objs(p.mapLayers).filter(mapLayer);
  if (p.models !== undefined) p.models = objs(p.models).filter(model);
  delete p.bigModels; // points into the storage of one browser
  if (p.holeSets !== undefined) {
    p.holeSets = objs(p.holeSets).filter((q) => text(q.id));
    for (const q of p.holeSets as Obj[]) { q.id = text(q.id); q.name = text(q.name, 'Holes'); }
  }
  if (p.layers !== undefined) { // left out when missing: older projects get theirs when they open
    if (!Array.isArray(p.layers)) delete p.layers;
    else {
      p.layers = objs(p.layers).filter((l) => text(l.id));
      for (const l of p.layers as Obj[]) { l.id = text(l.id); l.name = text(l.name, 'Layer'); l.items = texts(l.items); }
    }
  }
  if (p.names !== undefined) {
    if (!isObj(p.names)) delete p.names;
    else for (const k of ['planned', 'structures']) if (p.names[k] !== undefined) p.names[k] = text(p.names[k]) || undefined;
  }
  if (p.planned !== undefined) {
    p.planned = objs(p.planned).filter((h) => isNum(h.x) && isNum(h.y));
    for (const h of p.planned as Obj[]) {
      h.name = text(h.name); h.type = text(h.type); h.color = safeColor(h.color);
      h.z = num(h.z, 0); h.depth = num(h.depth, 0); h.azimuth = num(h.azimuth, 0); h.dip = num(h.dip, -90);
    }
  }
  if (p.blasts !== undefined) {
    p.blasts = objs(p.blasts).filter((b) => text(b.id) && outline(b.outline) && isNum(b.lo) && isNum(b.hi) && b.hi > b.lo && above0(b, ['diameter', 'burden', 'spacing', 'explosive']) && isNum(b.sub) && isNum(b.stemming) && isNum(b.rows));
    for (const b of p.blasts as Obj[]) { b.name = text(b.name, 'Blast'); b.color = safeColor(b.color); b.stagger = b.stagger === true; b.collar = b.collar === 'ground' ? 'ground' : 'top'; }
  }
  if (p.areas !== undefined) {
    p.areas = objs(p.areas).filter((a) => Array.isArray(a.outline) && a.outline.length > 2 && a.outline.every((q) => Array.isArray(q) && isNum(q[0]) && isNum(q[1])));
    for (const a of p.areas as Obj[]) { a.name = text(a.name); if (!isNum(a.lo)) delete a.lo; if (!isNum(a.hi)) delete a.hi; if (a.dig !== 'ore' && a.dig !== 'waste') delete a.dig; }
  }
  if (p.months !== undefined) {
    const m = isObj(p.months) ? p.months : {}, amount = (a: unknown) => { const q = isObj(a) ? a : {}; return { t: isNum(q.t) ? q.t : null, g: isNum(q.g) ? q.g : null }; };
    p.months = { unit: text(m.unit, '%'), list: objs(m.list).filter((q) => text(q.id)).map((q) => ({ id: text(q.id), month: text(q.month), reserve: amount(q.reserve), control: amount(q.control), mill: amount(q.mill), ...(Array.isArray(q.blocks) ? { blocks: q.blocks.filter((b) => typeof b === 'string') } : {}), ...(text(q.note) ? { note: text(q.note) } : {}) })) };
  }
  if (p.sections !== undefined) {
    p.sections = objs(p.sections).filter((s) => text(s.id) && [s.cx, s.cy, s.azimuth, s.halfLength, s.halfWidth].every(isNum) && (s.halfLength as number) > 0 && (s.halfWidth as number) > 0);
    for (const s of p.sections as Obj[]) { s.id = text(s.id); s.name = text(s.name, 'Section'); if (s.series !== undefined) s.series = text(s.series) || undefined; }
  }
  if (p.views !== undefined) p.views = objs(p.views).flatMap((v) => readView(v, (f) => (f === undefined ? undefined : blockFilters(f))) ?? []);
  if (p.layouts !== undefined) {
    p.layouts = objs(p.layouts);
    for (const l of p.layouts as Obj[]) {
      l.name = text(l.name, 'Layout');
      l.items = objs(l.items).filter((i) => [i.x, i.y, i.w, i.h].every(isNum) && (i.type !== 'picture' || !i.src || isInlinePicture(i.src)));
      for (const i of l.items as Obj[]) if (i.type === 'text') i.text = text(i.text); else if (i.type === 'section') { i.section = text(i.section); i.model = text(i.model); i.show = isObj(i.show) ? i.show : {}; i.cx = num(i.cx, 0); i.cy = num(i.cy, 0); i.scale = Math.max(1, num(i.scale, 1000)); } else if (i.type === 'legend') { i.title = text(i.title); i.names = isObj(i.names) ? Object.fromEntries(Object.entries(i.names).map(([k, v]) => [k, text(v)])) : {}; }
    }
  }
  if (p.pit !== undefined) {
    const q = p.pit as Obj, per = (v: unknown, or: number) => Math.min(100, Math.max(0, num(v, or)));
    if (!isObj(q) || !Array.isArray(q.walls) || q.walls.length !== 4 || !q.walls.every(isNum)) delete p.pit;
    else p.pit = { ...Object.fromEntries(['model', 'ground', 'join', 'layer'].filter((k) => text(q[k])).map((k) => [k, text(q[k])])), products: objs(q.products).filter((r) => text(r.field)).slice(0, 8).map((r) => ({ field: text(r.field), ...(text(r.unit) ? { unit: text(r.unit) } : {}), price: Math.max(0, num(r.price, 0)), per: text(r.per, 't'), selling: Math.max(0, num(r.selling, 0)), recovery: per(r.recovery, 90) })),
      ...Object.fromEntries(['mining', 'deeper', 'plant'].map((k) => [k, Math.max(0, num(q[k], 0))])), loss: per(q.loss, 0), dilution: per(q.dilution, 0), walls: (q.walls as number[]).map((v) => Math.min(89, Math.max(5, v))), ...(q.sides === true ? { sides: true } : {}), ...(q.example === true ? { example: true } : {}), ...(isNum(q.share) ? { share: q.share } : {}) };
  }
  if (p.schedule !== undefined) {
    const q = p.schedule as Obj, some = (o: Obj, keys: string[]) => Object.fromEntries(keys.filter((k) => isNum(o[k]) && (o[k] as number) >= 0).map((k) => [k, o[k]]));
    if (!isObj(q) || !['month', 'quarter', 'year'].includes(q.unit as string) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(text(q.start))) delete p.schedule;
    else p.schedule = { unit: q.unit, start: q.start, stages: Math.min(4, Math.max(1, Math.round(num(q.stages, 1)))), from: num(q.from, 0), rate: Math.min(100, Math.max(0, num(q.rate, 0))), ...some(q, ['ore', 'total', 'cutoff']), ...Object.fromEntries(['pit', 'layer'].filter((k) => text(q[k])).map((k) => [k, text(q[k])])), ...(isObj(q.own) ? { own: Object.fromEntries(Object.entries(q.own).filter(([k, v]) => /^\d{1,3}$/.test(k) && isObj(v)).map(([k, v]) => [k, some(v as Obj, ['ore', 'total'])])) } : {}) };
  }
  const b = p.benching;
  if (b !== undefined && !(isObj(b) && isNum(b.height) && b.height >= 0.1 && isNum(b.base) && Number.isInteger(b.flitches) && (b.flitches as number) >= 1 && (b.flitches as number) <= 100)) delete p.benching;
  if (p.settings !== undefined) p.settings = isObj(p.settings) ? Object.fromEntries(Object.entries(p.settings).filter(([, v]) => typeof v === 'string' || isNum(v))) : {};
  if (p.photos !== undefined) {
    p.photos = objs(p.photos).filter((q) => q.data instanceof Uint8Array && isNum(q.from) && isNum(q.to) && (q.to as number) > (q.from as number));
    for (const q of p.photos as Obj[]) { q.id = text(q.id); q.holeId = text(q.holeId); q.name = text(q.name); q.w = num(q.w, 4); q.h = num(q.h, 1); }
  }
  if (p.structures !== undefined) {
    if (!isObj(p.structures)) delete p.structures;
    else {
      const s = p.structures;
      s.source = text(s.source);
      s.rows = objs(s.rows).filter((r) => numOrNull(r.depth) !== null);
      for (const r of s.rows as Obj[]) { r.holeId = text(r.holeId); r.type = text(r.type); r.depth = num(r.depth, 0); for (const k of ['alpha', 'beta', 'dip', 'dipDir']) r[k] = numOrNull(r[k]); }
    }
  }
  if (p.qc !== undefined && !(isObj(p.qc) && Array.isArray(p.qc.elements) && Array.isArray(p.qc.samples) && isObj(p.qc.originals) && Array.isArray(p.qc.certs) && isObj(p.qc.blankLimit))) delete p.qc;
  if (p.ui !== undefined && !isObj(p.ui)) delete p.ui;
  if (isObj(p.ui) && p.ui.compare !== undefined && !isObj(p.ui.compare)) delete p.ui.compare;
  if (isObj(p.ui) && p.ui.averages !== undefined) {
    const a = isObj(p.ui.averages) ? p.ui.averages : {}, yes = (k: string) => (typeof a[k] === 'boolean' ? { [k]: a[k] } : {});
    p.ui.averages = { ...(typeof a.from === 'string' ? { from: a.from } : {}), ...yes('bench'), ...yes('volume'), ...yes('open'), ...(isObj(a.columns) ? { columns: Object.fromEntries(Object.entries(a.columns).filter(([, v]) => typeof v === 'boolean')) } : {}) };
  }
  return p as unknown as Project;
}
