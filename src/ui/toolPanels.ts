// The Place holes tool.
import { holeName, namesFrom, nextNumber, patternPoints, type Pt } from '../core/mine';
import type { PlannedHole } from '../core/types';
import { plannedCsv } from '../io/mineExport';
import { removeTarget, removeTargets } from './remove';
import { keepUndo } from './undo';
import { state } from '../state';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';

export interface ToolHost { /** `snap`: corners take hold of the outlines in `under`. */ drawOutline(under?: Pt[][], snap?: boolean): Promise<Pt[] | null>; setPlacing(on: boolean): void; placing(): boolean }

const head = (title: string, text: string) => h('div', { class: 'tool-head' }, h('h2', null, title), h('p', null, text));

/** `first`: the full name the user typed for the next hole; without one, names follow the project's prefix. */
const plan = { prefix: 'PH-', first: '', depth: 10, dip: -90, azimuth: 0, type: 'RC', color: '#f5c542', level: 'bench' as 'bench' | 'topo', dx: 10, dy: 10, turn: 0, dipDown: 'negative' as 'negative' | 'positive' };
const names = () => [...state.planned.map((p) => p.name), ...(state.project?.collars.map((c) => c.holeId) ?? [])];
const nextNames = (count: number) => { const used = names(); return namesFrom(plan.first || holeName(plan.prefix, nextNumber(plan.prefix, used)), count, used); };

function newHole(x: number, y: number, name: string): PlannedHole {
  const z = plan.level === 'topo' || !state.picked ? state.topoAt(x, y) : state.picked.hi;
  return { id: newId(), name, x, y, z: Math.round(z * 100) / 100, depth: plan.depth, azimuth: plan.azimuth, dip: plan.dip, type: plan.type, color: plan.color };
}

export function placeHole(x: number, y: number) {
  if (!state.project) return;
  const p = newHole(x, y, nextNames(1)[0]);
  (state.project.planned ??= []).push(p);
  state.showPlanned = true;
  state.selectedPlanned = null;
  state.emit('mine');
  keepUndo(p.name);
}

/** Take the project's own defaults for the next planned hole. */
export function planDefaults() {
  const s = state.project?.settings;
  plan.prefix = s?.holePrefix ?? 'PH-'; plan.first = ''; plan.depth = s?.holeDepth ?? 10; plan.type = s?.holeType ?? 'RC';
}

export async function fillArea(host: ToolHost) {
  const o = await host.drawOutline();
  if (!o || !state.project || state.tool !== 'plan') return;
  const pts = patternPoints(o, plan.dx, plan.dy, plan.turn);
  if (!pts.length) { toast('No hole fits. Use a smaller spacing or a larger area.', 'error'); return; }
  if (pts.length > 2000) { toast(`${pts.length} holes is a lot. Use a wider spacing or a smaller area.`, 'error', 6000); return; }
  const called = nextNames(pts.length);
  (state.project.planned ??= []).push(...pts.map(([x, y], i) => newHole(Math.round(x * 100) / 100, Math.round(y * 100) / 100, called[i])));
  state.showPlanned = true;
  state.selectedPlanned = null;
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

export function planPanel(host: ToolHost): HTMLElement {
  const list = state.drillPlan, sel = state.planned.find((p) => p.id === state.selectedPlanned) ?? null;
  // The form edits the selected hole; with none selected it sets what the next hole will be.
  const v = <K extends 'depth' | 'dip' | 'azimuth' | 'type' | 'color'>(k: K): PlannedHole[K] => (sel ? sel[k] : plan[k]) as PlannedHole[K];
  const set = <K extends 'depth' | 'dip' | 'azimuth' | 'type' | 'color'>(k: K, x: PlannedHole[K]) => { if (sel) { sel[k] = x; state.emit('mine'); } else (plan as unknown as PlannedHole)[k] = x; };
  const colour = h('input', { type: 'color', value: v('color'), class: 'wide' });
  colour.addEventListener('change', () => set('color', colour.value));
  const name = h('input', { type: 'text', value: sel ? sel.name : nextNames(1)[0] }), after = h('span', { class: 'hint', role: 'status' });
  // No event while typing: drawing the panel again would take the cursor, or the click on the next button, away.
  const tell = () => { const [a, b] = nextNames(2), t = name.value.trim(); after.textContent = t && t !== a ? `${t} is in use, so this hole will be ${a}` : `The hole after it will be ${b}`; };
  if (!sel) { tell(); name.addEventListener('input', () => { plan.first = name.value.trim(); tell(); }); }
  name.addEventListener('change', () => {
    const t = name.value.trim();
    if (!sel) { name.value = nextNames(1)[0]; tell(); return; }
    if (!t || names().filter((n) => n === t).length > 0 && t !== sel.name) { toast('Every hole needs its own name', 'error'); name.value = sel.name; return; }
    sel.name = t; state.emit('mine');
  });
  const total = list.reduce((s, p) => s + p.depth, 0);
  const el = h('div', { class: 'tool-body' },
    head('Plan holes', host.placing() ? 'Click the map to place a hole. Drag a hole to move it.' : 'Drag a hole to move it, or click it to change it.'),
    h('button', { class: `btn ${host.placing() ? 'active' : ''}`, 'aria-pressed': String(host.placing()), onclick: () => host.setPlacing(!host.placing()) }, host.placing() ? 'Placing holes: on' : 'Place holes on the map'),
    h('div', { class: 'form-card' },
      h('div', { class: 'card-title' }, sel ? `Hole ${sel.name}` : 'Next hole', sel ? h('button', { class: 'btn link', onclick: () => { state.selectedPlanned = null; state.emit('mine'); } }, 'Done') : null),
      sel ? h('div', { class: 'row2' }, field('Name', name), field('Collar level, m', numInput(sel.z, (x) => { sel.z = x; state.emit('mine'); })))
        : h('div', { class: 'field' }, field('Name', name), after),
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
    list.length ? h('button', { class: 'btn link', onclick: () => removeTargets(list.map((q) => ({ kind: 'planned', id: q.id }))) }, 'Remove all planned holes') : null,
  );
  return el;
}
