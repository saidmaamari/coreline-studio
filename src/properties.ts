// What there is to say about whatever is selected: kind, levels, volume, size and the data it carries.
import { gridBox, turnText } from './core/grid';
import { toNumber } from './core/intervals';
import { layerBounds } from './core/layers';
import { bbox, plannedToe, polyArea } from './core/mine';
import { rgbToHex } from './core/color';
import { areaKey, mapKey, modelKey, setKey } from './core/arrange';
import { fieldRef, type CellValue, type LinesLayer, type PointsLayer } from './core/types';
import { groundOf } from './ground';
import { measure, usedGroups, type Box3, type Measured, type Piece } from './io/parts';
import { state, type ModelEntry, type Target } from './state';
import { gradeAt } from './views/blockDraw';

/** Name, value, and its colour when it has one. */
export type Row = [string, string, string?];
export interface Section { /** Shown above everything else. */ first?: boolean; title: string; rows: Row[]; /** Shown when the section has more than fits. */ more?: string }
export interface Sheet {
  title: string;
  /** Kind of thing, and where it is kept. */
  rows: Row[];
  box: Box3 | null;
  sections: Section[];
  note?: string;
}

// ---------- Numbers ----------
const G = (v: number, d: number) => v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
/** Coordinates and levels, without commas so they can be pasted elsewhere. */
export const place = (v: number): string => (Number.isFinite(v) ? v.toFixed(2) : 'unknown');
export const volumeText = (v: number): string => `${G(v, v < 100 ? 2 : v < 10000 ? 1 : 0)} m³`;
export const areaText = (v: number): string => `${G(v, v < 100 ? 2 : v < 10000 ? 1 : 0)} m²${v >= 100000 ? ` (${G(v / 10000, 1)} ha)` : ''}`;
export const lengthText = (v: number): string => `${G(v, v < 10000 ? 2 : 1)} m`;
export const whole = (v: number): string => Math.round(v).toLocaleString('en-US');
const grade = (v: number): string => String(+v.toPrecision(4));
const deg = (v: number): string => `${v.toFixed(1)}°`;
const bearing = (v: number): string => `${v.toFixed(1).padStart(5, '0')}°`;
const count = (n: number, one: string, many = `${one}s`): string => `${whole(n)} ${n === 1 ? one : many}`;
const ground = (x: number, y: number) => state.topoAt(x, y);

/** Highest first, as they are read on a mine plan. */
function levels(box: Box3 | null, onGround = false): Row[] {
  if (!box || !Number.isFinite(box[5])) return [];
  return [['Highest level', `${place(box[5])} m`], ['Lowest level', `${place(box[2])} m`], ['Height', lengthText(box[5] - box[2])], ...(onGround ? [['Missing heights', 'Taken from the ground'] as Row] : [])];
}
/** Tonnes, when the project has one density typed in. */
function tonnes(v: number): Row[] {
  const d = state.project?.settings?.density;
  return d && d > 0 ? [['Tonnes', `${whole(v * d)} t at ${d} t/m³`]] : [];
}
const inLayer = (key: string): Row[] => { const l = state.layerOf(key); return l ? [['Layer', l.name]] : []; };

// ---------- CAD files ----------
export function kindOf(m: Measured, whole_ = false): string {
  const kinds = [m.closedBodies && 'Solid', m.bodies > m.closedBodies && 'Surface', m.closedLines && 'Polygon', m.lines && 'Line'].filter((q): q is string => !!q), n = m.bodies + m.closedLines + m.lines;
  if (kinds.length !== 1) return kinds.length ? `${whole_ ? 'CAD file with ' : ''}${mixText(m)}` : 'Nothing in it';
  return n === 1 ? kinds[0] : `${whole(n)} ${kinds[0].toLowerCase()}s`;
}
const mixText = (m: Measured): string => [m.closedBodies && count(m.closedBodies, 'solid'), m.bodies > m.closedBodies && count(m.bodies - m.closedBodies, 'surface'), m.closedLines && count(m.closedLines, 'polygon'), m.lines && count(m.lines, 'line')].filter(Boolean).join(', ');

