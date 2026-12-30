// Best pit limit: prices, costs and wall angles in, the most valuable pit out, as a surface and as a column of the block model.
import { heights, type Surface } from '../core/betweenSurfaces';
import { boxOf } from '../core/makeSolid';
import { boxesOverlap, demSample, layerBounds, projectDem } from '../core/layers';
import { gridBox } from '../core/grid';
import { mapKey, modelKey } from '../core/arrange';
import { columnsAt, cutoffOf, floorOf, GRADE_UNITS, levelLines, ontoModel, pitFaces, PRICE_UNITS, spread, topOfBlocks, workGrid, type Money, type PitRequest, type PitResult, type Walls, type WorkGrid } from '../core/pitLimit';
import { rampColor, rgbToHex } from '../core/color';
import type { Pt } from '../core/mine';
import type { DemLayer, LinesLayer, PitPlan } from '../core/types';
import { plainName, unitIn } from '../io/blockModel';
import { solidsDxf } from '../io/solids';
import { toCsv } from '../io/parse';
import { int, r2 } from '../measure';
import { bestPitsAsync, type Job } from '../model/client';
import type { GridDef } from '../model/engine';
import { modelOnlyRef, useAttr, type ModelAttr } from '../models';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { download, field, fluid, h, numInput, select, toast } from './dom';
import { menu } from './menu';
import { hasDensity } from './queryPanel';
import { surfaces } from './surveysPanel';
import { keepUndo } from './undo';
import { short, svg, ticks } from './variogram';

export interface PitHost { again(): void; /** To the start of the panel, where the answer is. */ top(): void; open(t: 'pit' | 'schedule'): void; /** Bring the 3D view up, on this layer. */ show(id: string): void }

/** Round numbers to start from, not today's market. Only for metals people usually sell. */
const USUAL: Record<string, { price: number; per: string; selling: number; recovery: number }> = {
  cu: { price: 9000, per: 't', selling: 500, recovery: 88 }, au: { price: 3000, per: 'oz', selling: 50, recovery: 90 }, ag: { price: 35, per: 'oz', selling: 1, recovery: 80 },
  zn: { price: 2700, per: 't', selling: 300, recovery: 85 }, pb: { price: 2000, per: 't', selling: 200, recovery: 85 }, ni: { price: 16000, per: 't', selling: 1000, recovery: 80 },
  co: { price: 30000, per: 't', selling: 2000, recovery: 75 }, mo: { price: 40000, per: 't', selling: 3000, recovery: 75 },
};
const SHARES = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2];
const PER = [{ value: 't', label: 'per tonne' }, { value: 'lb', label: 'per lb' }, { value: 'oz', label: 'per oz' }, { value: 'kg', label: 'per kg' }, { value: 'g', label: 'per g' }];

const graded = () => state.builtModels().filter((m) => m.attrs.some((a) => a.kind === 'grade'));
export const noPit = () => (graded().length ? null : 'Open or build a block model with grades first.');

export const mt = (t: number) => (t >= 1e7 ? `${(t / 1e6).toFixed(0)} Mt` : t >= 1e6 ? `${(t / 1e6).toFixed(1)} Mt` : t >= 1e4 ? `${(t / 1e3).toFixed(0)} kt` : `${int(t)} t`);
export const cash = (v: number) => { const a = Math.abs(v), s = v < 0 ? '−' : ''; return `${s}${a >= 1e9 ? `${(a / 1e9).toFixed(2)} bn` : a >= 1e7 ? `${(a / 1e6).toFixed(0)} M` : a >= 1e6 ? `${(a / 1e6).toFixed(1)} M` : int(a)}`; };
export const g3 = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 || v === 0 ? v.toFixed(2) : v.toFixed(3));

export const modelOf = (p: PitPlan | undefined): ModelEntry | null => { const all = graded(); return all.find((m) => m.id === p?.model) ?? (all.includes(state.activeModel()!) ? state.activeModel() : null) ?? all[0] ?? null; };
export const gradeAttr = (m: ModelEntry, f: string): ModelAttr | undefined => m.attrs.find((a) => a.kind === 'grade' && a.meta.field === f);
/** Unit of a grade column, when it is one that can be turned into metal. */
export const unitOf = (a: ModelAttr): string | null => { const u = (a.meta.unit || unitIn(a.meta.label) || '').toLowerCase().replace(/\s/g, ''); return u in GRADE_UNITS ? u : null; };
/** The label without its unit, which is written behind the number. */
export const plainLabel = (a: ModelAttr) => a.meta.label.replace(/\s*\([^)]*\)\s*$/, '') || a.meta.label;
const nameOf = (a: ModelAttr) => plainName(a.meta.label.replace(/\(.*\)/, ''));
const product = (a: ModelAttr): PitPlan['products'][number] => ({ field: a.meta.field, ...(USUAL[nameOf(a)] ?? { price: 0, per: 't', selling: 0, recovery: 90 }) });

