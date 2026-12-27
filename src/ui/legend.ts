import { rampCss } from '../core/color';
import { state } from '../state';
import { h } from './dom';

/** Explains the thick and thin holes (`rings` on a level plan) under a legend, while there are any. */
export function guessedNote(el: HTMLElement, rings = false) {
  if (!state.holesVisible() || !state.guessesShown()) return;
  if (el.classList.contains('hidden')) { el.replaceChildren(); el.classList.remove('hidden'); }
  el.append(h('div', { class: 'legend-row legend-guess' }, h('span', { class: rings ? 'guess-mark ring' : 'guess-mark' }), 'Below last survey'));
}

export function renderLegend(el: HTMLElement, ref: string | null, title?: string) {
  el.replaceChildren();
  const f = state.field(ref);
  if (!f || !ref || !state.project) { el.classList.add('hidden'); return; }
  el.classList.remove('hidden');
  el.append(h('div', { class: 'legend-title' }, title ?? f.label));
  if (f.kind === 'categorical') {
    const cols = state.project.style.categoryColors[ref] ?? {};
    const cats = state.categories(ref);
    for (const c of cats.slice(0, 14)) el.append(h('div', { class: 'legend-row' }, h('span', { class: 'swatch', style: `background:${cols[c] ?? '#999'}` }), c));
    if (cats.length > 14) el.append(h('div', { class: 'hint' }, `+${cats.length - 14} more`));
  } else {
    const st = state.numericStyle(ref);
    if (st.mode === 'classes' && st.breaks && st.colors && st.colors.length === st.breaks.length + 1) {
      const b = st.breaks, unit = f.unit ? ` ${f.unit}` : '';
      for (let i = b.length; i >= 0; i--) {
        const label = i === b.length ? `≥ ${b[i - 1]}${unit}` : i === 0 ? `< ${b[0]}${unit}` : `${b[i - 1]} to ${b[i]}${unit}`;
        el.append(h('div', { class: 'legend-row' }, h('span', { class: 'swatch', style: `background:${st.colors[i]}` }), st.names?.length === b.length + 1 ? h('span', null, st.names[i]) : null, h('span', { class: st.names?.length === b.length + 1 ? 'legend-range' : '' }, label)));
      }
      return;
    }
    el.append(
      h('div', { class: 'legend-ramp', style: `background:${rampCss(st.ramp)}` }),
      h('div', { class: 'legend-scale' }, h('span', null, `≤${st.min}`), h('span', null, st.log ? 'log' : ''), h('span', null, `≥${st.max}`)),
    );
  }
}
