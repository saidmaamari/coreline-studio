// Panels of the Plan and Compare tools.
import { holeName, labelPoint, mergeTotals, nextNumber, patternPoints, type Pt } from '../core/mine';
import type { PlannedHole } from '../core/types';
import { classesOf, compareNow, countAreas, mainClass, meanGrade, type Comparison, int, pickPair, shortName } from '../compare';
import { columnOf } from '../models';
import { digPlanDxf, plannedCsv } from '../io/mineExport';
import { removeTarget } from './remove';
import { state } from '../state';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';

export interface ToolHost { drawArea(): Promise<void>; drawOutline(): Promise<Pt[] | null>; setPlacing(on: boolean): void; placing(): boolean; go(tool: 'compare' | 'model'): void; buildFor(modelId: string, fields: string[]): void; importModel(): void; openLayout(): void }

const head = (title: string, text: string) => h('div', { class: 'tool-head' }, h('h2', null, title), h('p', null, text));
const check = (label: string, on: boolean, fn: (v: boolean) => void, off = false) => { const c = h('input', { type: 'checkbox', checked: on, disabled: off }); c.addEventListener('change', () => fn(c.checked)); return h('label', { class: 'inline' }, c, label); };

// ---------- Plan ----------
const plan = { prefix: 'GC-', depth: 10, dip: -90, azimuth: 0, type: 'RC', color: '#f5c542', level: 'bench' as 'bench' | 'topo', dx: 10, dy: 10, turn: 0, dipDown: 'negative' as 'negative' | 'positive' };
const names = () => [...state.planned.map((p) => p.name), ...(state.project?.collars.map((c) => c.holeId) ?? [])];

function newHole(x: number, y: number, name: string): PlannedHole {
  const z = plan.level === 'topo' || !state.picked ? state.topoAt(x, y) : state.picked.hi;
  return { id: newId(), name, x, y, z: Math.round(z * 100) / 100, depth: plan.depth, azimuth: plan.azimuth, dip: plan.dip, type: plan.type, color: plan.color };
}

export function placeHole(x: number, y: number) {
  if (!state.project) return;
  const p = newHole(x, y, holeName(plan.prefix, nextNumber(plan.prefix, names())));
  (state.project.planned ??= []).push(p);
  state.showPlanned = true;
  state.selectedPlanned = null;
  state.emit('mine');
}

/** Take the project's own defaults for the next planned hole. */
export function planDefaults() {
  const s = state.project?.settings;
  plan.prefix = s?.holePrefix ?? 'GC-'; plan.depth = s?.holeDepth ?? 10; plan.type = s?.holeType ?? 'RC';
}

export async function fillArea(host: ToolHost) {
  const o = await host.drawOutline();
  if (!o || !state.project || state.tool !== 'plan') return;
  const pts = patternPoints(o, plan.dx, plan.dy, plan.turn);
  if (!pts.length) { toast('No hole fits. Use a smaller spacing or a larger area.', 'error'); return; }
  if (pts.length > 2000) { toast(`${pts.length} holes is a lot. Use a wider spacing or a smaller area.`, 'error', 6000); return; }
  let n = nextNumber(plan.prefix, names());
  (state.project.planned ??= []).push(...pts.map(([x, y]) => newHole(Math.round(x * 100) / 100, Math.round(y * 100) / 100, holeName(plan.prefix, n++))));
  state.showPlanned = true;
  state.selectedPlanned = null;
  state.emit('mine');
  toast(`${pts.length} holes added, ${plan.dx} × ${plan.dy} m`, 'ok');
}

export function exportPlanned() {
  if (!state.planned.length) { toast('No planned holes yet', 'info'); return; }
  const f = plannedCsv(state.planned, plan.dipDown);
  download('planned_collar.csv', f.collar);
  setTimeout(() => download('planned_survey.csv', f.survey), 300);
}

