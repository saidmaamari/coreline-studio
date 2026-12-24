// How the user keeps their data: layers they make and name, each holding any number of datasets of any kind.
// Nothing here decides what data is or what it is called; that is up to the user.
import type { Collar, HoleSet, Layer, Project } from './types';

/** A dataset in a layer: `set:<id>` (drill holes), `model:<id>`, `map:<id>` (CAD lines, elevation, photo), `area:<id>`, `planned` or `structures`. */
export type DataKey = string;
export const setKey = (id: string): DataKey => `set:${id}`;
export const modelKey = (id: string): DataKey => `model:${id}`;
export const mapKey = (id: string): DataKey => `map:${id}`;
export const areaKey = (id: string): DataKey => `area:${id}`;

/** Projects from before datasets had names know two fixed groups of holes; these stay their ids. */
export const setIdOf = (c: Collar): string => c.set ?? (c.team === 'gc' ? 'gc' : 'exp');

/** Give every hole a dataset, and put projects from the fixed-group version into layers that look the same but belong to the user. */
export function arrange(p: Project): void {
  const used = new Set(p.collars.map(setIdOf)), sets: HoleSet[] = (p.holeSets ??= []);
  for (const id of used) if (!sets.some((s) => s.id === id)) sets.push({ id, name: id === 'gc' ? 'Grade control holes' : id === 'exp' ? (used.has('gc') ? 'Exploration holes' : 'Drill holes') : 'Holes' });
  if (p.layers) return;
  p.layers = [];
  const models = (p.models ?? []) as { id: string; role?: string }[], gc = models.find((m) => m.role === 'gc'), reserve = models.find((m) => m.role === 'reserve');
  if (!used.has('gc') && !gc) return; // nothing was grouped, so nothing is grouped now
  const add = (id: string, name: string, items: (DataKey | false | undefined)[]) => { const list = items.filter((k): k is DataKey => !!k); if (list.length) p.layers!.push({ id, name, items: list }); };
  add('exp', 'Exploration', [used.has('exp') && setKey('exp'), !!p.structures && 'structures', reserve && modelKey(reserve.id)]);
  add('gc', 'Grade control', [!!p.planned?.length && 'planned', used.has('gc') && setKey('gc'), gc && modelKey(gc.id)]);
}

export const layerWith = (layers: Layer[], key: DataKey): Layer | null => layers.find((l) => l.items.includes(key)) ?? null;

/** Move datasets into a layer, or out of every layer with null. */
export function putIn(layers: Layer[], keys: DataKey[], layerId: string | null): void {
  for (const l of layers) l.items = l.items.filter((k) => !keys.includes(k));
  layers.find((l) => l.id === layerId)?.items.push(...keys);
}
