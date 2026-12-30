// The everyday tools: copy, cut, paste, duplicate, select, move, hide. They work on whatever is selected, in any view.
import { areaKey, mapKey, modelKey, setKey, type DataKey } from '../core/arrange';
import { gridBox } from '../core/grid';
import { layerBounds } from '../core/layers';
import { shifted, shiftLines, type Shift } from '../core/makeSolid';
import { plannedToe, type Pt } from '../core/mine';
import { copy as clone } from '../core/history';
import type { Area, MapLayer, PlannedHole } from '../core/types';
import { state, type ModelEntry, type Target } from '../state';
import { newId } from '../store/db';
import { field, h, modal, numInput, toast } from './dom';
import { describe, isTyping, removeTargets } from './remove';
import { keepUndo, undoLast } from './undo';

type Clip = { kind: 'area'; it: Area; from: string | null } | { kind: 'planned'; it: PlannedHole; from: null } | { kind: 'layer'; it: MapLayer; from: string | null } | { kind: 'model'; it: ModelEntry; from: string | null };
let board: { project: string; items: Clip[] } | null = null;

const same = (a: Target, b: Target) => a.kind === b.kind && ('id' in a ? a.id : '') === ('id' in b ? b.id : '');
/** Selected things, with "all planned holes" written out one by one. */
const chosen = (): Target[] => state.targets.flatMap((t): Target[] => (t.kind === 'allPlanned' ? state.planned.map((p) => ({ kind: 'planned', id: p.id })) : [t])).filter((t, i, l) => l.findIndex((q) => same(q, t)) === i);
const HOLES = 'Drill holes are measured data, so there is only one of each. Drag them to another layer instead.';
const measured = (t: Target) => t.kind === 'hole' || t.kind === 'set' || t.kind === 'structures';

function clipOf(t: Target): Clip | null {
  if (t.kind === 'area') { const a = state.areas.find((q) => q.id === t.id); return a ? { kind: 'area', it: { ...a, outline: a.outline.map(([x, y]) => [x, y]) }, from: state.layerOf(areaKey(a.id))?.id ?? null } : null; }
  if (t.kind === 'planned') { const p = state.planned.find((q) => q.id === t.id); return p ? { kind: 'planned', it: { ...p }, from: null } : null; }
  if (t.kind === 'layer') { const l = state.mapLayers.find((q) => q.id === t.id); return l ? { kind: 'layer', it: copyLayer(l), from: state.layerOf(mapKey(l.id))?.id ?? null } : null; }
  if (t.kind === 'model') { const m = state.models.find((q) => q.id === t.id); return m ? { kind: 'model', it: { ...m, attrs: [...m.attrs] }, from: state.layerOf(modelKey(m.id))?.id ?? null } : null; }
  return null;
}
/** Large arrays are shared: nothing changes them in place, moving makes new ones. Colours and names are the copy's own. */
const copyLayer = (l: MapLayer): MapLayer => (l.kind === 'lines' ? { ...l, groupColors: [...l.groupColors], groupNames: [...l.groupNames], hiddenGroups: l.hiddenGroups && [...l.hiddenGroups] } : { ...l });

/** Copied samples keep their colours. */
function copyStyles(from: string, to: string) {
  const st = state.project!.style;
  for (const all of [st.numericRanges, st.categoryColors] as Record<string, unknown>[]) for (const k of Object.keys(all)) if (k.startsWith(`${from}::`)) all[k.replace(from, to)] = clone(all[k]);
}

/** Why the selection cannot be copied, or null. */
export const cannotCopy = (): string | null => { const t = chosen(); return !t.length ? 'Click something first, on the map, in 3D or in the Layers list.' : t.some((q) => clipOf(q)) ? null : t.some(measured) ? HOLES : 'This cannot be copied.'; };
export const cannotPaste = (): string | null => (board ? null : 'Copy or cut something first.');
export const nothingChosen = (): string | null => (state.targets.length ? null : 'Click something first, on the map, in 3D or in the Layers list.');