/** What was measured of lines and faces. */
export function measuredRows(m: Measured): Row[] {
  const rows: Row[] = [...levels(m.box, m.onGround)];
  if (m.faces) {
    if (m.volume !== null) rows.push([m.closedBodies < m.bodies ? 'Volume of the closed ones' : 'Volume', volumeText(m.volume)], ...tonnes(m.volume));
    else rows.push(['Volume', 'None, it is not closed']);
    if (m.gaps) rows.push(['Open edges', whole(m.gaps)]);
    rows.push(['Surface area', areaText(m.surface)]);
    if (m.closedBodies < m.bodies) rows.push(['Area on the map', areaText(m.cover)]);
    if (m.dip !== null && m.bodies === 1) rows.push(['Mean dip', deg(m.dip)], ...(m.dipDir === null ? [] : [['Mean dip direction', bearing(m.dipDir)] as Row]));
  }
  if (m.closedLines) {
    rows.push([m.faces ? 'Area inside polygons' : 'Area', areaText(m.areaMap)]);
    if (m.areaPlane > m.areaMap * 1.0005 + 0.01) rows.push(['Area along its slope', areaText(m.areaPlane)]);
  }
  if (m.closedLines + m.lines) rows.push([m.lines ? 'Length' : 'Length around', lengthText(m.length)]);
  if (m.way) { if (m.way.azimuth !== null) rows.push(['Direction', bearing(m.way.azimuth)]); if (Number.isFinite(m.way.slope)) rows.push(['Slope', deg(m.way.slope)]); }
  if ([m.closedBodies, m.bodies - m.closedBodies, m.closedLines, m.lines].filter((n) => n > 0).length > 1) rows.push(['Holds', mixText(m)]);
  rows.push(['Corners', whole(m.corners)]);
  if (m.faces) rows.push(['Faces', whole(m.triangles)]);
  return rows;
}

function cadSheet(l: LinesLayer, parts: Piece[]): Sheet {
  const m = measure(l, parts, ground), used = usedGroups(l), whole_ = !parts.length || (parts.length === 1 && parts[0].group === undefined);
  const groups = [...new Set(whole_ ? used : parts.map((p) => p.group!))], one = parts.length === 1 && parts[0].item !== undefined, group = groups.length === 1 ? l.groupNames[groups[0]] : null;
  const sheet: Sheet = {
    title: whole_ ? l.name : one ? `${kindOf(m)}${group && group !== l.name ? ` in ${group}` : ''}` : parts.length === 1 ? group! : `${whole(parts.length)} parts of ${l.name}`,
    rows: [['Type', l.pit ? 'Pit design' : kindOf(m, whole_)], ...(whole_ ? [] : [['File', l.name] as Row]), ...(group && (group !== l.name || !whole_) ? [['CAD layer', group, l.groupColors[groups[0]]] as Row] : []), ...inLayer(mapKey(l.id)), ...measuredRows(m)],
    box: m.box, sections: [],
  };
  if (l.source && whole_ && l.source !== l.name) sheet.rows.splice(1, 0, ['Read from', l.source]);
  if (groups.length > 1) sheet.sections.push({ title: 'CAD layers', rows: groups.slice(0, 40).map((g): Row => { const q = measure(l, [{ id: l.id, group: g }], ground); return [l.groupNames[g], q.volume !== null ? volumeText(q.volume) : kindOf(q), l.groupColors[g]]; }), more: groups.length > 40 ? `and ${groups.length - 40} more` : undefined });
  return sheet;
}

// ---------- Columns of data ----------
/** Mean, lowest and highest of some numbers. */
function spread(v: number[], w?: number[]): { mean: number; min: number; max: number } | null {
  if (!v.length) return null;
  let s = 0, t = 0, min = Infinity, max = -Infinity;
  v.forEach((q, i) => { const k = w ? w[i] : 1; s += q * k; t += k; if (q < min) min = q; if (q > max) max = q; });
  return { mean: t ? s / t : v.reduce((a, b) => a + b, 0) / v.length, min, max };
}
const spreadText = (s: { mean: number; min: number; max: number }, unit = ''): string => `${grade(s.mean)}${unit ? ` ${unit}` : ''} (${grade(s.min)} to ${grade(s.max)})`;
const cell = (v: CellValue | undefined, unit?: string): string => `${v}${unit ? ` ${unit}` : ''}`;
const empty = (v: CellValue | undefined): v is null | undefined | '' => v === null || v === undefined || v === '';
/** The code that covers most, with its share. */
function commonest(by: Map<string, number>): string {
  let all = 0, best = '', most = 0;
  for (const [k, n] of by) { all += n; if (n > most) { most = n; best = k; } }
  return !all ? 'none' : by.size === 1 ? best : `${best} (${Math.round((most / all) * 100)}% of ${by.size} codes)`;
}