/** The plan of the project, or one to start from. It is written to the project only when something is changed or worked out. */
export function planOf(m: ModelEntry): PitPlan {
  const had = state.project!.pit, base: PitPlan = had ?? { products: [], mining: 2.5, deeper: 0.1, plant: 12, loss: 5, dilution: 5, walls: [45, 45, 45, 45], example: true };
  const products = base.products.filter((q) => gradeAttr(m, q.field));
  if (!products.length) {
    const all = m.attrs.filter((a) => a.kind === 'grade'), sold = all.filter((a) => USUAL[nameOf(a)]), first = sold.find((a) => a.meta.field === m.meta?.field) ?? sold[0] ?? all.find((a) => a.meta.field === m.meta?.field) ?? all[0];
    if (first) products.push(product(first));
  }
  return { ...base, model: m.id, products };
}
const typedDensity = () => { const d = state.project!.settings?.density; return d && d > 0 ? d : null; };
const means = new WeakMap<Float32Array, number | null>();
/** Tonnes per m³ for rock the model says nothing about: the user's, else the average of the model. */
export function rockDensity(m: ModelEntry): number | null {
  const own = typedDensity();
  if (own || !m.density) return own;
  let d = means.get(m.density);
  if (d === undefined) { let s = 0, n = 0; for (const v of m.density) if (v > 0) { s += v; n++; } means.set(m.density, (d = n ? s / n : null)); }
  return d;
}
/** Ids of the surfaces these tools made, which are results and not the ground. */
const made = () => [state.project?.pit?.layer, state.project?.schedule?.layer];
export const grounds = (m: ModelEntry): Surface[] => { const b = gridBox(m.attrs[0].result.grid); return surfaces().filter((s) => !made().includes(s.id) && boxesOverlap(layerBounds(s), b)); };
export function groundOf(m: ModelEntry, p: PitPlan): string {
  const list = grounds(m);
  if (p.ground && (p.ground === 'blocks' || (p.ground === 'holes' && state.project!.collars.length) || list.some((s) => s.id === p.ground))) return p.ground;
  const dem = projectDem(list.filter((s): s is DemLayer => s.kind === 'dem'));
  return dem?.id ?? (m.imported || !state.project!.collars.length ? 'blocks' : 'holes');
}
/** Height of a surface at any point; faces are looked up in a fine raster. */
export function sampler(s: Surface, d: number): (x: number, y: number) => number {
  if (s.kind === 'dem') return (x, y) => demSample(s, x, y);
  const b = layerBounds(s), w = b[2] - b[0], l = b[3] - b[1], step = Math.max(d, Math.sqrt((w * l) / 4e6), 1e-3), g = { x0: b[0], y0: b[1], d: step, nx: Math.max(1, Math.ceil(w / step)), ny: Math.max(1, Math.ceil(l / step)) }, z = heights(s, g);
  return (x, y) => { const i = Math.floor((x - g.x0) / step), j = Math.floor((y - g.y0) / step); return i < 0 || j < 0 || i >= g.nx || j >= g.ny ? NaN : z[j * g.nx + i]; };
}
/** A block that the model says something about, so there is rock. */
export function filled(m: ModelEntry): (i: number) => boolean {
  const v = m.attrs.filter((a) => !OWN.includes(a.meta.field)).map((a) => ({ v: a.result.values, g: a.kind === 'grade' })), d = m.density;
  return (i) => (!!d && d[i] > 0) || v.some((q) => (q.g ? !Number.isNaN(q.v[i]) : q.v[i] >= 0));
}
/** The blocks to work on and the ground over them. Room for the walls depends on the height of the ground, so it is looked at twice. */
export function workOn(m: ModelEntry, ground: string, holds: (i: number) => boolean, walls: Walls, join: [number, number, number] | null, around: Pt[] = []): { work: WorkGrid; top: Float64Array } | null {
  const g = m.attrs[0].result.grid, fill = filled(m), one: WorkGrid = { grid: g, join: [1, 1, 1], pad: [0, 0] }, s = surfaces().find((q) => q.id === ground), at = s ? sampler(s, Math.min(g.dx, g.dy) / 2) : (x: number, y: number) => state.topoAt(x, y);
  const topOn = (w: WorkGrid) => (ground === 'blocks' ? topOfBlocks(g, fill, w) : spread(columnsAt(w.grid, at), w.grid.nx, w.grid.ny));
  const highest = (t: Float64Array) => t.reduce((a, b) => (b > a ? b : a), -Infinity);
  let high = highest(topOn(one));
  for (let n = 0; ; n++) {
    if (!Number.isFinite(high)) return null;
    const work = workGrid(g, holds, high, walls, join, undefined, around);
    if (!work) return null;
    const top = topOn(work), now = highest(top);
    if (n > 1 || now <= high + 1e-6) return { work, top };
    high = now;
  }
}
export const wallsOf = (p: PitPlan): Walls => (p.sides ? p.walls : [p.walls[0], p.walls[0], p.walls[0], p.walls[0]]);
export const moneyOf = (m: ModelEntry, p: PitPlan): Money => ({ mining: p.mining, deeper: p.deeper, plant: p.plant, loss: p.loss / 100, dilution: p.dilution / 100, products: p.products.map((q) => { const k = PRICE_UNITS[q.per] ?? 1, a = gradeAttr(m, q.field)!; return { content: GRADE_UNITS[unitOf(a) ?? q.unit ?? ''] ?? 0, price: q.price * k, selling: q.selling * k, recovery: q.recovery / 100 }; }) });

