// "Export holes": planned holes for Deswik and other mine planning software, in 3D, as a flat plan, or as tables.
import type { PlannedHole } from '../core/types';
import { holesDxf } from '../io/holesDxf';
import { plannedCsv } from '../io/mineExport';
import { state } from '../state';
import { download, field, h, modal, select, toast } from './dom';

type Dip = 'negative' | 'positive';
/** Kept while the page is open. */
const last = { on: new Set(['3d', 'plan', 'csv']), dip: 'negative' as Dip };
const KINDS = [
  { id: '3d', name: '3D holes (.dxf)', what: 'Lines from collar to toe, at their level' },
  { id: 'plan', name: '2D plan (.dxf)', what: 'Flat, with level, depth, azimuth and dip written' },
  { id: 'csv', name: 'Collar and survey (.csv)', what: 'For a drillhole database' },
];

/** The files for these holes: [name, content, type]. */
export function holeFiles(holes: PlannedHole[], on: Set<string>, dip: Dip, title: string): [string, string, string][] {
  const t = title.replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim() || 'planned holes', out: [string, string, string][] = [];
  if (on.has('3d')) out.push([`${t} 3D.dxf`, holesDxf(holes, '3d', dip), 'application/dxf']);
  if (on.has('plan')) out.push([`${t} 2D plan.dxf`, holesDxf(holes, 'plan', dip), 'application/dxf']);
  if (on.has('csv')) { const f = plannedCsv(holes, dip); out.push([`${t} collar.csv`, f.collar, 'text/csv'], [`${t} survey.csv`, f.survey, 'text/csv']); }
  return out;
}

export function openHoleExport(all: PlannedHole[], title = state.project?.names?.planned ?? 'Planned holes') {
  if (!all.length) { toast('No planned holes yet', 'info'); return; }
  const ids = new Set(state.targets.flatMap((t) => (t.kind === 'planned' ? [t.id] : []))), some = all.filter((p) => ids.has(p.id));
  let only = some.length > 0 && some.length < all.length;
  const which = only ? field('Holes', select([{ value: 'some', label: `Selected: ${some.length}` }, { value: 'all', label: `All ${all.length}` }], 'some', (v) => { only = v === 'some'; })) : h('div', { class: 'hint' }, `${all.length} ${all.length === 1 ? 'hole' : 'holes'}`);
  const rows = KINDS.map((k) => {
    const b = h('input', { type: 'checkbox', checked: last.on.has(k.id) });
    b.addEventListener('change', () => { if (b.checked) last.on.add(k.id); else last.on.delete(k.id); });
    return h('label', { class: 'pick-row' }, b, h('span', null, k.name), h('span', { class: 'hint' }, k.what));
  });
  modal('Export holes', h('div', null, which,
    h('div', { class: 'field-label', style: 'margin-top:12px' }, 'Files for Deswik or other software'), h('div', { class: 'pick-list' }, ...rows),
    field('Dip in the files', select([{ value: 'negative', label: 'Down is negative (-90)' }, { value: 'positive', label: 'Down is positive (90)' }], last.dip, (x) => { last.dip = x as Dip; })),
    h('div', { class: 'hint' }, 'If holes made from the tables point up in the other software, change the dip here. The DXF lines are drawn the right way with either choice.')), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Export', primary: true, onClick: () => {
      const files = holeFiles(only ? some : all, last.on, last.dip, title);
      if (!files.length) { toast('Tick something to export.', 'info'); return false; }
      files.forEach(([n, d, t], i) => setTimeout(() => download(n, d, t), i * 300));
      toast(`${files.length} ${files.length === 1 ? 'file' : 'files'} saved to your downloads`, 'ok');
      return true;
    } },
  ]);
}
