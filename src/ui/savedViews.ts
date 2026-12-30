// Saved views: keep what is on screen under a name, and bring it back.
import { copy, same } from '../core/history';
import { freeName } from '../core/sections';
import type { Looks, SavedView } from '../core/savedView';
import { state } from '../state';
import { newId } from '../store/db';
import { field, h, modal, toast } from './dom';
import { savedSections } from './sections';
import { keepUndo, undoLast } from './undo';

/** The parts of a view that the 3D view, the map and the section keep themselves. Set by the shell. */
export interface ViewHost {
  view(): SavedView['view'] | null; split(): boolean; looks(): Looks;
  stretch(): number; corridor(): boolean; ground(): boolean; box(): boolean; modelLook(id: string): { opacity: number; blocks: boolean };
  /** Go there. Everything in the project is already as the view wants it. */
  open(v: SavedView): void;
}
let host: ViewHost;
export const setViewHost = (q: ViewHost) => { host = q; };

export const savedViews = (): SavedView[] => state.project?.views ?? [];
/** Why nothing can be saved now, or null. */
export const cannotSaveView = (): string | null => (!state.project ? 'Open a project first.' : host.view() ? null : 'Go to the map, 3D or a section first.');

/** What is on screen now. */
export function takeView(id: string, name: string): SavedView {
  const s = state;
  return {
    id, name, view: host.view() ?? 'map', ...(host.split() ? { split: true } : {}), from: host.looks(), stretch: host.stretch(), ...(host.corridor() ? { corridor: true } : {}),
    level: s.picked && { ...s.picked }, ...(s.cut.on ? { cut: { above: s.cut.above, below: s.cut.below } } : {}), section: s.section && { ...s.section },
    colour: s.displayField, strip: s.secondary, holes: s.holesWithModel, hidden: [...s.hiddenClasses],
    models: s.shownModels.map((m) => ({ id: m.id, field: m.meta!.field, ...host.modelLook(m.id), ...(m.filters ? { filters: copy(m.filters) } : {}) })), lead: s.model ? s.activeModelId : null,
    sets: s.holeSets.filter((q) => !s.hiddenSets.has(q.id)).map((q) => q.id), areas: s.shownAreas.map((a) => a.id),
    layers: s.mapLayers.filter((l) => l.visible).map((l) => ({ id: l.id, ...(l.kind === 'lines' && l.hiddenGroups?.length ? { off: [...l.hiddenGroups] } : {}) })),
    planned: s.showPlanned, names: s.showLabels, ground: host.ground(), box: host.box(), structures: s.showStructures ? s.structureTypes().filter((t) => !s.hiddenStructureTypes.has(t)) : [], sectionLines: s.sectionLines,
    values: { on: s.showValues, fields: s.valueRefs && [...s.valueRefs], depths: s.valueDepths },
  };
}

