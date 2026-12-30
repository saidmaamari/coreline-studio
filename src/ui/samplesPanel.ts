// Settings of a set of surface samples, and the picture of a value between them.
import { firstColumn, gridCell, gridSamples, sampleBounds, sampleSpacing, sampleValues } from '../core/samples';
import { rgbToHex } from '../core/color';
import { mapKey } from '../core/arrange';
import { fieldRef, type CellValue, type ImageLayer, type PointsLayer } from '../core/types';
import { newId } from '../store/db';
import { numericColor, state } from '../state';
import { field, h, modal, numInput, select, toast } from './dom';
import { styleEditor } from './styleEditor';
import { keepUndo } from './undo';

export const PLAIN = '#b0b8c4';
/** One place, as the views show it when it is pointed at or clicked. */
export function sampleRows(l: PointsLayer, r: { values: Record<string, CellValue> }): [string, string, string?][] {
  return [...l.columns].sort((a, b) => Number(b.name === l.field) - Number(a.name === l.field)).flatMap((c) => {
    const v = r.values[c.name];
    if (v === null || v === undefined || v === '') return [];
    const rgb = c.name === l.field ? state.colorOf(fieldRef(l.id, c.name), v) : null;
    return [[c.name, `${v}${c.unit ? ` ${c.unit}` : ''}`, rgb ? rgbToHex(rgb) : undefined] as [string, string, string?]];
  });
}

export function samplesProps(l: PointsLayer, again: () => void): HTMLElement {
  const set = (p: Partial<PointsLayer>) => { Object.assign(l, p); state.emit('layers'); state.emit('style'); again(); };
  const size = h('input', { type: 'range', min: '0.4', max: '3', step: '0.1', value: String(l.size ?? 1), 'aria-label': 'Size' });
  size.addEventListener('change', () => set({ size: parseFloat(size.value) }));
  const names = h('input', { type: 'checkbox', checked: !!l.names });
  names.addEventListener('change', () => set({ names: names.checked }));
  const col = l.columns.find((c) => c.name === l.field), dry = l.rows.filter((r) => r.z === null).length;
  return h('div', null,
    field('Colour by', select([{ value: '', label: 'None' }, ...l.columns.map((c) => ({ value: c.name, label: c.name }))], l.field ?? '', (v) => set({ field: v || undefined }))),
    col ? styleEditor(fieldRef(l.id, col.name)) : null,
    field('Size', size), h('label', { class: 'inline' }, names, 'Sample names on the map'),
    col?.kind === 'numeric' ? h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => openGrid(l) }, 'Make a grid from these')) : null,
    h('div', { class: 'hint' }, `${l.rows.length.toLocaleString('en-US')} samples.${dry ? ` ${dry === l.rows.length ? 'They have no elevation, so they' : `${dry.toLocaleString('en-US')} have no elevation and`} lie on the ground.` : ''}`));
}

/** Ask how to grid, then put the picture in the project under the samples. */
export function openGrid(l: PointsLayer) {
  const nums = l.columns.filter((c) => c.kind === 'numeric');
  if (!nums.length) { toast('These samples have no numbers to grid.', 'info'); return; }
  let column = nums.some((c) => c.name === l.field) ? l.field! : nums[0].name;
  const spacing = sampleSpacing(l.rows), r3 = (v: number) => +v.toPrecision(3);
  let cell = r3(gridCell(sampleBounds(l), spacing)), reach = r3(spacing * 3), log = false;
  const box = h('input', { type: 'checkbox' }), logs = h('label', { class: 'inline' }, box, 'Hold back very high samples (average the logarithms)');
  const guess = () => { const v = sampleValues(l, column).map((q) => q.v).sort((a, b) => a - b); log = v.length > 0 && v[0] >= 0 && v.reduce((a, b) => a + b, 0) / v.length > 1.5 * v[v.length >> 1]; box.checked = log; logs.classList.toggle('hidden', !v.length || v[0] < 0); };
  box.addEventListener('change', () => { log = box.checked; });
  guess();
  modal(`Grid of ${l.name}`, h('div', null,
    field('Value', select(nums.map((c) => ({ value: c.name, label: c.name })), column, (v) => { column = v; guess(); })),
    h('div', { class: 'row2' }, field('Cell size, m', numInput(cell, (v) => { cell = v; })), field('Reach, m', numInput(reach, (v) => { reach = v; }), 'Ground further than this from any sample stays empty.')),
    logs, h('div', { class: 'hint' }, 'Every cell is the average of the 12 nearest samples, the nearer ones counting more (inverse distance squared). It uses the colours the samples have now.')),
  [{ label: 'Cancel', onClick: () => {} }, { label: 'Make the grid', primary: true, onClick: () => {
    const pts = sampleValues(l, column), b = sampleBounds(l);
    if (!(cell > 0) || !(reach > 0)) { toast('Cell size and reach must be above zero.', 'error'); return false; }
    if (((b[2] - b[0] + reach) / cell) * ((b[3] - b[1] + reach) / cell) > 4e6) { toast('That is more than 4 million cells. Use larger cells.', 'error', 5000); return false; }
    const g = gridSamples(pts, cell, reach, log), cv = document.createElement('canvas'), st = state.numericStyle(fieldRef(l.id, column));
    cv.width = g.nx; cv.height = g.ny;
    const im = new ImageData(g.nx, g.ny);
    for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) { const v = g.v[j * g.nx + i]; if (Number.isNaN(v)) continue; const c = numericColor(st, v), o = ((g.ny - 1 - j) * g.nx + i) * 4; im.data.set([c[0], c[1], c[2], 255], o); }
    cv.getContext('2d')!.putImageData(im, 0, 0);
    const name = `${column}, grid of ${l.name}`, old = state.mapLayers.find((q): q is ImageLayer => q.kind === 'image' && q.name === name);
    const img: ImageLayer = { id: old?.id ?? newId(), kind: 'image', name, source: l.name, visible: true, opacity: old?.opacity ?? 0.75, minX: g.x0, minY: g.y0, maxX: g.x0 + g.nx * cell, maxY: g.y0 + g.ny * cell, width: g.nx, height: g.ny, dataUrl: cv.toDataURL('image/png'), note: `Inverse distance squared, cells of ${cell} m, reach ${reach} m${log ? ', logarithms averaged' : ''}` };
    if (old) { Object.assign(old, img); state.emit('layers'); } else { const home = state.layerOf(mapKey(l.id)); state.addMapLayer(img); if (home) state.putIn([mapKey(img.id)], home.id); }
    if (l.field !== column) { l.field = column; state.emit('layers'); }
    keepUndo(name);
    toast(`${old ? 'Grid made again' : 'Grid added'}: ${name}`, 'ok');
  } }]);
}

/** A set as it comes in: coloured by its first grade. */
export function newSamples(name: string, source: string, columns: PointsLayer['columns'], rows: PointsLayer['rows'], note?: string): PointsLayer {
  const l: PointsLayer = { id: newId(), kind: 'points', name, source, visible: true, opacity: 1, columns, rows, ...(note ? { note } : {}) };
  l.field = firstColumn(l);
  return l;
}