export interface Done { project: string; key: string; model: ModelEntry; values: Float32Array[]; density: unknown; ground: string; plan: PitPlan; money: Money; r: PitResult; units: string[]; names: string[] }
let done: Done | null = null;
/** Number of the pit the user looks at, from 1: the one that earns the most until they choose another. 0 = none pays. */
function chosenOf(d: Done): number { const s = state.project?.pit?.share, own = s === undefined ? -1 : d.r.shares.indexOf(s), full = d.r.shares.indexOf(1); return own >= 0 && d.r.stats[own].ore > 0 ? own + 1 : d.r.stats[full].ore > 0 ? full + 1 : 0; }
let running: { project: string; job: Job<PitResult> | null; pct: number; msg: string } | null = null;
/** The last answer for this project, with the pit the user looks at (its number from 1). */
export const pitDone = (): { d: Done; pit: number } | null => (done && done.project === state.project?.id ? { d: done, pit: chosenOf(done) } : null);
/** Everything the answer depends on, apart from the blocks themselves. */
const keyOf = (m: ModelEntry, p: PitPlan) => { const g = groundOf(m, p), s = surfaces().find((q) => q.id === g); return JSON.stringify([m.id, moneyOf(m, p), wallsOf(p), p.join, g, rockDensity(m), s?.kind === 'dem' ? [s.zmin, s.zmax, s.nx] : s?.bbox]); };
export const stale = (d: Done): boolean => { const m = state.models.find((q) => q.id === d.model.id); return !m || modelOf(state.project?.pit)?.id !== m.id || d.key !== keyOf(m, planOf(m)) || d.density !== m.density || planOf(m).products.some((q, i) => gradeAttr(m, q.field)?.result.values !== d.values[i]); };

/** Why it cannot be worked out yet, in words for the user. */
function lacking(m: ModelEntry, p: PitPlan): string | null {
  if (!p.products.length) return 'Choose what you sell.';
  for (const q of p.products) { const a = gradeAttr(m, q.field)!; if (!unitOf(a) && !q.unit) return `Say in which unit ${a.meta.label} is.`; if (!(q.price > q.selling)) return q.price > 0 ? `The price of ${a.meta.label} must be higher than its selling cost.` : `Write the price of ${a.meta.label}.`; if (!(q.recovery > 0)) return `Write how much ${a.meta.label} the plant recovers.`; }
  return rockDensity(m) ? null : 'Write the density, so that volumes become tonnes.';
}

export function runPits(host: PitHost, then?: () => void) {
  const m = modelOf(state.project?.pit), project = state.project;
  if (!m || !project || running) return;
  const p = planOf(m), money = moneyOf(m, p), walls = wallsOf(p), why = lacking(m, p);
  if (why) { toast(why, 'info'); return; }
  const mine = (running = { project: project.id, job: null as Job<PitResult> | null, pct: 0, msg: 'Preparing the blocks' });
  host.again();
  setTimeout(async () => { // the page first, so the user sees that something is happening
    try {
      const attrs = p.products.map((q) => gradeAttr(m, q.field)!), grades = attrs.map((a) => a.result.values), best = Math.max(...SHARES), ground = groundOf(m, p), join = p.join ? (p.join.split('x').map(Number) as [number, number, number]) : null;
      const net = money.products.map((q) => q.content * q.recovery * Math.max(0, q.price * best - q.selling)), plant = money.plant * (1 + money.dilution), pays = (i: number) => { let s = -plant; for (let k = 0; k < net.length; k++) if (grades[k][i] > 0) s += net[k] * grades[k][i]; return s > 0; };
      const w = workOn(m, ground, pays, walls, join);
      if (!w) throw new Error(join ? 'That is too many blocks for a browser. Choose larger blocks for the calculation.' : 'No ground was found over this model.');
      if (running !== mine) return;
      const req: PitRequest = { model: m.attrs[0].result.grid, work: w.work, top: w.top, grades, density: m.density && hasDensity(m) ? m.density : null, rock: rockDensity(m)!, money, walls, shares: SHARES }, key = keyOf(m, p);
      mine.job = bestPitsAsync(req, (pct, msg) => { mine.pct = pct; mine.msg = msg; const bar = document.querySelector<HTMLElement>('.pit-run .bar'), t = document.querySelector('.pit-run .msg'); if (bar) bar.style.width = `${pct}%`; if (t) t.textContent = msg; });
      const r = await mine.job.promise;
      if (running !== mine) return;
      running = null;
      if (state.project !== project) return;
      const again = done?.project === project.id;
      done = { project: project.id, key, model: m, values: grades, density: m.density, ground, plan: p, money, r, units: attrs.map((a, i) => unitOf(a) ?? p.products[i].unit ?? ''), names: attrs.map(plainLabel) };
      project.pit = { ...p, layer: project.pit?.layer };
      if (again) delete project.pit.share; // after opening the project, the pit chosen last time
      if (chosenOf(done)) { showPit(host); if (then) then(); } else state.touch();
    } catch (e) {
      if (running !== mine) return;
      toast(e instanceof Error ? e.message : String(e), 'error', 8000);
    } finally { if (running === mine) running = null; if (state.project === project) { host.again(); if (done?.project === project.id) host.top(); } }
  }, 40);
}
function stop(host: PitHost) { running?.job?.cancel(); running = null; host.again(); }

