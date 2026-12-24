// Delete whatever is selected, from anywhere, with undo.
import { state, type Target } from '../state';
import { areaKey, mapKey, modelKey, setIdOf, setKey, type DataKey } from '../core/arrange';
import { h, modal, toast } from './dom';

const undo: { project: string; label: string; back: () => void }[] = [];
type Removed = { label: string; back: () => void } | null;

/** Only the newest deletion offers Undo, so the button always means what it says. */
export const clearOffers = () => document.querySelectorAll('.toast-act').forEach((b) => b.parentElement?.remove());

/** Keep the way back of a change, for Ctrl/Cmd+Z and the Undo tool. */
export function keepUndo(label: string, back: () => void) {
  undo.push({ project: state.project!.id, label, back });
  if (undo.length > 20) undo.shift();
  clearOffers();
}
export const canUndo = () => undo.some((u) => u.project === state.project?.id);

function done(label: string, back: () => void, word = 'deleted') {
  keepUndo(label, back);
  state.setTargets([]);
  state.touch();
  toast(`${label} ${word}`, 'info', 7000, { label: 'Undo', run: undoLast });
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
  const names: Record<Target['kind'], [string, string]> = { hole: ['drill hole', 'drill holes'], set: ['set of holes', 'sets of holes'], planned: ['planned hole', 'planned holes'], area: ['area', 'areas'], layer: ['layer', 'layers'], model: ['block model', 'block models'], section: ['section line', 'section lines'], structures: ['structures', 'structures'], allPlanned: ['set of planned holes', 'sets of planned holes'] };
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
    case 'set': {
      const i = state.holeSets.findIndex((q) => q.id === t.id), q = state.holeSets[i];
      if (!q) return null;
      p.holeSets = state.holeSets.filter((x) => x !== q);
      state.emit('arrange');
      return { label: q.name, back: () => { p.holeSets = putBack(state.holeSets.filter((x) => x.id !== q.id), q, i); state.emit('arrange'); } };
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

/** `also`: something more to do once the user has agreed; it returns its own way back. */
export function removeTargets(list: Target[], also: () => () => void = () => () => {}, word?: string) {
  const p = state.project;
  if (!p) return;
  if (!list.length) { toast('Click something first, then press Delete', 'info', 2200); return; }
  const whole = new Set(list.flatMap((t) => (t.kind === 'set' ? [t.id] : []))), named = new Set(list.flatMap((t) => (t.kind === 'hole' ? [t.id] : [])));
  const holes = new Set(p.collars.filter((c) => named.has(c.holeId) || whole.has(setIdOf(c))).map((c) => c.holeId));
  // A dataset without collars yet still has samples: those of holes that nothing else knows.
  if ([...whole].some((id) => !state.setCount(id))) { const known = new Set(p.collars.map((c) => c.holeId)); for (const r of [...p.surveys, ...p.tables.flatMap((t) => t.rows)]) if (!known.has(r.holeId)) holes.add(r.holeId); }
  const only = list.length === 1 && list[0].kind === 'set' ? state.holeSets.find((q) => whole.has(q.id))?.name : undefined;
  const run = () => {
    const out = [takeHoles(holes), takePlanned(list), ...list.map(take)].filter((x): x is NonNullable<Removed> => !!x);
    const undoAlso = also();
    if (out.length) done(only ?? (out.length === 1 ? out[0].label : describe(list)), () => { [...out].reverse().forEach((o) => o.back()); undoAlso(); }, word);
  };
  if (!holes.size) { run(); return; }
  // Drill holes are measured data, so they are the one thing that asks first.
  const n = p.tables.reduce((s, t) => s + t.rows.filter((r) => holes.has(r.holeId)).length, 0), one = holes.size === 1;
  modal(only ? `Delete ${only}?` : one ? `Delete drill hole ${[...holes][0]}?` : `Delete ${holes.size} drill holes?`, h('div', null, `${only ? `${count(holes.size, 'drill hole')}. ` : ''}This removes ${one ? 'its collar' : 'their collars'}, surveys, ${n.toLocaleString('en-US')} sample and logging rows, and structures from this project.${!only && list.length > holes.size ? ' The other selected items go too.' : ''} Your files on disk are not touched.`), [
    { label: one ? 'Keep it' : 'Keep them', onClick: () => {} },
    { label: one ? 'Delete hole' : 'Delete holes', primary: true, onClick: run },
  ]);
}
export const removeTarget = (t: Target | null) => removeTargets(t ? [t] : []);

/** What Delete means for a dataset, by the way layers write it. */
export function targetOf(key: DataKey): Target | null {
  const i = key.indexOf(':'), id = key.slice(i + 1);
  if (i < 0) return key === 'planned' ? { kind: 'allPlanned' } : key === 'structures' ? { kind: 'structures' } : null;
  const at = (q: string) => q === key;
  return at(setKey(id)) ? { kind: 'set', id } : at(modelKey(id)) ? { kind: 'model', id } : at(mapKey(id)) ? { kind: 'layer', id } : at(areaKey(id)) ? { kind: 'area', id } : null;
}

/** Take a layer away. What is in it stays, unless the user says otherwise. `keys`: the datasets in it that still exist. */
export function removeLayer(id: string, keys: DataKey[]) {
  const p = state.project, i = state.layers.findIndex((l) => l.id === id), l = state.layers[i];
  if (!p || !l) return;
  const take = () => {
    p.layers = state.layers.filter((x) => x !== l); state.emit('arrange');
    return () => { l.items = l.items.filter((k) => !state.layerOf(k)); p.layers = putBack(state.layers, l, i); state.emit('arrange'); }; // what moved elsewhere meanwhile stays there
  };
  if (!keys.length) { done(l.name, take(), 'removed'); return; }
  modal(`Remove the layer ${l.name}?`, h('div', null, `It holds ${count(keys.length, 'dataset')}.`), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Delete the data too', danger: true, onClick: () => removeTargets(keys.flatMap((k) => targetOf(k) ?? []), take) },
    { label: 'Remove the layer, keep the data', primary: true, onClick: () => done(l.name, take(), 'removed') },
  ]);
}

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
