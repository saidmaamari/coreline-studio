// The Place holes tool.
import { holeName, namesFrom, nextNumber, patternPoints, type Pt } from '../core/mine';
import type { PlannedHole } from '../core/types';
import { plannedCsv } from '../io/mineExport';
import { projectDem } from '../core/layers';
import { openMove } from './edit';
import { removeTargets } from './remove';
import { keepUndo } from './undo';
import { state } from '../state';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';

export interface ToolHost { /** `snap`: corners take hold of the outlines in `under`. */ drawOutline(under?: Pt[][], snap?: boolean): Promise<Pt[] | null>; setPlacing(on: boolean): void; placing(): boolean }

const head = (title: string, text: string) => h('div', { class: 'tool-head' }, h('h2', null, title), h('p', null, text));

/** Where new holes start: the top of the picked level, the ground, or a level the user typed. */
type LevelKind = 'bench' | 'topo' | 'set';
/** `first`: the full name the user typed for the next hole; without one, names follow the project's prefix. */
const plan = { prefix: 'PH-', first: '', depth: 10, dip: -90, azimuth: 0, type: 'RC', color: '#f5c542', level: 'bench' as LevelKind, z: null as number | null, dx: 10, dy: 10, turn: 0, dipDown: 'negative' as 'negative' | 'positive' };
const names = () => [...state.planned.map((p) => p.name), ...(state.project?.collars.map((c) => c.holeId) ?? [])];
const nextNames = (count: number) => { const used = names(); return namesFrom(plan.first || holeName(plan.prefix, nextNumber(plan.prefix, used)), count, used); };