function samplesSheet(l: PointsLayer, parts: Piece[]): Sheet {
  const rows = parts.length ? parts.flatMap((p) => l.rows[p.row ?? -1] ?? []) : l.rows, one = rows.length === 1 ? rows[0] : null, z = rows.map((r) => r.z ?? (rows.length <= 2000 ? ground(r.x, r.y) : NaN)), ok = z.filter(Number.isFinite);
  let box: Box3 | null = null;
  rows.forEach((r, i) => { const h = z[i]; box = box ? [Math.min(box[0], r.x), Math.min(box[1], r.y), Number.isFinite(h) ? Math.min(box[2], h) : box[2], Math.max(box[3], r.x), Math.max(box[4], r.y), Number.isFinite(h) ? Math.max(box[5], h) : box[5]] : [r.x, r.y, Number.isFinite(h) ? h : Infinity, r.x, r.y, Number.isFinite(h) ? h : -Infinity]; });
  if (box && !ok.length) { const b = box as Box3; b[2] = b[5] = NaN; }
  const colour = (c: string, v: CellValue): string | undefined => { const rgb = state.colorOf(fieldRef(l.id, c), v); return rgb ? rgbToHex(rgb) : undefined; };
  const data = l.columns.flatMap((c): Row[] => {
    if (one) { const v = one.values[c.name]; return empty(v) ? [] : [[c.name, cell(v, c.unit), c.name === l.field ? colour(c.name, v) : undefined]]; }
    if (c.kind === 'numeric') { const s = spread(rows.flatMap((r) => toNumber(r.values[c.name]) ?? [])); return s ? [[c.name, spreadText(s, c.unit)]] : []; }
    const by = new Map<string, number>();
    for (const r of rows) { const v = r.values[c.name]; if (!empty(v)) by.set(String(v), (by.get(String(v)) ?? 0) + 1); }
    return by.size ? [[c.name, commonest(by)]] : [];
  });
  return {
    title: one ? one.name || 'Sample' : parts.length ? `${whole(rows.length)} samples` : l.name,
    rows: [['Type', one ? 'Surface sample' : 'Surface samples'], ...(parts.length ? [['File', l.name] as Row] : []), ...inLayer(mapKey(l.id)), ...(one ? [['Level', `${place(z[0])} m${one.z === null ? ' (on the ground)' : ''}`] as Row] : [['Samples', whole(rows.length)] as Row, ...levels(box, l.rows.some((r) => r.z === null))])],
    box, sections: data.length ? [{ title: one ? 'Attributes' : 'Attributes: mean, lowest to highest', rows: data }] : [],
  };
}

const facts = new WeakMap<ArrayLike<number>, { filled: number; text: string }>();
function columnFacts(a: ModelEntry['attrs'][number]): { filled: number; text: string } {
  const had = facts.get(a.result.values);
  if (had) return had;
  const v = a.result.values;
  let n = 0, s = 0, min = Infinity, max = -Infinity;
  const by = new Map<string, number>(), hits = new Float64Array(a.result.categories.length);
  for (let i = 0; i < v.length; i++) {
    const q = v[i];
    if (a.kind === 'geology') { if (q >= 0) { n++; hits[q]++; } } else if (!Number.isNaN(q)) { n++; s += q; if (q < min) min = q; if (q > max) max = q; }
  }
  a.result.categories.forEach((c, i) => { if (hits[i]) by.set(c, hits[i]); });
  const out = { filled: n, text: !n ? 'none' : a.kind === 'geology' ? commonest(by) : spreadText({ mean: s / n, min, max }, a.meta.label.includes(a.meta.unit) ? '' : a.meta.unit) };
  facts.set(v, out);
  return out;
}
/** Everything a model holds at one place, the column on screen first. */
export function blockRows(m: ModelEntry, x: number, y: number, z: number): Row[] {
  if (!m.result || !m.meta) return [];
  const rows: Row[] = [];
  for (const a of [...m.attrs].sort((p, r) => Number(r.meta.field === m.meta!.field) - Number(p.meta.field === m.meta!.field))) {
    const v = gradeAt({ ...m, kind: a.kind, result: a.result, meta: a.meta }, x, y, z);
    if (v === null) continue;
    const mat = a.kind === 'grade' && a.meta.field === m.meta.field ? state.materials(a.meta.field) : null;
    let i = 0;
    if (mat) while (i < mat.breaks.length && v >= mat.breaks[i]) i++;
    if (a.kind === 'geology') { const c = a.result.categories[v]; rows.push([a.meta.label, c, state.project!.style.categoryColors[a.meta.field]?.[c]]); }
    else rows.push([a.meta.label, `${+v.toPrecision(4)}${mat ? `, ${mat.names[i]}` : ''}`, mat?.colors[i]]);
  }
  if (m.density) { const d = gradeAt({ ...m, kind: 'grade', result: { ...m.result, values: m.density } }, x, y, z); if (d !== null) rows.push(['Density', String(+d.toPrecision(4))]); }
  return rows;
}
const modelBox = (m: ModelEntry): Box3 | null => { const g = m.result?.grid; if (!g) return null; const b = gridBox(g); return [b[0], b[1], g.oz - g.dz / 2, b[2], b[3], g.oz + (g.nz - 0.5) * g.dz]; };

