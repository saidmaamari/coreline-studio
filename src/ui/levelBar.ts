// Bottom bar: where the pointer is, which bench and flitch you are on, how the view is cut, and the height you draw at.
import { benchesFor, classOf, flitchFloor, flitchHeight } from '../core/mine';
import { crsName } from '../core/crs';
import { r2 } from '../measure';
import { drawn } from '../models';
import { state, type ModelEntry } from '../state';
import { blockColour, gradeAt } from '../views/blockDraw';
import { describe } from './remove';
import { cursor } from './cursor';
import { fmt, h, keepFocus, numInput, toast } from './dom';
import { icon } from './icons';
import { tip } from './tip';

export class LevelBar {
  readonly el = h('footer', { class: 'level-bar', 'aria-label': 'Position and level' });
  private read = h('div', { class: 'xyz' });
  private chosen = h('span', { class: 'chosen' });
  private value = h('span', { class: 'under' });
  private host = h('div', { class: 'lv' });
  private right = h('div', { class: 'lv-right' });
  private cells: Record<'x' | 'y' | 'z', HTMLElement> = { x: h('b', null, '–'), y: h('b', null, '–'), z: h('b', null, '–') };
  /** Metres moved by the arrows; null = one flitch (or one bench when a whole bench is picked). */
  private step: number | null = null;
  onSettings: () => void = () => {};
  /** The cut is only seen in 3D, so the shell goes there. */
  onCut: () => void = () => {};

  setCut(on: boolean) {
    if (on && !state.picked) { const b = state.benching, f = flitchHeight(b), lo = flitchFloor(b, state.level.rl); state.setSlice(lo, lo + f); }
    state.cut.on = on;
    state.emit('level');
    if (on) this.onCut();
  }

  constructor() {
    this.read.append(
      ...([['x', 'X', 'Easting under the pointer, in metres.'], ['y', 'Y', 'Northing under the pointer, in metres.'], ['z', 'Z', 'Elevation (RL) under the pointer: the floor of the picked level, or the ground surface.']] as const)
        .map(([k, l, w]) => tip(h('span', { class: `ax ${k}` }, h('i', null, l), this.cells[k]), l === 'X' ? 'Easting' : l === 'Y' ? 'Northing' : 'Elevation', w, 'above')));
    this.el.append(this.read, this.chosen, this.value, this.host, h('span', { class: 'spacer' }), this.right);
    cursor.listen((p) => {
      this.cells.x.textContent = p ? p.x.toFixed(1) : '–';
      this.cells.y.textContent = p ? p.y.toFixed(1) : '–';
      this.cells.z.textContent = p && p.z !== null ? p.z.toFixed(1) : '–';
      this.under(p);
    });
    state.on('target', () => { this.chosen.textContent = state.targets.length > 1 ? `Selected: ${describe(state.targets)}` : ''; });
    for (const e of ['project', 'model', 'level', 'plane'] as const) state.on(e, () => this.render());
    document.addEventListener('keydown', (e) => {
      if ((e.key !== 'PageUp' && e.key !== 'PageDown') || !state.project || document.querySelector('.modal-wrap') || (e.target as HTMLElement).closest?.('input, select, textarea')) return;
      if (this.host.classList.contains('hidden')) return;
      e.preventDefault();
      const dir = e.key === 'PageUp' ? 1 : -1;
      if (e.shiftKey) this.movePlane(dir); else this.move(dir);
    });
  }

  /** Name and value of the block under the pointer. */
  private under(p: { x: number; y: number; z: number | null; at?: number } | null) {
    this.value.replaceChildren();
    if (!p || (state.activeView !== 'map' && state.activeView !== '3d' && state.activeView !== 'section')) return;
    const z = state.activeView === 'section' ? p.at ?? p.z : state.mapRl;
    const all = state.shownModels;
    this.value.classList.toggle('many', all.length > 1);
    for (const m of [...all].reverse().slice(0, 3)) this.block(drawn(m), p, z, all.length > 1);
  }
  private block(m: ModelEntry, p: { x: number; y: number }, z: number | null, named: boolean) {
    const colour = blockColour(m), v = gradeAt(m, p.x, p.y, z, (q) => colour(q) !== null); // the block that is seen, not one that is switched off
    if (v === null || !m.result || !m.meta) return;
    const who = named ? h('i', null, m.name) : '';
    if (m.kind === 'geology') { const c = m.result.categories[v]; this.value.append(who, h('span', { class: 'swatch', style: `background:${state.project!.style.categoryColors[m.meta.field]?.[c] ?? '#999'}` }), c); return; }
    const mat = state.materials(m.meta.field), i = classOf(mat.breaks, v);
    this.value.append(who, h('span', { class: 'swatch', style: `background:${mat.colors[i]}` }), `${mat.names[i]}, ${fmt(v)} ${m.meta.unit}`);
  }

