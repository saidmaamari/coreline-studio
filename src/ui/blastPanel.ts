// Blast pattern: holes in rows on a bench, the explosive in them, and how much that is for each tonne of rock.
import { charge, longSide, shots, suggest, unusual, type Blast } from '../core/blast';
import { polyArea, selfIntersects, volumeByClass, type Pt } from '../core/mine';
import type { PlannedHole } from '../core/types';
import { openHoleExport } from './holeExport';
import { toCsv } from '../io/parse';
import { int, r2 } from '../measure';
import { state } from '../state';
import { newId } from '../store/db';
import { ask, download, field, h, numInput, select, toast } from './dom';
import { handles } from './handles';
import { menu } from './menu';
import { modelChoice, type ModelAsk } from './modelChoice';
import { answerFrom, result } from './queryPanel';
import { closedLines } from './shapes';
import type { DesignHost } from './pitDesignPanel';
import { keepUndo } from './undo';

type Sizes = Omit<Blast, 'id' | 'name' | 'outline' | 'lo' | 'hi' | 'rows'>;
const askModel: ModelAsk = { model: null, column: null, own: false };
const ui = { of: null as object | null, id: '' };
const COLOURS = ['#e4572e', '#8f5bd0', '#1f9e89', '#d6a419', '#3a7bd5'];
let next: Sizes = { diameter: 115, ...suggest(115), stagger: true, explosive: 0.85, collar: 'top', color: COLOURS[0] };
const MOST = 3000;
export const blasts = () => state.project?.blasts ?? [];
const holesOf = (b: Blast) => state.planned.filter((p) => p.blast === b.id);

/** Holes again from the numbers. Null when there would be none, or far too many. */
function place(b: Blast): boolean {
  const p = state.project!, list = shots(b, (x, y) => state.topoAt(x, y));
  if (!list.length || list.length > MOST) { toast(list.length ? `${int(list.length)} holes is a lot. Use a wider spacing or a smaller outline.` : 'No hole fits in this outline. Use a smaller spacing or a larger outline.', 'error', 6000); return false; }
  const rest = (p.planned ?? []).filter((q) => q.blast !== b.id), taken = new Set([...rest.map((q) => q.name), ...p.collars.map((c) => c.holeId)]), wide = String(list.length).length;
  p.planned = [...rest, ...list.map((s, i): PlannedHole => {
    let name = `${b.name}-${String(i + 1).padStart(wide, '0')}`;
    while (taken.has(name)) name += 'a';
    taken.add(name);
    return { id: newId(), name, ...s, azimuth: 0, dip: -90, type: 'Blast hole', color: b.color, blast: b.id };
  })];
  state.showPlanned = true;
  return true;
}
/** `now`: false while a corner is still being dragged. */
function update(b: Blast, c: Partial<Blast>, again: () => void, now = true) {
  const p = state.project!, made: Blast = { ...b, ...c };
  if (!place(made)) { again(); return; }
  p.blasts = blasts().map((q) => (q.id === b.id ? made : q));
  state.selectedPlanned = null;
  state.emit('mine');
  if (now) { keepUndo(`Change ${made.name}`); again(); }
}

function create(host: DesignHost, outline: Pt[], z: number | null) {
  const p = state.project;
  if (!p) return;
  const H = state.benching.height, low = Math.min(...outline.map(([x, y]) => state.topoAt(x, y))), at = z === null && state.workZ !== null ? { lo: state.workZ, hi: state.workZ + H } : state.picked ?? (z !== null ? { lo: z, hi: z + H } : (() => { const lo = Math.floor((low - state.benching.base) / H - 1 + 1e-6) * H + state.benching.base; return { lo, hi: lo + H }; })());
  let n = 1;
  while (blasts().some((b) => b.name === `B${n}`)) n++;
  const b: Blast = { ...next, id: newId(), name: `B${n}`, outline, lo: at.lo, hi: at.hi, rows: longSide(outline), color: COLOURS[(n - 1) % COLOURS.length] };
  if (!place(b)) { host.again(); return; }
  p.blasts = [...blasts(), b];
  ui.id = b.id;
  state.emit('mine');
  keepUndo(`Blast ${b.name}`);
  host.again();
  toast(`${b.name}: ${int(holesOf(b).length)} holes`, 'ok');
}

