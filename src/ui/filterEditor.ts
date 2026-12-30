// Which blocks of a model are drawn: conditions on any of its columns. All of them must be true.
import type { BlockFilter } from '../core/blockFilter';
import { int } from '../measure';
import { activeFilters, blocksKept } from '../models';
import { state, type ModelEntry } from '../state';
import { fmt, h, select } from './dom';
import { icon } from './icons';

/** How much ground the conditions leave, with tonnes and the average of the column on screen when they are known. */
export function keptText(m: ModelEntry): string {
  const keep = blocksKept(m), r = m.result;
  if (!keep || !r) return '';
  const g = r.grid, one = g.dx * g.dy * g.dz, d = m.density;
  let n = 0, all = 0, mass = 0, heavy = 0, sum = 0, w = 0;
  for (let i = 0; i < keep.length; i++) {
    const has = m.attrs.some((a) => (a.kind === 'geology' ? a.result.values[i] >= 0 : !Number.isNaN(a.result.values[i])));
    if (has) all++;
    if (!keep[i]) continue;
    n++;
    const t = d && d[i] > 0 ? d[i] : 0;
    if (t) { mass += t * one; heavy++; }
    if (m.kind === 'grade' && !Number.isNaN(r.values[i])) { const by = d ? t : 1; sum += r.values[i] * by; w += by; }
  }
  if (!n) return 'No block meets this.';
  return `${int(n)} of ${int(all)} blocks, ${int(n * one)} m³${heavy === n ? `, ${int(mass)} t` : ''}${w > 0 ? `, ${m.meta!.label} ${fmt(sum / w)} on average` : ''}.`;
}

export function filterEditor(m: ModelEntry): HTMLElement {
  const host = h('div', { class: 'filter-editor' });
  const save = (l: BlockFilter[]) => { state.setFilters(m.id, l); draw(); };
  const draw = () => {
    const list = m.filters ?? [], change = (i: number, f: BlockFilter | null) => save(list.flatMap((q, k) => (k === i ? f ?? [] : q)));
    const rows = list.map((f, i) => {
      const a = m.attrs.find((q) => q.meta.field === f.field);
      if (!a) return null; // the column is gone, so the condition asks nothing
      const col = select(m.attrs.map((q) => ({ value: q.meta.field, label: q.meta.label })), f.field, (v) => change(i, { field: v }), { 'aria-label': 'Data of this condition' });
      const off = h('button', { class: 'icon-btn', title: 'Remove this condition', 'aria-label': `Remove the condition on ${a.meta.label}`, onclick: () => change(i, null) }, icon('close', 12));
      if (a.kind === 'geology') {
        const colours = state.project!.style.categoryColors[f.field] ?? {};
        return h('div', { class: 'filter-row' }, h('div', { class: 'filter-head' }, col, off), h('div', { class: 'filter-codes' }, ...a.result.categories.map((c) => {
          const t = h('input', { type: 'checkbox', checked: !!f.codes?.includes(c) });
          t.addEventListener('change', () => { const had = f.codes ?? [], next = t.checked ? [...had, c] : had.filter((q) => q !== c); change(i, { field: f.field, ...(next.length ? { codes: a.result.categories.filter((q) => next.includes(q)) } : {}) }); });
          return h('label', { class: 'inline' }, t, h('span', { class: 'swatch', style: `background:${colours[c] ?? '#999999'}` }), c);
        })));
      }
      const box = (k: 'min' | 'max', word: string) => {
        const b = h('input', { type: 'number', step: 'any', value: f[k] === undefined ? '' : String(f[k]), placeholder: 'any', 'aria-label': `${a.meta.label} ${word}` });
        b.addEventListener('change', () => { const v = parseFloat(b.value), { [k]: _, ...rest } = f; change(i, Number.isFinite(v) ? { ...rest, [k]: v } : rest); });
        return h('label', { class: 'filter-num' }, h('span', { class: 'hint' }, word), b);
      };
      return h('div', { class: 'filter-row' }, h('div', { class: 'filter-head' }, col, off), h('div', { class: 'filter-range' }, box('min', 'from'), box('max', 'to'), h('span', { class: 'hint' }, a.meta.unit)));
    });
    const free = m.attrs.filter((a) => !list.some((f) => f.field === a.meta.field)), next = (list.length ? free.find((a) => a.kind === 'geology') : free.find((a) => a === m.attrs.find((q) => q.meta.field === m.meta?.field))) ?? free[0] ?? m.attrs[0], // the data on screen first, then a rock type
      on = activeFilters(m).length, backwards = list.some((f) => f.min !== undefined && f.max !== undefined && f.min > f.max);
    host.replaceChildren(
      h('div', { class: 'field-label', style: 'margin-top:8px' }, 'Show only blocks where'),
      ...rows.filter((r): r is HTMLDivElement => !!r),
      h('button', { class: 'btn small', onclick: () => save([...list, { field: next.meta.field }]) }, icon('plus', 12), list.length ? 'Add another condition' : 'Add a condition'),
      h('div', { class: `hint ${backwards ? 'warn-text' : ''}` }, backwards ? 'The first number must be the smaller one.' : on ? `${keptText(m)}${on > 1 ? ' All conditions must be true.' : ''}` : list.length ? 'Write a number or tick what to keep.' : 'For example copper from 0.5, and one rock type.'));
  };
  draw();
  return host;
}
