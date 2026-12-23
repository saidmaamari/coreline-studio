// Delete whatever is selected, from anywhere, with undo.
import { state, type Target } from '../state';
import { h, modal, toast } from './dom';

const undo: { project: string; label: string; back: () => void }[] = [];

/** Only the newest deletion offers Undo, so the button always means what it says. */
const clearOffers = () => document.querySelectorAll('.toast-act').forEach((b) => b.parentElement?.remove());

function done(label: string, back: () => void) {
  undo.push({ project: state.project!.id, label, back });
  if (undo.length > 20) undo.shift();
  clearOffers();
  state.setTarget(null);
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
  toast(`${u.label} is back`, 'ok', 2500);
}

/** Put an item back where it was in its list. */
const putBack = <T,>(list: T[], item: T, i: number) => { const l = [...list]; l.splice(Math.min(i, l.length), 0, item); return l; };

export function removeTarget(t: Target | null) {
  const p = state.project;
  if (!p) return;
  if (!t) { toast('Click something first, then press Delete', 'info', 2200); return; }
  if (t.kind === 'section') {
    const s = state.section;
    if (!s) return;
    state.section = null; state.emit('section');
    done('Section', () => { state.section = s; state.emit('section'); });
  } else if (t.kind === 'area') {
    const i = state.areas.findIndex((a) => a.id === t.id), a = state.areas[i];
    if (!a) return;
    const picked = state.compare.area === a.id;
    p.areas = state.areas.filter((x) => x !== a);
    if (picked) state.compare.area = '*';
    state.emit('mine');
    done(a.name, () => { p.areas = putBack(state.areas, a, i); if (picked) state.compare.area = a.id; state.emit('mine'); });
  } else if (t.kind === 'planned') {
    const i = state.planned.findIndex((q) => q.id === t.id), q = state.planned[i];
    if (!q) return;
    p.planned = state.planned.filter((x) => x !== q);
    state.selectedPlanned = null; state.emit('mine');
    done(q.name, () => { p.planned = putBack(state.planned, q, i); state.emit('mine'); });
  } else if (t.kind === 'allPlanned') {
    const all = state.planned;
    if (!all.length) return;
    p.planned = []; state.selectedPlanned = null; state.emit('mine');
    done(`${all.length} planned holes`, () => { p.planned = [...all, ...state.planned]; state.emit('mine'); });
  } else if (t.kind === 'layer') {
    const i = state.mapLayers.findIndex((l) => l.id === t.id), l = state.mapLayers[i];
    if (!l) return;
    state.removeMapLayer(l.id);
    done(l.name, () => { p.mapLayers = putBack(state.mapLayers, l, i); state.emit('layers'); });
  } else if (t.kind === 'model') {
    const i = state.models.findIndex((m) => m.id === t.id), m = state.models[i];
    if (!m) return;
    const was = m.visible;
    state.removeModel(m.id);
    done(m.name, () => { state.models = putBack(state.models, m, i); if (was) state.showModel(m.id); else state.emit('model'); });
  } else if (t.kind === 'structures') {
    const d = p.structures;
    if (!d) return;
    state.setStructures(undefined);
    done('Structures', () => state.setStructures(d));
  } else if (t.kind === 'hole') removeHole(t.id);
}

/** Drill holes are measured data, so they are the one thing that asks first. */
function removeHole(id: string) {
  const p = state.project!;
  if (!p.collars.some((c) => c.holeId === id)) return;
  const n = p.tables.reduce((s, t) => s + t.rows.filter((r) => r.holeId === id).length, 0);
  modal(`Delete drill hole ${id}?`, h('div', null, `This removes its collar, surveys, ${n.toLocaleString('en-US')} sample and logging rows, and structures from this project. Your files on disk are not touched.`), [
    { label: 'Keep it', onClick: () => {} },
    { label: 'Delete hole', primary: true, onClick: () => {
      const before = { collars: p.collars, surveys: p.surveys, rows: p.tables.map((t) => ({ t, rows: t.rows })), st: p.structures };
      const keep = <T extends { holeId: string }>(l: T[]) => l.filter((x) => x.holeId !== id);
      p.collars = keep(p.collars); p.surveys = keep(p.surveys);
      for (const t of p.tables) t.rows = keep(t.rows);
      if (p.structures) p.structures = { ...p.structures, rows: keep(p.structures.rows) };
      state.selectedHole = null;
      state.dataChanged();
      done(id, () => { p.collars = before.collars; p.surveys = before.surveys; for (const x of before.rows) x.t.rows = x.rows; p.structures = before.st; state.dataChanged(); });
    } },
  ]);
}

/** Delete, Backspace and Ctrl/Cmd+Z, except while typing or in a dialog. */
export function bindDeleteKeys(target: () => Target | null, busy: () => boolean) {
  document.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    const typing = el.isContentEditable || !!el.closest?.('textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color])');
    if (!state.project || typing || document.querySelector('.modal-wrap, .menu')) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!e.repeat && !busy()) removeTarget(target());
    } else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undoLast(); }
  });
}
