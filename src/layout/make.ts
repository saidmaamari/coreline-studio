// New layouts: ready-made pages to start from, and new items with sensible sizes.
import { pickPair, type Pair } from '../compare';
import type { Layout, LayoutItem, LayoutMap, MapPart } from '../core/types';
import { state } from '../state';
import { newId } from '../store/db';
import { COORD_BELOW, COORD_LEFT, legendRows, paperOf } from './draw';

export type Start = 'compare' | 'one' | 'blank';
const SHOW: Record<MapPart, boolean> = { blocks: true, grid: true, coords: true, design: true, areas: true, labels: true, holes: false, holeNames: false, planned: false };

/** Best model for a first map: the one on screen, else the first of the pair, else any. */
const firstModel = () => { const m = state.activeModel(); return m?.visible && m.result ? m : pickPair().a ?? state.builtModels()[0] ?? null; };

export function makeItem(l: Layout, type: LayoutItem['type'], over: Partial<LayoutItem> = {}): LayoutItem {
  const [W, H] = paperOf(l), id = newId(), at = (w: number, h: number) => ({ id, x: Math.round((W - w) / 2), y: Math.round((H - h) / 2), w, h });
  const made: LayoutItem = (() => {
    switch (type) {
      case 'map': return { ...at(Math.round(W * 0.42), Math.round(H * 0.5)), type, model: firstModel()?.id ?? '', attr: firstModel()?.meta?.field, fit: true, cx: 0, cy: 0, scale: 1000, show: { ...SHOW, ...(firstModel() ? {} : { holes: true }) } };
      case 'text': return { ...at(80, 8), type, text: 'Text', size: 5, bold: false, align: 'left', frame: false };
      case 'legend': return { ...at(62, 34), type, title: 'Material', map: '', names: {}, ranges: true, frame: false };
      case 'scale': return { ...at(60, 13), type, map: '', style: 'both', length: 0 };
      case 'north': return { ...at(13, 19), type, style: 'arrow' };
      case 'table': return { ...at(150, 46), type, models: pickPair().field ? 'both' : 'a', model: pickPair().field ? undefined : firstModel()?.id, tonnes: state.compare.tonnes, frame: false };
      case 'picture': return { ...at(80, 60), type, src: '', frame: false };
      case 'frame': return { ...at(80, 50), type, line: 0.4 };
    }
  })();
  return { ...made, ...over } as LayoutItem;
}

/** `view`: ground the model window shows now; the page opens on it. */
export function makeLayout(start: Start, view: Layout['view'] = null): Layout {
  const list = state.project?.layouts ?? [];
  let n = list.length + 1;
  while (list.some((q) => q.name === `Layout ${n}`)) n++;
  // An area picked in the model comes along; otherwise the page shows what the model window shows.
  const picked = state.targets.find((t) => t.kind === 'area'), area = picked && 'id' in picked && state.areas.some((a) => a.id === picked.id) ? picked.id : '*';
  const l: Layout = { id: newId(), name: `Layout ${n}`, paper: 'A3', portrait: false, area, view, level: null, items: [] };
  if (start === 'blank') return l;
  const [W, H] = paperOf(l), M = 10, foot = 58, add = (t: LayoutItem['type'], o: Partial<LayoutItem>) => { const i = makeItem(l, t, o); l.items.push(i); return i; };
  const pair: Pair = pickPair(), { a, b, field } = pair, two = start === 'compare' && a && b && field, one = firstModel();
  const ids = two ? [a.id, b.id] : [one?.id ?? ''], attrs = two ? [field, pair.fieldB] : [one?.meta?.field], gap = 6, cw = (W - 2 * M - gap * (ids.length - 1)) / ids.length;
  ids.forEach((model, i) => {
    const x = M + i * (cw + gap) + COORD_LEFT, w = cw - COORD_LEFT;
    add('map', { model, attr: attrs[i], x, y: M + 9, w, h: H - 2 * M - 9 - COORD_BELOW - foot } as Partial<LayoutMap>);
    add('text', { x, y: M, w, h: 7, size: 5, bold: true, text: `{map${i + 1}}, {level}` } as Partial<LayoutItem>);
  });
  const y = H - M - foot + 6, fh = foot - 6;
  const leg = add('legend', { title: '{data1}', x: M, y, w: 66, h: 30 } as Partial<LayoutItem>);
  if (leg.type === 'legend' && !legendRows(l, leg).length) l.items.pop();
  add('scale', { x: M, y: H - M - 15, w: 54, h: 14 } as Partial<LayoutItem>);
  add('north', { x: M + 58, y: H - M - 20, w: 12, h: 19 } as Partial<LayoutItem>);
  if (one || two) add('table', { x: M + 78, y, w: W - 2 * M - 78 - 100, h: fh, models: two ? 'both' : 'a', model: two ? undefined : ids[0] || undefined } as Partial<LayoutItem>);
  add('frame', { x: W - M - 92, y, w: 92, h: fh } as Partial<LayoutItem>);
  add('text', { x: W - M - 88, y: y + 4, w: 84, h: 7, size: 5, bold: true, text: two ? 'Model comparison, {level}' : 'Level plan, {level}' } as Partial<LayoutItem>);
  add('text', { x: W - M - 88, y: y + 14, w: 84, h: fh - 16, size: 3.3, text: '{company}\n{project}\nArea: {area}\nBlocks: {blocks}\nScale {scale} on {paper}, grid {grid}\nPrepared by {by}\n{date}' } as Partial<LayoutItem>);
  return l;
}
