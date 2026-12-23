// Delete whatever is selected, from anywhere, with undo.
import { state, type Target } from '../state';
import { h, modal, toast } from './dom';

const undo: { project: string; label: string; back: () => void }[] = [];
type Removed = { label: string; back: () => void } | null;

/** Only the newest deletion offers Undo, so the button always means what it says. */
export const clearOffers = () => document.querySelectorAll('.toast-act').forEach((b) => b.parentElement?.remove());

function done(label: string, back: () => void) {
  undo.push({ project: state.project!.id, label, back });
  if (undo.length > 20) undo.shift();
  clearOffers();
  state.setTargets([]);
  state.touch();
  toast(`${label} deleted`, 'info', 7000, { label: 'Undo', run: undoLast });
}

export function undoLast() {
  const u = undo.pop();
  clearOffers();
  if (!u) { toast('Nothing to undo', 'info', 1800); return; }
  if (u.project !== state.project?.id) { undo.length = 0; toast('Nothing to undo in this project', 'info', 1800); return; }
  u.back();
  state.touch();
  toast(`Undone: ${u.label}`, 'ok', 2500);
}

/** Put an item back where it was in its list. */
const putBack = <T,>(list: T[], item: T, i: number) => { const l = [...list]; l.splice(Math.min(i, l.length), 0, item); return l; };
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Words for a mixed selection: "3 drill holes, 1 area". */
export function describe(list: Target[]): string {
  const names: Record<Target['kind'], [string, string]> = { hole: ['drill hole', 'drill holes'], planned: ['planned hole', 'planned holes'], area: ['area', 'areas'], layer: ['layer', 'layers'], model: ['block model', 'block models'], section: ['section line', 'section lines'], structures: ['structures', 'structures'], allPlanned: ['set of planned holes', 'sets of planned holes'] };
  const kinds = [...new Set(list.map((t) => t.kind))];
  return kinds.map((k) => count(list.filter((t) => t.kind === k).length, ...names[k])).join(', ');
}

function take(t: Target): Removed {
  const p = state.project!;
  switch (t.kind) {
    case 'section': {
      const s = state.section;
      if (!s) return null;
      state.section = null; state.emit('section');
      return { label: 'Section', back: () => { state.section = s; state.emit('section'); } };
    }
    case 'area': {
      const i = state.areas.findIndex((a) => a.id === t.id), a = state.areas[i];
      if (!a) return null;
      const picked = state.compare.area === a.id;
      p.areas = state.areas.filter((x) => x !== a);
      if (picked) state.compare.area = '*';
      state.emit('mine');
      return { label: a.name, back: () => { p.areas = putBack(state.areas, a, i); if (picked) state.compare.area = a.id; state.emit('mine'); } };
    }
    case 'layer': {
      const i = state.mapLayers.findIndex((l) => l.id === t.id), l = state.mapLayers[i];
      if (!l) return null;
      state.removeMapLayer(l.id);
      return { label: l.name, back: () => { p.mapLayers = putBack(state.mapLayers, l, i); state.emit('layers'); } };
    }
    case 'model': {
      const i = state.models.findIndex((m) => m.id === t.id), m = state.models[i];
      if (!m) return null;
      const was = m.visible;
      state.removeModel(m.id);
      return { label: m.name, back: () => { state.models = putBack(state.models, m, i); if (was) state.showModel(m.id); else state.emit('model'); } };
    }
    case 'structures': {
      const d = p.structures;
      if (!d) return null;
      state.setStructures(undefined);
      return { label: 'Structures', back: () => state.setStructures(d) };
    }
    default: return null; // holes are taken together below
  }
}

function takePlanned(list: Target[]): Removed {
  const all = list.some((t) => t.kind === 'allPlanned'), ids = new Set(list.flatMap((t) => (t.kind === 'planned' ? [t.id] : [])));
  const before = state.planned, gone = before.filter((q) => all || ids.has(q.id));
  if (!gone.length) return null;
  state.project!.planned = before.filter((q) => !gone.includes(q));
  state.selectedPlanned = null; state.emit('mine');
  return { label: gone.length === 1 ? gone[0].name : count(gone.length, 'planned hole'), back: () => { const now = new Set(before.map((q) => q.id)); state.project!.planned = [...before, ...state.planned.filter((q) => !now.has(q.id))]; state.emit('mine'); } };
}

function takeHoles(ids: Set<string>): Removed {
  const p = state.project!;
  if (!ids.size) return null;
  const before = { collars: p.collars, surveys: p.surveys, rows: p.tables.map((t) => ({ t, rows: t.rows })), st: p.structures };
  const keep = <T extends { holeId: string }>(l: T[]) => l.filter((x) => !ids.has(x.holeId));
  p.collars = keep(p.collars); p.surveys = keep(p.surveys);
  for (const t of p.tables) t.rows = keep(t.rows);
  if (p.structures) p.structures = { ...p.structures, rows: keep(p.structures.rows) };
  state.selectedHole = null;
  state.dataChanged();
  return { label: ids.size === 1 ? [...ids][0] : count(ids.size, 'drill hole'), back: () => { p.collars = before.collars; p.surveys = before.surveys; for (const x of before.rows) x.t.rows = x.rows; p.structures = before.st; state.dataChanged(); } };
}

export function removeTargets(list: Target[]) {
  const p = state.project;
  if (!p) return;
  if (!list.length) { toast('Click something first, then press Delete', 'info', 2200); return; }
  const holes = new Set(list.flatMap((t) => (t.kind === 'hole' && p.collars.some((c) => c.holeId === t.id) ? [t.id] : [])));
  const run = () => {
    const out = [takeHoles(holes), takePlanned(list), ...list.map(take)].filter((x): x is NonNullable<Removed> => !!x);
    if (out.length) done(out.length === 1 ? out[0].label : describe(list), () => [...out].reverse().forEach((o) => o.back()));
  };
  if (!holes.size) { run(); return; }
  // Drill holes are measured data, so they are the one thing that asks first.
  const n = p.tables.reduce((s, t) => s + t.rows.filter((r) => holes.has(r.holeId)).length, 0), one = holes.size === 1;
  modal(one ? `Delete drill hole ${[...holes][0]}?` : `Delete ${holes.size} drill holes?`, h('div', null, `This removes ${one ? 'its collar' : 'their collars'}, surveys, ${n.toLocaleString('en-US')} sample and logging rows, and structures from this project.${list.length > holes.size ? ' The other selected items go too.' : ''} Your files on disk are not touched.`), [
    { label: one ? 'Keep it' : 'Keep them', onClick: () => {} },
    { label: one ? 'Delete hole' : 'Delete holes', primary: true, onClick: run },
  ]);
}
export const removeTarget = (t: Target | null) => removeTargets(t ? [t] : []);

export const isTyping = (el: HTMLElement) => el.isContentEditable || !!el.closest?.('textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])');

/** Delete, Backspace, Escape and Ctrl/Cmd+Z, except while typing or in a dialog. `busy`: something else owns the keys. `back`: Escape with nothing selected. */
export function bindDeleteKeys(targets: () => Target[], busy: () => boolean, back: () => void = () => {}) {
  document.addEventListener('keydown', (e) => {
    if (!state.project || isTyping(e.target as HTMLElement) || document.querySelector('.modal-wrap, .menu') || busy()) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) removeTargets(targets());
    } else if (e.key === 'Escape') { if (state.targets.length) state.setTargets([]); else back(); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undoLast(); }
  });
}
