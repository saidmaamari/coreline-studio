// Saved sections: names, series at a fixed spacing, and going from one to the next.
import { freeName, MOST_SECTIONS, neighbour, placeName, seriesOf, shifted } from '../core/sections';
import type { SavedSection, SectionDef } from '../core/types';
import { gridCorners } from '../core/grid';
import { state } from '../state';
import { newId } from '../store/db';
import { field, h, modal, numInput, toast } from './dom';
import { keepUndo, undoLast } from './undo';

export const savedSections = (): SavedSection[] => state.project?.sections ?? [];
export const savedNow = (): SavedSection | null => { const id = state.section?.id; return id ? savedSections().find((q) => q.id === id) ?? null : null; };
const names = () => savedSections().map((q) => q.name);
const lineOf = ({ cx, cy, azimuth, halfLength, halfWidth, id }: SectionDef): SectionDef => ({ cx, cy, azimuth, halfLength, halfWidth, ...(id ? { id } : {}) });
const put = (s: SectionDef | null) => { state.section = s; state.emit('section'); };

/** Show a saved section, or none. */
export function openSection(id: string | null) { const q = savedSections().find((x) => x.id === id); put(q ? lineOf(q) : null); }

/** A changed line belongs to the saved section it came from. */
state.on('section', () => {
  const s = state.section, q = savedNow();
  if (!s) return;
  if (!q) { if (s.id) state.section = { ...s, id: undefined }; return; }
  if (['cx', 'cy', 'azimuth', 'halfLength', 'halfWidth'].every((k) => s[k as 'cx'] === q[k as 'cx'])) return;
  Object.assign(q, lineOf(s)); state.touch();
});

/** Keep the section on screen under a name. Without a name it gets one from its place. */
export function keepSection(name?: string): SavedSection | null {
  const s = state.section, p = state.project;
  if (!s || !p) return null;
  const now = savedNow();
  if (now) return now;
  const q: SavedSection = { ...lineOf(s), id: newId(), name: freeName(name?.trim() || placeName(s) || `Section ${savedSections().length + 1}`, names()) };
  p.sections = [...savedSections(), q];
  put(lineOf(q)); state.touch(); keepUndo(`Section ${q.name}`);
  return q;
}
/** A page shows saved sections only: the one on screen is saved when it is not yet. */
export function sectionForPage() { if (!state.section || state.section.id) return; const q = keepSection(); if (q) toast(`Your section was saved as ${q.name}, so that the page can show it.`, 'info', 5000); }
export function askName() {
  const s = state.section;
  if (!s) return;
  const i = h('input', { type: 'text', value: freeName(placeName(s) ?? `Section ${savedSections().length + 1}`, names()) });
  modal('Save this section', field('Name', i), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { const q = keepSection(i.value); if (q) toast(`${q.name} saved. It is in the layer list under Sections, and can go on a layout at a true scale.`, 'ok', 6000); } }]);
  i.focus(); i.select();
}
export function renameSection(id: string, name: string) { const q = savedSections().find((x) => x.id === id); if (!q || !name.trim()) return; q.name = freeName(name.trim(), savedSections().filter((x) => x !== q).map((x) => x.name)); state.touch(); state.emit('section'); }

/** Take saved sections away, or all of them. */
export function removeSections(ids?: string[]) {
  const p = state.project, gone = savedSections().filter((q) => !ids || ids.includes(q.id));
  if (!p || !gone.length) return;
  p.sections = savedSections().filter((q) => !gone.includes(q));
  if (gone.some((q) => q.id === state.section?.id)) state.section = null;
  state.emit('section'); state.touch();
  const label = gone.length === 1 ? gone[0].name : `${gone.length} sections`;
  keepUndo(label); toast(`${label} deleted`, 'info', 7000, { label: 'Undo', run: undoLast });
}

export const stepSize = () => Math.max(5, Math.round(Math.max(0, ...state.holeSets.filter((q) => state.setCount(q.id) > 1).map((q) => state.holeSpacing(q.id))) || 50));
/** Where the arrows go: the next section of the series, or the same line a hole spacing further on. */
export function stepTo(dir: 1 | -1): { to: SectionDef; name: string } | null {
  const s = state.section, q = savedNow();
  if (!s) return null;
  if (q?.series) { const n = neighbour(savedSections(), q.id, dir); return n && { to: lineOf(n), name: n.name }; }
  return { to: { ...shifted(s, stepSize() * dir), id: undefined }, name: `${stepSize()} m ${dir > 0 ? 'forward' : 'back'}` };
}
export function step(dir: 1 | -1) { const t = stepTo(dir); if (t) put(t.to); }

