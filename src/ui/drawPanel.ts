// Panel of Draw lines: which drawing, what to draw, and the lines that are in it.
import { fewest, joinOutlines, lengthOf, linesOf, withoutLine } from '../core/drawn';
import { solidLayer } from '../core/makeSolid';
import { metres } from '../core/ruler';
import { closedIn } from '../io/solids';
import { int, r2 } from '../measure';
import { state } from '../state';
import { newId } from '../store/db';
import { field, h, select, toast } from './dom';
import { drawings } from './eventsRequest';
import { icon } from './icons';
import { pen, type PenMode } from './pen';
import { keepUndo } from './undo';

export interface DrawHost { /** Bring up a view that can be drawn in, if none is on screen. False when there is nothing to draw on. */ ready(): boolean; show(): void; again(): void; /** Open the Geology model tool. */ model(): void }

export function drawPanel(host: DrawHost): HTMLElement {
  const all = drawings(), picked = all.find((l) => state.isTarget('layer', l.id));
  if (!pen.on && picked && pen.into !== picked.id && !pen.name) pen.into = picked.id;
  const l = pen.layer, lines = l ? linesOf(l) : [];
  const start = (m: PenMode) => { if (pen.mode === m) { pen.stop(); return; } if (host.ready()) pen.start(m); };
  const tool = (m: PenMode, label: string, off = false) => h('button', { class: `btn ${pen.mode === m ? 'on' : ''}`, 'aria-pressed': String(pen.mode === m), disabled: off, onclick: () => start(m) }, label);
  const snap = h('input', { type: 'checkbox', checked: pen.snap });
  snap.addEventListener('change', () => { pen.snap = snap.checked; pen.sync(); });
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Draw contacts, faults and ore outlines on sections or in 3D. A drawing can guide the geology model, or become a solid.')));
  if (all.length) el.append(field('Draw into', select([...all.map((q) => ({ value: q.id, label: q.name })), { value: '', label: 'New drawing' }], l?.id ?? '', (v) => { if (pen.mode === 'corners') pen.stop(); pen.into = v || null; pen.points = []; if (v) state.setTargets([{ kind: 'layer', id: v }]); else state.setTargets([]); host.again(); })));
  if (!l) {
    const name = h('input', { type: 'text', value: pen.name, placeholder: pen.freeName() }), colour = h('input', { type: 'color', value: pen.colour || pen.freeColour() });
    name.addEventListener('input', () => { pen.name = name.value; });
    colour.addEventListener('input', () => { pen.colour = colour.value; });
    el.append(h('div', { class: 'draw-new' }, field('Name', name), field('Colour', colour)));
  }
  el.append(h('div', { class: 'seg-tools' }, tool('line', 'Line'), tool('outline', 'Outline'), tool('corners', 'Change corners', !l)),
    h('label', { class: 'inline' }, snap, 'Snap to contacts, hole ends and corners'),
    h('div', { class: 'hint' }, state.workZ === null ? 'To draw at one height in 3D, set the working plane in the bar below.' : `In 3D and on a level plan, points go in at ${r2(state.workZ)} m, the working plane. Snapping holds on only to what is at that height.`));
  if (pen.on) el.append(h('div', { class: 'draw-say' }, ...pen.say()));
  if (l) {
    const seen = new Map([['Line', 0], ['Outline', 0]]);
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, l.name, h('span', { class: 'hint' }, `${lines.length} ${lines.length === 1 ? 'line' : 'lines'}`)),
      h('div', { class: 'drawn-list' }, ...lines.map((q, k) => { const what = q.closed ? 'Outline' : 'Line', n = seen.get(what)! + 1; seen.set(what, n); return h('div', { class: 'drawn-row' }, h('span', { class: 'swatch', style: `background:${l.groupColors[0]}` }), h('span', null, `${what} ${n}`), h('span', { class: 'hint' }, `${metres(lengthOf(q))}, ${q.pts.length} points`),
        h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': `Remove ${what.toLowerCase()} ${n}`, onclick: () => {
          if (lines.length === 1) { pen.stop(); pen.into = null; state.removeMapLayer(l.id); } else state.updateMapLayer(l.id, withoutLine(l, k));
          keepUndo(`Remove ${what.toLowerCase()} ${n} of ${l.name}`); host.again();
        } }, icon('trash', 14))); }))));
    if (lines.filter((q) => q.closed && q.pts.length >= fewest(true)).length > 1) el.append(h('button', { class: 'btn', onclick: () => join() }, 'Join the outlines into a solid'));
    el.append(h('button', { class: 'btn', onclick: () => host.model() }, 'Use it in a geology model'));
  } else el.append(h('div', { class: 'hint' }, 'Step to the next section while you draw: what you drew is kept, and you go on in the same drawing.'));
  return el;

  function join() {
    const p = state.project, t = joinOutlines(lines);
    if (!p || !l) return;
    if (typeof t === 'string') { toast(t, 'info', 7000); return; }
    let name = `${l.name} solid`, i = 2;
    while (state.mapLayers.some((q) => q.name === name)) name = `${l.name} solid ${i++}`;
    const made = solidLayer(newId(), name, t, l.groupColors[0], `Joined from ${l.name}`), whole = closedIn(made);
    pen.stop(); state.addMapLayer(made); keepUndo(name); state.setTargets([{ kind: 'layer', id: made.id }]); host.show();
    toast(whole.length ? `${name} made, ${int(whole.reduce((s, q) => s + q.volume, 0))} m³.` : `${name} made, but its surface crosses itself, so it has no certain volume.`, whole.length ? 'ok' : 'info', 7000);
  }
}
