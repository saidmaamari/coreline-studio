// Choosing a coordinate system by typing part of its name, its number or a country.
import { crsName, findSystems } from '../core/crs';
import { h } from './dom';

let count = 0;
export interface CrsPicker { el: HTMLElement; readonly value: string; set(v: string): void }
/** `value` is a key such as EPSG:32640, or '' for a local grid. */
export function crsPicker(value: string, onChange: (v: string) => void = () => {}): CrsPicker {
  const id = `crs-list-${++count}`, LOCAL = 'Local grid (no map projection)', nameOf = (v: string) => (v ? `${crsName(v)}${v.startsWith('EPSG') ? ` (${v})` : ''}` : LOCAL);
  const input = h('input', { type: 'text', value: nameOf(value), role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id, 'aria-autocomplete': 'list', autocomplete: 'off', spellcheck: 'false', placeholder: 'Type a name, a country or an EPSG number' });
  const list = h('div', { class: 'crs-list hidden', id, role: 'listbox', onmousedown: (e: Event) => e.preventDefault(), /* a click must not reach the label around it, which would open the list again */ onclick: (e: Event) => e.preventDefault() }), el = h('div', { class: 'crs-pick' }, input, list);
  let rows: { el: HTMLElement; v: string }[] = [], at = -1;
  const shut = () => { list.classList.add('hidden'); input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); input.value = nameOf(value); };
  const mark = (i: number, scroll = true) => { rows[at]?.el.setAttribute('aria-selected', 'false'); at = rows.length ? (i + rows.length) % rows.length : -1; const r = rows[at]; if (!r) return; r.el.setAttribute('aria-selected', 'true'); input.setAttribute('aria-activedescendant', r.el.id); if (scroll) r.el.scrollIntoView({ block: 'nearest' }); };
  const take = (v: string) => { const was = value; value = v; shut(); if (v !== was) onChange(v); };
  const draw = (typed: string) => {
    const { best, more } = findSystems(typed), local = !typed.trim() || 'local grid none'.includes(typed.trim().toLowerCase());
    rows = [];
    const row = (v: string, name: string, where: string) => { const i = rows.length, r = h('div', { class: 'crs-row', role: 'option', id: `${id}-${i}`, 'aria-selected': 'false', onpointermove: () => { if (at !== i) mark(i, false); }, onclick: () => take(v) }, h('b', null, name), h('span', null, where)); rows.push({ el: r, v }); return r; };
    list.replaceChildren(...(local ? [row('', LOCAL, '')] : []), ...best.map((s) => row(s.key, s.name, `${s.key}, ${s.area}`)), ...(!typed.trim() ? [h('div', { class: 'finder-more' }, 'Type to search about 4,700 systems of the world.')] : more ? [h('div', { class: 'finder-more' }, `${more.toLocaleString('en-US')} more. Type more letters.`)] : !rows.length ? [h('div', { class: 'finder-more' }, 'Nothing found. Systems in feet are not in the list, because the app works in metres.')] : []));
    list.classList.remove('hidden'); input.setAttribute('aria-expanded', 'true');
    list.scrollTop = 0; at = -1; mark(typed.trim() ? 0 : Math.max(0, rows.findIndex((r) => r.v === value)));
  };
  input.addEventListener('focus', () => { input.select(); });
  input.addEventListener('click', () => { if (list.classList.contains('hidden')) draw(''); });
  input.addEventListener('input', () => draw(input.value));
  input.addEventListener('blur', () => shut());
  input.addEventListener('keydown', (e) => {
    const open = !list.classList.contains('hidden');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (open) mark(at + (e.key === 'ArrowDown' ? 1 : -1)); else draw(''); }
    else if (e.key === 'Enter' && open) { e.preventDefault(); e.stopPropagation(); if (rows[at]) take(rows[at].v); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); shut(); }
  });
  return { el, get value() { return value; }, set(v) { value = v; input.value = nameOf(v); } };
}