/** The comparison ready to export, or a message saying what is missing. */
function ready() {
  const c = compareNow();
  if (typeof c === 'string') { toast(c === 'off-level' ? 'The chosen area has no ground at this level. Pick another level or area.' : 'The dig plan needs two models with the same data. Open Compare to set them up.', 'info', 5000); return null; }
  return c;
}
/** Grade and volume of every dig block for the DXF. */
function digBlocks(c: Comparison) {
  const k = classesOf(c.a, c.b), level = state.picked!;
  return state.areas.filter((a) => c.whole || c.areas.includes(a)).flatMap((a) => {
    const [p, q] = [c.a, c.b].map((m) => countAreas(m, [a], level, k));
    if (!p || !q) return []; // this area is above or below the level
    const of = (r: typeof p) => { const all = mergeTotals(r.classes), d = c.kind === 'grade' ? meanGrade(all) : null; return { volume: all.volume, says: all.volume === 0 ? 'none' : d === null ? k.names[mainClass(r)] : `${d.toFixed(2)}${c.unit ? ` ${c.unit}` : ''}` }; };
    return [{ number: state.digName(state.areas.indexOf(a)), outline: a.outline as Pt[], label: labelPoint(a.outline as Pt[]), a: of(p), b: of(q) }];
  });
}
let textH = 0;
export function saveDigPlan() {
  const c = ready();
  if (!c) return;
  if (!state.areas.length) { toast('Draw an area first. Each area becomes one dig block.', 'info', 5000); return; }
  if (!state.picked) { toast('Pick a bench or flitch in the bar below first, so the dig plan has a level.', 'info', 5000); return; }
  const d = digBlocks(c), lv = state.picked;
  if (!d.length) { toast('No area has ground at this level.', 'info', 5000); return; }
  const lab = (n: string, q: { volume: number; says: string }) => `${n} ${q.says} ${Math.round(q.volume)} m3`;
  download(`dig plan ${[state.project?.settings?.digPrefix, state.levelName(lv.lo, lv.hi)].filter(Boolean).join(' ')}.dxf`, digPlanDxf(d.map((q) => ({ number: q.number, outline: q.outline, label: q.label, lines: [lab(c.b.name, q.b), lab(c.a.name, q.a)] })), lv.lo, textH || Math.max(0.5, Math.round((state.benching.height / 5) * 2) / 2)), 'application/dxf');
}