  setLevels(on: boolean) { this.host.classList.toggle('hidden', !on); this.el.classList.toggle('hidden', !on); }

  move(dir: 1 | -1) {
    const b = state.benching, f = flitchHeight(b), full = state.fullRange(), p = state.picked;
    if (!p) { // start at the top going down, or at the bottom going up
      const lo = dir < 0 ? flitchFloor(b, full.hi - 1e-6) : flitchFloor(b, full.lo + 1e-6);
      state.setSlice(lo, lo + f);
      return;
    }
    const d = dir * (this.step ?? p.hi - p.lo), lo = Math.round((p.lo + d) * 1e4) / 1e4, hi = Math.round((p.hi + d) * 1e4) / 1e4;
    if (hi <= full.lo + 1e-6 || lo >= full.hi - 1e-6) { toast(dir > 0 ? 'This is the highest level' : 'This is the lowest level', 'info', 1800); return; }
    state.setSlice(lo, hi);
  }

  /** Metres of one step, for the level and for the working plane. */
  private get stride(): number { const p = state.picked; return this.step ?? (p ? p.hi - p.lo : flitchHeight(state.benching)); }
  /** The first press switches the working plane on, at the level being looked at. */
  movePlane(dir: 1 | -1) { state.setWorkZ(state.workZ === null ? state.firstWorkZ() : state.workZ + dir * this.stride); }

