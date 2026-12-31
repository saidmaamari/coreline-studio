// Satellite or street map behind the data. A project that has no coordinate system yet is asked for it here, and the picture follows at once.
import { landsAt } from '../core/crs';
import { state } from '../state';
import type { Basemap } from '../views/plan';
import { crsPicker } from './crsPicker';
import { field, h, modal, toast } from './dom';
import { menu } from './menu';

export interface BackgroundHost {
  /** The map knows where on Earth the project is. */
  ready: () => boolean;
  now: () => Basemap;
  show: (b: Basemap) => void;
  /** Opens the project settings, where a mine grid is tied to a map system. */
  mineGrid: () => void;
}

const CHOICES = [['none', 'None'], ['imagery', 'Satellite'], ['osm', 'Street map']] as const;

export function backgroundMenu(at: HTMLElement, host: BackgroundHost) {
  menu(at, CHOICES.map(([k, label]) => ({ label, on: host.now() === k, run: () => (k === 'none' || host.ready() ? host.show(k) : askWhere(k, host)) })));
}

function askWhere(b: Basemap, host: BackgroundHost) {
  const p = state.project;
  if (!p) return;
  const e = state.extent(), where = h('div', { class: 'hint', role: 'status' });
  const says = () => {
    const l = pick.value && e ? landsAt(pick.value, (e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2) : null;
    where.classList.toggle('warn-text', !!l && !l.likely);
    where.textContent = !l ? '' : l.likely ? `Your data will be at ${l.text}.` : `Your data would be at ${l.text}, which is outside this system. Choose another one, or use Mine grid if these are local mine coordinates.`;
  };
  const pick = crsPicker(p.crs?.startsWith('EPSG') ? p.crs : '', says);
  says();
  modal('Where is this project?', h('div', null,
    field('Coordinate system of your data', pick.el, 'The map needs this once to put the picture in the right place. Your coordinates are not changed.'), where), [
    { label: 'Mine grid', onClick: () => { setTimeout(host.mineGrid); } },
    { label: 'Cancel', onClick: () => {} },
    { label: 'Show the map', primary: true, onClick: () => {
      if (!pick.value) { toast('Choose the coordinate system first', 'info'); return false; }
      delete p.grid;
      p.crs = pick.value;
      state.touch();
      state.emit('project');
      if (!host.ready()) { toast('This system cannot be shown on a map', 'error'); return false; }
      host.show(b);
      return true;
    } },
  ]);
}