function modelSheet(m: ModelEntry, parts: Piece[]): Sheet {
  const g = m.result?.grid, box = modelBox(m), at = parts[0]?.at, sheet: Sheet = { title: m.name, rows: [['Type', 'Block model'], ...inLayer(modelKey(m.id))], box, sections: [] };
  if (!g) return sheet;
  const all = g.nx * g.ny * g.nz, filled = Math.max(0, ...m.attrs.map((a) => columnFacts(a).filled)), size = g.dx * g.dy * g.dz;
  sheet.rows.push(...levels(box), ['Volume of the blocks', volumeText(filled * size)], ['Blocks', filled === all ? whole(all) : `${whole(filled)} with data, of ${whole(all)}`], ['Block size', `${grade(g.dx)} × ${grade(g.dy)} × ${grade(g.dz)} m`], ['Across, up', `${g.nx} × ${g.ny} × ${g.nz} blocks`]);
  if (g.rot) sheet.rows.push(['Turned', turnText(g).replace('turned to ', '')]);
  if (at) { const rows = blockRows(m, ...at); if (rows.length) sheet.sections.push({ first: true, title: 'The block you clicked', rows: [['Place', at.map((v) => v.toFixed(1)).join(', ')], ['Volume', volumeText(size)], ...rows] }); }
  sheet.sections.push({ title: 'Attributes: mean, lowest to highest', rows: m.attrs.map((a): Row => [a.meta.label, columnFacts(a).text]) });
  return sheet;
}

// ---------- Holes ----------
const pathBox = (ids: Iterable<string>): Box3 | null => { const b = groundOf([...ids].map((id) => ({ kind: 'hole', id }))); return b && [b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ]; };
/** Grades of holes, weighted by the length of each sample, and the rock that covers most of them. */
function holeData(ids: Set<string> | null): Row[] {
  const out: Row[] = [];
  for (const t of state.project?.tables ?? []) {
    if (t.curve) continue; // readings every few centimetres
    const rows = ids ? (ids.size === 1 ? state.byHole.get(t.id)?.get([...ids][0]) ?? [] : t.rows.filter((r) => ids.has(r.holeId))) : t.rows;
    for (const c of t.columns) {
      if (c.kind === 'numeric') {
        const v: number[] = [], w: number[] = [];
        for (const r of rows) { const q = toNumber(r.values[c.name]); if (q !== null) { v.push(q); w.push(Math.max(0, r.to - r.from)); } }
        const s = spread(v, w);
        if (s) out.push([c.name, spreadText(s, c.unit)]);
      } else {
        const by = new Map<string, number>();
        for (const r of rows) { const q = r.values[c.name]; if (!empty(q)) by.set(String(q), (by.get(String(q)) ?? 0) + Math.max(0, r.to - r.from)); }
        if (by.size) out.push([c.name, commonest(by)]);
      }
    }
  }
  return out;
}
const FEW = 40;
const holeSections = (ids: Set<string> | null): Section[] => { const rows = holeData(ids); return rows.length ? [{ title: 'Average along the holes, lowest to highest', rows: rows.slice(0, FEW), more: rows.length > FEW ? `and ${rows.length - FEW} more` : undefined }] : []; };