export function planPanel(host: ToolHost): HTMLElement {
  const list = state.planned, sel = list.find((p) => p.id === state.selectedPlanned) ?? null;
  // The form edits the selected hole; with none selected it sets what the next hole will be.
  const v = <K extends 'depth' | 'dip' | 'azimuth' | 'type' | 'color'>(k: K): PlannedHole[K] => (sel ? sel[k] : plan[k]) as PlannedHole[K];
  const set = <K extends 'depth' | 'dip' | 'azimuth' | 'type' | 'color'>(k: K, x: PlannedHole[K]) => { if (sel) { sel[k] = x; state.emit('mine'); } else (plan as unknown as PlannedHole)[k] = x; };
  const colour = h('input', { type: 'color', value: v('color'), class: 'wide' });
  colour.addEventListener('change', () => set('color', colour.value));
  const prefix = h('input', { type: 'text', value: sel ? sel.name : plan.prefix });
  prefix.addEventListener('change', () => {
    const t = prefix.value.trim();
    if (!sel) { plan.prefix = t; state.emit('mine'); return; }
    if (!t || names().filter((n) => n === t).length > 0 && t !== sel.name) { toast('Every hole needs its own name', 'error'); prefix.value = sel.name; return; }
    sel.name = t; state.emit('mine');
  });
  const total = list.reduce((s, p) => s + p.depth, 0);
  const el = h('div', { class: 'tool-body' },
    head('Plan holes', host.placing() ? 'Click the map to place a hole. Drag a hole to move it.' : 'Drag a hole to move it, or click it to change it.'),
    h('button', { class: `btn ${host.placing() ? 'active' : ''}`, 'aria-pressed': String(host.placing()), onclick: () => host.setPlacing(!host.placing()) }, host.placing() ? 'Placing holes: on' : 'Place holes on the map'),
    h('div', { class: 'form-card' },
      h('div', { class: 'card-title' }, sel ? `Hole ${sel.name}` : 'Next hole', sel ? h('button', { class: 'btn link', onclick: () => { state.selectedPlanned = null; state.emit('mine'); } }, 'Done') : null),
      h('div', { class: 'row2' }, field(sel ? 'Name' : 'Name starts with', prefix), sel ? field('Collar level, m', numInput(sel.z, (x) => { sel.z = x; state.emit('mine'); })) : field('Next name', h('output', null, holeName(plan.prefix, nextNumber(plan.prefix, names()))))),
      sel ? h('div', { class: 'row2' }, field('Easting', numInput(sel.x, (x) => { sel.x = x; state.emit('mine'); })), field('Northing', numInput(sel.y, (x) => { sel.y = x; state.emit('mine'); }))) : null,
      h('div', { class: 'row3' }, field('Depth, m', numInput(v('depth'), (x) => { if (x > 0) set('depth', x); })), field('Dip', numInput(v('dip'), (x) => set('dip', -Math.min(90, Math.abs(x)))), undefined), field('Azimuth', numInput(v('azimuth'), (x) => set('azimuth', ((x % 360) + 360) % 360)))),
      h('div', { class: 'row2' }, field('Type', select(['RC', 'Blast hole', 'Diamond'].map((t) => ({ value: t, label: t })), v('type'), (t) => set('type', t))), field('Colour', colour)),
      sel ? h('button', { class: 'btn small danger', onclick: () => removeTarget({ kind: 'planned', id: sel.id }) }, 'Delete this hole')
        : field('Collar level', select([{ value: 'bench', label: state.picked ? `Top of the picked level (${fmt(state.picked.hi, 1)} m)` : 'Top of the level, once you pick one' }, { value: 'topo', label: 'Topography' }], plan.level, (x) => { plan.level = x as 'bench' | 'topo'; })),
    ),
    h('div', { class: 'form-card' },
      h('div', { class: 'card-title' }, 'Fill an area'),
      h('div', { class: 'row3' }, field('Spacing, m', numInput(plan.dx, (x) => { plan.dx = Math.max(0.5, x); })), field('Rows, m', numInput(plan.dy, (x) => { plan.dy = Math.max(0.5, x); })), field('Turn, °', numInput(plan.turn, (x) => { plan.turn = x; }))),
      h('button', { class: 'btn', onclick: () => void fillArea(host) }, 'Draw the area to fill'),
    ),
    h('div', { class: 'facts' }, h('span', null, 'Holes planned'), h('b', null, String(list.length)), h('span', null, 'Total metres'), h('b', null, `${fmt(total, 1)} m`)),
    field('Dip in the exported files', select([{ value: 'negative', label: 'Down is negative (-90)' }, { value: 'positive', label: 'Down is positive (90)' }], plan.dipDown, (x) => { plan.dipDown = x as 'negative' | 'positive'; })),
    h('button', { class: 'btn primary', disabled: !list.length, onclick: exportPlanned }, 'Export collar and survey CSV'),
    list.length ? h('button', { class: 'btn link', onclick: () => removeTarget({ kind: 'allPlanned' }) }, 'Remove all planned holes') : null,
  );
  return el;
}

// ---------- Compare ----------
function areaPicker(host: ToolHost): HTMLElement {
  const opts = [...state.areas.map((a) => ({ value: a.id, label: a.name })), ...(state.areas.length > 1 ? [{ value: 'all', label: `All ${state.areas.length} areas` }] : []), { value: '*', label: 'Where both models overlap' }];
  const cur = opts.some((o) => o.value === state.compare.area) ? state.compare.area : '*';
  return h('div', { class: 'btn-col' }, field('Area', select(opts, cur, (v) => { state.compare.area = v; state.emit('mine'); })), h('button', { class: 'btn', onclick: () => void host.drawArea() }, 'Draw a new area on the map'));
}

