import { RAMP_NAMES, rampCss } from '../core/color';
import type { RampName } from '../core/types';
import { state } from '../state';
import { classEditor } from './classEditor';
import { field, h, numInput } from './dom';

/** Colour editor for one field: categorical colours, or smooth ramp / user cut-offs for numbers. */
export function styleEditor(ref: string): HTMLElement {
  const host = h('div', { class: 'style-editor' });
  const render = () => {
    host.replaceChildren();
    const p = state.project;
    const f = state.field(ref);
    if (!p || !f) return;
    const upd = () => { state.touch(); state.emit('style');  };
    if (f.kind === 'categorical') {
      const map = (p.style.categoryColors[ref] ??= {});
      host.append(h('div', { class: 'style-cats' }, ...state.categories(ref).slice(0, 40).map((c) => {
        const inp = h('input', { type: 'color', value: map[c] ?? '#999999' });
        inp.addEventListener('input', () => { map[c] = inp.value; upd(); });
        return h('label', { class: 'cat-row' }, inp, h('span', null, c));
      })));
      return;
    }
    const st = (p.style.numericRanges[ref] ??= { min: 0, max: 1, log: false, ramp: 'geo' });
    const classes = st.mode === 'classes';
    host.append(h('div', { class: 'seg small' },
      h('button', { class: classes ? '' : 'active', onclick: () => { st.mode = 'ramp'; render(); upd(); } }, 'Smooth colours'),
      h('button', { class: classes ? 'active' : '', onclick: () => { state.materials(ref); render(); upd(); } }, 'My cut-offs'),
    ));
    if (!classes) {
      const logCb = h('input', { type: 'checkbox', checked: st.log });
      logCb.addEventListener('change', () => { st.log = logCb.checked; upd(); });
      host.append(
        h('div', { class: 'ramp-picker' }, ...RAMP_NAMES.map((r) => h('button', { class: `ramp ${st.ramp === r ? 'active' : ''}`, title: r, style: `background:${rampCss(r)}`, onclick: () => { st.ramp = r as RampName; render(); upd(); } }))),
        h('div', { class: 'row2' }, field('Min', numInput(st.min, (v) => { st.min = v; upd(); })), field('Max', numInput(st.max, (v) => { st.max = v; upd(); }))),
        h('label', { class: 'inline', title: 'Spreads low and medium grades across more of the colour bar' }, logCb, 'Log scale'),
      );
      return;
    }
    host.append(classEditor(ref));
  };
  render();
  return host;
}