function holeSheet(id: string): Sheet | null {
  const c = state.project?.collars.find((q) => q.holeId === id), p = state.paths.get(id);
  if (!c) return null;
  const n = p ? p.md.length - 1 : 0, box = pathBox([id]), set = state.holeSets.find((q) => q.id === state.setOf(id)), first = state.project!.surveys.filter((s) => s.holeId === id).sort((a, b) => a.depth - b.depth), az = first[0]?.azimuth ?? c.azimuth, dip = first[0]?.dip ?? c.dip;
  const rows: Row[] = [['Type', 'Drill hole'], ...(set ? [['Dataset', set.name] as Row] : []), ...inLayer(setKey(state.setOf(id))), ['Depth', lengthText(p?.depth ?? c.depth)], ['Collar level', `${place(c.z)} m`], ...(p ? [['Level at the end', `${place(p.z[n])} m`] as Row] : []), ['Collar X, Y', `${place(c.x)}, ${place(c.y)}`]];
  if (az !== null) rows.push(['Azimuth', bearing(az)]);
  if (dip !== null) rows.push(['Dip', deg(dip)]);
  rows.push(['Surveys', whole(first.length)]);
  const extra = Object.entries(c.extra ?? {}).filter(([, v]) => !empty(v)).map(([k, v]): Row => [k, String(v)]);
  return { title: id, rows, box, sections: [...(extra.length ? [{ title: 'Attributes', rows: extra }] : []), ...holeSections(new Set([id])).map((s) => ({ ...s, title: 'Average along the hole, lowest to highest' }))] };
}
function holesSheet(title: string, ids: string[], more: Row[] = []): Sheet {
  const all = ids.map((id) => state.paths.get(id)?.depth ?? 0), box = pathBox(ids), s = spread(all);
  return { title, rows: [['Type', 'Drill holes'], ...more, ['Holes', whole(ids.length)], ...(s ? [['Metres drilled', lengthText(all.reduce((a, b) => a + b, 0))] as Row, ['Depth', `${lengthText(s.min)} to ${lengthText(s.max)}`] as Row] : []), ...levels(box)], box, sections: holeSections(new Set(ids)) };
}
function plannedSheet(id: string): Sheet | null {
  const q = state.planned.find((p) => p.id === id);
  if (!q) return null;
  const t = plannedToe(q), blast = state.project?.blasts?.find((b) => b.id === q.blast);
  return { title: q.name, box: [Math.min(q.x, t[0]), Math.min(q.y, t[1]), Math.min(q.z, t[2]), Math.max(q.x, t[0]), Math.max(q.y, t[1]), Math.max(q.z, t[2])], sections: [], rows: [['Type', blast ? 'Blast hole' : 'Planned hole'], ...(blast ? [['Blast pattern', blast.name] as Row] : []), ['Kind of drilling', q.type || 'not given', q.color], ['Depth', lengthText(q.depth)], ['Collar level', `${place(q.z)} m`], ['Level at the end', `${place(t[2])} m`], ['Collar X, Y', `${place(q.x)}, ${place(q.y)}`], ['Azimuth', bearing(q.azimuth)], ['Dip', deg(q.dip)]] };
}

// ---------- Everything else ----------
function areaSheet(id: string): Sheet | null {
  const a = state.areas.find((q) => q.id === id);
  if (!a) return null;
  const b = bbox(a.outline), flat = polyArea(a.outline), o = a.outline, round = o.reduce((s, q, i) => s + Math.hypot(q[0] - o[(i + 1) % o.length][0], q[1] - o[(i + 1) % o.length][1]), 0), deep = a.lo !== undefined && a.hi !== undefined, box: Box3 = [b[0], b[1], a.lo ?? NaN, b[2], b[3], a.hi ?? NaN];
  return { title: a.name, box, sections: [], rows: [['Type', a.dig ? 'Dig block' : 'Area'], ...(a.dig ? [['Sent to', a.dig === 'ore' ? 'Ore' : 'Waste'] as Row] : []), ...inLayer(areaKey(id)), ...(deep ? [...levels(box), ['Volume', volumeText(flat * (a.hi! - a.lo!))] as Row, ...tonnes(flat * (a.hi! - a.lo!))] : [['Levels', 'Follows the level you pick'] as Row]), ['Area', areaText(flat)], ['Length around', lengthText(round)], ['Corners', whole(o.length)]] };
}