/** Every column of the two models. Only the ones both hold can be chosen; the others say where they are missing. */
function dataPicker(p: ReturnType<typeof pickPair>): HTMLElement {
  const ok = p.attrs.filter((s) => s.ok), no = p.attrs.filter((s) => !s.ok), name = (f: string) => state.field(f)?.label ?? columnOf(f);
  const why = (s: (typeof no)[number]) => (s.inA && s.inB ? 'numbers in one, codes in the other' : `only in ${shortName((s.inA ? p.a! : p.b!).name, 24)}`);
  const el = h('select', { 'aria-label': 'Data to compare', disabled: !ok.length },
    ok.length ? h('optgroup', { label: 'In both models' }, ...ok.map((s) => h('option', { value: s.field, selected: s.field === p.field }, name(s.field)))) : h('option', { value: '' }, 'Nothing in common'),
    no.length ? h('optgroup', { label: 'Cannot be compared' }, ...no.map((s) => h('option', { value: s.field, disabled: true }, `${name(s.field)}, ${why(s)}`))) : null);
  el.addEventListener('change', () => {
    state.compare.field = el.value;
    for (const m of [p.a!, p.b!]) state.setAttr(m.id, el.value); // the layer list shows the same data as the comparison
    state.emit('mine');
  });
  return field('Data to compare', el, ok.length ? `Both models have ${ok.length === 1 ? 'this' : `${ok.length} columns`} in common.` : undefined);
}
/** Which model has what, when they have nothing in common. */
function hasTable(p: ReturnType<typeof pickPair>): HTMLElement {
  const yes = (v: boolean) => h('td', { class: 'num' }, v ? 'Yes' : 'No');
  return h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, 'Data'), h('th', { class: 'num' }, shortName(p.a!.name, 14)), h('th', { class: 'num' }, shortName(p.b!.name, 14)))),
    h('tbody', null, ...p.attrs.map((s) => h('tr', null, h('td', null, state.field(s.field)?.label ?? s.name), yes(s.inA), yes(s.inB)))));
}