/** Bring a view back. What it showed and is no longer there is left out, and said. */
export function openView(id: string) {
  const v = savedViews().find((q) => q.id === id), s = state;
  if (!v || !s.project) return;
  const known = (ref: string | null) => (ref && s.field(ref) ? ref : null), gone = [...v.models.map((m) => m.id).filter((q) => !s.models.some((m) => m.id === q)), ...v.layers.filter((l) => !s.mapLayers.some((q) => q.id === l.id)), ...v.areas.filter((a) => !s.areas.some((q) => q.id === a)), ...v.sets.filter((a) => !s.holeSets.some((q) => q.id === a))].length;
  s.setTargets([]);
  s.displayField = known(v.colour) ?? s.displayField; s.secondary = known(v.strip); s.holesWithModel = v.holes; s.hiddenClasses = new Set(v.hidden);
  for (const m of s.models) {
    const w = v.models.find((q) => q.id === m.id);
    m.visible = !!w;
    if (!w) continue;
    if (m.meta?.field !== w.field && m.attrs.some((a) => a.meta.field === w.field)) s.setAttr(m.id, w.field);
    if (!same(m.filters ?? [], w.filters ?? [])) m.filters = copy(w.filters);
  }
  if (v.lead && s.models.some((m) => m.id === v.lead)) s.activeModelId = v.lead;
  s.hiddenSets = new Set(s.holeSets.map((q) => q.id).filter((q) => !v.sets.includes(q)));
  for (const a of s.areas) a.hidden = !v.areas.includes(a.id);
  for (const l of s.mapLayers) { const w = v.layers.find((q) => q.id === l.id); l.visible = !!w; if (w && l.kind === 'lines') l.hiddenGroups = [...(w.off ?? [])]; }
  s.showPlanned = v.planned; s.showLabels = v.names; s.sectionLines = v.sectionLines;
  s.showStructures = v.structures.length > 0; if (s.showStructures) s.hiddenStructureTypes = new Set(s.structureTypes().filter((t) => !v.structures.includes(t)));
  s.showValues = v.values.on; s.valueRefs = v.values.fields && [...v.values.fields]; s.valueDepths = v.values.depths;
  // The saved section it belongs to may have been moved since; that one is not touched.
  if (v.section) { const q = savedSections().find((x) => x.id === v.section!.id); s.section = { ...v.section, id: q && (['cx', 'cy', 'azimuth', 'halfLength', 'halfWidth'] as const).every((k) => q[k] === v.section![k]) ? q.id : undefined }; }
  else if (s.section?.id) s.section = null; // one that was never saved stays
  s.cut = v.cut ? { on: true, ...v.cut } : { ...s.cut, on: false };
  if (v.level) s.setSlice(v.level.lo, v.level.hi); else s.clearSlice();
  for (const e of ['section', 'model', 'layers', 'mine', 'structures', 'view', 'style'] as const) s.emit(e);
  host.open(v);
  if (gone) toast(`${v.name}: ${gone === 1 ? 'one thing it showed is' : `${gone} things it showed are`} no longer in the project.`, 'info', 5000);
}

const nameFor = (name: string, not?: SavedView) => freeName(name.trim() || `View ${savedViews().length + 1}`, savedViews().filter((q) => q !== not).map((q) => q.name));
export function keepView(name = ''): SavedView | null {
  const p = state.project;
  if (!p || cannotSaveView()) return null;
  const v = takeView(newId(), nameFor(name));
  p.views = [...savedViews(), v];
  state.emit('arrange'); keepUndo(v.name);
  return v;
}
export function askView() {
  const why = cannotSaveView();
  if (why) { toast(why, 'info'); return; }
  const i = h('input', { type: 'text', value: nameFor('') });
  modal('Save this view', h('div', null, field('Name', i), h('p', { class: 'hint' }, 'Keeps where you look from, the level, the colours shown and what is switched on.')), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { const v = keepView(i.value); if (v) toast(`${v.name} saved. Find it under Saved views in the View tab, or in the layer list.`, 'ok', 5000); } }]);
  i.focus(); i.select();
}
export function renameView(id: string, name: string) { const v = savedViews().find((q) => q.id === id); if (!v || !name.trim()) return; v.name = nameFor(name, v); state.emit('arrange'); }
/** Make a saved view what is on screen now, under the same name. */
export function updateView(id: string) {
  const p = state.project, v = savedViews().find((q) => q.id === id), why = cannotSaveView();
  if (!p || !v) return;
  if (why) { toast(why, 'info'); return; }
  p.views = savedViews().map((q) => (q === v ? takeView(v.id, v.name) : q));
  state.emit('arrange'); keepUndo(v.name); toast(`${v.name} is now what you see`, 'ok', 5000, { label: 'Undo', run: undoLast });
}
export function removeViews(ids?: string[]) {
  const p = state.project, gone = savedViews().filter((q) => !ids || ids.includes(q.id));
  if (!p || !gone.length) return;
  p.views = savedViews().filter((q) => !gone.includes(q));
  const label = gone.length === 1 ? gone[0].name : `${gone.length} saved views`;
  state.emit('arrange'); keepUndo(label); toast(`${label} deleted`, 'info', 7000, { label: 'Undo', run: undoLast });
}