/** Put the selection on the clipboard. Returns what was taken. */
function take(): Target[] {
  const why = cannotCopy();
  if (why) { toast(why, 'info', 4000); return []; }
  const took = chosen().filter((t) => clipOf(t));
  board = { project: state.project!.id, items: took.map((t) => clipOf(t)!) };
  return took;
}
const leftOut = () => (chosen().some(measured) ? ' Drill holes were left out.' : '');
export function copy() {
  const left = leftOut(), t = take();
  if (t.length) { toast(`Copied ${describe(t)}.${left}`, 'ok', 2500); state.emit('target'); }
}
export function cut() {
  const left = leftOut(), t = take();
  if (!t.length) return;
  removeTargets(t, undefined, `cut.${left} Paste puts it back`);
}

const freeName = (base: string, used: Iterable<string>) => { const all = new Set(used); if (!all.has(base)) return base; const root = `${base.replace(/ copy( \d+)?$/, '')} copy`; let n = root; for (let i = 2; all.has(n); i++) n = `${root} ${i}`; return n; };

/** New things from clipboard items, in the same place as the first ones. `into`: the user's layer they go in; undefined = where the first one is. */
function put(items: Clip[], into: string | null | undefined, word: string) {
  const p = state.project!, made: Target[] = [], keys: { key: DataKey; layer: string | null }[] = [], here = (from: string | null) => { const l = into === undefined ? from : into; return state.layers.some((q) => q.id === l) ? l : null; };
  for (const c of items) {
    const id = newId();
    if (c.kind === 'area') { (p.areas ??= []).push({ ...c.it, id, hidden: false, outline: c.it.outline.map(([x, y]) => [x, y]), name: freeName(c.it.name, state.areas.map((a) => a.name)) }); keys.push({ key: areaKey(id), layer: here(c.from) }); made.push({ kind: 'area', id }); }
    else if (c.kind === 'planned') { (p.planned ??= []).push({ ...c.it, blast: undefined, id, name: freeName(c.it.name, [...state.planned.map((q) => q.name), ...p.collars.map((q) => q.holeId)]) }); made.push({ kind: 'planned', id }); }
    else if (c.kind === 'layer') { copyStyles(c.it.id, id); (p.mapLayers ??= []).push({ ...copyLayer(c.it), id, visible: true, name: freeName(c.it.name, state.mapLayers.map((l) => l.name)) }); keys.push({ key: mapKey(id), layer: here(c.from) }); made.push({ kind: 'layer', id }); }
    else { state.models.push({ ...c.it, attrs: [...c.it.attrs], id, visible: false, role: undefined, name: freeName(c.it.name, state.models.map((m) => m.name)) }); keys.push({ key: modelKey(id), layer: here(c.from) }); made.push({ kind: 'model', id }); }
  }
  for (const k of keys) if (k.layer) state.putIn([k.key], k.layer);
  if (made.some((t) => t.kind === 'planned')) state.showPlanned = true;
  refresh();
  keepUndo(`${describe(made)} ${word}`);
  state.setTargets(made);
  const can = made.some((t) => t.kind !== 'model');
  toast(`${describe(made)} ${word}${can ? ', in the same place' : ''}`, 'ok', 7000, can ? { label: 'Move it', run: () => void openMove() } : undefined);
}
/** Everything that draws these things draws them again, and the project is saved. */
function refresh() { for (const e of ['mine', 'layers', 'model', 'arrange'] as const) state.emit(e); }