export function comparePanel(host: ToolHost): HTMLElement {
  const pair = pickPair(), { a, b, others } = pair, c = compareNow();
  const opt = (m: { id: string; name: string }) => ({ value: m.id, label: m.name });
  const el = h('div', { class: 'tool-body' }, head('Compare models', 'Pick two models, then data that both of them hold.'));
  if (a) el.append(field('First model', select(state.builtModels().map(opt), a.id, (v) => { state.compare.a = v; if (state.compare.b === v) state.compare.b = null; state.emit('mine'); })));
  if (b) el.append(field('Second model', select(others.map(opt), b.id, (v) => { state.compare.b = v; state.emit('mine'); })), dataPicker(pair));
  if (c === 'nothing-shared' && a && b) {
    const own = [a, b].find((m) => !m.imported), other = own === a ? b : a, can = own ? other.attrs.filter((x) => state.fields().some((f) => f.ref === x.meta.field)) : [];
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'verdict warn' }, 'These two models hold different data, so there is nothing to compare.'), hasTable(pair),
      own && can.length ? h('button', { class: 'btn primary', onclick: () => host.buildFor(own.id, can.map((x) => x.meta.field)) }, `Add data to ${shortName(own.name, 22)}`) : h('button', { class: 'btn primary', onclick: () => host.go('model') }, 'Build a model')));
    return el;
  }
  if (c === 'off-level') {
    el.append(areaPicker(host), h('div', { class: 'verdict warn' }, 'This area has no ground at the level in the bar below.'), h('button', { class: 'btn primary', onclick: () => state.clearSlice() }, 'Show all levels'));
    return el;
  }
  if (typeof c === 'string') {
    el.append(h('div', { class: 'btn-col' }, a?.imported ? null : h('button', { class: 'btn', onclick: () => host.importModel() }, 'Import a CSV'), h('button', { class: 'btn primary', onclick: () => host.go('model') }, 'Build a model')));
    return el;
  }
  el.append(areaPicker(host));
  el.append(h('div', null, check('Only ground both models have', !state.compare.allGround, (v) => { state.compare.allGround = !v; state.emit('mine'); }), h('div', { class: 'hint' }, c.fair ? 'Ground that only one model covers is left out, so the difference is about grade and not about where each team drilled.' : 'Every block is counted, even where the other model has nothing.')));
  el.append(h('div', null, check('Show tonnes', state.compare.tonnes && c.tonnesKnown, (v) => { state.compare.tonnes = v; state.emit('mine'); }, !c.tonnesKnown),
    h('div', { class: 'hint' }, !c.tonnesKnown ? 'Neither model has a density column, so only volumes are shown.' : c.a.density && c.b.density ? 'Density comes from each model.' : `Density comes from ${(c.a.density ? c.a : c.b).name}: the average of each material inside the area.`)));
  const [ra, rb] = c.reports, sum = (r: typeof ra) => r.classes.reduce((s, q) => s + q.volume, 0);
  const pct = (r: typeof ra) => (r.total > 0 ? (r.missing / r.total) * 100 : 0), bad = Math.max(pct(ra), pct(rb)), over = Math.max(sum(ra) / ra.total, sum(rb) / rb.total) > 1.0001;
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Volume check'),
    h('div', { class: 'facts plain' }, h('span', null, `Area, ${c.span}`), h('b', null, `${int(ra.total)} m³`), h('span', null, c.a.name), h('b', null, `${int(sum(ra))} m³`), h('span', null, c.b.name), h('b', null, `${int(sum(rb))} m³`)),
    c.fair && !over && bad >= 0.05 ? h('div', { class: 'verdict ok' }, `Both are measured on the same ${int(sum(ra))} m³. The other ${bad.toFixed(1)}% of the area is above ground, or not in both models.`)
      : over ? h('div', { class: 'verdict bad' }, 'A model has more volume than the area. Its blocks overlap.')
      : bad < 0.05 ? h('div', { class: 'verdict ok' }, 'All volumes match. No empty blocks.')
      : h('div', { class: 'verdict warn' }, `${bad.toFixed(1)}% of the area has no blocks in ${pct(ra) > pct(rb) ? c.a.name : c.b.name}: it is above ground, or too far from the holes. ${bad > 5 ? 'Compare with care, or draw a tighter area.' : 'It is listed on its own row.'}`),
    state.compare.area === 'all' ? h('div', { class: 'hint' }, 'Where areas overlap, that ground is counted twice.') : null));
  if (!textH) textH = Math.max(0.5, Math.round((state.benching.height / 5) * 2) / 2);
  el.append(h('button', { class: 'btn primary', onclick: () => host.openLayout() }, 'Put it on a layout'),
    h('div', { class: 'form-card' },
      h('div', { class: 'card-title' }, 'Dig plan for survey'),
      h('div', { class: 'hint' }, `A DXF in mine coordinates${state.picked ? ` at ${fmt(state.picked.lo, 1)} m` : ''}, with outlines, block numbers, and volume and ${c.kind === 'grade' ? 'grade' : 'main rock'} from both models.`),
      field('Text height, m', numInput(textH, (v) => { textH = Math.max(0.1, v); })),
      h('button', { class: 'btn', disabled: !state.areas.length || !state.picked, onclick: saveDigPlan }, !state.picked ? 'Pick a bench or flitch first' : state.areas.length ? 'Export dig plan DXF' : 'Draw an area first')));
  return el;
}
