// Pit design: draw the bottom, give the benches and the ramp their sizes, and watch the tonnes and the grade follow.
import { onOutline, selfIntersects, type Pt, type Range } from '../core/mine';
import type { Pit, PitPlan } from '../core/pitDesign';
import type { LinesLayer } from '../core/types';
import { solidLayer } from '../core/makeSolid';
import { toCsv } from '../io/parse';
import { int, r2 } from '../measure';
import { state, type Target } from '../state';
import { newId } from '../store/db';
import { download, field, h, numInput, select, toast } from './dom';
import { handles } from './handles';
import { menu } from './menu';
import { modelChoice, oreAndWaste, type ModelAsk } from './modelChoice';
import { buildPit, insidePit, PIT_GROUPS, rockIn, type Built } from './pitWork';
import { answerFrom, result } from './queryPanel';
import { closedLines, groundGrid, keepShape, newLayer, nextColour, surfaces, type ShapeHost } from './shapes';
import { freeName, saveDxf } from './solidTools';
import { keepUndo } from './undo';

export interface DesignHost extends ShapeHost { drawOutline(under?: Pt[][]): Promise<Pt[] | null>; map(): void; /** Bring one thing into view in 3D. */ look(t: Target[]): void }

type Numbers = Pick<PitPlan, 'bench' | 'face' | 'berm' | 'ramp' | 'ground' | 'top'>;
const ask: ModelAsk = { model: null, column: null, own: false };
const ui = { of: null as object | null, id: '', seen: '' };
/** Between two corners, so that the ramp's mark covers neither a corner nor the middle of a side. */
const besideCorner = (o: Pt[]): Pt => [o[0][0] * 0.75 + o[1][0] * 0.25, o[0][1] * 0.75 + o[1][1] * 0.25];
/** Sizes for the next new design. */
let next: Numbers | null = null;
const fresh = (): Numbers => ({ bench: state.benching.height, face: 70, berm: Math.max(2, Math.round(state.benching.height / 2)), ramp: { width: 15, gradient: 10, way: 'cw', start: [0, 0] }, ground: groundGrid() || state.project?.collars.length ? 'topo' : null, top: null });

export const pits = () => state.mapLayers.filter((l): l is LinesLayer & { pit: PitPlan } => l.kind === 'lines' && !!l.pit);

/** What was found out while a design was made; worked out again when the design was only opened. */
const facts = new WeakMap<Float64Array, { pit: Pit; box: Built['box']; note: string | null }>();
const failed = new Map<string, string>();
let running = false, waiting: { id: string; plan: PitPlan; done: boolean } | null = null;

/** Make the design again with other numbers. Only the last of many quick changes is worked out. */
function redesign(id: string, plan: PitPlan, done: boolean, again: () => void) {
  waiting = { id, plan, done };
  if (!running) void run(again);
}
async function run(again: () => void) {
  running = true;
  while (waiting) {
    const w = waiting, p = state.project;
    waiting = null;
    try {
      const b = await buildPit(w.plan), l = pits().find((q) => q.id === w.id);
      if (state.project !== p || !l) continue;
      failed.delete(w.id);
      facts.set(b.shape.xyz, b);
      state.updateMapLayer(w.id, { ...b.shape, pit: w.plan });
      if (w.done && !waiting) keepUndo(`Change ${l.name}`);
    } catch (e) { failed.set(w.id, e instanceof Error ? e.message : 'This design does not work.'); if (!(e instanceof Error)) console.error(e); }
    if (w.done || !waiting) again();
  }
  running = false;
}
async function inform(l: LinesLayer & { pit: PitPlan }, again: () => void) {
  if (facts.has(l.xyz) || running || failed.has(l.id)) return;
  running = true;
  const xyz = l.xyz;
  try { facts.set(xyz, await buildPit(l.pit)); } catch (e) { failed.set(l.id, e instanceof Error ? e.message : 'This design does not work.'); }
  running = false;
  if (waiting) void run(again); else again();
}

