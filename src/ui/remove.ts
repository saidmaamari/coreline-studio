// Delete whatever is selected, from anywhere, with undo.
import { state, type Target } from '../state';
import { areaKey, mapKey, modelKey, setIdOf, setKey, type DataKey } from '../core/arrange';
import type { LinesLayer, PointsLayer } from '../core/types';
import { itemsOfAll, withoutItems, type Piece } from '../io/parts';
import { sheetOf } from '../properties';
import { h, modal, toast } from './dom';
import { keepUndo, redoLast, undoLast } from './undo';

type Removed = { label: string } | null;

/** Only the newest deletion offers Undo, so the button always means what it says. */
export const clearOffers = () => document.querySelectorAll('.toast-act').forEach((b) => b.parentElement?.remove());

function done(label: string, word = 'deleted') {
  state.setTargets([]);
  state.touch();
  keepUndo(label);
  toast(`${label} ${word}`, 'info', 7000, { label: 'Undo', run: undoLast });
}

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Words for a mixed selection: "3 drill holes, 1 area". */
export function describe(list: Target[]): string {
  const names: Record<Target['kind'], [string, string]> = { hole: ['drill hole', 'drill holes'], set: ['set of holes', 'sets of holes'], planned: ['planned hole', 'planned holes'], area: ['area', 'areas'], layer: ['layer', 'layers'], model: ['block model', 'block models'], section: ['section line', 'section lines'], structures: ['structures', 'structures'], allPlanned: ['set of planned holes', 'sets of planned holes'] };
  const kinds = [...new Set(list.map((t) => t.kind))];
  const dug = list.filter((t) => t.kind === 'area').every((t) => 'id' in t && state.areas.find((a) => a.id === t.id)?.dig);
  return kinds.map((k) => { const [one, many] = k === 'area' && dug ? ['dig block', 'dig blocks'] : names[k]; return count(list.filter((t) => t.kind === k).length, one, many); }).join(', ');
}