/** Ground the series has to reach: the holes, else the corners of everything. */
function points(): [number, number][] {
  const out: [number, number][] = [];
  for (const c of state.shownCollars()) { const t = state.paths.get(c.holeId); if (t) out.push([t.x[0], t.y[0]], [t.x[t.md.length - 1], t.y[t.md.length - 1]]); }
  for (const m of state.builtModels()) if (m.visible) out.push(...(gridCorners(m.result!.grid) as [number, number][]));
  const e = state.extent();
  if (!out.length && e) out.push([e.minX, e.minY], [e.maxX, e.minY], [e.maxX, e.maxY], [e.minX, e.maxY]);
  return out;
}

export function askSeries(done: () => void = () => {}) {
  const base = state.section ?? state.defaultSection(), p = state.project;
  if (!base || !p) { toast('Add some data first', 'info'); return; }
  const drawn = !!state.section, at = points(), wish = { spacing: stepSize(), width: stepSize(), all: true, before: 5, after: 5, whole: !drawn, azimuth: Math.round(base.azimuth) };
  let wide = false; // the width follows the spacing until it is typed
  const make = () => seriesOf({ ...base, azimuth: drawn && wish.azimuth === Math.round(base.azimuth) ? base.azimuth : wish.azimuth }, at, { spacing: wish.spacing, width: wish.width, sides: wish.all ? null : [wish.before, wish.after], whole: wish.whole });
  const say = h('div', { class: 'hint', role: 'status' }), counts = h('div', { class: 'row2' }), prefix = h('input', { type: 'text', value: '', placeholder: 'By place, such as 5750 N' });
  const widthIn = numInput(wish.width, (v) => { if (v > 0) { wide = true; wish.width = v; sync(); } }, { min: '1' });
  const sync = () => { const l = make(), most = l.length >= MOST_SECTIONS; counts.classList.toggle('hidden', wish.all); say.classList.toggle('warn-text', most); say.textContent = `${l.length} ${l.length === 1 ? 'section' : 'sections'}, each ${Math.round(l[0].halfLength * 2)} m long.${most ? ` That is the most at once. Use a wider spacing to reach everything.` : ''}`; };
  const live = (v: number, set: (v: number) => void, attrs = {}) => { const i = numInput(v, () => {}, attrs); i.addEventListener('input', () => { const q = parseFloat(i.value); if (Number.isFinite(q)) { set(q); sync(); } }); return i; };
  const tick = (label: string, on: boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox', checked: on }); i.addEventListener('change', () => { set(i.checked); sync(); }); return h('label', { class: 'inline' }, i, label); };
  counts.append(field('How many back', live(wish.before, (v) => { wish.before = Math.max(0, Math.round(v)); }, { min: '0' })), field('How many forward', live(wish.after, (v) => { wish.after = Math.max(0, Math.round(v)); }, { min: '0' })));
  const body = h('div', null,
    h('p', { class: 'hint' }, drawn ? 'Copies of the section on screen, side by side. The one on screen is the first of them.' : 'Sections side by side across your data. To start from a line of your own, draw a section first. Each shows the holes inside its width.'),
    h('div', { class: 'row2' }, field('Spacing, m', live(wish.spacing, (v) => { if (v > 0) { wish.spacing = v; if (!wide) { wish.width = v; widthIn.value = String(v); } } }, { min: '1' })), field('Width of each, m', widthIn)),
    h('div', { class: 'row2' }, field('Direction from A to A\', degrees', live(wish.azimuth, (v) => { wish.azimuth = ((v % 360) + 360) % 360; })), field('Name starts with', prefix)),
    h('div', { class: 'checks' }, tick('As many as it takes to cross all the data', wish.all, (v) => { wish.all = v; }), tick('Make each long enough for all the data', wish.whole, (v) => { wish.whole = v; })),
    counts, say);
  sync();
  modal('Sections at a fixed spacing', body, [{ label: 'Cancel', onClick: () => {} }, { label: 'Make them', primary: true, onClick: () => {
    const l = make(), series = newId(), used = new Set(names()), pre = prefix.value.trim(), made = l.map((s, i): SavedSection => { const name = freeName(pre ? `${pre} ${i + 1}` : placeName(s) ?? `Section ${i + 1}`, used); used.add(name); return { ...lineOf(s), id: newId(), name, series }; });
    p.sections = [...savedSections(), ...made];
    // Stay where the user was: the one closest to the section on screen.
    const near = made.reduce((a, b) => (Math.hypot(b.cx - base.cx, b.cy - base.cy) < Math.hypot(a.cx - base.cx, a.cy - base.cy) ? b : a));
    put(lineOf(near)); state.touch(); keepUndo(`${made.length} sections`);
    toast(`${made.length} sections made. Use the arrows above the section to go through them.`, 'ok', 6000, { label: 'Undo', run: undoLast });
    done();
  } }]);
}