function layerSheet(id: string, parts: Piece[]): Sheet | null {
  const l = state.mapLayers.find((q) => q.id === id);
  if (!l) return null;
  if (l.kind === 'lines') return cadSheet(l, parts);
  if (l.kind === 'points') return samplesSheet(l, parts);
  const b = layerBounds(l), more: Row[] = [...(l.source && l.source !== l.name ? [['Read from', l.source] as Row] : []), ...inLayer(mapKey(id))];
  if (l.kind === 'image') return { title: l.name, box: [b[0], b[1], NaN, b[2], b[3], NaN], sections: [], rows: [['Type', 'Aerial photo or map'], ...more, ['Picture', `${whole(l.width)} × ${whole(l.height)} pixels`], ['One pixel', `${grade((b[2] - b[0]) / l.width)} m`], ['Area', areaText((b[2] - b[0]) * (b[3] - b[1]))]] };
  let n = 0, s = 0;
  for (const v of l.z) if (Number.isFinite(v)) { n++; s += v; }
  const box: Box3 = [b[0], b[1], l.zmin, b[2], b[3], l.zmax];
  return { title: l.name, box, sections: [], rows: [['Type', 'Elevation surface'], ...more, ...levels(box), ['Mean level', n ? `${place(s / n)} m` : 'none'], ['Area with heights', areaText(n * l.dx * l.dy)], ['Points', n === l.z.length ? whole(n) : `${whole(n)} with a height, of ${whole(l.z.length)}`], ['Spacing', `${grade(l.dx)} × ${grade(l.dy)} m`]] };
}

function sheetOfOne(t: Target, parts: Piece[]): Sheet | null {
  switch (t.kind) {
    case 'layer': return layerSheet(t.id, parts);
    case 'model': { const m = state.models.find((q) => q.id === t.id); return m ? modelSheet(m, parts) : null; }
    case 'hole': return holeSheet(t.id);
    case 'set': { const q = state.holeSets.find((x) => x.id === t.id); return q ? holesSheet(q.name, (state.project?.collars ?? []).filter((c) => state.setOf(c.holeId) === t.id).map((c) => c.holeId), inLayer(setKey(t.id))) : null; }
    case 'planned': return plannedSheet(t.id);
    case 'allPlanned': return plannedAll(state.planned.map((p) => p.id), 'Planned holes');
    case 'area': return areaSheet(t.id);
    case 'section': { const s = state.section; if (!s) return null; const e = groundOf([t]); return { title: state.project?.sections?.find((q) => q.id === s.id)?.name ?? 'Section line', rows: [['Type', 'Section line'], ['Direction', bearing(s.azimuth)], ['Length', lengthText(s.halfLength * 2)], ['Width shown', lengthText(s.halfWidth * 2)], ['Middle X, Y', `${place(s.cx)}, ${place(s.cy)}`]], box: e && [e.minX, e.minY, NaN, e.maxX, e.maxY, NaN], sections: [] }; }
    case 'structures': {
      const d = state.project?.structures;
      if (!d) return null;
      const by = new Map<string, number>();
      for (const r of d.rows) by.set(r.type, (by.get(r.type) ?? 0) + 1);
      return { title: 'Structures', rows: [['Type', 'Structures measured in the holes'], ...inLayer('structures'), ['Measurements', whole(d.rows.length)], ['Holes', whole(new Set(d.rows.map((r) => r.holeId)).size)]], box: null, sections: [{ title: 'By type', rows: [...by].sort((a, b) => b[1] - a[1]).slice(0, FEW).map(([k, n]): Row => [k || 'No type', whole(n)]) }] };
    }
  }
}
function plannedAll(ids: string[], title: string): Sheet {
  const want = new Set(ids), all = state.planned.filter((p) => want.has(p.id)), e = groundOf(all.map((p) => ({ kind: 'planned', id: p.id }))), box: Box3 | null = e && [e.minX, e.minY, e.minZ, e.maxX, e.maxY, e.maxZ], s = spread(all.map((p) => p.depth));
  return { title, rows: [['Type', 'Planned holes'], ['Holes', whole(all.length)], ...(s ? [['Metres to drill', lengthText(all.reduce((a, p) => a + p.depth, 0))] as Row, ['Depth', `${lengthText(s.min)} to ${lengthText(s.max)}`] as Row] : []), ...levels(box)], box, sections: [] };
}