/** How far the search is, with a way to stop it; null when nothing runs. */
export const pitBusy = (host: PitHost): HTMLElement | null => (running?.project === state.project?.id && running ? h('div', { class: 'tool-body' }, h('div', { class: 'progress pit-run' }, h('div', { class: 'bar', style: `width:${running.pct}%` }), h('span', { class: 'msg' }, running.msg)), h('button', { class: 'btn', onclick: () => stop(host) }, 'Stop')) : null);

/** Put faces in the project as one surface with a line on every bench, in the place of the one with the same id. Gives its id. `step`: height of the blocks. */
export function putSurface(id: string | undefined, name: string, xyz: Float64Array, color: string, source: string, step: number): string {
  const p = state.project!, list = (p.mapLayers ??= []), at = list.findIndex((l) => l.id === id && l.kind === 'lines'), old = at < 0 ? null : (list[at] as LinesLayer), n = xyz.length / 12, lines = levelLines(xyz, state.benching.base, Math.max(state.benching.height, step)), k = lines.length / 6, all = new Float64Array(xyz.length + lines.length);
  all.set(xyz); all.set(lines, xyz.length);
  const l: LinesLayer = { id: old?.id ?? newId(), kind: 'lines', name, source, visible: true, opacity: old?.opacity ?? 1, xyz: all, starts: Uint32Array.from({ length: n + k + 1 }, (_, i) => (i <= n ? i * 4 : n * 4 + (i - n) * 2)), kinds: Uint8Array.from({ length: n + k }, (_, i) => (i < n ? 2 : 0)), group: Uint16Array.from({ length: n + k }, (_, i) => (i < n ? 0 : 1)), groupNames: ['Pit', 'Bench lines'], groupColors: old?.groupColors.length === 2 ? old.groupColors : [color, '#5f3d1e'], ...(old?.hiddenGroups ? { hiddenGroups: old.hiddenGroups } : {}), draped: false, bbox: boxOf(xyz) };
  if (old) list[at] = l; else list.push(l);
  return l.id;
}
/** Two pits over each other hide one another, so only one is on. */
export const hideLayer = (id: string | undefined) => { const l = state.mapLayers.find((q) => q.id === id); if (l) l.visible = false; };
export const pitName = (r: PitResult, n: number) => (r.shares[n - 1] === 1 ? 'Best pit' : `Pit at ${Math.round(r.shares[n - 1] * 100)}% of the price`);
function showPit(host: PitHost) {
  const d = done!, chosen = chosenOf(d), f = floorOf(d.r, (i) => d.r.pit[i] > 0 && d.r.pit[i] <= chosen), xyz = pitFaces(d.r.work.grid, f.z, f.any);
  if (!xyz) return;
  const was = state.project!.pit?.layer, had = state.mapLayers.some((l) => l.id === was), name = pitName(d.r, chosen), id = putSurface(was, name, xyz, '#d9a066', 'Best pit limit', d.r.work.grid.dz);
  state.project!.pit = { ...planOf(d.model), layer: id };
  hideLayer(state.project!.schedule?.layer);
  const home = state.layerOf(modelKey(d.model.id));
  if (!had && home) state.putIn([mapKey(id)], home.id);
  state.emit('layers');
  keepUndo(name);
  host.show(id);
}
const COLUMN = modelOnlyRef('Pit limit');
export const WHEN = modelOnlyRef('Schedule');
/** Columns these tools write themselves. */
const OWN = [COLUMN, WHEN];
/** Write codes on the blocks of a model as a column, coloured from first to last. */
export function putColumn(m: ModelEntry, ref: string, label: string, method: string, codes: string[], values: Float32Array) {
  const used = [...new Set(values)].filter((v) => v >= 0).sort((a, b) => a - b), to = new Map(used.map((v, i) => [v, i])), grid: GridDef = m.attrs[0].result.grid;
  const attr: ModelAttr = { kind: 'geology', meta: { field: ref, label, unit: '', sg: 0, method }, result: { kind: 'geology', grid, values: values.map((v) => to.get(v) ?? -1), variogram: null, elapsedMs: 0, categories: used.map((v) => codes[v]), proportions: [], meshes: [] } };
  m.attrs = [...m.attrs.filter((a) => a.meta.field !== ref), attr];
  state.project!.style.categoryColors[ref] = Object.fromEntries(used.map((v, i) => [codes[v], rgbToHex(rampColor('viridis', used.length < 2 ? 0.6 : 0.08 + (0.9 * i) / (used.length - 1)))]));
  useAttr(m, ref);
  state.colourAttrs(m);
  state.showModel(m.id);
  keepUndo(`Column ${label}`);
}
function colourBlocks(d: Done, m: ModelEntry) {
  const names = d.r.shares.map((s) => `Pays at ${Math.round(s * 100)}% of the price`);
  putColumn(m, COLUMN, 'Pit limit', 'Best pit limit', names, ontoModel(m.attrs[0].result.grid, d.r.work, (i) => d.r.pit[i] - 1));
  toast(`Pit limit added to ${m.name} as a column. Its blocks are coloured by the lowest price at which they are worth mining.`, 'ok', 8000);
}