/** The choice in force: without a picked level, "top of it" means the ground. */
const levelKind = (): LevelKind => (plan.level === 'set' && plan.z !== null ? 'set' : plan.level === 'bench' && state.picked ? 'bench' : 'topo');
const middleGround = () => { const e = state.extent(); return e ? state.topoAt((e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2) : 0; };

function newHole(x: number, y: number, name: string): PlannedHole {
  const k = levelKind(), z = k === 'set' ? plan.z! : k === 'bench' ? state.picked!.hi : state.topoAt(x, y);
  return { id: newId(), name, x, y, z: Math.round(z * 100) / 100, depth: plan.depth, azimuth: plan.azimuth, dip: plan.dip, type: plan.type, color: plan.color };
}

export function placeHole(x: number, y: number) {
  if (!state.project) return;
  const p = newHole(x, y, nextNames(1)[0]);
  (state.project.planned ??= []).push(p);
  state.showPlanned = true;
  state.setTargets([]);
  state.emit('mine');
  keepUndo(p.name);
}

/** Take the project's own defaults for the next planned hole. */
export function planDefaults() {
  const s = state.project?.settings;
  plan.prefix = s?.holePrefix ?? 'PH-'; plan.first = ''; plan.level = 'bench'; plan.z = null; plan.depth = s?.holeDepth ?? 10; plan.type = s?.holeType ?? 'RC';
}

export async function fillArea(host: ToolHost) {
  const o = await host.drawOutline();
  if (!o || !state.project || state.tool !== 'plan') return;
  const pts = patternPoints(o, plan.dx, plan.dy, plan.turn);
  if (!pts.length) { toast('No hole fits. Use a smaller spacing or a larger area.', 'error'); return; }
  if (pts.length > 2000) { toast(`${pts.length} holes is a lot. Use a wider spacing or a smaller area.`, 'error', 6000); return; }
  const called = nextNames(pts.length);
  const made = pts.map(([x, y], i) => newHole(Math.round(x * 100) / 100, Math.round(y * 100) / 100, called[i]));
  (state.project.planned ??= []).push(...made);
  state.showPlanned = true;
  state.setTargets(made.map((p) => ({ kind: 'planned', id: p.id }))); // ready to change together
  state.emit('mine');
  keepUndo(`${pts.length} planned holes`);
  toast(`${pts.length} holes added, ${plan.dx} × ${plan.dy} m`, 'ok');
}

export function exportPlanned() {
  if (!state.drillPlan.length) { toast('No planned holes yet', 'info'); return; }
  const f = plannedCsv(state.drillPlan, plan.dipDown);
  download('planned_collar.csv', f.collar);
  setTimeout(() => download('planned_survey.csv', f.survey), 300);
}

type Editable = 'z' | 'depth' | 'dip' | 'azimuth' | 'type' | 'color';
const TYPES = ['RC', 'Blast hole', 'Diamond'].map((t) => ({ value: t, label: t }));
const dipOf = (x: number) => -Math.min(90, Math.abs(x)), azimuthOf = (x: number) => ((x % 360) + 360) % 360;
const picked = () => { const on = new Set(state.targets.flatMap((t) => (t.kind === 'planned' ? [t.id] : []))), all = state.isTarget('allPlanned'); return state.planned.filter((p) => all || on.has(p.id)); };
/** What the ground is read from, or null when nothing tells where it is. */
const groundFrom = (): string | null => (projectDem(state.project?.mapLayers) ? 'your topography' : state.project?.collars.length ? 'the nearest drill hole collars' : state.mapLayers.some((l) => l.kind === 'points' && l.rows.some((r) => r.z !== null)) ? 'the nearest surface samples' : null);

/** Changes some planned holes together, as one step to undo. */
export function changePlanned(list: PlannedHole[], v: Partial<Pick<PlannedHole, Editable>>, what: string) {
  for (const p of list) Object.assign(p, v);
  state.emit('mine');
  keepUndo(`${what} of ${list.length === 1 ? list[0].name : `${list.length} holes`}`);
}
export function putOnGround(list: PlannedHole[]) {
  for (const p of list) p.z = Math.round(state.topoAt(p.x, p.y) * 100) / 100;
  state.emit('mine');
  keepUndo(`Level of ${list.length === 1 ? list[0].name : `${list.length} holes`}`);
}

/** The boxes for the holes that are selected. Where they differ, a box is empty and says so. */
function holesCard(list: PlannedHole[]): HTMLElement {
  const one = list.length === 1 ? list[0] : null, from = groundFrom();
  const shared = <K extends Editable>(k: K): PlannedHole[K] | null => (list.every((p) => p[k] === list[0][k]) ? list[0][k] : null);
  const num = (k: 'z' | 'depth' | 'dip' | 'azimuth', what: string, clean: (x: number) => number | null = (x) => x) => {
    const v = shared(k), i = numInput(v ?? 0, (x) => { const y = clean(x); if (y === null) i.value = String(shared(k) ?? ''); else changePlanned(list, { [k]: y }, what); }, { placeholder: 'Mixed' });
    if (v === null) i.value = '';
    return i;
  };
  const name = h('input', { type: 'text', value: one?.name ?? '' });
  name.addEventListener('change', () => {
    const t = name.value.trim();
    if (!t || t !== one!.name && names().includes(t)) { toast('Every hole needs its own name', 'error'); name.value = one!.name; return; }
    one!.name = t; state.emit('mine');
  });
  const type = shared('type'), color = h('input', { type: 'color', value: shared('color') ?? list[0].color, class: 'wide' });
  color.addEventListener('change', () => changePlanned(list, { color: color.value }, 'Colour'));
  const up = list.map((p) => p.z - state.topoAt(p.x, p.y)), off = up.some((d) => Math.abs(d) >= 0.05), zs = list.map((p) => p.z), lo = zs.reduce((a, b) => Math.min(a, b)), hi = zs.reduce((a, b) => Math.max(a, b));
  const where = one ? (off ? `${fmt(Math.abs(up[0]), 1)} m ${up[0] > 0 ? 'above' : 'below'} the ground` : 'On the ground') : `${lo === hi ? `All at ${fmt(lo, 1)} m` : `From ${fmt(lo, 1)} to ${fmt(hi, 1)} m`}${off ? '' : ', on the ground'}`;
  return h('div', { class: 'form-card' },
    h('div', { class: 'card-title' }, one ? `Hole ${one.name}` : `${list.length} holes`, h('button', { class: 'btn link', onclick: () => state.setTargets([]) }, 'Done')),
    one ? field('Name', name) : h('div', { class: 'hint' }, 'What you change here changes in all of them.'),
    h('div', { class: 'row2' }, field('Collar level, m', num('z', 'Level')), field('Depth, m', num('depth', 'Depth', (x) => (x > 0 ? x : null)))),
    from ? h('div', { class: 'hint' }, one || !off ? `${where}, read from ${from}. ` : `${where}. `, off ? h('button', { class: 'btn link', onclick: () => putOnGround(list) }, one ? 'Put it on the ground' : 'Put them on the ground') : null) : one ? null : h('div', { class: 'hint' }, `${where}.`),
    one ? h('div', { class: 'row2' }, field('Easting', numInput(one.x, (x) => { one.x = x; state.emit('mine'); })), field('Northing', numInput(one.y, (x) => { one.y = x; state.emit('mine'); }))) : null,
    h('div', { class: 'row2' }, field('Dip', num('dip', 'Dip', dipOf)), field('Azimuth', num('azimuth', 'Azimuth', azimuthOf))),
    h('div', { class: 'row2' }, field('Type', select(type === null ? [{ value: '', label: 'Mixed' }, ...TYPES] : TYPES, type ?? '', (t) => { if (t) changePlanned(list, { type: t }, 'Type'); })), field('Colour', color)),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => void openMove() }, one ? 'Move by a distance' : 'Move them together'),
      h('button', { class: 'btn small danger', onclick: () => removeTargets(list.map((p) => ({ kind: 'planned', id: p.id }))) }, one ? 'Delete this hole' : `Delete ${list.length} holes`)),
  );
}

