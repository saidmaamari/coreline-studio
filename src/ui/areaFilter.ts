// Which holes, and "only inside this area" in projects that have areas: one choice shared by Hole log and Data.
import { state } from '../state';
import { h } from './dom';

export function areaFilter(all: string, off = false): HTMLElement {
  const s = h('select', { 'aria-label': 'Area', disabled: off },
    h('option', { value: '' }, all),
    ...state.areas.map((a) => h('option', { value: a.id, selected: a.id === state.inArea }, `Only inside ${a.name}`)));
  s.addEventListener('change', () => state.setInArea(s.value || null));
  const area = !state.areas.length ? null : h('label', { class: 'area-filter', title: off ? 'Save or discard your edits first' : 'Show only what is inside an area' }, h('span', null, 'Area'), s);
  const sets = state.holeSets.filter((q) => state.setCount(q.id));
  if (sets.length < 2) return h('div', { class: 'filters' }, area);
  const pick = h('select', { 'aria-label': 'Holes of', disabled: off }, h('option', { value: '' }, 'All holes'), ...sets.map((q) => h('option', { value: q.id, selected: q.id === state.inSet }, `${q.name}, ${state.setCount(q.id)} holes`)));
  pick.addEventListener('change', () => state.setInSet(pick.value || null));
  return h('div', { class: 'filters' }, h('label', { class: 'area-filter' }, h('span', null, 'Holes'), pick), area);
}
