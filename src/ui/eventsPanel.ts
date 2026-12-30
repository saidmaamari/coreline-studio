// Panel of Geology model: the events from youngest to oldest, what each one is, and what guides it.
import { KINDS, merge, nameOf, readSetup, settle, shift, type EventRow, type EventSetup } from '../core/eventOrder';
import type { EventKind } from '../model/events';
import type { GridDef } from '../model/engine';
import { runModelAsync } from '../model/client';
import { useAttr } from '../models';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { field, h, numInput, select, toast } from './dom';
import { covers, drawings, eventRequest, eventSamples, guess, metresOf } from './eventsRequest';
import { icon } from './icons';
import { groundOver, type Plan } from './modelRequest';
import { keepUndo } from './undo';

export interface EventsHost { again(): void; draw(): void; grid(p: Plan, at: ReturnType<typeof covers>, reach: number): GridDef | string; reach(ref: string, team: string): number; show(): void }

export const fromEvents = (m: ModelEntry): EventSetup | null => readSetup((m.settings as { events?: unknown } | null)?.events);
export const rockColumns = () => state.fields().filter((f) => f.kind === 'categorical');
/** Open the setup of a model that was built before. */
export function openSetup(m: ModelEntry): boolean { const q = fromEvents(m); if (q) write({ ...q, model: m.id }); return !!q; }
let running: { cancel: () => void } | null = null, progress = { pct: 0, msg: '' }, bar: HTMLElement | null = null, open: string | null = null;

/** The setup is kept with the project settings as text, which every version of the app carries along untouched. */
const read = () => readSetup((state.project?.settings as Record<string, unknown> | undefined)?.events);
function write(s: EventSetup, label: string | null = null) {
  const p = state.project;
  if (!p) return;
  p.settings = { ...p.settings, ...{ events: JSON.stringify(s) } };
  state.touch();
  if (label) keepUndo(label);
}
/** Takes in codes that were logged since, and drops those that are gone. */
function current(host: EventsHost): EventSetup | null {
  const cols = rockColumns(), old = read();
  if (!cols.length) return null;
  const s = old && cols.some((f) => f.ref === old.ref) ? old : start(cols.find((f) => f.ref === state.colorBy)?.ref ?? cols[0].ref, 'all', host);
  const met = metresOf(s.ref, s.team), known = new Set([...s.list.flatMap((e) => [e.code, ...(e.also ?? [])]), ...s.out]), fresh = [...met.keys()].filter((c) => !known.has(c));
  const list = s.list.flatMap((e): EventRow[] => { if (e.kind === 'fault' || !met.size) return [e]; const all = [e.code, ...(e.also ?? [])].filter((c) => met.has(c)); return all.length ? [{ ...e, code: all[0], also: all.length > 1 ? all.slice(1) : undefined }] : []; });
  return { ...s, list: settle([...fresh.map((code): EventRow => ({ code, kind: 'layer' })), ...list]) };
}
const start = (ref: string, team: string, host: EventsHost): EventSetup => ({ ref, team, list: guess(ref, team), out: [], reach: host.reach(ref, team), res: 'standard' });