async function create(host: DesignHost, outline: Pt[], z: number | null) {
  const n = next ?? fresh(), p = state.project, low = Math.min(...outline.map(([x, y]) => state.topoAt(x, y)));
  const step = n.bench, base = state.benching.base, floor = z ?? state.workZ ?? (state.picked ? state.picked.lo : n.ground === null ? 0 : Math.floor((low - 3 * step - base) / step + 1e-6) * step + base);
  const plan: PitPlan = { ...n, outline, floor: Math.round(floor * 100) / 100, top: n.top ?? Math.round((floor + 3 * step) * 100) / 100, ramp: n.ramp && { ...n.ramp, start: besideCorner(outline) } };
  try {
    const b = await buildPit(plan);
    if (state.project !== p) return;
    const l = newLayer('Pit design', 'Designed here', b.shape, PIT_GROUPS, { pit: plan });
    facts.set(b.shape.xyz, b);
    ui.id = l.id;
    keepShape(host, l, `${l.name} made. Drag its corners on the map, or change the numbers.`, false);
  } catch (e) { toast(e instanceof Error ? e.message : 'This design does not work.', 'error', 8000); }
  host.again();
}

let counted: { key: string; xyz: unknown; v: unknown; r: ReturnType<typeof insidePit> } | null = null;