/** What the next hole will be. Changes are kept without drawing the panel again. */
function nextCard(): HTMLElement {
  const name = h('input', { type: 'text', value: nextNames(1)[0] }), after = h('span', { class: 'hint', role: 'status' });
  const tell = () => { const [a, b] = nextNames(2), t = name.value.trim(); after.textContent = t && t !== a ? `${t} is in use, so this hole will be ${a}` : `The hole after it will be ${b}`; };
  name.addEventListener('input', () => { plan.first = name.value.trim(); tell(); });
  name.addEventListener('change', () => { name.value = nextNames(1)[0]; tell(); });
  tell();
  const color = h('input', { type: 'color', value: plan.color, class: 'wide' });
  color.addEventListener('change', () => { plan.color = color.value; });
  // The level is always on show: a number, or the word Ground while each hole takes the height where it is clicked.
  const level = h('input', { type: 'number', step: 'any', placeholder: 'Ground' }), says = h('div', { class: 'hint', role: 'status' });
  const from = select([{ value: 'topo', label: 'On the ground' }, ...(state.picked ? [{ value: 'bench', label: 'Top of the picked level' }] : []), { value: 'set', label: 'At a level I type' }], levelKind(), (x) => {
    if (x === 'set') plan.z ??= state.picked?.hi ?? Math.round(middleGround());
    plan.level = x as LevelKind; show();
    if (x === 'set') { level.focus(); level.select(); }
  });
  const show = () => {
    const k = levelKind(), g = groundFrom();
    from.value = k;
    level.value = k === 'topo' ? '' : String(k === 'set' ? plan.z : state.picked!.hi);
    says.textContent = k === 'topo' ? (g ? `Each hole starts at the ground height where you click, read from ${g}.` : 'Nothing here tells the ground height yet, so holes would start at 0 m. Type a level instead.') : `Every hole you place starts at ${fmt(Number(level.value), 1)} m.`;
  };
  const typed = () => { const v = parseFloat(level.value); if (Number.isFinite(v)) { plan.level = 'set'; plan.z = v; return true; } return false; };
  level.addEventListener('input', typed);
  level.addEventListener('change', () => { if (!typed() && plan.level === 'set') plan.level = 'topo'; show(); });
  show();
  return h('div', { class: 'form-card' },
    h('div', { class: 'card-title' }, 'Next hole'),
    h('div', { class: 'field' }, field('Name', name), after),
    h('div', { class: 'row2' }, field('Collar level', from), field('Level, m', level)), says,
    h('div', { class: 'row3' }, field('Depth, m', numInput(plan.depth, (x) => { if (x > 0) plan.depth = x; })), field('Dip', numInput(plan.dip, (x) => { plan.dip = dipOf(x); })), field('Azimuth', numInput(plan.azimuth, (x) => { plan.azimuth = azimuthOf(x); }))),
    h('div', { class: 'row2' }, field('Type', select(TYPES, plan.type, (t) => { plan.type = t; })), field('Colour', color)),
  );
}