export function paste(into: string | null) {
  const p = state.project;
  if (!p || !board) { toast(cannotPaste() ?? '', 'info', 2500); return; }
  const items = board.project === p.id ? board.items : board.items.filter((c) => c.kind !== 'model'); // a model's columns belong to its own project
  if (!items.length) { toast('A block model can only be pasted in its own project. Save it to a file and open it there instead.', 'info', 6000); return; }
  put(items, into ?? undefined, 'pasted');
}
export function duplicate() {
  const why = cannotCopy();
  if (why) { toast(why, 'info', 4000); return; }
  put(chosen().flatMap((t) => clipOf(t) ?? []), undefined, 'duplicated');
}

// ---------- Select ----------
export function selectAll() {
  const p = state.project;
  if (!p) return;
  state.setTargets([
    ...state.shownCollars().map((c): Target => ({ kind: 'hole', id: c.holeId })), ...(state.showPlanned ? state.planned.map((q): Target => ({ kind: 'planned', id: q.id })) : []),
    ...state.shownAreas.map((a): Target => ({ kind: 'area', id: a.id })), ...state.mapLayers.filter((l) => l.visible).map((l): Target => ({ kind: 'layer', id: l.id })), ...state.models.filter((m) => m.visible).map((m): Target => ({ kind: 'model', id: m.id })),
  ]);
}

// ---------- Move and turn ----------
const canMove = (t: Target) => t.kind === 'area' || t.kind === 'planned' || t.kind === 'layer';
export const cannotMove = (): string | null => nothingChosen() ?? (chosen().some(canMove) ? null : 'Drill holes, structures and block models keep their measured place. Planned holes, solids and CAD files can move.');
/** Set by the shell: two points clicked on the map. */
export const onMap: { pickMove: () => Promise<Pt[] | null> } = { pickMove: () => Promise.resolve(null) };

function apply(list: Target[], s: Shift) {
  const p = state.project!, r = (v: number) => Math.round(v * 1000) / 1000;
  const set = <T extends object>(o: T, v: Partial<T>) => { Object.assign(o, v); };
  for (const t of list) {
    if (t.kind === 'area') { const a = p.areas?.find((q) => q.id === t.id); if (a) set(a, { outline: a.outline.map(([x, y]) => { const q = shifted(s, x, y); return [r(q[0]), r(q[1])]; }), lo: a.lo === undefined ? undefined : r(a.lo + s.dz), hi: a.hi === undefined ? undefined : r(a.hi + s.dz) }); }
    if (t.kind === 'planned') { const q = p.planned?.find((x) => x.id === t.id); if (q) { const [x, y] = shifted(s, q.x, q.y); set(q, { x: r(x), y: r(y), z: r(q.z + s.dz), azimuth: r((((q.azimuth + s.turn) % 360) + 360) % 360) }); } }
    if (t.kind === 'layer') {
      const l = p.mapLayers?.find((q) => q.id === t.id);
      if (l?.kind === 'lines') {
        // A pit design keeps what it was made from in step with its lines.
        const to = ([x, y]: Pt): Pt => { const q = shifted(s, x, y); return [r(q[0]), r(q[1])]; }, q = l.pit;
        set(l, { ...shiftLines(l, s), ...(q ? { pit: { ...q, outline: q.outline.map(to), floor: r(q.floor + s.dz), top: q.top === null ? null : r(q.top + s.dz), ramp: q.ramp && { ...q.ramp, start: to(q.ramp.start) } } } : {}) });
      }
      if (l?.kind === 'image') set(l, { minX: l.minX + s.dx, maxX: l.maxX + s.dx, minY: l.minY + s.dy, maxY: l.maxY + s.dy });
      if (l?.kind === 'points') set(l, { rows: l.rows.map((q) => { const [x, y] = shifted(s, q.x, q.y); return { ...q, x: r(x), y: r(y), z: q.z === null ? null : r(q.z + s.dz) }; }) });
      if (l?.kind === 'dem') set(l, { ox: l.ox + s.dx, oy: l.oy + s.dy, ...(s.dz ? { z: l.z.map((v) => v + s.dz), zmin: l.zmin + s.dz, zmax: l.zmax + s.dz } : {}) });
    }
  }
  for (const e of ['mine', 'layers', 'target'] as const) state.emit(e);
  keepUndo(`Move ${describe(list)}`);
  toast(`Moved ${describe(list)}`, 'ok', 5000, { label: 'Undo', run: undoLast });
}

