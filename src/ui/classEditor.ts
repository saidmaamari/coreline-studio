// The one editor for grade classes: cut-off, name and colour. Holes, models, Compare and Layout all use the result.
import { RAMP_NAMES, hexToRgb, rampColor, rampCss, rgbToHex } from '../core/color';
import { defaultMaterialNames, state } from '../state';
import { h, numInput } from './dom';
import { icon } from './icons';

export function classEditor(ref: string, onStructure?: () => void): HTMLElement {
  const host = h('div', { class: 'class-editor' });
  const unit = state.field(ref)?.unit ?? '';
  const st = () => { state.materials(ref); return state.project!.style.numericRanges[ref]; };
  const changed = () => { state.touch(); state.emit('style'); };
  const render = () => {
    const s = st(), n = s.breaks!.length;
    const list = h('div', { class: 'class-list named' });
    for (let i = n; i >= 0; i--) {
      const col = h('input', { type: 'color', value: s.colors![i], title: 'Colour', 'aria-label': `Colour of ${s.names![i]}` });
      col.addEventListener('input', () => { st().colors![i] = col.value; changed(); });
      const name = h('input', { type: 'text', value: s.names![i], 'aria-label': 'Material name' });
      name.addEventListener('change', () => { st().names![i] = name.value.trim() || defaultMaterialNames(n + 1)[i]; changed(); });
      if (i === 0) { list.append(h('div', { class: 'class-row' }, col, name, h('span', { class: 'hint' }, '<'), h('span', { class: 'below-label' }, `${s.breaks![0]}`), h('span'))); continue; }
      const cut = numInput(s.breaks![i - 1], (v) => {
        const q = st();
        q.breaks![i - 1] = v;
        const rows = q.breaks!.map((b, k) => ({ b, c: q.colors![k + 1], m: q.names![k + 1] })).sort((x, y) => x.b - y.b);
        q.breaks = rows.map((x) => x.b); q.colors = [q.colors![0], ...rows.map((x) => x.c)]; q.names = [q.names![0], ...rows.map((x) => x.m)];
        render(); changed(); onStructure?.();
      }, { 'aria-label': `Cut-off of ${s.names![i]}` });
      list.append(h('div', { class: 'class-row' }, col, name, h('span', { class: 'hint' }, '≥'), cut,
        h('button', { class: 'icon-btn', title: 'Remove this class', disabled: n <= 1, onclick: () => { const q = st(); q.breaks!.splice(i - 1, 1); q.colors!.splice(i, 1); q.names!.splice(i, 1); render(); changed(); onStructure?.(); } }, icon('close', 12))));
    }
    host.replaceChildren(
      list,
      h('div', { class: 'preset-row' },
        h('button', { class: 'btn small', onclick: () => {
          const q = st(), top = q.breaks![q.breaks!.length - 1];
          const [r, g, b] = hexToRgb(q.colors![q.colors!.length - 1]);
          q.breaks!.push(top > 0 ? +(top * 2).toPrecision(3) : 1);
          q.colors!.push(rgbToHex([r * 0.6, g * 0.6, b * 0.6]));
          q.names!.push(`Class ${q.breaks!.length}`);
          render(); changed(); onStructure?.();
        } }, icon('plus', 12), 'Add class'),
        h('span', { class: 'spacer' }),
        ...RAMP_NAMES.map((r) => h('button', { class: 'preset', title: `Colour set: ${r}`, 'aria-label': `Colour set: ${r}`, style: `background:${rampCss(r)}`, onclick: () => { const q = st(), m = q.colors!.length; q.colors = q.colors!.map((_, i) => rgbToHex(rampColor(r, m === 1 ? 0.5 : i / (m - 1)))); render(); changed(); } })),
      ),
      h('div', { class: 'hint explain' }, `Cut-offs${unit ? ` in ${unit}` : ''}. Each class runs from its cut-off up to the next one.`),
    );
  };
  render();
  return host;
}
