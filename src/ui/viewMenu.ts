// The short menu of a right-click that did not move, the same on the map, in 3D and on sections.
import { areaKey, mapKey, modelKey, setKey } from '../core/arrange';
import { crossing, through } from '../core/sections';
import type { P3 } from '../core/ruler';
import { state, type Target } from '../state';
import * as edit from './edit';
import { menuAt, type MenuItem } from './menu';
import { describe } from './remove';

export interface Spot { /** Pixels in the window. */ x: number; y: number; /** What is there. */ hit: Target | null; /** The place in the ground. */ p: P3 | null }
export interface ViewMenuHost {
  measure(p: P3): void;
  /** Fill the view with this, or with everything. */
  zoom(all: boolean): void;
  section(): void;
  /** On a cross-section, the new one goes across it. */
  across(): boolean;
  /** Open the settings of a row in the layer list. */
  reveal(key: string): void;
  log(): void; planned(): void;
}

export function nameOf(t: Target): string {
  if (t.kind === 'hole') return t.id;
  if (t.kind === 'section') return state.project?.sections?.find((q) => q.id === state.section?.id)?.name ?? 'Section line';
  const all: { id: string; name: string }[] = t.kind === 'set' ? state.holeSets : t.kind === 'area' ? state.areas : t.kind === 'planned' ? state.planned : t.kind === 'layer' ? state.mapLayers : t.kind === 'model' ? state.models : [];
  return ('id' in t && all.find((q) => q.id === t.id)?.name) || describe([t]);
}
/** The row in the layer list that holds the settings of this thing. */
const rowOf = (t: Target): string | null => (t.kind === 'hole' ? setKey(state.setOf(t.id)) : t.kind === 'set' ? setKey(t.id) : t.kind === 'area' ? areaKey(t.id) : t.kind === 'layer' ? mapKey(t.id) : t.kind === 'model' ? modelKey(t.id) : null);

/** Put a section through a place: beside the one on screen, or at right angles to it. The saved one stays as it was. */
export function sectionHere(p: P3, across: boolean) {
  const base = state.section ?? state.defaultSection();
  if (!base) return;
  state.section = across ? crossing(base, p[0], p[1]) : through(base, p[0], p[1]);
  state.emit('section');
}

export function openViewMenu(at: Spot, host: ViewMenuHost) {
  if (!state.project) return;
  const { hit, p } = at;
  // A click on something that is already selected with others is about all of them.
  if (hit && !state.isTarget(hit.kind, 'id' in hit ? hit.id : undefined)) state.pick(hit);
  const list = hit ? state.targets : [], one = list.length === 1 ? list[0] : null, items: MenuItem[] = [];
  const shows = list.filter((t) => t.kind !== 'section'), set = one?.kind === 'hole' ? state.holeSets.find((q) => q.id === state.setOf(one.id))?.name : undefined, whole = set ? `All of ${set}` : one?.kind === 'planned' ? 'All planned holes' : undefined;
  if (shows.length) items.push({ label: 'Isolate', hint: whole, icon: 'isolate', run: edit.isolate }, { label: 'Hide', hint: whole, icon: 'hide', run: edit.hide });
  if (list.length) items.push({ label: 'Zoom to it', icon: 'fitSel', run: () => host.zoom(false) });
  if (p) items.push({ label: 'Measure from here', icon: 'measure', run: () => host.measure(p) });
  if (p && state.extent()) items.push({ label: host.across() ? 'Section across here' : 'Section here', icon: 'section', run: () => { sectionHere(p, host.across()); host.section(); } });
  if (p && Number.isFinite(p[2])) { const z = Math.round(p[2] * 10) / 10; items.push({ label: 'Working plane here', hint: `${z} m`, icon: 'level', run: () => state.setWorkZ(z) }); }
  if (one?.kind === 'hole') items.push({ label: 'Hole log', icon: 'log', run: host.log });
  const row = one && rowOf(one);
  if (one?.kind === 'planned') items.push({ label: 'Properties', icon: 'settings', run: host.planned });
  else if (row) items.push({ label: 'Properties', hint: set, icon: 'settings', run: () => host.reveal(row) });
  if (!list.length) {
    items.push({ label: 'Fit all', icon: 'fit', run: () => host.zoom(true) });
    if (edit.anyHidden()) items.push({ label: 'Show all', icon: 'showAll', run: edit.showAll });
  }
  menuAt(at.x, at.y, one ? nameOf(one) : list.length ? describe(list) : null, items);
}
