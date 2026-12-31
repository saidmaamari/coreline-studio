// What can be done with whatever is selected. The right-click menus of the views and of the Layers list, and the Properties panel, share it.
import { areaKey, mapKey, modelKey, setKey } from '../core/arrange';
import { hasTable } from '../attributes';
import { closedIn } from '../io/solids';
import { state, type Target } from '../state';
import { openAttributes } from './attributesWindow';
import * as edit from './edit';
import type { MenuItem } from './menu';

export interface FeatureHost {
  /** Fill the view with what is selected, or with everything. */
  zoom(all: boolean): void;
  /** Open the Properties panel on the right. */
  properties(): void;
  /** Open the settings of a row in the layer list. */
  reveal(key: string): void;
  /** Volume, tonnes and grade of a solid, an area or a model. */
  volume(of: string): void;
  log(): void;
  /** Change planned holes in their tool. */
  planned(): void;
}

/** The row in the layer list that holds the settings of this thing. */
export const rowOf = (t: Target): string | null => (t.kind === 'hole' ? setKey(state.setOf(t.id)) : t.kind === 'set' ? setKey(t.id) : t.kind === 'area' ? areaKey(t.id) : t.kind === 'layer' ? mapKey(t.id) : t.kind === 'model' ? modelKey(t.id) : t.kind === 'allPlanned' ? 'planned' : t.kind === 'structures' ? 'structures' : null);

/** What the Query tool calls this, when it can measure it. */
export function askOf(t: Target | null): string | null {
  if (t?.kind === 'area') return `area:${t.id}`;
  if (t?.kind === 'model') return 'model';
  const l = t?.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id) : undefined;
  return l?.kind === 'lines' && closedIn(l).length ? `solid:${l.id}` : null;
}
/** The CAD layer that is meant, when one feature of a file is selected. */
const groupOf = (t: Target): string | undefined => { const l = t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id) : undefined, g = edit.groupsMeant(l); return l?.kind === 'lines' && g.length ? (g.length === 1 ? l.groupNames[g[0]] : `${g.length} CAD layers`) : undefined; };

/** Look at it: properties, table, volume. */
export function lookItems(host: FeatureHost): MenuItem[] {
  const list = state.targets, one = list.length === 1 ? list[0] : null, of = askOf(one), out: MenuItem[] = [];
  if (!list.length) return out;
  out.push({ label: 'Properties', icon: 'properties', run: host.properties });
  if (one && hasTable(one)) out.push({ label: 'Attribute table', icon: 'table', run: () => openAttributes(one, () => host.zoom(false), groupOf(one)) });
  if (of) out.push({ label: 'Volume and grade', icon: 'query', run: () => host.volume(of) });
  if (one?.kind === 'hole') out.push({ label: 'Hole log', icon: 'log', run: host.log });
  return out;
}
/** Show it alone, hide it, go to it. `off`: it is switched off now, so it can be shown. */
export function showItems(host: FeatureHost, off?: () => void): MenuItem[] {
  const shows = state.targets.filter((t) => t.kind !== 'section'), one = shows.length === 1 ? shows[0] : null;
  // Drill holes and planned holes are switched on and off together, and so are the features of a CAD layer.
  const set = one?.kind === 'hole' ? state.holeSets.find((q) => q.id === state.setOf(one.id))?.name : undefined, group = one ? groupOf(one) : undefined, file = one?.kind === 'layer' && !group && state.partsOf(one.id).length ? state.mapLayers.find((l) => l.id === one.id)?.name : undefined;
  const hint = set ? `All of ${set}` : one?.kind === 'planned' ? 'All planned holes' : group ? `All of ${group}` : file ? `All of ${file}` : undefined;
  return [
    ...(shows.length ? [{ label: 'Isolate', hint, icon: 'isolate' as const, line: true, run: edit.isolate }, off ? { label: 'Show', icon: 'showAll' as const, run: off } : { label: 'Hide', hint, icon: 'hide' as const, run: edit.hide }] : []),
    ...(state.targets.length ? [{ label: 'Zoom to it', icon: 'fitSel' as const, line: !shows.length, run: () => host.zoom(false) }] : []),
  ];
}
