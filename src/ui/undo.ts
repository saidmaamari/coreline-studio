// Undo and redo for everything in the project. Every change passes through state.touch, so nothing has to register itself:
// a moment after the last change, what is different from before becomes one step.
import { DATA, History, restore, snap, type Part, type Step } from '../core/history';
import { state, type ModelEntry, type SectionDef } from '../state';
import { useAttr } from '../models';
import { toast } from './dom';
import { clearOffers } from './remove';

let history: History | null = null, of: object | null = null, due = 0, first = 0, held = false, busy = false;
const now = () => snap(state.project!, state.models, state.section);

const NAMES: Partial<Record<Part, string>> = { photos: 'Core photos', name: 'Project name', crs: 'Coordinate system', settings: 'Settings', benching: 'Benches and flitches', collars: 'Drill holes', surveys: 'Surveys', tables: 'Data tables', structures: 'Structures', qc: 'QA/QC', style: 'Colours and classes', areas: 'Outlines', planned: 'Planned holes', blasts: 'Blast patterns', mapLayers: 'Map layers', layers: 'Layers', holeSets: 'Layers', names: 'Names', sections: 'Sections', views: 'Saved views', months: 'Reconciliation', grid: 'Mine grid', pit: 'Best pit limit', schedule: 'Schedule', models: 'Block models', section: 'Section' };
/** What changed, in a word. Colours come along with almost everything, so they are named only when they changed alone. */
const nameOf = (p: Part[]) => { const l = p.filter((k) => k !== 'style'), n = [...new Set((l.length ? l : p).map((k) => NAMES[k] ?? k))]; return `Change to ${n.slice(0, 2).join(' and ').toLowerCase()}`; };

/** Take in what changed. `label`: the name of the step, when the caller knows it. */
function commit(label: string | null = null) {
  clearTimeout(due); due = 0;
  const p = state.project;
  if (!p) { history = of = null; return; }
  if (of !== p || !history) { of = p; history = new History(now()); state.emit('undo'); return; }
  const s = now();
  // Moving a section along is looking around. Drawing one or taking it away is a change.
  if (label === null && s.section && history.last.section) history.last = { ...history.last, section: s.section };
  const was = history.next;
  if (history.record(s, label, nameOf, Date.now(), !!was && first - was.at < 60) !== was || label) { clearOffers(); state.emit('undo'); }
}
/** Name the change that was just made, as one step of its own. */
export const keepUndo = (label: string) => commit(label);
export const canUndo = () => !!history?.canUndo || !!due;
export const canRedo = () => !!history?.canRedo && !due;

function go(s: Step, to: Step['before'], word: string, other: { label: string; run: () => void }) {
  busy = true;
  const had = new Set(state.models.map((m) => m.id)), out = restore({ p: state.project!, models: state.models, section: state.section }, s.parts, to), is = (...k: Part[]) => k.some((q) => s.parts.includes(q));
  if (is('models')) {
    state.models = out.models as ModelEntry[];
    for (const m of state.models) useAttr(m, m.meta?.field);
    const back = state.models.filter((m) => !had.has(m.id)), seen = back.find((m) => m.visible);
    if (back.length) state.activeModelId = (seen ?? back[0]).id;
    if (!state.models.some((m) => m.id === state.activeModelId)) state.activeModelId = state.models[state.models.length - 1]?.id ?? null;
  }
  state.section = out.section as SectionDef | null;
  // The section on screen follows the saved one it belongs to.
  if (is('sections') && state.section?.id) { const id = state.section.id, q = state.project!.sections?.find((x) => x.id === id); state.section = q ? { cx: q.cx, cy: q.cy, azimuth: q.azimuth, halfLength: q.halfLength, halfWidth: q.halfWidth, id } : { ...state.section, id: undefined }; }
  const gone = (t: (typeof state.targets)[number]) => (t.kind === 'hole' ? !state.project!.collars.some((c) => c.holeId === t.id) : t.kind === 'planned' ? !state.planned.some((q) => q.id === t.id) : t.kind === 'layer' ? !state.mapLayers.some((q) => q.id === t.id) : t.kind === 'model' ? !state.models.some((q) => q.id === t.id) : t.kind === 'section' ? !state.section : false);
  if (state.targets.some(gone)) state.setTargets(state.targets.filter((t) => !gone(t)));
  if (is(...DATA)) state.dataChanged();
  for (const [e, k] of [['style', ['style', 'models']], ['layers', ['mapLayers', 'style']], ['model', ['models', 'style']], ['arrange', ['layers', 'holeSets', 'names', 'mapLayers', 'models', 'views']], ['structures', ['structures', 'style']], ['section', ['section', 'sections']], ['level', ['benching']], ['photos', ['photos']], ['mine', ['planned', 'blasts', 'areas', 'settings', 'benching', 'months', 'pit', 'schedule']]] as [Parameters<typeof state.emit>[0], Part[]][]) if (is(...k)) state.emit(e);
  state.touch();
  clearTimeout(due); due = 0;
  history!.last = now(); // what restoring set up along the way is no step
  busy = false;
  state.emit('undo');
  toast(`${word}: ${s.label}`, 'ok', 4000, other);
}
export function undoLast() {
  if (due) commit();
  clearOffers();
  const s = history?.back();
  if (!s) { toast('Nothing to undo', 'info', 1800); return; }
  go(s, s.before, 'Undone', { label: 'Redo', run: redoLast });
}
export function redoLast() {
  if (due) commit();
  clearOffers();
  const s = history?.forth();
  if (!s) { toast('Nothing to redo', 'info', 1800); return; }
  go(s, s.after, 'Done again', { label: 'Undo', run: undoLast });
}

const wait = () => { if (!due) first = Date.now(); clearTimeout(due); due = window.setTimeout(() => { due = 0; if (held) wait(); else commit(); }, 350); };
state.onTouch = () => { if (!busy && state.project) { if (of !== state.project) commit(); else wait(); } };
state.onAuto = (kind, ref, was, v) => history?.absorb(kind, ref, was, v);
state.on('project', () => { if (of !== state.project) commit(); });
state.on('section', () => { if (!busy) wait(); });
// A drag is one change, however long it takes. (Tests run without a page.)
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { held = true; }, true);
  for (const e of ['pointerup', 'pointercancel'] as const) document.addEventListener(e, () => { held = false; }, true);
  window.addEventListener('blur', () => { held = false; });
}