export function blastPanel(host: DesignHost): HTMLElement {
  if (ui.of !== state.project) Object.assign(ui, { of: state.project, id: '' });
  const all = blasts(), b = ui.id === 'new' ? null : all.find((q) => q.id === ui.id) ?? all[all.length - 1] ?? null, now: Sizes = b ?? next;
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Rows of blast holes on a bench, with the explosive in each hole and for each tonne of rock.')));
  if (all.length) el.append(field('Pattern', select([...all.map((q) => ({ value: q.id, label: q.name })), { value: 'new', label: 'New pattern' }], b?.id ?? 'new', (v) => { ui.id = v; host.again(); })));
  const change = (c: Partial<Blast>) => { if (b) update(b, c, host.again); else { next = { ...next, ...c }; host.again(); } };
  const answer = h('div', { class: 'btn-col' }), num = (label: string, v: number, set: (v: number) => void, min = '0', hint?: string) => field(label, numInput(v, set, { min }), hint);
  if (b) {
    el.append(answer);
    handles.set({ id: b.id, outline: b.outline, start: null, change: (outline, _s, done) => { if (selfIntersects(outline)) { if (done) { toast('The outline would cross itself there.', 'info', 4000); handles.draw(); host.again(); } return; } const q = blasts().find((x) => x.id === b.id); if (q) update(q, { outline }, host.again, done); } });
    const name = h('input', { type: 'text', value: b.name });
    name.addEventListener('change', () => { const t = name.value.trim(); if (!t || all.some((q) => q !== b && q.name === t)) { toast('Every pattern needs its own name', 'error'); name.value = b.name; return; } change({ name: t }); });
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Bench'), field('Name', name), h('div', { class: 'row2' }, num('Bench floor, m', b.lo, (v) => { if (v < b.hi) change({ lo: v }); else toast('The floor must be below the top.', 'error'); }, ''), num('Bench top, m', b.hi, (v) => { if (v > b.lo) change({ hi: v }); else toast('The top must be above the floor.', 'error'); }, '')),
      field('Holes start', select([{ value: 'top', label: 'At the bench top' }, { value: 'ground', label: 'On the ground' }], b.collar, (v) => change({ collar: v as Blast['collar'] })))));
  } else {
    handles.set(null);
    el.append(h('button', { class: 'btn primary', onclick: async () => { const p = state.project, o = await host.drawOutline(); if (o && state.project === p && state.tool === 'blast') create(host, o, null); } }, 'Draw the ground to blast'));
    const lines = closedLines();
    if (lines.length) { const m = h('button', { class: 'btn', onclick: () => menu(m, lines.slice(0, 30).map((q) => ({ label: q.name, hint: q.size, run: () => { if (selfIntersects(q.outline)) { toast('This line crosses itself.', 'error'); return; } host.map(); create(host, q.outline, q.z); } }))) }, 'Use a closed line'); el.append(m); }
    el.append(h('div', { class: 'hint' }, state.workZ !== null ? `Ground you draw goes on the working plane, ${r2(state.workZ)} to ${r2(state.workZ + state.benching.height)} m.` : state.picked ? `It goes on the level in the bar below, ${r2(state.picked.lo)} to ${r2(state.picked.hi)} m.` : 'To choose the bench first, pick it in the bar below.'));
  }
  const more = (label: string, get: number, k: 'burden' | 'spacing' | 'sub' | 'stemming', what: string, least = 0) => num(label, get, (v) => { if (v >= least) change({ [k]: v }); else toast(`${what} must be at least ${least} m.`, 'error'); }, '0');
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Holes'),
    h('div', { class: 'row2' }, num('Diameter, mm', now.diameter, (v) => { if (v > 0) change({ diameter: v }); }), h('button', { class: 'btn', title: 'Usual first guess: 30 diameters between the rows, and the rest in proportion', onclick: () => change(suggest(now.diameter)) }, 'Suggest the rest')),
    h('div', { class: 'row2' }, more('Between rows (burden), m', now.burden, 'burden', 'The burden', 0.5), more('In a row (spacing), m', now.spacing, 'spacing', 'The spacing', 0.5)),
    h('div', { class: 'row2' }, field('Pattern', select([{ value: '1', label: 'Staggered' }, { value: '', label: 'Square' }], now.stagger ? '1' : '', (v) => change({ stagger: !!v }))), b ? num('Rows run towards, °', b.rows, (v) => change({ rows: ((v % 180) + 180) % 180 })) : null),
    more('Drilled below the floor (subdrill), m', now.sub, 'sub', 'The subdrill')),
  h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Explosive'),
    h('div', { class: 'row2' }, more('Top without it (stemming), m', now.stemming, 'stemming', 'The stemming'), num('Its density, t/m³', now.explosive, (v) => { if (v > 0 && v < 3) change({ explosive: v }); else toast('Explosive has a density of about 0.8 to 1.3 t/m³.', 'error'); })),
    h('div', { class: 'hint' }, 'ANFO is about 0.85, emulsion about 1.15.')));
  const c = modelChoice(askModel, host.again);
  el.append(...c.fields);
  if (!b) return el;

  const own = holesOf(b), per = own.map((p) => charge(b, p.depth)), kg = per.reduce((s, q) => s + q.kg, 0), metres = own.reduce((s, p) => s + p.depth, 0), H = b.hi - b.lo, one = charge(b, H + b.sub), rock = b.burden * b.spacing * H, m3 = one.kg / rock;
  const src = c.m && c.k ? c.k.source(c.m) : null, r = src ? volumeByClass(src, b.outline, b.lo, b.hi, c.k!.breaks) : null, volume = polyArea(b.outline) * H, sum = r && r.classes.reduce((s, q) => ({ v: s.v + q.massVolume, t: s.t + q.mass }), { v: 0, t: 0 });
  const density = typeof c.density === 'number' ? c.density : c.density === 'model' && sum && sum.v > 0 ? sum.t / sum.v : null;
  answer.append(h('div', { class: 'facts' }, h('span', null, 'Holes'), h('b', null, `${int(own.length)}, ${int(metres)} m to drill`), h('span', null, 'Hole depth'), h('b', null, `${r2(H + b.sub)} m`),
    h('span', null, 'Explosive in a hole'), h('b', null, `${one.kg.toFixed(0)} kg in ${r2(one.length)} m`), h('span', null, 'Explosive in all'), h('b', null, kg >= 10000 ? `${(kg / 1000).toFixed(1)} t` : `${int(kg)} kg`),
    h('span', null, 'For each m³ of rock'), h('b', null, `${m3.toFixed(2)} kg`), h('span', null, 'For each tonne of rock'), h('b', null, density ? `${(m3 / density).toFixed(2)} kg` : 'Needs a density'),
    h('span', null, 'Rock in the outline'), h('b', null, `${int(volume)} m³${density ? `, ${int(volume * density)} t` : ''}`)),
  h('div', { class: 'hint' }, 'Explosive for each m³ and tonne: one hole for its own rock, which is burden × spacing × bench height.'));
  if (b.collar === 'ground') answer.append(h('div', { class: 'hint' }, 'The depth and the explosive above are for a hole from the bench top. Each hole has its own depth in the file.'));
  for (const t of unusual(b, m3)) answer.append(h('div', { class: 'verdict warn' }, t));
  if (!own.length) answer.append(h('div', { class: 'verdict warn' }, 'The holes of this pattern were removed.'), h('button', { class: 'btn', onclick: () => change({}) }, 'Put them back'));
  if (r && c.k) answer.append(result({ title: 'Rock in the blast', span: `${r2(b.lo)} to ${r2(b.hi)} m`, unit: c.unit, column: c.m!.meta!.label, total: r.total, missing: r.missing, ...answerFrom(r, c.k, c.density, c.graded, c.unit) }));
  answer.append(h('button', { class: 'btn', disabled: !own.length, onclick: () => save(b, own, density) }, 'Save the holes and charges as CSV'),
    h('button', { class: 'btn', disabled: !own.length, onclick: () => openHoleExport(own, b.name) }, 'Export the holes for Deswik'),
    h('button', { class: 'btn', onclick: () => host.look(own.map((q) => ({ kind: 'planned', id: q.id }))) }, 'See it in 3D'),
    h('div', { class: 'hint' }, 'Drag the corners on the map to change the outline. The numbers are a start for the drawing board: the blasting engineer decides. Changing a number places all holes of the pattern again.'),
    h('button', { class: 'btn link', onclick: async () => {
      if (!(await ask('Remove this pattern?', `${b.name} and its ${int(own.length)} holes will be removed. You can undo this.`, 'Remove'))) return;
      const p = state.project!;
      p.planned = (p.planned ?? []).filter((q) => q.blast !== b.id); p.blasts = blasts().filter((q) => q.id !== b.id); ui.id = '';
      state.emit('mine'); keepUndo(`Remove ${b.name}`); host.again();
    } }, 'Remove this pattern'));
  return el;
}

function save(b: Blast, own: PlannedHole[], density: number | null) {
  const n = (v: number, d = 2) => Number(v.toFixed(d)), rock = b.burden * b.spacing * (b.hi - b.lo);
  download(`${b.name} blast holes.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['HoleID', 'Easting', 'Northing', 'Collar RL', 'Toe RL', 'Depth m', 'Dip', 'Azimuth', 'Diameter mm', 'Stemming m', 'Charge m', 'Explosive kg', 'Rock m3', 'Rock t'], own.map((p) => {
    const c = charge(b, p.depth);
    return [p.name, n(p.x), n(p.y), n(p.z), n(p.z - p.depth * Math.sin((-p.dip * Math.PI) / 180)), n(p.depth), p.dip, p.azimuth, b.diameter, n(Math.min(b.stemming, p.depth)), n(c.length), n(c.kg, 1), n(rock, 1), density ? n(rock * density, 1) : ''];
  })));
}
