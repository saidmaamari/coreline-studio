// "Only inside this area": one choice shared by Hole log and Data.
import type { Team } from '../core/types';
import { state } from '../state';
import { h } from './dom';

export function areaFilter(all: string, draw: () => void, off = false): HTMLElement {
  const known = state.areas.some((a) => a.id === state.inArea);
  const s = h('select', { 'aria-label': 'Area', disabled: off },
    h('option', { value: '' }, all),
    ...state.areas.map((a) => h('option', { value: a.id, selected: a.id === state.inArea }, `Only inside ${a.name}`)),
    h('option', { value: '+' }, 'Draw a new area…'));
  s.addEventListener('change', () => { if (s.value !== '+') { state.setInArea(s.value || null); return; } s.value = known ? state.inArea! : ''; draw(); });
  const area = h('label', { class: 'area-filter', title: off ? 'Save or discard your edits first' : 'Show only what is inside an area' }, h('span', null, 'Area'), s);
  if (!state.teamCount('gc') || !state.teamCount('exp')) return area;
  const team = h('select', { 'aria-label': 'Holes of', disabled: off }, ...([['', 'Exploration and grade control'], ['exp', `Exploration, ${state.teamCount('exp')} holes`], ['gc', `Grade control, ${state.teamCount('gc')} holes`]] as const).map(([v, t]) => h('option', { value: v, selected: v === (state.inTeam ?? '') }, t)));
  team.addEventListener('change', () => state.setInTeam((team.value || null) as Team | null));
  return h('div', { class: 'filters' }, h('label', { class: 'area-filter' }, h('span', null, 'Holes'), team), area);
}