export function pitDesignPanel(host: DesignHost): HTMLElement {
  if (ui.of !== state.project) { Object.assign(ui, { of: state.project, id: '', seen: '' }); next = null; failed.clear(); }
  const all = pits(), picked = all.find((l) => state.isTarget('layer', l.id));
  if (picked && picked.id !== ui.seen) ui.id = ui.seen = picked.id; // a design chosen in the layer list
  if (!picked) ui.seen = '';
  const l = ui.id === 'new' ? null : all.find((q) => q.id === ui.id) ?? picked ?? all[all.length - 1] ?? null, plan = l?.pit ?? null, now: Numbers = plan ?? (next ??= fresh());
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Draw the bottom of the pit. Benches, berms and the ramp go up from there to the ground. Tonnes and grade follow as you change it.')));
  if (all.length) el.append(field('Design', select([...all.map((q) => ({ value: q.id, label: q.name })), { value: 'new', label: 'New design' }], l?.id ?? 'new', (v) => { ui.id = v; if (v !== 'new') state.setTargets([{ kind: 'layer', id: v }]); host.again(); })));
  const change = (c: Partial<PitPlan>, done = true) => { if (l && plan) redesign(l.id, { ...(waiting?.id === l.id ? waiting.plan : l.pit), ...c }, done, host.again); else { next = { ...now, ...c }; host.again(); } };
  const answer = h('div', { class: 'btn-col' });
  if (l && plan) { el.append(answer); handles.set({ id: l.id, outline: plan.outline, start: plan.ramp?.start ?? null, change: (outline, start, done) => { if (done && selfIntersects(outline)) { toast('The outline would cross itself there.', 'info', 4000); handles.draw(); redesign(l.id, plan, true, host.again); return; } if (selfIntersects(outline)) return; change({ outline, ...(plan.ramp && start ? { ramp: { ...l.pit.ramp!, start: onOutline(outline, start) } } : {}) }, done); } }); }
  else {
    handles.set(null);
    el.append(h('button', { class: 'btn primary', onclick: async () => { const p = state.project, o = await host.drawOutline(); if (o && state.project === p) await create(host, o, null); } }, 'Draw the pit bottom'));
    const lines = closedLines();
    if (lines.length) { const b = h('button', { class: 'btn', onclick: () => menu(b, lines.slice(0, 30).map((q) => ({ label: q.name, hint: `${q.size}${q.z === null ? '' : `, level ${r2(q.z)} m`}`, run: () => { if (selfIntersects(q.outline)) { toast('This line crosses itself.', 'error'); return; } host.map(); void create(host, q.outline, q.z === null ? null : Math.round(q.z * 100) / 100); } }))) }, 'Use a closed line'); el.append(b); }
  }

  const num = (label: string, v: number, set: (v: number) => void, min = '0') => field(label, numInput(v, set, { min }));
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Benches'),
    h('div', { class: 'row2' }, plan ? num('Pit floor, m', plan.floor, (v) => change({ floor: v }), '') : null, num('Bench height, m', now.bench, (v) => { if (v > 0) change({ bench: v }); })),
    h('div', { class: 'row2' }, num('Face angle, °', now.face, (v) => change({ face: Math.max(20, Math.min(90, v)) })), num('Berm width, m', now.berm, (v) => change({ berm: Math.max(0, v) })))));
  const ramp = now.ramp, on = h('input', { type: 'checkbox', checked: !!ramp });
  on.addEventListener('change', () => change({ ramp: on.checked ? { ...(fresh().ramp!), start: plan ? besideCorner(plan.outline) : [0, 0] } : null }));
  el.append(h('div', { class: 'form-card' }, h('label', { class: 'inline card-title' }, on, 'Ramp'), ...(ramp ? [
    h('div', { class: 'row2' }, num('Width, m', ramp.width, (v) => { if (v > 0) change({ ramp: { ...ramp, width: v } }); }), num('Gradient, %', ramp.gradient, (v) => { if (v > 0) change({ ramp: { ...ramp, gradient: Math.min(30, v) } }); })),
    field('Going up it turns', select([{ value: 'cw', label: 'To the right (clockwise)' }, { value: 'ccw', label: 'To the left (anticlockwise)' }], ramp.way, (v) => change({ ramp: { ...ramp, way: v as 'cw' | 'ccw' } }))),
    h('div', { class: 'hint' }, 'Inside corners of the pit are rounded so that trucks can turn.')] : [])));
  const dem = groundGrid(), top = [...(dem || state.project!.collars.length ? [{ value: 'topo', label: dem ? `The ground (${dem.name})` : 'The ground between the collars' }] : []), ...surfaces().filter((s) => s !== l && s !== dem && !(s.kind === 'lines' && s.pit)).map((s) => ({ value: s.id, label: s.name })), { value: '', label: 'A level I choose' }];
  if (now.ground && !top.some((t) => t.value === now.ground)) top.unshift({ value: now.ground, label: 'A surface that is gone' });
  el.append(h('div', { class: 'form-card' }, field('The pit goes up to', select(top, now.ground ?? '', (v) => change({ ground: v || null }))),
    now.ground === null && plan ? num('Level, m', plan.top ?? plan.floor + plan.bench, (v) => change({ top: v }), '') : null,
    now.ground === null && plan ? h('div', { class: 'hint' }, 'It ends at the first crest at or above this level.') : null));
  const c = modelChoice(ask, host.again);
  el.append(...c.fields);
  if (!l || !plan) return el;

  const bad = failed.get(l.id), f = facts.get(l.xyz);
  if (bad) answer.append(h('div', { class: 'verdict warn' }, bad), h('div', { class: 'hint' }, 'The drawing still shows the last design that worked.'));
  if (!f) { if (!bad) { answer.append(h('div', { class: 'hint' }, 'Working…')); void inform(l, host.again); } return el; }
  if (f.pit.noRamp) answer.append(h('div', { class: 'verdict warn' }, `No ramp: ${f.pit.noRamp}`));
  if (f.note) answer.append(h('div', { class: 'verdict warn' }, f.note));
  const src = c.m && c.k ? c.k.source(c.m) : null, key = JSON.stringify([l.id, c.k?.breaks, plan.floor, plan.bench, plan.ground, plan.top]);
  if (!counted || counted.key !== key || counted.xyz !== l.xyz || counted.v !== src?.values) counted = { key, xyz: l.xyz, v: src?.values, r: insidePit(l, plan, f.box, src, c.k?.breaks, 160_000) };
  const r = counted.r;
  if (!r) return el;
  const ore = r.report && c.k ? oreAndWaste(r.report, c.k, c.density, c.graded) : null, deep = r.benches.length;
  answer.append(h('div', { class: 'facts' }, h('span', null, 'Rock to mine'), h('b', null, `${int(r.cut)} m³${typeof c.density === 'number' ? `, ${int(r.cut * c.density)} t` : ''}`),
    ...(ore && c.graded ? [h('span', null, `Ore, above ${c.k!.breaks[0]}`), h('b', null, `${int(ore.ore)} t${ore.grade === null ? '' : `, ${ore.grade.toFixed(2)} ${c.unit}`}`), h('span', null, 'Waste'), h('b', null, `${int(ore.waste)} t`), h('span', null, 'Waste for each tonne of ore'), h('b', null, ore.ore > 0 ? (ore.waste / ore.ore).toFixed(2) : '–')] : []),
    h('span', null, 'Benches'), h('b', null, `${deep}, down to ${r2(plan.floor)} m`),
    h('span', null, f.pit.slopeWithRamp === null ? 'Overall wall angle' : 'Wall angle, without and with ramp'), h('b', null, `${f.pit.slope.toFixed(0)}°${f.pit.slopeWithRamp === null ? '' : `, about ${f.pit.slopeWithRamp.toFixed(0)}°`}`)));
  if (r.report && c.k && r.cut > 0) answer.append(result({ title: 'Inside the pit', span: `${r2(plan.floor)} to ${r2(r.hi)} m`, unit: c.unit, column: c.m!.meta!.label, total: r.report.total, missing: r.report.missing, ...answerFrom(r.report, c.k, c.density, c.graded, c.unit) }));
  const rows = r.levels.map((q, i) => ({ z: r.benches[i], v: q.cut, o: q.report && c.k ? oreAndWaste(q.report, c.k, c.density, c.graded) : null })).filter((q) => q.v > Math.max(0.5, r.cut * 1e-5)).reverse();
  const td = (t: string) => h('td', { class: 'num' }, t), showO = c.graded && rows.some((q) => q.o);
  answer.append(h('div', { class: 'bench-cut' }, h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, 'Bench'), h('th', { class: 'num' }, 'm³'), ...(showO ? ['Ore, t', c.unit || 'Grade', 'Waste, t'].map((t) => h('th', { class: 'num' }, t)) : []))),
    h('tbody', null, ...rows.map((q) => h('tr', null, h('td', null, r2(q.z.lo)), td(int(q.v)), ...(showO ? [td(q.o ? int(q.o.ore) : '–'), td(q.o?.grade ? q.o.grade.toFixed(2) : '–'), td(q.o ? int(q.o.waste) : '–')] : [])))))),
    h('div', { class: 'hint' }, 'Drag the round corners on the map to change the pit bottom. Drag a small point between two corners to add a corner; double-click a corner to remove it.' + (plan.ramp ? ' R is where the ramp starts.' : '')));
  answer.append(h('button', { class: 'btn', onclick: () => host.look([{ kind: 'layer', id: l.id }]) }, 'See it in 3D'), h('button', { class: 'btn', onclick: () => save(l, rows, c.unit) }, 'Save the benches as CSV'), h('button', { class: 'btn', onclick: () => saveDxf(l) }, 'Save the design as DXF'),
    h('button', { class: 'btn', onclick: async () => {
      try {
        const rock = await rockIn(l, plan, f.box);
        if (!rock) { toast('There is no rock in this pit.', 'info'); return; }
        const s = solidLayer(newId(), freeName(`${l.name}, rock inside`), rock.tris, nextColour(), `Made from ${l.name}`);
        keepShape(host, s, `${s.name} made, ${int(rock.volume)} m³. Use it in Join and cut (Modelling tab) or Query (General tab).`);
      } catch (e) { console.error(e); toast('No solid could be made from this design.', 'error'); }
    } }, 'Make a solid of the rock inside'));
  return el;
}

function save(l: LinesLayer, rows: { z: Range; v: number; o: { ore: number; waste: number; grade: number | null } | null }[], unit: string) {
  const n = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '' : Number(v.toFixed(d)));
  download(`${l.name} benches.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['Bench floor', 'Bench top', 'Volume m3', 'Ore t', `Ore grade${unit ? ` ${unit}` : ''}`, 'Waste t'], rows.map((q) => [q.z.lo, q.z.hi, n(q.v), n(q.o?.ore), n(q.o?.grade, 4), n(q.o?.waste)])));
}