export function eventsPanel(host: EventsHost): HTMLElement {
  const el = h('div', { class: 'tool-body events' }, h('div', { class: 'tool-head' }, h('p', null, 'Put the rocks in the order they formed. The model plays the events back, from the oldest up.')));
  const s = current(host);
  if (!s) { el.append(h('div', { class: 'hint' }, 'Import logging with a rock code first.')); return el; }
  const change = (next: EventSetup, label = 'Order of events') => { write(next, label); host.again(); }, put = (list: EventRow[]) => change({ ...s, list: settle(list) }), set = (i: number, patch: Partial<EventRow>) => put(s.list.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  const made = state.models.filter((m) => fromEvents(m)), mine = made.find((m) => m.id === s.model) ?? null, cols = rockColumns(), sets = state.holeSets.filter((q) => state.setCount(q.id));
  if (made.length) el.append(field('Model', select([...made.map((m) => ({ value: m.id, label: m.name })), { value: '', label: 'New model' }], mine?.id ?? '', (v) => { const m = made.find((q) => q.id === v), q = m && fromEvents(m); if (q) state.showModel(v); change({ ...(q ?? s), model: v || undefined }); })));
  if (cols.length > 1) el.append(field('Rock column', select(cols.map((f) => ({ value: f.ref, label: f.label })), s.ref, (v) => { open = null; change({ ...start(v, s.team, host), res: s.res, size: s.size }); })));
  if (sets.length > 1) el.append(field('Holes used', select([{ value: 'all', label: 'All holes together' }, ...sets.map((q) => ({ value: q.id, label: q.name }))], sets.some((q) => q.id === s.team) ? s.team : 'all', (v) => change({ ...start(s.ref, v, host), res: s.res, size: s.size }))));

  const colours = state.project!.style.categoryColors[s.ref] ?? {}, met = metresOf(s.ref, s.team), draws = drawings(), rocks = s.list.filter((e) => e.kind !== 'fault');
  const row = (e: EventRow, i: number): HTMLElement => {
    const fault = e.kind === 'fault', id = fault ? `f:${e.name}` : e.code, last = i === s.list.length - 1, on = open === id, name = nameOf(e), len = [e.code, ...(e.also ?? [])].reduce((t, c) => t + (met.get(c) ?? 0), 0);
    const go = (by: 1 | -1, label: string, ico: 'up' | 'down', off: boolean) => h('button', { class: 'icon-btn', title: label, 'aria-label': `${name}: ${label}`, disabled: off, onclick: () => put(shift(s.list, i, by)) }, icon(ico, 14));
    const head = h('div', { class: 'event-head' },
      fault ? h('span', { class: 'fault-mark' }) : h('span', { class: 'swatch', style: `background:${colours[e.code] ?? '#999'}` }),
      h('b', { title: name }, name), h('span', { class: 'hint' }, fault ? '' : `${Math.round(len).toLocaleString('en-US')} m`),
      go(-1, 'Younger', 'up', i === 0), go(1, 'Older', 'down', last || (fault && i === s.list.length - 2)),
      h('button', { class: `icon-btn ${on ? 'on' : ''}`, title: 'More about it', 'aria-label': `More about ${name}`, 'aria-expanded': String(on), onclick: () => { open = on ? null : id; host.again(); } }, icon('settings', 15)));
    const kind = fault ? null : last ? h('div', { class: 'hint' }, 'Oldest rock: fills everything that is left') : select(KINDS.map((k) => ({ value: k.value, label: k.label })), e.kind, (v) => set(i, { kind: v as EventKind }), { 'aria-label': `What ${name} is` });
    const box = h('div', { class: `event ${fault ? 'fault' : ''}` }, head, kind), l = draws.find((q) => q.id === e.lines), notes = [e.also?.length ? `With ${e.also.join(', ')}` : '', l ? `Follows ${l.name}` : '', e.dip !== undefined ? `Dips ${e.dip}° to ${String(Math.round(e.dipDir ?? 0)).padStart(3, '0')}°` : '', fault && e.code ? `Logged as ${e.code}` : ''].filter(Boolean);
    if (!on && notes.length) box.append(h('div', { class: 'hint' }, notes.join('. ')));
    if (!on && fault && !l && !e.code && e.dip === undefined) box.append(h('div', { class: 'hint warn-text' }, 'Choose what shows where it is.'));
    if (!on) return box;
    if (!last && !fault) box.append(h('div', { class: 'hint' }, KINDS.find((k) => k.value === e.kind)?.what ?? ''));
    if (fault) { const n = h('input', { type: 'text', value: name }); n.addEventListener('change', () => { const v = n.value.trim(); if (!v || s.list.some((q, k) => k !== i && q.kind === 'fault' && q.name === v)) { n.value = name; return; } open = `f:${v}`; set(i, { name: v }); }); box.append(field('Name', n)); }
    if (!last) box.append(field(fault ? 'Drawn as' : 'Also follow a drawing', select([{ value: '', label: draws.length ? 'None' : 'Nothing is drawn yet' }, ...draws.map((q) => ({ value: q.id, label: q.name }))], l?.id ?? '', (v) => set(i, { lines: v || undefined })), e.kind === 'intrusion' ? 'Closed outlines around the body.' : fault ? 'One line on a section is enough. Two show which way it runs.' : undefined),
      h('button', { class: 'btn link', onclick: () => host.draw() }, 'Draw it now'));
    if (fault) box.append(field('Logged as', select([{ value: '', label: 'Not logged' }, ...[...met.keys()].map((c) => ({ value: c, label: c }))], e.code, (v) => set(i, { code: v })), 'The middle of each logged zone is on the fault.'));
    if (!last && e.kind !== 'intrusion') {
      const deg = (v: number | undefined, key: 'dip' | 'dipDir', hint: string, most: number) => { const b = h('input', { type: 'number', min: '0', max: String(most), step: 'any', value: v === undefined ? '' : String(v), placeholder: hint }); b.addEventListener('change', () => { const q = parseFloat(b.value), n = Number.isFinite(q) ? Math.max(0, Math.min(most, q)) : undefined; set(i, n === undefined ? { dip: undefined, dipDir: undefined } : key === 'dip' ? { dip: n, dipDir: e.dipDir ?? 0 } : { dipDir: n, dip: e.dip ?? 90 }); }); return b; };
      box.append(h('div', { class: 'row2' }, field('Dip, °', deg(e.dip, 'dip', 'Found', 90)), field('Towards, °', deg(e.dip === undefined ? undefined : e.dipDir, 'dipDir', 'Found', 360))));
    }
    if (!fault && rocks.length > 2) box.append(field('Same rock as', select([{ value: '', label: 'No other' }, ...rocks.filter((q) => q !== e).map((q) => ({ value: q.code, label: q.code }))], '', (v) => { if (v) { open = null; put(merge(s.list, i, v)); } }), 'Both are then modelled as one rock.'));
    if (e.also?.length) box.append(h('button', { class: 'btn link', onclick: () => put([...s.list.slice(0, i), { ...e, also: undefined }, ...e.also!.map((code): EventRow => ({ code, kind: e.kind === 'base' ? 'layer' : e.kind })), ...s.list.slice(i + 1)]) }, `Separate ${e.also.join(', ')} again`));
    if (fault || rocks.length > 2) box.append(h('button', { class: 'btn link danger-text', onclick: () => { open = null; change({ ...s, list: settle(s.list.filter((_, k) => k !== i)), out: fault ? s.out : [...s.out, e.code, ...(e.also ?? [])] }); } }, fault ? 'Remove this fault' : 'Leave out: this code says nothing about the rock'));
    return box;
  };
  el.append(h('div', { class: 'event-list' }, h('div', { class: 'event-end' }, 'Youngest'), ...s.list.map(row), h('div', { class: 'event-end' }, 'Oldest')));
  if (s.out.length) el.append(h('div', { class: 'hint' }, 'Left out: ', ...s.out.flatMap((c, i) => [i ? ', ' : '', h('button', { class: 'btn link', title: 'Put it back', onclick: () => change({ ...s, out: s.out.filter((q) => q !== c), list: settle([{ code: c, kind: 'layer' }, ...s.list]) }) }, c)])));
  el.append(h('div', { class: 'btn-row' },
    h('button', { class: 'btn small', onclick: () => { let i = 1; while (s.list.some((e) => e.name === `Fault ${i}`)) i++; open = `f:Fault ${i}`; put([{ kind: 'fault', code: '', name: `Fault ${i}` }, ...s.list]); } }, 'Add a fault'),
    h('button', { class: 'btn small', onclick: () => { open = null; put([...s.list.filter((e) => e.kind === 'fault'), ...guess(s.ref, s.team).filter((e) => !s.out.includes(e.code))]); toast('Order guessed again from the logging', 'info'); } }, 'Guess the order')));
  if (!read()) el.append(h('div', { class: 'hint' }, 'This order is a first guess from which rock lies above which. Check it before you build.'));

  el.append(field('Blocks', select([{ value: 'draft', label: 'Automatic, draft (fast)' }, { value: 'standard', label: 'Automatic, standard' }, { value: 'fine', label: 'Automatic, fine (slower)' }, { value: 'size', label: 'My own size' }], s.size ? 'size' : s.res, (v) => change(v === 'size' ? { ...s, size: [10, 10, 5] } : { ...s, size: undefined, res: v as EventSetup['res'] }))));
  if (s.size) el.append(h('div', { class: 'row3' }, ...(['East, m', 'North, m', 'Height, m'].map((label, k) => field(label, numInput(s.size![k], (v) => { if (v > 0) { const z = [...s.size!] as [number, number, number]; z[k] = Math.max(0.25, v); change({ ...s, size: z }); } }, { min: '0.25' }))))));
  el.append(field('Reach, m', numInput(s.reach, (v) => { if (v > 0) change({ ...s, reach: v }); }, { min: '1' }), 'How far from the holes and lines there is still rock in the model.'));
  if (running) {
    bar = h('div', { class: 'progress' }, h('div', { class: 'bar', style: `width:${progress.pct}%` }), h('span', { class: 'msg' }, progress.msg));
    el.append(bar, h('button', { class: 'btn', onclick: () => { running?.cancel(); running = null; host.again(); } }, 'Cancel'));
  } else el.append(h('button', { class: 'btn primary', disabled: rocks.length < 2, onclick: () => void build(s, mine, host) }, rocks.length < 2 ? 'Needs at least two rocks' : mine ? `Build ${mine.name} again` : 'Build the geology model'));
  const notes = mine?.attrs.find((a) => a.meta.field === s.ref)?.result?.notes;
  if (mine && notes?.length && !running) el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, mine.name), ...notes.map((t, i) => h('div', { class: i ? 'hint warn-text' : 'hint' }, t))));
  return el;
}