/** Every planned hole with its level and depth. A click opens one to change; with Shift, several. */
function holeList(list: PlannedHole[], sel: PlannedHole[]): HTMLElement {
  const on = new Set(sel.map((p) => p.id)), num = (v: number) => h('td', { class: 'num' }, fmt(v, 1));
  return h('div', { class: 'form-card' },
    h('div', { class: 'card-title' }, 'Planned holes', list.length > 1 ? h('button', { class: 'btn link', onclick: () => state.setTargets(list.map((p) => ({ kind: 'planned', id: p.id }))) }, 'Select all') : null),
    h('div', { class: 'hint' }, 'Click a hole here or on the map to change it. Hold Shift for more than one.'),
    h('div', { class: 'sched-table' }, h('table', { class: 'grid mini pick-rows' }, h('thead', null, h('tr', null, h('th', null, 'Hole'), h('th', { class: 'num' }, 'Level, m'), h('th', { class: 'num' }, 'Depth, m'))),
      h('tbody', null, ...list.slice(0, 500).map((p) => h('tr', { class: on.has(p.id) ? 'sel' : '', onclick: (e: Event) => state.pick({ kind: 'planned', id: p.id }, (e as MouseEvent).shiftKey) }, h('td', null, h('button', { class: 'btn link' }, p.name)), num(p.z), num(p.depth)))))),
    list.length > 500 ? h('div', { class: 'hint' }, `The first 500 of ${list.length} holes. Select all takes every one.`) : null);
}

export function planPanel(host: ToolHost): HTMLElement {
  const list = state.drillPlan, sel = picked(), total = list.reduce((s, p) => s + p.depth, 0);
  return h('div', { class: 'tool-body' },
    head('Plan holes', host.placing() ? 'Click the map to place a hole. Drag a hole to move it, or click it to change its level or depth.' : 'Drag a hole to move it, or click it to change its level or depth.'),
    h('button', { class: `btn ${host.placing() ? 'active' : ''}`, 'aria-pressed': String(host.placing()), onclick: () => host.setPlacing(!host.placing()) }, host.placing() ? 'Placing holes: on' : 'Place holes on the map'),
    sel.length ? holesCard(sel) : nextCard(),
    list.length ? holeList(list, sel) : null,
    h('div', { class: 'form-card' },
      h('div', { class: 'card-title' }, 'Fill an area'),
      h('div', { class: 'row3' }, field('Spacing, m', numInput(plan.dx, (x) => { plan.dx = Math.max(0.5, x); })), field('Rows, m', numInput(plan.dy, (x) => { plan.dy = Math.max(0.5, x); })), field('Turn, °', numInput(plan.turn, (x) => { plan.turn = x; }))),
      h('button', { class: 'btn', onclick: () => void fillArea(host) }, 'Draw the area to fill'),
    ),
    h('div', { class: 'facts' }, h('span', null, 'Holes planned'), h('b', null, String(list.length)), h('span', null, 'Total metres'), h('b', null, `${fmt(total, 1)} m`)),
    field('Dip in the exported files', select([{ value: 'negative', label: 'Down is negative (-90)' }, { value: 'positive', label: 'Down is positive (90)' }], plan.dipDown, (x) => { plan.dipDown = x as 'negative' | 'positive'; })),
    h('button', { class: 'btn primary', disabled: !list.length, onclick: exportPlanned }, 'Export collar and survey CSV'),
    list.length ? h('button', { class: 'btn link', onclick: () => removeTargets(list.map((q) => ({ kind: 'planned', id: q.id }))) }, 'Remove all planned holes') : null,
  );
}
