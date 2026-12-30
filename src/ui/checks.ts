// The list of things to look at in the data. A click goes to the place.
import { positionAt } from '../core/desurvey';
import { layerBounds } from '../core/layers';
import { grouped, rescaled, validateProject } from '../core/validate';
import type { LinesLayer, ValidationIssue } from '../core/types';
import { state } from '../state';
import { h, toast } from './dom';
import { keepUndo, undoLast } from './undo';

export type Ground = NonNullable<ReturnType<typeof state.extent>>;
export interface CheckHost {
  /** Bring this ground on screen, in 3D or on the map. */
  show(ground: Ground | null, where: '3d' | 'map'): void;
  /** The rows of a hole in Tables. */
  rows(table: string, hole: string): void;
}
const open = new Set<string>(), all = new Set<string>();
let last: ValidationIssue | null = null;
const MANY = 50;
const same = (a: ValidationIssue, b: ValidationIssue | null) => !!b && a.kind === b.kind && a.holeId === b.holeId && a.message === b.message && a.table === b.table;
export const countText = (l: ValidationIssue[]): string => {
  const n = (s: ValidationIssue['severity']) => l.filter((i) => i.severity === s).length, w = (k: number, one: string) => (k ? `${k.toLocaleString('en-US')} ${one}${k === 1 ? '' : 's'}` : '');
  const t = [w(n('error'), 'error'), w(n('warning'), 'warning'), w(n('info'), 'note')].filter(Boolean);
  return t.length > 1 ? `${t.slice(0, -1).join(', ')} and ${t[t.length - 1]}` : t[0] ?? '';
};

function toMetres(i: ValidationIssue) {
  const l = state.mapLayers.find((q): q is LinesLayer => q.id === i.layer && q.kind === 'lines');
  if (!l || !i.scale) return;
  Object.assign(l, rescaled(l, i.scale));
  if (l.note) l.note = l.note.replace(/;? ?doesn't overlap your drill holes, check its coordinate system/, '') || undefined;
  state.emit('layers'); state.touch(); keepUndo(l.name);
  toast(`${l.name} is now in metres`, 'ok', 7000, { label: 'Undo', run: undoLast });
}

function go(i: ValidationIssue, host: CheckHost) {
  last = i;
  if (i.layer) { const l = state.mapLayers.find((q) => q.id === i.layer); if (!l) return; const b = layerBounds(l); if (!l.visible) state.updateMapLayer(l.id, { visible: true }); state.setTarget({ kind: 'layer', id: l.id }); host.show({ minX: b[0], minY: b[1], maxX: b[2], maxY: b[3], minZ: NaN, maxZ: NaN } as Ground, 'map'); return; }
  const t = i.holeId ? state.paths.get(i.holeId) : undefined;
  if (!i.holeId) { host.show(null, 'map'); return; }
  if (!t || !Number.isFinite(t.x[0])) { host.rows(i.table, i.holeId); return; }
  const set = state.setOf(i.holeId);
  if (set && state.hiddenSets.has(set)) state.setHolesShown(true, set);
  state.select(i.holeId);
  const e = t.md.length - 1, c = i.at === undefined ? null : positionAt(t, Math.min(i.at, t.depth)), r = 25;
  if (c) host.show({ minX: c.x - r, maxX: c.x + r, minY: c.y - r, maxY: c.y + r, minZ: c.z - r, maxZ: c.z + r } as Ground, '3d');
  else host.show({ minX: Math.min(t.x[0], t.x[e]) - r, maxX: Math.max(t.x[0], t.x[e]) + r, minY: Math.min(t.y[0], t.y[e]) - r, maxY: Math.max(t.y[0], t.y[e]) + r, minZ: Math.min(t.z[0], t.z[e]), maxZ: Math.max(t.z[0], t.z[e]) } as Ground, '3d');
}

export function checksPanel(host: CheckHost, redraw: () => void): HTMLElement {
  const list = validateProject(state.project!), tables = new Set(['Collars', 'Surveys', ...state.project!.tables.map((t) => t.name)]);
  const el = h('div', { class: 'tool-body checks' }, h('div', { class: 'tool-head' }, h('p', null, list.length ? `${countText(list)}. Click one to go to it. Nothing here stops you from working, and your data is as you gave it.` : 'No problems found in your data.')));
  for (const g of grouped(list)) {
    const d = h('details', { class: 'form-card check-group', open: open.has(g.kind) }, h('summary', null, h('span', { class: `dot ${g.severity}` }), h('b', null, g.kind), h('span', { class: 'n' }, g.list.length.toLocaleString('en-US')))), body = h('div', { class: 'check-list' });
    const fill = () => {
      const l = all.has(g.kind) ? g.list : g.list.slice(0, MANY);
      body.replaceChildren(...l.map((i) => {
        const row = h('div', { class: `check-row ${same(i, last) ? 'sel' : ''}` },
          h('button', { class: 'check-go', onclick: () => { el.querySelectorAll('.check-row.sel').forEach((q) => q.classList.remove('sel')); row.classList.add('sel'); go(i, host); } }, h('b', null, i.holeId ?? i.table), i.holeId ? h('span', { class: 'where' }, i.table) : null, h('span', { class: 'what' }, i.message)),
          i.holeId && tables.has(i.table) ? h('button', { class: 'btn link', title: `Rows of ${i.holeId} in Tables`, onclick: () => { last = i; host.rows(i.table, i.holeId!); } }, 'Rows') : null,
          i.scale ? h('button', { class: 'btn small', onclick: () => { toMetres(i); redraw(); } }, 'Convert to metres') : null);
        return row;
      }), ...(l.length < g.list.length ? [h('button', { class: 'btn link', onclick: () => { all.add(g.kind); fill(); } }, `Show all ${g.list.length.toLocaleString('en-US')}`)] : []));
    };
    if (d.open) fill();
    d.addEventListener('toggle', () => { if (d.open) { open.add(g.kind); if (!body.childElementCount) fill(); } else open.delete(g.kind); });
    d.append(body); el.append(d);
  }
  return el;
}

/** After an import: open the list on what matters, if there is anything. */
export const checkHooks = { open: () => {} };
export function showChecks(about: (i: ValidationIssue) => boolean = () => true): ValidationIssue[] {
  const l = state.project ? validateProject(state.project) : [];
  last = null; all.clear(); open.clear();
  const g = grouped(l.filter((i) => i.severity !== 'info' && about(i)));
  if (g.length) { open.add(g[0].kind); checkHooks.open(); }
  return l;
}
