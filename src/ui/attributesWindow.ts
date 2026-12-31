// The attribute table: one line per solid, line, sample or hole. A click on a line selects it in the views.
import { arrangeLines, cellText, tableOf } from '../attributes';
import { toCsv } from '../io/parse';
import { state, type Target } from '../state';
import { download, h, modal, toast } from './dom';

/** Lines drawn at once. Search and sorting go through all of them. */
const MOST = 500;

export function openAttributes(t: Target, zoom: () => void, words = '') {
  const table = tableOf(t);
  if (!table?.lines.length) { toast('There is nothing to list here.', 'info'); return; }
  let by: number | null = null, down = false;
  const find = h('input', { type: 'search', value: words, placeholder: `Search ${table.lines.length.toLocaleString('en-US')} ${table.what[table.lines.length === 1 ? 0 : 1]}`, 'aria-label': 'Search the table' });
  const body = h('tbody'), head = h('tr'), note = h('span', { class: 'hint' });
  const draw = () => {
    const list = arrangeLines(table, find.value, by, down), n = list.length;
    head.replaceChildren(...table.heads.map((c, i) => h('th', { class: c.dec === undefined ? '' : 'num', 'aria-sort': by === i ? (down ? 'descending' : 'ascending') : 'none' },
      h('button', { class: 'sort', title: 'Sort by this column', onclick: () => { if (by === i) down = !down; else { by = i; down = false; } draw(); } }, `${c.name}${c.unit ? `, ${c.unit}` : ''}${by === i ? (down ? ' ▾' : ' ▴') : ''}`))));
    body.replaceChildren(...list.slice(0, MOST).map((l) => {
      const go = () => { close(); if (l.column && l.target?.kind === 'model') { state.setAttr(l.target.id, l.column); state.setModelsShown([l.target.id], true); return; } state.setTargets(l.target ? [l.target] : [], l.piece ? [l.piece] : []); zoom(); };
      return h('tr', { tabindex: 0, onclick: go, onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === 'Enter') { e.preventDefault(); go(); } } }, ...l.cells.map((c, i) => h('td', { class: table.heads[i].dec === undefined ? '' : 'num' }, cellText(c, table.heads[i].dec))));
    }));
    note.textContent = `${n > MOST ? `The first ${MOST} of ${n.toLocaleString('en-US')}. ` : ''}${table.heads[0].name === 'Column' ? 'Click a line to show that column.' : 'Click a line to select it and zoom to it.'}`;
  };
  find.addEventListener('input', draw);
  draw();
  const close = modal(`${table.title}: attribute table`, h('div', { class: 'attr' }, h('div', { class: 'attr-top' }, find, note), h('div', { class: 'attr-table' }, h('table', { class: 'grid' }, h('thead', null, head), body))), [
    { label: 'Save as CSV', onClick: () => {
      const list = arrangeLines(table, find.value, by, down);
      download(`${table.title.replace(/[^\w\- ]+/g, '').trim() || 'attributes'}.csv`, toCsv(table.heads.map((c) => (c.unit ? `${c.name} (${c.unit})` : c.name)), list.map((l) => l.cells.map((c, i) => { const d = table.heads[i].dec; return typeof c === 'number' && d !== undefined && d >= 0 ? +c.toFixed(Math.max(d, 3)) : c; }))));
      return false;
    } },
    { label: 'Close', primary: true, onClick: () => {} },
  ], true);
}