const WORDS: Record<Target['kind'], [string, string]> = { hole: ['drill hole', 'drill holes'], set: ['set of holes', 'sets of holes'], planned: ['planned hole', 'planned holes'], area: ['area', 'areas'], layer: ['file', 'files'], model: ['block model', 'block models'], section: ['section line', 'section lines'], structures: ['structures', 'structures'], allPlanned: ['set of planned holes', 'sets of planned holes'] };

/** Properties of what is selected, or null when nothing is. */
export function sheetOf(list: Target[] = state.targets): Sheet | null {
  if (!state.project || !list.length) return null;
  if (list.length === 1) { const t = list[0]; return sheetOfOne(t, 'id' in t ? state.partsOf(t.id) : []); }
  const only = (k: Target['kind']) => list.every((t) => t.kind === k), ids = list.flatMap((t) => ('id' in t ? [t.id] : []));
  if (only('hole')) return holesSheet(`${whole(list.length)} drill holes`, ids);
  if (only('planned')) return plannedAll(ids, `${whole(list.length)} planned holes`);
  // Different things together: what can be added up, and the ground they cover.
  const kinds = [...new Set(list.map((t) => t.kind))], e = groundOf(list, true), box: Box3 | null = e && [e.minX, e.minY, e.minZ, e.maxX, e.maxY, e.maxZ], each: Row[] = [];
  let vol = 0, solid = 0, flat = 0, areas = 0;
  for (const t of list) {
    if (t.kind === 'layer') { const l = state.mapLayers.find((q) => q.id === t.id); if (l?.kind === 'lines') { const m = measure(l, state.partsOf(l.id), ground); if (m.volume !== null) { vol += m.volume; solid++; } if (m.closedLines) { flat += m.areaMap; areas++; } each.push([l.name, m.volume !== null ? volumeText(m.volume) : m.closedLines ? areaText(m.areaMap) : kindOf(m)]); } else if (l) each.push([l.name, l.kind === 'dem' ? 'Elevation surface' : l.kind === 'image' ? 'Picture' : 'Surface samples']); }
    if (t.kind === 'area') { const a = state.areas.find((q) => q.id === t.id); if (a) { const s = polyArea(a.outline), v = a.lo !== undefined && a.hi !== undefined ? s * (a.hi - a.lo) : null; flat += s; areas++; if (v !== null) { vol += v; solid++; } each.push([a.name, v !== null ? volumeText(v) : areaText(s)]); } }
  }
  return {
    title: `${whole(list.length)} things selected`, box,
    rows: [...kinds.map((k): Row => { const n = list.filter((t) => t.kind === k).length, w = WORDS[k][1]; return [w[0].toUpperCase() + w.slice(1), whole(n)]; }), ...levels(box), ...(solid ? [['Volume together', volumeText(vol)] as Row, ...tonnes(vol)] : []), ...(areas ? [['Area together', areaText(flat)] as Row] : [])],
    sections: each.length ? [{ title: 'One by one', rows: each.slice(0, FEW), more: each.length > FEW ? `and ${each.length - FEW} more` : undefined }] : [],
  };
}

/** The X, Y and Z table: lowest, highest and size. Empty where there is no height. */
export function boxTable(b: Box3): { axis: string; min: string; max: string; size: string }[] {
  return ['X', 'Y', 'Z'].flatMap((axis, i) => (Number.isFinite(b[i]) && Number.isFinite(b[i + 3]) ? [{ axis, min: place(b[i]), max: place(b[i + 3]), size: place(b[i + 3] - b[i]) }] : []));
}
/** The whole sheet as text with tabs, for a spreadsheet or a report. */
export function sheetText(s: Sheet): string {
  const t = s.box ? boxTable(s.box) : [];
  return [s.title, ...s.rows.map((r) => `${r[0]}\t${r[1]}`), ...(t.length ? ['', '\tMinimum\tMaximum\tSize', ...t.map((r) => `${r.axis}\t${r.min}\t${r.max}\t${r.size}`)] : []), ...s.sections.flatMap((q) => ['', q.title, ...q.rows.map((r) => `${r[0]}\t${r[1]}`)])].join('\n');
}
