// The panel on the right that says everything there is to say about what was clicked.
import { boxTable, sheetOf, sheetText, type Row, type Sheet } from '../properties';
import { state } from '../state';
import { h, toast } from './dom';
import { lookItems, rowOf, type FeatureHost } from './featureMenu';
import { icon, type IconName } from './icons';
import * as edit from './edit';

const table = (rows: Row[]) => h('table', { class: 'kv' }, h('tbody', null, ...rows.map(([k, v, c]) => h('tr', null, h('td', null, k), h('td', null, c ? h('span', { class: 'swatch', style: `background:${c}` }) : null, v)))));
const part = (q: Sheet['sections'][number]) => h('div', null, h('h4', null, q.title), table(q.rows), q.more ? h('div', { class: 'hint' }, q.more) : null);

export function propertiesPanel(host: FeatureHost): HTMLElement {
  const s = sheetOf(), one = state.targets.length === 1 ? state.targets[0] : null;
  if (!s) return h('div', { class: 'tool-body feature' }, h('p', { class: 'hint' }, 'Click a solid, surface, polygon, line, block or drill hole to see its volume, levels, size and data here. Hold Shift to add up several.'));
  const act = (label: string, i: IconName, run: () => void) => h('button', { class: 'btn small', onclick: run }, icon(i, 16), label);
  const more = lookItems(host).filter((q) => q.label !== 'Properties'), row = one && rowOf(one), xyz = s.box ? boxTable(s.box) : [], sel = state.targets.some((t) => t.kind !== 'section');
  const copy = async () => { try { await navigator.clipboard.writeText(sheetText(s)); toast('Copied. Paste it into a table or a report.', 'ok', 2500); } catch { toast('This browser did not allow copying.', 'error'); } };
  return h('div', { class: 'tool-body feature' },
    h('h3', { class: 'feature-name' }, s.title),
    h('div', { class: 'btn-row' }, act('Zoom to it', 'fitSel', () => host.zoom(false)), sel ? act('Isolate', 'isolate', edit.isolate) : null, ...more.map((q) => act(q.label, q.icon!, q.run)), one?.kind === 'planned' ? act('Change this hole', 'pen', host.planned) : null),
    ...s.sections.filter((q) => q.first).map(part),
    table(s.rows),
    xyz.length ? h('div', null, h('h4', null, 'Where it is, m'), h('table', { class: 'box-xyz' },
      h('thead', null, h('tr', null, h('th'), h('th', null, 'Minimum'), h('th', null, 'Maximum'), h('th', null, 'Size'))),
      h('tbody', null, ...xyz.map((r) => h('tr', null, h('td', null, r.axis), h('td', null, r.min), h('td', null, r.max), h('td', null, r.size)))))) : null,
    ...s.sections.filter((q) => !q.first).map(part),
    h('div', { class: 'btn-row' }, act('Copy', 'copy', () => void copy()), row ? act('Colours and settings', 'settings', () => host.reveal(row)) : null));
}