async function build(s: EventSetup, old: ModelEntry | null, host: EventsHost) {
  const p = state.project, q = eventSamples(s);
  if (!p || running) return;
  const plan: Plan = { fields: [s.ref], res: s.res, blocks: s.size ? 'size' : 'auto', blockSize: s.size?.[0] ?? 5, ...(s.size ? { blockY: s.size[1], blockZ: s.size[2] } : {}), holePrefix: '', team: s.team, per: {} };
  const grid = host.grid(plan, covers(q), s.reach);
  if (typeof grid === 'string') { toast(grid, 'error', 7000); return; }
  const t0 = performance.now(), job = runModelAsync(eventRequest(s, q, grid, groundOver(grid)), (pct, msg) => { progress = { pct, msg }; if (bar?.isConnected) { (bar.firstElementChild as HTMLElement).style.width = `${pct}%`; bar.lastElementChild!.textContent = msg; } }), me = { cancel: job.cancel };
  running = me; progress = { pct: 0, msg: 'Starting' }; host.again();
  try {
    const result = await job.promise;
    if (running !== me) return; // cancelled meanwhile
    running = null;
    if (state.project !== p) return;
    const f = state.field(s.ref)!, m: ModelEntry = old && state.models.includes(old) ? old : { id: newId(), kind: 'geology', name: freeName(), visible: false, attrs: [], result: null, meta: null, settings: null, summary: '' };
    if (m !== old) state.models.push(m);
    const setup = { ...s, model: m.id };
    m.attrs = [{ kind: 'geology', result, meta: { field: s.ref, label: f.label, unit: '', sg: 0, method: 'Order of events' } }];
    m.settings = { ...plan, events: setup };
    m.summary = `Built from an order of ${s.list.length} events and ${q.holes} holes, blocks of ${[grid.dx, grid.dy, grid.dz].map((v) => +v.toFixed(2)).join(' × ')} m`;
    write(setup);
    useAttr(m, s.ref);
    state.showModel(m.id);
    keepUndo(m.name);
    host.show();
    toast(`${m.name} is ready, ${((performance.now() - t0) / 1000).toFixed(1)} s. ${result.notes?.[0] ?? ''}`, 'ok', 7000);
  } catch (e) {
    if (running !== me) return;
    running = null;
    toast(`Model failed: ${e instanceof Error ? e.message : String(e)}`, 'error', 7000);
  }
  host.again();
}
function freeName() { let n = 'Geology model', i = 2; while (state.models.some((m) => m.name === n)) n = `Geology model ${i++}`; return n; }
