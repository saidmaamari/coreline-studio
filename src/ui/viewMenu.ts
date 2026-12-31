// The short menu of a right-click that did not move, the same on the map, in 3D and on sections.
import { crossing, through } from '../core/sections';
import type { P3 } from '../core/ruler';
import type { Piece } from '../io/parts';
import { sheetOf } from '../properties';
import { state, type Target } from '../state';
import * as edit from './edit';
import { lookItems, rowOf, showItems, type FeatureHost } from './featureMenu';
import { menuAt, type MenuItem } from './menu';
import { describe } from './remove';

export interface Spot { /** Pixels in the window. */ x: number; y: number; /** What is there. */ hit: Target | null; /** The part of a file that was clicked. */ piece?: Piece; /** It is the ground itself, so a second click there lets go of it. */ ground?: boolean; /** The place in the ground. */ p: P3 | null }
export interface ViewMenuHost extends FeatureHost {
  measure(p: P3): void;
  section(): void;
  /** On a cross-section, the new one goes across it. */
  across(): boolean;
}

export function nameOf(t: Target): string {
  if (t.kind === 'hole') return t.id;
  if (t.kind === 'section') return state.project?.sections?.find((q) => q.id === state.section?.id)?.name ?? 'Section line';
  const all: { id: string; name: string }[] = t.kind === 'set' ? state.holeSets : t.kind === 'area' ? state.areas : t.kind === 'planned' ? state.planned : t.kind === 'layer' ? state.mapLayers : t.kind === 'model' ? state.models : [];
  return ('id' in t && all.find((q) => q.id === t.id)?.name) || describe([t]);
}
/** Put a section through a place: beside the one on screen, or at right angles to it. The saved one stays as it was. */
export function sectionHere(p: P3, across: boolean) {
  const base = state.section ?? state.defaultSection();
  if (!base) return;
  state.section = across ? crossing(base, p[0], p[1]) : through(base, p[0], p[1]);
  state.emit('section');
}

export function openViewMenu(at: Spot, host: ViewMenuHost) {
  if (!state.project) return;
  const { hit, p, piece } = at, id = hit && 'id' in hit ? hit.id : undefined;
  // A click on something that is already selected with others is about all of them.
  const has = !!hit && state.isTarget(hit.kind, id), mine = id ? state.partsOf(id) : [], same = !piece || (piece.at ? state.targets.length > 1 : !mine.length || mine.some((q) => q.group === piece.group && q.row === piece.row && (q.item === undefined || q.item === piece.item)));
  if (hit && !(has && same)) state.pick(hit, false, piece);
  if (!hit && state.targets.length) state.setTargets([]);
  const one = state.targets.length === 1 ? state.targets[0] : null, row = one && rowOf(one), items: MenuItem[] = [...lookItems(host), ...showItems(host)];
  if (p) items.push({ label: 'Measure from here', icon: 'measure', line: items.length > 0, run: () => host.measure(p) });
  if (p && state.extent()) items.push({ label: host.across() ? 'Section across here' : 'Section here', icon: 'section', run: () => { sectionHere(p, host.across()); host.section(); } });
  if (p && Number.isFinite(p[2])) { const z = Math.round(p[2] * 10) / 10; items.push({ label: 'Working plane here', hint: `${z} m`, icon: 'level', run: () => state.setWorkZ(z) }); }
  if (one?.kind === 'planned') items.push({ label: 'Change this hole', icon: 'pen', line: true, run: host.planned });
  if (row && one?.kind !== 'planned') items.push({ label: 'Colours and settings', icon: 'settings', line: true, run: () => host.reveal(row) });
  if (!state.targets.length) {
    items.push({ label: 'Fit all', icon: 'fit', line: items.length > 0, run: () => host.zoom(true) });
    if (edit.anyHidden()) items.push({ label: 'Show all', icon: 'showAll', run: edit.showAll });
  }
  menuAt(at.x, at.y, one ? (one.kind === 'layer' && state.partsOf(one.id).length ? sheetOf()?.title ?? nameOf(one) : nameOf(one)) : state.targets.length ? describe(state.targets) : null, items);
}