  private plane(): HTMLElement {
    const z = state.workZ, box = h('input', { type: 'number', step: 'any', value: z === null ? '' : String(z), placeholder: 'Off', 'aria-label': 'Working plane Z, metres' });
    box.addEventListener('change', () => { const v = parseFloat(box.value); state.setWorkZ(Number.isFinite(v) ? v : null); });
    box.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const v = parseFloat(box.value), dir = e.key === 'ArrowUp' ? 1 : -1;
      if (Number.isFinite(v)) state.setWorkZ(v + dir * this.stride); else this.movePlane(dir);
    });
    const arrow = (dir: 1 | -1) => tip(h('button', { class: 'lv-btn', 'aria-label': `Working plane ${dir > 0 ? 'up' : 'down'}`, onclick: () => this.movePlane(dir) }, icon(dir > 0 ? 'up' : 'down', 18)), `Working plane ${dir > 0 ? 'up' : 'down'}`, `Move it ${dir > 0 ? 'up' : 'down'} by ${r2(this.stride)} m. Shortcut: Shift + Page ${dir > 0 ? 'Up' : 'Down'}.`, 'above');
    return h('div', { class: `lv-group lv-plane ${z === null ? '' : 'on'}` },
      tip(h('label', { class: 'lv-num' }, h('span', { class: 'lv-name' }, h('span', { class: 'lv-long' }, 'Working plane '), 'Z'), box, 'm'), 'Working plane Z', 'The height that lines you draw and holes you place go in at. It does not change what is shown. Empty means off.', 'above'),
      arrow(-1), arrow(1));
  }

  /** Is this level a whole bench or one of its flitches, so its name already says where it is? */
  private isNamed(s: { lo: number; hi: number }): boolean {
    const b = state.benching, f = flitchHeight(b), on = (v: number, step: number) => Math.abs((v - b.base) / step - Math.round((v - b.base) / step)) < 1e-6;
    const h = s.hi - s.lo;
    return (Math.abs(h - f) < 1e-6 && on(s.lo, f)) || (Math.abs(h - b.height) < 1e-6 && on(s.lo, b.height));
  }

  render() { keepFocus(this.host, () => this.draw()); }

  private draw() {
    const p = state.project;
    if (!p) { this.host.replaceChildren(); this.right.replaceChildren(); return; }
    const b = state.benching, s = state.picked, full = state.fullRange();
    const benches = benchesFor(b, full.lo, full.hi);
    const same = (x: number, y: number) => Math.abs(x - y) < 1e-6;
    const bench = s ? benches.find((x) => s.lo >= x.lo - 1e-6 && s.lo < x.hi - 1e-6) ?? null : null;
    const sel = h('select', { 'aria-label': 'Bench' }, h('option', { value: '' }, 'All levels'), ...benches.map((x) => h('option', { value: String(x.lo) }, `Bench ${r2(x.lo)}`))) as HTMLSelectElement;
    if (s && !bench) sel.append(h('option', { value: 'x' }, `${r2(s.lo)} to ${r2(s.hi)}`));
    sel.value = !s ? '' : bench ? String(bench.lo) : 'x';
    sel.addEventListener('change', () => { const x = benches.find((q) => String(q.lo) === sel.value); if (x) state.setSlice(x.lo, x.hi); else state.clearSlice(); });
    const chip = (label: string, lo: number, hi: number, what: string) => {
      const on = !!s && same(s.lo, lo) && same(s.hi, hi);
      return tip(h('button', { class: `flitch ${on ? 'on' : ''}`, 'aria-pressed': String(on), onclick: () => state.setSlice(lo, hi) }, label), label === 'Bench' ? 'Whole bench' : `Flitch ${label}`, what, 'above');
    };
    const chips = bench && b.flitches > 1 ? h('div', { class: 'flitches', role: 'group', 'aria-label': 'Flitches' },
      chip('Bench', bench.lo, bench.hi, `${r2(bench.lo)} to ${r2(bench.hi)} m, all flitches together.`),
      ...bench.flitches.map((x) => chip(state.levelName(x.lo, x.hi), x.lo, x.hi, `${r2(x.lo)} to ${r2(x.hi)} m.`))) : null;
    const step = numInput(this.stride, (v) => { this.step = v > 0 ? v : null; this.render(); }, { min: '0.1', 'aria-label': 'Metres per step' });
    const arrow = (dir: 1 | -1) => tip(h('button', { class: 'lv-btn', onclick: () => this.move(dir) }, icon(dir > 0 ? 'up' : 'down', 18)), dir > 0 ? 'Up' : 'Down', `Move ${dir > 0 ? 'up' : 'down'} by the metres set here. Shortcut: Page ${dir > 0 ? 'Up' : 'Down'}.`, 'above');
    const cut = state.cut, cutBtn = tip(h('button', { class: `lv-btn cut ${cut.on && s ? 'on' : ''}`, 'aria-pressed': String(cut.on && !!s), onclick: () => this.setCut(!(cut.on && s)) }, icon('slice', 18)), 'Cut 3D to this level', 'Shows only the ground from the metres above to the metres below the level you are on. Click again to see everything.', 'above');
    const extra = (k: 'above' | 'below', name: IconAxis) => tip(h('label', { class: `lv-num ${cut.on && s ? '' : 'idle'}` }, h('span', { class: 'lv-word' }, k === 'above' ? 'Above' : 'Below'), h('span', { class: 'lv-mark' }, icon(name, 12)), numInput(cut[k], (v) => { cut[k] = Math.max(0, v); this.setCut(true); }, { min: '0', 'aria-label': `Metres kept ${k}` }), 'm'), k === 'above' ? 'Metres above' : 'Metres below', `Ground kept ${k} the level you are on. Typing a number starts the cut.`, 'above');
    this.host.replaceChildren(
      h('div', { class: 'lv-group' }, tip(h('span', { class: 'lv-ico' }, icon('level', 18)), 'Level', 'The bench and flitch every view is on.', 'above'), sel, ...(chips ? [chips] : [])),
      h('div', { class: 'lv-group' }, arrow(-1), h('label', { class: 'lv-num' }, step, 'm'), arrow(1)),
      h('div', { class: 'lv-group' }, cutBtn, extra('above', 'up'), extra('below', 'down')),
      this.plane(),
      h('span', { class: `lv-now ${s && !this.isNamed(s) ? 'odd' : ''}` }, s ? `RL ${r2(s.lo)} to ${r2(s.hi)} m` : ''),
    );
    this.right.replaceChildren(tip(h('button', { class: 'lv-crs', onclick: () => this.onSettings() }, crsName(p.crs)), 'Coordinate system', 'Click to change it in the project settings.', 'above'));
  }
}
type IconAxis = 'up' | 'down';
