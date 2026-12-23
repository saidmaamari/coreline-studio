// The level ladder: benches and flitches beside the views. One click moves every view to that level.
import { benchesFor } from '../core/mine';
import { r2 } from '../compare';
import { state } from '../state';
import { field, h, modal, numInput, toast } from './dom';

export class Ladder {
  readonly el = h('nav', { class: 'ladder', 'aria-label': 'Levels' });

  constructor() {
    for (const e of ['project', 'model', 'level'] as const) state.on(e, () => this.render());
  }

  render() {
    if (!state.project) { this.el.replaceChildren(); return; }
    const top = this.el.querySelector('.rungs')?.scrollTop ?? 0, had = !!this.el.querySelector('.rungs');
    let lo = Infinity, hi = -Infinity;
    for (const m of state.gradeModels()) { const g = m.result!.grid; lo = Math.min(lo, g.oz - g.dz / 2); hi = Math.max(hi, g.oz + (g.nz - 0.5) * g.dz); }
    if (hi <= lo) { const e = state.extent(); if (!e) { this.el.replaceChildren(); return; } lo = e.minZ; hi = e.maxZ; }
    const b = state.benching, s = state.slice, one = b.flitches === 1;
    const rung = (label: string, a: number, z: number, bench: boolean) => {
      const on = Math.abs(a - s.lo) < 1e-6 && Math.abs(z - s.hi) < 1e-6;
      return h('button', { class: `rung${bench ? ' bench' : ''}${on ? ' on' : ''}`, 'aria-pressed': String(on), title: `${bench ? 'Whole bench' : 'Flitch'} ${r2(a)} to ${r2(z)} m`, onclick: () => state.setSlice(a, z) }, label);
    };
    const rungs = h('div', { class: 'rungs' });
    for (const x of benchesFor(b, lo, hi)) {
      rungs.append(rung(one ? r2(x.lo) : `Bench ${r2(x.lo)}`, x.lo, x.hi, !one));
      if (!one) for (const f of x.flitches) rungs.append(rung(r2(f.lo), f.lo, f.hi, false));
    }
    this.el.replaceChildren(h('button', { class: 'btn small ladder-set', title: 'Set bench height and flitches', onclick: () => this.settings() }, 'Set levels'), rungs);
    if (had) rungs.scrollTop = top;
    this.reveal(!had);
  }

  /** Keep the picked level in sight. */
  reveal(centre = false) {
    const r = this.el.querySelector<HTMLElement>('.rungs'), on = this.el.querySelector<HTMLElement>('.rung.on');
    if (!r || !on || !r.clientHeight) return;
    const y = on.offsetTop - r.offsetTop;
    if (centre || y < r.scrollTop || y + on.offsetHeight > r.scrollTop + r.clientHeight) r.scrollTop = y - r.clientHeight / 2 + on.offsetHeight / 2;
  }

  private settings() {
    const v = { ...state.benching };
    const note = h('div', { class: 'hint' });
    const sync = () => { note.textContent = v.height > 0 && v.flitches >= 1 ? `Flitches of ${r2(v.height / v.flitches)} m. Benches at ${[0, 1, 2].map((k) => r2(v.base + k * v.height)).join(', ')} and so on.` : ''; };
    sync();
    modal('Benches and flitches', h('div', null,
      field('Bench height, m', numInput(v.height, (x) => { v.height = x; sync(); })),
      field('Flitches in each bench', numInput(v.flitches, (x) => { v.flitches = Math.round(x); sync(); }, { min: '1', step: '1' })),
      field('Floor level of any one bench', numInput(v.base, (x) => { v.base = x; sync(); }), 'Take it from your mine design, e.g. 480'),
      note,
    ), [
      { label: 'Cancel', onClick: () => {} },
      { label: 'Save', primary: true, onClick: () => { if (!(v.height > 0) || !(v.flitches >= 1) || v.flitches > 20) { toast('Bench height must be above 0, with 1 to 20 flitches', 'error'); return false; } state.setBenching(v); return true; } },
    ]);
  }
}