function take(t: Target): Removed {
  const p = state.project!;
  switch (t.kind) {
    case 'section': {
      if (!state.section) return null;
      const p = state.project!, id = state.section.id, saved = p.sections?.find((q) => q.id === id);
      if (saved) p.sections = p.sections!.filter((q) => q !== saved);
      state.section = null; state.emit('section');
      return { label: saved?.name ?? 'Section' };
    }
    case 'area': {
      const a = state.areas.find((q) => q.id === t.id);
      if (!a) return null;
      p.areas = state.areas.filter((x) => x !== a);
      state.emit('mine');
      return { label: a.name };
    }
    case 'layer': {
      const l = state.mapLayers.find((q) => q.id === t.id);
      if (!l) return null;
      state.removeMapLayer(l.id);
      return { label: l.name };
    }
    case 'model': {
      const m = state.models.find((q) => q.id === t.id);
      if (!m) return null;
      state.removeModel(m.id);
      return { label: m.name };
    }
    case 'set': {
      const q = state.holeSets.find((x) => x.id === t.id);
      if (!q) return null;
      p.holeSets = state.holeSets.filter((x) => x !== q);
      state.emit('arrange');
      return { label: q.name };
    }
    case 'structures': {
      if (!p.structures) return null;
      state.setStructures(undefined);
      return { label: 'Structures' };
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
  return { label: gone.length === 1 ? gone[0].name : count(gone.length, 'planned hole') };
}

function takeHoles(ids: Set<string>): Removed {
  const p = state.project!;
  if (!ids.size) return null;
  const keep = <T extends { holeId: string }>(l: T[]) => l.filter((x) => !ids.has(x.holeId));
  p.collars = keep(p.collars); p.surveys = keep(p.surveys);
  for (const t of p.tables) t.rows = keep(t.rows);
  if (p.structures) p.structures = { ...p.structures, rows: keep(p.structures.rows) };
  if (p.photos) p.photos = keep(p.photos);
  state.selectedHole = null;
  state.dataChanged();
  return { label: ids.size === 1 ? [...ids][0] : count(ids.size, 'drill hole') };
}

/** Parts of files that are selected and could go on their own. A pit design is one thing. */
function partsIn(list: Target[]): { l: LinesLayer | PointsLayer; parts: Piece[] }[] {
  return list.flatMap((t): { l: LinesLayer | PointsLayer; parts: Piece[] }[] => {
    const l = t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id) : undefined, parts = l ? state.partsOf(l.id) : [];
    if (!parts.length) return [];
    if (l?.kind === 'points') return parts.length < l.rows.length ? [{ l, parts }] : [];
    return l?.kind === 'lines' && !l.pit && itemsOfAll(l, parts).length < l.starts.length - 1 ? [{ l, parts }] : [];
  });
}
/** One solid of a file was clicked, and Delete pressed: is it that solid, or the file? Returns false when there is nothing to ask. */
function askParts(list: Target[], whole: () => void): boolean {
  const some = partsIn(list), one = some.length === 1 && some[0].parts.length === 1;
  if (!some.length) return false;
  const others = list.filter((t) => t.kind !== 'layer' || !some.some((q) => q.l.id === t.id)), names = some.map((q) => q.l.name).join(' and '), what = one ? (sheetOf([{ kind: 'layer', id: some[0].l.id }])?.title ?? 'This part') : 'The parts you selected';
  modal('Delete only this, or the whole file?', h('div', null, `${what}: ${one ? 'it is' : 'they are'} part of ${names}.${others.length ? ` ${describe(others)[0].toUpperCase()}${describe(others).slice(1)} will be deleted too.` : ''}`), [
    { label: 'Cancel', onClick: () => {} },
    { label: some.length > 1 ? 'The whole files' : 'The whole file', danger: true, onClick: whole },
    { label: one ? 'Only this' : 'Only these', primary: true, onClick: () => {
      for (const { l, parts } of some) {
        if (l.kind === 'points') { const gone = new Set(parts.map((q) => q.row)); state.updateMapLayer(l.id, { rows: l.rows.filter((_, i) => !gone.has(i)) }); } else state.updateMapLayer(l.id, withoutItems(l, itemsOfAll(l, parts)));
      }
      if (others.length) removeTargets(others); else done(one ? what : `Parts of ${names}`);
    } },
  ]);
  return true;
}

/** `also`: something more to do once the user has agreed. */
export function removeTargets(list: Target[], also: () => void = () => {}, word?: string) {
  const p = state.project;
  if (!p) return;
  if (!list.length) { toast('Click something first, then press Delete', 'info', 2200); return; }
  if (list === state.targets && askParts(list, () => removeTargets([...list], also, word))) return;
  const whole = new Set(list.flatMap((t) => (t.kind === 'set' ? [t.id] : []))), named = new Set(list.flatMap((t) => (t.kind === 'hole' ? [t.id] : [])));
  const holes = new Set(p.collars.filter((c) => named.has(c.holeId) || whole.has(setIdOf(c))).map((c) => c.holeId));
  // A dataset without collars yet still has samples: those of holes that nothing else knows.
  if ([...whole].some((id) => !state.setCount(id))) { const known = new Set(p.collars.map((c) => c.holeId)); for (const r of [...p.surveys, ...p.tables.flatMap((t) => t.rows)]) if (!known.has(r.holeId)) holes.add(r.holeId); }
  const only = list.length === 1 && list[0].kind === 'set' ? state.holeSets.find((q) => whole.has(q.id))?.name : undefined;
  const run = () => {
    const out = [takeHoles(holes), takePlanned(list), ...list.map(take)].filter((x): x is NonNullable<Removed> => !!x);
    also();
    if (out.length) done(only ?? (out.length === 1 ? out[0].label : describe(list)), word);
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
  const p = state.project, l = state.layers.find((q) => q.id === id);
  if (!p || !l) return;
  const take = () => { p.layers = state.layers.filter((x) => x !== l); state.emit('arrange'); };
  if (!keys.length) { take(); done(l.name, 'removed'); return; }
  modal(`Remove the layer ${l.name}?`, h('div', null, `It holds ${count(keys.length, 'dataset')}.`), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Delete the data too', danger: true, onClick: () => removeTargets(keys.flatMap((k) => targetOf(k) ?? []), take) },
    { label: 'Remove the layer, keep the data', primary: true, onClick: () => { take(); done(l.name, 'removed'); } },
  ]);
}

export const isTyping = (el: HTMLElement) => el.isContentEditable || !!el.closest?.('textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])');

/** Delete, Backspace, Escape, and Ctrl/Cmd with Z or Y, except while typing or in a dialog. `busy`: something else owns the keys. `back`: Escape with nothing selected. */
export function bindDeleteKeys(targets: () => Target[], busy: () => boolean, back: () => void = () => {}) {
  document.addEventListener('keydown', (e) => {
    if (!state.project || isTyping(e.target as HTMLElement) || document.querySelector('.modal-wrap, .menu') || busy()) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat) removeTargets(targets());
    } else if (e.key === 'Escape') { if (state.targets.length) state.setTargets([]); else back(); }
    else if ((e.metaKey || e.ctrlKey) && !e.altKey && /^[zy]$/i.test(e.key)) { e.preventDefault(); if (e.shiftKey || e.key.toLowerCase() === 'y') redoLast(); else undoLast(); }
  });
}