export async function openMove(): Promise<void> {
  const why = cannotMove();
  if (why) { toast(why, 'info', 5000); return; }
  const list = chosen().filter(canMove), b = groundOf(list), v = { dx: 0, dy: 0, dz: 0, turn: 0 };
  const flat = list.some((t) => t.kind === 'layer' && ['dem', 'image'].includes(state.mapLayers.find((l) => l.id === t.id)?.kind ?? '')); // grids and pictures stay square to north
  const box = (k: keyof typeof v) => numInput(0, (n) => { v[k] = n; });
  const go = (s: Partial<typeof v>) => { if (b) apply(list, { ...v, ...s, at: [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2] }); };
  const close = modal(`Move ${describe(list)}`, h('div', { class: 'btn-col' },
    h('div', { class: 'row3' }, field('East, m', box('dx')), field('North, m', box('dy')), field('Up, m', box('dz'))),
    flat ? null : field('Turn clockwise, °', box('turn'), 'About the middle of what is selected.'),
    h('div', { class: 'hint' }, 'Use a minus for west, south, down or anticlockwise.'),
    h('button', { class: 'btn', onclick: async () => { close(); const p = await onMap.pickMove(); if (p) go({ dx: p[1][0] - p[0][0], dy: p[1][1] - p[0][1], dz: 0, turn: 0 }); } }, 'Pick two points on the map instead'),
  ), [{ label: 'Cancel', onClick: () => {} }, { label: 'Move', primary: true, onClick: () => {
    (document.activeElement as HTMLElement | null)?.blur(); // take in a number still being typed
    if (!v.dx && !v.dy && !v.dz && !v.turn) { toast('Write how far to move it first', 'info'); return false; }
    go({}); return true;
  } }]);
}

// ---------- Where the selection is ----------
/** Ground covered by some of the things in the project. */
export function groundOf(list: Target[]): ReturnType<typeof state.extent> {
  const x: number[] = [], y: number[] = [], z: number[] = [], add = (a: number, b: number, c?: number) => { x.push(a); y.push(b); if (c !== undefined && Number.isFinite(c)) z.push(c); };
  const hole = (id: string) => { const p = state.paths.get(id); if (p) for (let i = 0; i < p.md.length; i++) add(p.x[i], p.y[i], p.z[i]); };
  for (const t of list) {
    if (t.kind === 'hole') hole(t.id);
    if (t.kind === 'set') for (const c of state.project?.collars ?? []) if (state.setOf(c.holeId) === t.id) hole(c.holeId);
    if (t.kind === 'planned' || t.kind === 'allPlanned') for (const p of state.planned) if (!('id' in t) || p.id === t.id) { add(p.x, p.y, p.z); add(...plannedToe(p)); }
    if (t.kind === 'area') { const a = state.areas.find((q) => q.id === t.id); for (const [i, q] of (a?.outline ?? []).entries()) add(q[0], q[1], i % 2 ? a!.lo : a!.hi); }
    if (t.kind === 'layer') { const l = state.mapLayers.find((q) => q.id === t.id); if (l) { const b = layerBounds(l), e = l.kind === 'dem' ? [l.zmin, l.zmax] : l.kind === 'lines' && !l.draped ? [l.bbox[2], l.bbox[5]] : []; add(b[0], b[1], e[0]); add(b[2], b[3], e[1]); } }
    if (t.kind === 'model') { const g = state.models.find((q) => q.id === t.id)?.result?.grid; if (g) { const b = gridBox(g); add(b[0], b[1], g.oz - g.dz / 2); add(b[2], b[3], g.oz + (g.nz - 0.5) * g.dz); } }
    if (t.kind === 'section' && state.section) { const s = state.section, a = (s.azimuth * Math.PI) / 180; for (const k of [-1, 1]) add(s.cx + k * Math.sin(a) * s.halfLength, s.cy + k * Math.cos(a) * s.halfLength); }
  }
  if (!x.length) return null;
  const least = (l: number[]) => l.reduce((a, b) => Math.min(a, b)), most = (l: number[]) => l.reduce((a, b) => Math.max(a, b));
  if (!z.length) z.push(state.topoAt((least(x) + most(x)) / 2, (least(y) + most(y)) / 2));
  return { minX: least(x), maxX: most(x), minY: least(y), maxY: most(y), minZ: least(z), maxZ: most(z) };
}

