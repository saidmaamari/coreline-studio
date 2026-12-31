// Top and bottom of an area. The outline gives X and Y; this gives Z.
import { levelText, r2, int } from '../measure';
import { bbox, benchesFor, flitchHeight, hasDepth, labelPoint, polyArea, type Pt, type Range } from '../core/mine';
import type { Area } from '../core/types';
import { state } from '../state';
import { field, h, modal, numInput, select } from './dom';

const bad = (z: Range) => (z.hi > z.lo ? null : 'The top must be higher than the bottom.');

/** Highest ground inside an outline. */
function groundOf(o: Pt[]): number {
  const [x0, y0, x1, y1] = bbox(o), pts: Pt[] = [...o, labelPoint(o)];
  for (let i = 1; i < 8; i++) for (let j = 1; j < 8; j++) pts.push([x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * j) / 8]);
  return Math.max(...pts.map(([x, y]) => state.topoAt(x, y)));
}
/** Ready-made answers: one flitch up from the working plane, the level in the bar, everything, or any bench. */
function presets(o: Pt[]): { key: string; label: string; z: Range }[] {
  const full = state.fullRange(), top = Math.ceil(Math.min(Math.max(groundOf(o), full.lo + 1), Math.max(full.hi, groundOf(o)))), p = state.picked, w = state.workZ, up = w === null ? 0 : w + flitchHeight(state.benching);
  return [
    ...(w !== null ? [{ key: 'plane', label: `From the working plane, ${levelText(w, up, true)}`, z: { lo: w, hi: up } }] : []),
    ...(p ? [{ key: 'now', label: `Level in the bar, ${levelText(p.lo, p.hi, true)}`, z: { ...p } }] : []),
    { key: 'all', label: `Ground to the lowest block, ${levelText(full.lo, top, true)}`, z: { lo: full.lo, hi: top } },
    ...benchesFor(state.benching, full.lo, full.hi).map((b) => ({ key: `b${b.lo}`, label: `Bench ${r2(b.lo)}, ${levelText(b.lo, b.hi, true)}`, z: { lo: b.lo, hi: b.hi } })),
  ];
}

/** The three linked boxes: top, bottom and depth. `done` is called with every valid change. */
function depthForm(o: Pt[], start: Range, done: (z: Range) => void): HTMLElement {
  const z = { ...start }, list = presets(o), size = polyArea(o), note = h('div', { class: 'hint' });
  const box = (label: string, set: (v: number) => void) => numInput(0, (v) => { set(v); sync(); if (!bad(z)) done({ ...z }); }, { 'aria-label': label, step: 'any' });
  const top = box('Top elevation', (v) => { z.hi = v; }), bottom = box('Bottom elevation', (v) => { z.lo = v; }), depth = box('Depth', (v) => { z.lo = z.hi - v; });
  const from = select([...list.map((q) => ({ value: q.key, label: q.label })), { value: '', label: 'My own top and bottom' }], '', (k) => { const q = list.find((x) => x.key === k); if (q) { Object.assign(z, q.z); sync(); done({ ...z }); } });
  const sync = () => {
    top.value = r2(z.hi); bottom.value = r2(z.lo); depth.value = r2(z.hi - z.lo);
    from.value = list.find((q) => Math.abs(q.z.lo - z.lo) < 1e-6 && Math.abs(q.z.hi - z.hi) < 1e-6)?.key ?? '';
    const e = bad(z);
    note.className = e ? 'hint warn-text' : 'hint';
    note.textContent = e ?? `${int(size)} m² × ${r2(z.hi - z.lo)} m = ${int(size * (z.hi - z.lo))} m³`;
  };
  sync();
  return h('div', { class: 'depth-form' }, field('Depth from', from), h('div', { class: 'row3' }, field('Top, RL m', top), field('Bottom, RL m', bottom), field('Depth, m', depth)), note);
}

/** Asked as soon as an outline is finished, so an area never exists without a depth. Resolves to null when cancelled. */
export function askArea(name: string, outline: Pt[], title = 'New area', action = 'Save area', hint = 'Volumes are counted between the top and the bottom. You can change them later in the Layers list.'): Promise<{ name: string; lo: number; hi: number } | null> {
  return new Promise((ok) => {
    let z = { ...presets(outline)[0].z };
    const n = h('input', { type: 'text', value: name });
    let settled = false;
    const end = (v: { name: string; lo: number; hi: number } | null) => { if (!settled) { settled = true; seen.disconnect(); ok(v); } };
    const body = h('div', { class: 'btn-col' }, field('Name', n), depthForm(outline, z, (q) => { z = q; }), h('div', { class: 'hint' }, hint));
    const save = () => {
      (document.activeElement as HTMLElement | null)?.blur(); // take in a number still being typed
      if (body.querySelector('.warn-text')) return false;
      end({ name: n.value.trim() || name, ...z }); return true;
    };
    modal(title, body, [{ label: 'Cancel', onClick: () => end(null) }, { label: action, primary: true, onClick: save }]);
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && save()) body.closest('.modal-wrap')?.remove(); });
    // Closed with the cross, Esc or a click outside.
    const seen = new MutationObserver(() => { if (!body.isConnected) end(null); });
    seen.observe(document.body, { childList: true });
    n.focus(); n.select();
  });
}

/** Settings of an area in the layer list. */
export function areaProps(a: Area): HTMLElement {
  const o = a.outline as Pt[], w = h('div');
  const draw = () => w.replaceChildren(
    hasDepth(a) ? depthForm(o, a, (z) => { Object.assign(a, z); state.emit('mine'); })
      : h('div', { class: 'btn-col' }, h('div', { class: 'hint' }, `${int(polyArea(o))} m². No depth is set, so it follows the level in the bar below.`),
        h('button', { class: 'btn small', onclick: () => { Object.assign(a, presets(o)[0].z); state.emit('mine'); draw(); } }, 'Set its top and bottom')),
    hasDepth(a) ? h('button', { class: 'btn link', onclick: () => { Object.assign(a, { lo: undefined, hi: undefined }); state.emit('mine'); draw(); } }, 'Remove the depth, follow the level instead') : '');
  draw();
  return w;
}