/** Stacked bars of ore and waste with a line of text for each; a click picks one. */
export function bars(list: { name: string; ore: number; waste: number; title: string }[], on: number, pick: (i: number) => void, what: string): HTMLElement {
  return fluid((W) => {
    const H = 130, L = 40, B = 18, top = Math.max(1, ...list.map((q) => q.ore + q.waste)) * 1.05, y = (v: number) => H - B - (v / top) * (H - B - 6), step = (W - L - 4) / list.length, w = Math.max(1, Math.min(24, step - 2));
    const unit = top >= 2e6 ? 1e6 : top >= 2e3 ? 1e3 : 1, el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': what }), every = Math.ceil(list.reduce((m, q) => Math.max(m, q.name.length), 0) * 9 / step);
    for (const t of ticks(0, top / unit, 3)) el.append(svg('line', { x1: L, x2: W - 4, y1: y(t * unit), y2: y(t * unit), class: 'axis', opacity: 0.5 }), svg('text', { x: L - 5, y: y(t * unit) + 3, 'text-anchor': 'end', class: 'tick' }, short(t)));
    list.forEach((q, i) => {
      const x = L + i * step + (step - w) / 2, a = y(q.ore), b = y(q.ore + q.waste), gap = q.ore > 0 && a - b > 3 ? 2 : 0, hit = svg('rect', { x: L + i * step, y: 0, width: step, height: H - B, class: `hit ${i === on ? 'on' : ''}` });
      hit.append(svg('title', {}, q.title)); hit.addEventListener('click', () => pick(i));
      el.append(hit, svg('rect', { x, y: a, width: w, height: Math.max(0, H - B - a), class: 'ore', 'pointer-events': 'none' }), svg('rect', { x, y: b, width: w, height: Math.max(0, a - b - gap), class: 'waste', 'pointer-events': 'none' }));
      if (i % every === 0) el.append(svg('text', { x: Math.max(L + q.name.length * 2.5, Math.min(W - q.name.length * 3.6, x + w / 2)), y: H - 5, 'text-anchor': 'middle', class: 'tick' }, q.name));
    });
    return el;
  }, 130);
}
export const barKey = (list: { ore: number; waste: number }[]) => { const top = Math.max(1, ...list.map((q) => q.ore + q.waste)) * 1.05; return h('div', { class: 'chart-key boxes' }, h('span', { style: '--k:var(--s2)' }, 'Ore'), h('span', { style: '--k:var(--c-hole)' }, 'Waste'), h('span', { style: '--k:transparent' }, top >= 2e6 ? 'Million tonnes' : top >= 2e3 ? 'Thousand tonnes' : 'Tonnes')); };
/** One line over the same places as the bars. */
export function lineOver(list: { v: number | null; title: string }[], what: string, tall = 80): HTMLElement {
  return fluid((W) => {
    const H = tall, L = 40, all = list.flatMap((q) => (q.v === null ? [] : [q.v])), hi = Math.max(...all, 0) * 1.08 || 1, lo = Math.min(...all, 0) * 1.08, y = (v: number) => H - 6 - ((v - lo) / (hi - lo)) * (H - 12), step = (W - L - 4) / list.length, x = (i: number) => L + (i + 0.5) * step;
    const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': what }), k = hi >= 2e9 ? 1e9 : hi >= 2e6 ? 1e6 : hi >= 2e4 ? 1e3 : 1;
    for (const t of ticks(lo / k, hi / k, 3)) el.append(svg('line', { x1: L, x2: W - 4, y1: y(t * k), y2: y(t * k), class: 'axis', opacity: 0.5 }), svg('text', { x: L - 5, y: y(t * k) + 3, 'text-anchor': 'end', class: 'tick' }, short(t)));
    let d = '', pen = false;
    list.forEach((q, i) => { if (q.v === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.v).toFixed(1)}`; pen = true; });
    el.append(svg('path', { d, class: 's1' }));
    list.forEach((q, i) => { if (q.v === null) return; if (step > 9) el.append(svg('circle', { cx: x(i), cy: y(q.v), r: 3, class: 'd1' })); const hit = svg('rect', { x: L + i * step, y: 0, width: step, height: H, fill: 'transparent' }); hit.append(svg('title', {}, q.title)); el.append(hit); });
    return el;
  }, tall);
}

export function densityField(m: ModelEntry, again: () => void): HTMLElement {
  const typed = typedDensity(), mean = m.density ? rockDensity(m) : null, box = h('input', { type: 'number', min: '0', step: 'any', value: typed === null ? '' : String(typed), placeholder: mean && !typed ? r2(mean) : 'For example 2.7' });
  box.addEventListener('change', () => { const v = parseFloat(box.value), p = state.project!; p.settings = { ...p.settings, density: v > 0 ? v : undefined }; state.touch(); again(); });
  return field(m.density && hasDensity(m) ? 'Density where the model has none, t/m³' : 'Density, t/m³', box, !m.density && typed === null ? 'Write yours to get tonnes.' : m.density && typed === null ? 'Empty = the average of the model.' : undefined);
}

export function pitPanel(host: PitHost): HTMLElement {
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'The pit that earns the most, for your prices, costs and wall angles.')));
  const m = modelOf(state.project!.pit);
  if (!m) { el.append(h('div', { class: 'hint' }, 'Open or build a block model with grades first.')); return el; }
  const p = planOf(m), set = (patch: Partial<PitPlan>, own = false) => { state.project!.pit = { ...p, ...patch, layer: state.project!.pit?.layer, ...(own ? { example: undefined } : {}) }; state.touch(); host.again(); };
  const num = (label: string, k: 'mining' | 'deeper' | 'plant' | 'loss' | 'dilution', hint?: string) => field(label, numInput(p[k], (v) => set({ [k]: Math.max(0, k === 'loss' || k === 'dilution' ? Math.min(90, v) : v) }, k === 'mining' || k === 'plant'), { min: '0' }), hint);
  const got = pitDone()?.d, d = got?.model.id === m.id ? got : null, answer = d && !running ? result(d, m, host) : null;
  if (p.example) el.append(h('div', { class: 'verdict warn' }, 'These prices and costs are only examples to try the tool. Write your own before you trust the answer.'));
  if (answer) el.append(...answer);
  const models = graded();
  if (models.length > 1) el.append(field('Block model', select(models.map((q) => ({ value: q.id, label: q.name })), m.id, (v) => set({ model: v }))));

  // ---------- What is sold ----------
  const all = m.attrs.filter((a) => a.kind === 'grade'), free = all.filter((a) => !p.products.some((q) => q.field === a.meta.field)), money = moneyOf(m, p);
  const change = (i: number, patch: Partial<PitPlan['products'][number]>) => set({ products: p.products.map((q, k) => (k === i ? { ...q, ...patch } : q)) }, 'price' in patch);
  const add = h('button', { class: 'btn small', onclick: () => menu(add, free.map((a) => ({ label: a.meta.label, run: () => set({ products: [...p.products, product(a)] }) }))) }, 'Add another metal');
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'What you sell'), ...p.products.map((q, i) => {
    const a = gradeAttr(m, q.field)!, cut = p.products.length === 1 && q.price > 0 ? cutoffOf(money, money.products[0]) : Infinity;
    return h('div', { class: 'product' },
      field('Grade', select([a, ...free].map((x) => ({ value: x.meta.field, label: x.meta.label })), q.field, (v) => set({ products: p.products.map((o, k) => (k === i ? product(gradeAttr(m, v)!) : o)) }))),
      unitOf(a) ? null : field('Unit of this grade', select([{ value: '', label: 'Choose' }, ...['%', 'g/t', 'ppm', 'ppb', 'kg/t'].map((u) => ({ value: u, label: u }))], q.unit ?? '', (v) => change(i, { unit: v || undefined }))),
      field('Price', h('div', { class: 'with-unit' }, numInput(q.price, (v) => change(i, { price: Math.max(0, v) }), { min: '0' }), select(PER, q.per, (v) => { const k = PRICE_UNITS[q.per] / PRICE_UNITS[v]; change(i, { per: v, price: +(q.price * k).toPrecision(5), selling: +(q.selling * k).toPrecision(4) }); }, { 'aria-label': 'Price per' }))),
      h('div', { class: 'row2' }, field('Selling cost', numInput(q.selling, (v) => change(i, { selling: Math.max(0, v) }), { min: '0' })), field('Recovered, %', numInput(q.recovery, (v) => change(i, { recovery: Math.min(100, Math.max(0, v)) }), { min: '0', max: '100' }))),
      Number.isFinite(cut) && cut > 0 ? h('div', { class: 'hint' }, `Rock from ${g3(cut)} ${unitOf(a) ?? q.unit ?? ''} pays for the plant.`) : null,
      p.products.length > 1 ? h('button', { class: 'btn link', onclick: () => set({ products: p.products.filter((_, k) => k !== i) }) }, `Remove ${a.meta.label}`) : null);
  }), free.length ? add : null, h('div', { class: 'hint' }, 'Any currency works, as long as every price and cost uses the same one. Selling cost is for smelting, transport and royalties, in the unit of the price.')));

  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Costs, per tonne'),
    h('div', { class: 'row2' }, num('Mining', 'mining'), num('Plant and overheads', 'plant')), num('Extra mining cost for every 10 m deeper', 'deeper'),
    h('div', { class: 'row2' }, num('Ore lost, %', 'loss'), num('Waste mixed in, %', 'dilution')), h('div', { class: 'hint' }, 'Mining is paid for every tonne moved, the plant only for ore.')));

  const wall = (i: number, label: string) => field(label, numInput(p.walls[i], (v) => { const w = [...p.walls] as Walls; w[i] = Math.min(89, Math.max(5, v)); set({ walls: w }); }, { min: '5', max: '89' })), sides = h('input', { type: 'checkbox', checked: !!p.sides });
  sides.addEventListener('change', () => set({ sides: sides.checked, walls: sides.checked ? p.walls : wallsOf(p) }));
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Wall angle, degrees'),
    p.sides ? h('div', null, h('div', { class: 'row2' }, wall(0, 'North wall'), wall(1, 'East wall')), h('div', { class: 'row2' }, wall(2, 'South wall'), wall(3, 'West wall'))) : wall(0, 'All walls'),
    h('label', { class: 'inline' }, sides, 'Another angle for each side'), h('div', { class: 'hint' }, 'The overall angle from the bottom to the top, with berms and ramps in it, not the angle of one bench face.')));

  const g = groundOf(m, p), sizes = [[1, 1, 1], [2, 2, 1], [2, 2, 2], [3, 3, 2], [3, 3, 3], [4, 4, 4]], b = m.attrs[0].result.grid;
  el.append(field('The ground today', select([...grounds(m).map((s) => ({ value: s.id, label: s.name })), { value: 'blocks', label: 'Top of the block model' }, ...(state.project!.collars.length ? [{ value: 'holes', label: 'Through the hole collars' }] : [])], g, (v) => set({ ground: v })), 'Digging starts here. Use your last survey if part is already mined.'),
    densityField(m, host.again),
    field('Blocks for the calculation', select([{ value: '', label: 'Chosen by the app' }, ...sizes.map((s) => ({ value: s.join('x'), label: `${r2(b.dx * s[0])} × ${r2(b.dy * s[1])} × ${r2(b.dz * s[2])} m` }))], p.join ?? '', (v) => set({ join: v || undefined })), 'Larger blocks are faster and mix more waste into the ore.'));
  const why = lacking(m, p);
  const busy = pitBusy(host);
  if (busy) el.append(busy);
  else el.append(why ? h('div', { class: 'verdict warn' }, why) : '', h('button', { class: 'btn primary', disabled: !!why, onclick: () => runPits(host) }, d ? 'Find the best pit again' : 'Find the best pit'));
  el.append(h('div', { class: 'hint' }, 'A first outline for a design. It has no ramps or benches yet, its floor may be too narrow for trucks, and money is not discounted for time.'));
  return el;
}

function result(d: Done, m: ModelEntry, host: PitHost): HTMLElement[] {
  const r = d.r, full = r.shares.indexOf(1), best = r.stats[full], out: HTMLElement[] = [];
  let chosen = chosenOf(d);
  if (stale(d)) out.push(h('div', { class: 'verdict warn' }, 'Something changed since this was worked out.'), h('button', { class: 'btn primary', onclick: () => runPits(host) }, 'Find the best pit again'));
  if (!chosen) { out.push(h('div', { class: 'verdict warn' }, r.stats.at(-1)!.ore > 0 ? 'No pit pays at these prices and costs, but a higher price would change that.' : 'No pit pays at these prices and costs. No block earns enough for the rock above it.')); if (!(r.stats.at(-1)!.ore > 0)) return out; chosen = r.stats.findIndex((s) => s.ore > 0) + 1; }
  const s = r.stats[chosen - 1], strip = (q: typeof s) => (q.ore > 0 ? q.waste / q.ore : 0), pick = (i: number) => { if (r.stats[i].ore > 0) { state.project!.pit = { ...planOf(m), layer: state.project!.pit?.layer, share: r.shares[i] }; showPit(host); host.again(); } }, g = r.work.grid;
  const fact = (k: string, v: string) => [h('span', null, k), h('b', null, v)], label = (i: number) => `${Math.round(r.shares[i] * 100)}%`;
  out.push(h('div', { class: 'card-title' }, pitName(r, chosen)), h('div', { class: 'facts' }, ...fact('Earns', cash(s.value)), ...fact('Ore', mt(s.ore)), ...s.grades.flatMap((q, i) => fact(`${d.names[i]} at the plant`, `${g3(q)} ${d.units[i]}`)), ...fact('Waste', mt(s.waste)), ...fact('Waste for each tonne of ore', strip(s).toFixed(1)), ...fact('Lowest floor, RL', `${r2(s.floor)} m`)));
  const rows = r.stats.map((q, i) => ({ q, i })).filter(({ q }) => q.ore > 0), title = (q: typeof s, i: number) => `${label(i)} of the price: ${mt(q.ore)} ore, ${mt(q.waste)} waste, earns ${cash(q.value)}`;
  out.push(h('div', { class: 'chart-title' }, 'Pits for lower and higher prices'), barKey(rows.map((x) => x.q)), bars(rows.map(({ q, i }) => ({ name: label(i), ore: q.ore, waste: q.waste, title: title(q, i) })), rows.findIndex((x) => x.i === chosen - 1), (k) => pick(rows[k].i), 'Ore and waste of each pit'),
    h('div', { class: 'chart-title' }, `What each pit earns at your price${best.value >= 2e6 ? ', million' : ''}`), lineOver(rows.map(({ q, i }) => ({ v: q.value, title: title(q, i) })), 'What each pit earns'),
    h('div', { class: 'bench-cut' }, h('table', { class: 'grid mini pick-rows' }, h('thead', null, h('tr', null, h('th', null, 'Price'), h('th', { class: 'num' }, 'Ore'), h('th', { class: 'num' }, d.units[0]), h('th', { class: 'num' }, 'Waste'), h('th', { class: 'num' }, 'Earns'))),
      h('tbody', null, ...rows.map(({ q, i }) => h('tr', { class: i === chosen - 1 ? 'sel' : '', onclick: () => pick(i) }, h('td', null, h('button', { class: 'btn link', 'aria-pressed': String(i === chosen - 1), title: 'Show this pit' }, label(i)), i === full ? h('span', { class: 'best', title: 'Earns the most at your price' }, '★') : null), ...[mt(q.ore), g3(q.grades[0]), mt(q.waste), cash(q.value)].map((t) => h('td', { class: 'num' }, t))))))),
    h('div', { class: 'hint' }, 'Each pit is the best one if metal sold for that part of your price. All of them are counted at your full price. Click one to see it.'));
  // Reaching nearly the same money with a much smaller pit is what a planner wants to know.
  const near = rows.find(({ q }) => q.value >= best.value * 0.95);
  if (near && near.i < full && r.stats[full].ore > 0) { const a = near.q.ore + near.q.waste, b = best.ore + best.waste; if (a < b * 0.85) out.push(h('div', { class: 'verdict ok' }, `The pit at ${label(near.i)} earns ${Math.round((near.q.value / best.value) * 100)}% of the best one and moves ${Math.round((1 - a / b) * 100)}% less rock.`)); }
  if (r.edge) out.push(h('div', { class: 'verdict warn' }, 'The walls reach the edge of the ground that was looked at, so the pit may need to be a little larger.'));
  if (r.deep) out.push(h('div', { class: 'verdict warn' }, 'The largest pit reaches the bottom of the block model. There may be more ore below it.'));
  if (r.fit < 0.95) out.push(h('div', { class: 'verdict warn' }, 'The blocks are too large to follow these wall angles well. Choose smaller blocks for the calculation.'));
  const block = `${r2(g.dx)} × ${r2(g.dy)} × ${r2(g.dz)} m`;
  out.push(h('div', { class: 'hint' }, `Worked out on blocks of ${block}${r.work.join.some((j) => j > 1) ? `, joined from the ${r2(m.attrs[0].result.grid.dx)} × ${r2(m.attrs[0].result.grid.dy)} × ${r2(m.attrs[0].result.grid.dz)} m of the model` : ''}. Rock around the model and without a grade counts as waste.`),
    h('button', { class: 'btn primary', onclick: () => host.open('schedule') }, 'Make a schedule'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small', disabled: stale(d), onclick: () => colourBlocks(d, m) }, 'Colour the blocks by pit'), h('button', { class: 'btn small', onclick: () => saveDxf(d) }, 'Pit as DXF'), h('button', { class: 'btn small', onclick: () => saveCsv(d) }, 'Table as CSV')));
  return out;
}
function saveDxf(d: Done) {
  const chosen = chosenOf(d);
  const f = floorOf(d.r, (i) => d.r.pit[i] > 0 && d.r.pit[i] <= chosen), q = pitFaces(d.r.work.grid, f.z, f.any), name = pitName(d.r, chosen);
  if (q) download(`${name.replace('%', ' percent')}.dxf`, solidsDxf([{ name, tris: triangles(q) }]), 'application/dxf');
}
const triangles = (q: Float64Array): Float64Array => { const t: number[] = []; for (let i = 0; i < q.length; i += 12) { const three = q[i + 6] === q[i + 9] && q[i + 7] === q[i + 10]; for (const k of three ? [0, 1, 2] : [0, 1, 2, 0, 2, 3]) for (let a = 0; a < 3; a++) t.push(q[i + 3 * k + a]); } return Float64Array.from(t); };
function saveCsv(d: Done) {
  const n = (v: number, k = 0) => Number(v.toFixed(k));
  download('pits by price.csv', toCsv(['Part of the price', 'Ore t', ...d.names.map((q, i) => `${q} at the plant ${d.units[i]}`), 'Waste t', 'Waste per ore', 'Earns at the full price', ...d.names.map((q) => `${q} sold t`), 'Lowest floor RL'], d.r.stats.map((s, i) => [d.r.shares[i], n(s.ore), ...s.grades.map((q) => n(q, 4)), n(s.waste), s.ore > 0 ? n(s.waste / s.ore, 2) : '', n(s.value), ...s.metal.map((q) => n(q, 4)), Number.isFinite(s.floor) ? n(s.floor, 2) : ''])));
}