// ---------- Hide ----------
const keyOf = (t: Target): DataKey | null => (t.kind === 'hole' ? setKey(state.setOf(t.id)) : t.kind === 'set' ? setKey(t.id) : t.kind === 'planned' || t.kind === 'allPlanned' ? 'planned' : t.kind === 'area' ? areaKey(t.id) : t.kind === 'layer' ? mapKey(t.id) : t.kind === 'model' ? modelKey(t.id) : t.kind === 'structures' ? 'structures' : null);
/** Switch datasets on or off. `rest`: what happens to every other one; left out, they stay as they are. */
function show(keys: Set<DataKey>, on: boolean, rest?: boolean) {
  const want = (k: DataKey, now: boolean) => (keys.has(k) ? on : rest ?? now);
  state.hiddenSets = new Set(state.holeSets.filter((q) => !want(setKey(q.id), !state.hiddenSets.has(q.id))).map((q) => q.id));
  state.showPlanned = want('planned', state.showPlanned);
  if (state.project!.structures) state.showStructures = want('structures', state.showStructures);
  for (const a of state.areas) a.hidden = !want(areaKey(a.id), !a.hidden);
  for (const l of state.mapLayers) l.visible = want(mapKey(l.id), l.visible);
  for (const m of state.models) m.visible = want(modelKey(m.id), m.visible);
  state.setModelsShown([], true); // the leading one may have gone
  for (const e of ['view', 'structures', 'mine', 'layers', 'style'] as const) state.emit(e);
}
const chosenKeys = () => new Set(chosen().flatMap((t) => keyOf(t) ?? []));
export function hide() { const k = chosenKeys(); if (!k.size) { toast(nothingChosen() ?? 'This cannot be hidden', 'info'); return; } show(k, false); state.setTargets([]); }
export function isolate() { const k = chosenKeys(); if (!k.size) { toast(nothingChosen() ?? 'This cannot be shown alone', 'info'); return; } show(k, true, false); }
/** Everything back on. The block model and the structures stay as they are: they are switched on by choice. */
export function showAll() { show(new Set(['planned', ...state.holeSets.map((q) => setKey(q.id)), ...state.areas.map((a) => areaKey(a.id)), ...state.mapLayers.map((l) => mapKey(l.id))]), true); }
export const anyHidden = () => !state.showPlanned || state.hiddenSets.size > 0 || state.areas.some((a) => a.hidden) || state.mapLayers.some((l) => !l.visible);

/** Ctrl/Cmd with C, X, V, D and A, except while typing, in a window, or with text marked on the page. */
export function bindEditKeys(busy: () => boolean, into: () => string | null) {
  const does: Record<string, () => void> = { c: copy, x: cut, v: () => paste(into()), d: duplicate, a: selectAll };
  document.addEventListener('keydown', (e) => {
    const run = does[e.key.toLowerCase()];
    if (!run || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || !state.project || isTyping(e.target as HTMLElement) || document.querySelector('.modal-wrap, .menu') || busy()) return;
    if (e.key.toLowerCase() !== 'a' && getSelection()?.toString()) return;
    e.preventDefault();
    if (!e.repeat) run();
  });
}
