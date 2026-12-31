// The side panel: the user's own layers, each holding any datasets they like, with the settings of the selected one below.
// It starts empty. Every name in it is the user's, and nothing is put in a layer unless they put it there.
import { areaKey, mapKey, modelKey, setKey, type DataKey } from '../core/arrange';
import { samplesProps } from './samplesPanel';
import type { DemLayer, HoleSet, Layer, LinesLayer, MapLayer, RampName } from '../core/types';
import { RAMP_NAMES, rampCss } from '../core/color';
import { GROUND, projectDem } from '../core/layers';
import { removeLayer, removeTarget, removeTargets } from './remove';
import * as edit from './edit';
import { lookItems, showItems, type FeatureHost } from './featureMenu';
import type { Piece } from '../io/parts';
import { saveDxf } from './solidTools';
import { int } from '../measure';
import { closedIn } from '../io/solids';
import { state, type ModelEntry, type Target } from '../state';
import { structureColor } from '../views/structures';
import { valueColours } from '../views/values';
import { areaProps } from './areaDepth';
import { classEditor } from './classEditor';
import { filterEditor } from './filterEditor';
import { field, h, modal, select } from './dom';
import { icon, type IconName } from './icons';
import { menu, menuAt, type MenuItem } from './menu';
import { removeSections, renameSection, savedNow, savedSections } from './sections';
import { openView, removeViews, renameView, savedViews, updateView } from './savedViews';
import { styleEditor } from './styleEditor';
import { tip } from './tip';

interface Node_ {
  id: string; name: string; icon?: IconName; on: boolean; set: (v: boolean) => void;
  colour?: { get: string; set: (v: string) => void };
  /** Always on, so no tick box. */
  fixed?: boolean;
  count?: string; kids?: Node_[]; dim?: boolean;
  rename?: (n: string) => void; remove?: () => void; what?: string;
  /** A list to choose from, in place of a name. */
  pick?: { options: { value: string; label: string }[]; value: string; set: (v: string) => void };
  props?: () => HTMLElement;
  /** Runs when the row is clicked. */
  open?: () => void;
  /** What Delete removes while this row is selected. */
  target?: Target;
  /** The CAD layer of a file that this row stands for. */
  piece?: Piece;
  /** Switch off the others beside it, and switch all of them on again. */
  only?: () => void; all?: () => void;
  /** A dataset, which can be moved between layers. */
  key?: DataKey;
  /** A layer of the user's. */
  layer?: Layer;
}
export interface TreeHost {
  /** Choose files of any kind the app reads; they go into this layer, or into none. */
  addFiles(layer: string | null): void; buildModel(id: string): void; /** Volumes and grades of this model. */ report(id: string): void;
  modelLook(p: { opacity?: number; blocks?: boolean } | undefined, id: string): { opacity: number; blocks: boolean };
  topo(v?: boolean): boolean;
  /** Open the dig blocks tool. */
  dig(): void;
  /** What the right-click menu can do with the selection. */
  feature(): FeatureHost;
  /** Show this saved section. */
  section(id: string): void;
}

export class LayerTree {
  readonly el = h('aside', { class: 'sidebar', 'aria-label': 'Layers' });
  private tree = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Layers' });
  private props = h('div', { class: 'props' });
  private open = new Set(['display']);
  private sel: string | null = null;
  private due = 0;
  private shown: string | null = null;
  /** Models opened once by themselves; after that the user decides. */
  private seen = new Set<string>();
  private nodes = new Map<string, Node_>();

  constructor(private host: TreeHost) {
    const add = tip(h('button', { class: 'icon-btn add', onclick: () => menu(add, [
      { label: 'New layer', hint: 'Name it anything, then put your data in it', icon: 'folder', run: () => this.newLayer() },
      { label: 'Add files', hint: 'CSV, Excel, DXF, shapefile, KML and more', icon: 'importData', run: () => host.addFiles(null) },
    ]) }, icon('plus', 18)), 'Add', 'A layer or your files. You choose the names.');
    this.el.append(h('div', { class: 'tree-head' }, h('h2', null, 'Layers'), add), this.tree, this.props);
    for (const e of ['project', 'view', 'style', 'model', 'mine', 'structures', 'layers', 'section', 'selection', 'target', 'arrange'] as const) state.on(e, () => this.later());
    state.on('target', () => { const t = state.target; if (t && (t.kind === 'area' || t.kind === 'layer')) { this.sel = t.kind === 'area' ? areaKey(t.id) : mapKey(t.id); const l = state.layerOf(this.sel); if (l) this.open.add(l.id); } else if (!t && /^(area|map):/.test(this.sel ?? '')) this.sel = null; }); // nothing selected: no row looks as if it were
    state.on('project', () => { if (state.project?.id === this.projectId) return; this.projectId = state.project?.id; this.sel = null; });
    this.tree.addEventListener('keydown', (e) => this.keys(e));
    this.tree.addEventListener('contextmenu', (e) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'), n = el && this.nodes.get(el.dataset.id!);
      if (!n) return;
      e.preventDefault();
      const r = el.getBoundingClientRect(), byKey = e.button !== 2 && !e.clientX && !e.clientY; // opened with the keyboard
      this.openMenu(n, byKey ? r.left + 40 : e.clientX, byKey ? r.top + 20 : e.clientY);
    });
    this.bindDrag();
  }
  private projectId: string | undefined;

  /** The user's layer that is selected, or that holds the selected dataset. New things go in there. */
  get here(): string | null { return !this.sel ? null : state.layers.find((l) => l.id === this.sel)?.id ?? state.layerOf(this.sel)?.id ?? null; }

  private newLayer() {
    if (!state.project) return;
    rename(state.freeLayerName(), (n) => { const l = state.addLayer(n); if (l) { this.open.add(l.id); this.sel = l.id; } }, 'New layer');
  }

  /** Drag a dataset onto a layer to put it there, or onto empty space to take it out. */
  private bindDrag() {
    let key: DataKey | null = null;
    const over = (e: DragEvent) => (e.target as HTMLElement).closest<HTMLElement>('[data-layer]');
    const clear = () => [this.tree, ...this.tree.querySelectorAll('.drop-here')].forEach((x) => x.classList.remove('drop-here'));
    this.tree.addEventListener('dragstart', (e) => { key = (e.target as HTMLElement).closest<HTMLElement>('[data-key]')?.dataset.key ?? null; if (key && e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', key); } });
    this.tree.addEventListener('dragover', (e) => { if (!key) return; e.preventDefault(); clear(); (over(e) ?? this.tree).classList.add('drop-here'); });
    this.tree.addEventListener('dragleave', (e) => { if (!this.tree.contains(e.relatedTarget as Node)) clear(); });
    this.tree.addEventListener('dragend', () => { key = null; clear(); });
    this.tree.addEventListener('drop', (e) => {
      if (!key) return;
      e.preventDefault(); e.stopPropagation();
      const to = over(e)?.dataset.layer ?? null, k = key;
      key = null; clear();
      if ((state.layerOf(k)?.id ?? null) === to) return;
      if (to) this.open.add(to);
      state.putIn([k], to);
    });
  }

  private later() {
    cancelAnimationFrame(this.due);
    this.due = requestAnimationFrame(() => {
      const f = document.activeElement;
      // Never rebuild under an open colour picker or a half-typed value.
      if (f instanceof HTMLInputElement && f.type === 'color' && this.el.contains(f)) return;
      this.render(this.props.contains(f) && (f instanceof HTMLInputElement || f instanceof HTMLSelectElement));
    });
  }

  render(keepProps = false) {
    if (!state.project) { this.tree.replaceChildren(); this.props.replaceChildren(); return; }
    const box = document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'checkbox';
    const focus = (document.activeElement as HTMLElement)?.closest?.('.tree') ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id : null;
    const top = this.tree.scrollTop;
    // A model that has just come on screen becomes the selected layer.
    const live = state.activeModel(), id = live?.visible && live.result ? modelKey(live.id) : null;
    if (id !== this.shown) { if (id) { this.sel = id; if (state.target && !state.isTarget('model', live!.id)) state.setTarget(null); } else if (this.sel === this.shown) this.sel = null; this.shown = id; }
    for (const l of state.layers) if (!this.seen.has(l.id)) { this.seen.add(l.id); this.open.add(l.id); } // a new layer shows what is in it
    this.nodes.clear();
    const rows = this.build().map((n) => this.row(n, 0));
    this.tree.replaceChildren(...(rows.length ? rows : [h('div', { class: 'tree-empty' }, 'Empty. Press + to add a layer or your files, or drop files anywhere.')]));
    this.tree.scrollTop = top;
    if (focus) this.tree.querySelector<HTMLElement>(`[data-id="${CSS.escape(focus)}"] > .tree-row > ${box ? 'input[type=checkbox]' : '.tree-name'}`)?.focus({ preventScroll: true });
    if (!keepProps) this.renderProps();
  }

  private renderProps() {
    const t = state.target, lit = t ? [...this.nodes.values()].find((q) => q.target?.kind === t.kind && ('id' in t ? 'id' in q.target && q.target.id === t.id : true)) : undefined, n = lit ?? (this.sel ? this.nodes.get(this.sel) : null), top = this.props.scrollTop;
    this.props.classList.toggle('hidden', !n?.props);
    this.props.replaceChildren(...(n?.props ? [h('div', { class: 'props-head' }, n.icon ? icon(n.icon, 18) : null, h('b', null, n.name)), n.props()] : []));
    this.props.scrollTop = top;
  }

  private row(n: Node_, depth: number): HTMLElement {
    this.nodes.set(n.id, n);
    const kids = n.kids ?? [], open = this.open.has(n.id);
    const cb = h('input', { type: 'checkbox', checked: n.on, 'aria-label': `Show ${n.name}`, tabindex: -1 });
    if (n.layer) {
      const some = kids.some((k) => k.on), all = some && kids.every((k) => k.on);
      cb.checked = all; cb.indeterminate = some && !all; cb.disabled = !kids.length;
    }
    cb.addEventListener('change', () => n.set(cb.checked));
    let col: HTMLInputElement | null = null;
    if (n.colour) {
      col = h('input', { type: 'color', value: n.colour.get, title: 'Change colour', 'aria-label': `Colour of ${n.name}` });
      col.addEventListener('input', () => n.colour!.set(col!.value));
      col.addEventListener('change', () => { col!.blur(); this.later(); });
    }
    const act = (i: IconName, label: string, fn: () => void) => h('button', { class: 'icon-btn row-act', title: label, 'aria-label': `${label} ${n.name}`, tabindex: -1, onclick: (e: Event) => { e.stopPropagation(); fn(); } }, icon(i, 14));
    return h('div', { class: `tree-item d${depth} ${n.dim ? 'dim' : ''} ${n.layer ? 'is-layer' : ''}`, 'data-id': n.id, ...(n.layer ? { 'data-layer': n.layer.id } : {}), role: 'treeitem', 'aria-selected': String(this.isSel(n)), ...(kids.length ? { 'aria-expanded': String(open) } : {}) },
      h('div', { class: `tree-row ${this.isSel(n) ? 'sel' : ''}`, ...(n.key ? { 'data-key': n.key, draggable: 'true' } : {}) },
        kids.length ? h('button', { class: `caret ${open ? 'open' : ''}`, 'aria-label': open ? 'Close' : 'Open', tabindex: -1, onclick: () => { if (open) this.open.delete(n.id); else this.open.add(n.id); this.render(true); } }, icon('right', 14)) : h('span', { class: 'caret' }),
        n.pick ? null : n.fixed ? h('span', { class: 'no-tick' }) : cb, col, n.icon ? icon(n.icon, 20) : null,
        n.pick ? h('label', { class: 'tree-pick' }, h('span', null, n.name), select(n.pick.options, n.pick.value, n.pick.set, { 'aria-label': n.what ?? n.name, title: n.what ?? n.name })) : h('button', { class: 'tree-name', title: n.what ?? n.name, onclick: (e: Event) => { if ((e as MouseEvent).shiftKey && n.target) { state.pick(n.target, true, n.piece); return; } this.sel = n.id; if (n.piece) state.pick(n.target!, false, n.piece); else state.setTarget(n.target ?? null); if (n.target?.kind === 'model') state.leadModel(n.target.id); n.open?.(); if (!n.props && kids.length) { if (open) this.open.delete(n.id); else this.open.add(n.id); } this.render(); } }, n.name),
        n.layer ? h('button', { class: 'icon-btn row-act', title: 'Add files to this layer', 'aria-label': `Add files to ${n.name}`, tabindex: -1, onclick: (e: Event) => { e.stopPropagation(); this.open.add(n.layer!.id); this.host.addFiles(n.layer!.id); } }, icon('plus', 14)) : null,
        n.rename ? act('pen', 'Rename', () => rename(n.name, n.rename!)) : null,
        n.remove ? act('trash', 'Remove', n.remove) : null,
        n.count ? h('span', { class: 'tree-count' }, n.count) : null),
      kids.length && open ? h('div', { role: 'group' }, ...kids.map((k) => this.row(k, depth + 1))) : null);
  }

  /** The row of the thing that is selected anywhere; otherwise the row whose settings are open. */
  private isSel(n: Node_): boolean { const t = n.target; if (n.piece) return state.isTarget('layer', n.piece.id) && state.partsOf(n.piece.id).some((p) => p.group === n.piece!.group); if (t?.kind === 'layer' && n.kids?.length && this.open.has(n.id) && state.partsOf(t.id).length) return false; return t && state.target ? state.isTarget(t.kind, 'id' in t ? t.id : undefined) : n.id === this.sel && !(state.target && state.target.kind !== 'hole'); }

  /** Everything that can be done with a row. The row is selected first, so the menu, the Properties panel and the views are about the same thing. */
  private openMenu(n: Node_, x: number, y: number) {
    const host = this.host.feature(), items: MenuItem[] = [], add = (...l: MenuItem[]) => items.push(...l), first = (l: MenuItem[]) => l.map((q, i) => ({ ...q, line: i ? q.line : true }));
    // Several things are selected and this is one of them: the menu is about all of them.
    const many = state.targets.length > 1 && !!n.target && !n.piece && this.isSel(n), kids = (n.kids ?? []).filter((k) => k.key && k.target), group = !!n.layer || n.id === 'digs';
    if (many) { /* stays as it is */ } else if (group) { this.sel = n.id; state.setTargets(kids.map((k) => k.target!)); } else if (n.target) { this.sel = n.id; if (n.piece) state.pick(n.target, false, n.piece); else state.setTargets([n.target]); if (n.target.kind === 'model') state.leadModel(n.target.id); } else if (state.targets.length) state.setTargets([]);
    const list = state.targets, off = n.on || many || group ? undefined : () => n.set(true), settings: MenuItem = { label: 'Colours and settings', icon: 'settings', run: () => (n.target?.kind === 'section' ? undefined : host.reveal(n.piece ? mapKey(n.piece.id) : n.id)) };
    const lines = list.flatMap((t) => { const l = t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id) : undefined; return l?.kind === 'lines' ? [l] : []; }), home = (): MenuItem => ({ label: 'Put in a layer…', icon: 'folder', run: () => this.askLayer(list.flatMap((t) => [...this.nodes.values()].find((q) => q.key && q.target && q.target.kind === t.kind && ('id' in t ? 'id' in q.target && q.target.id === t.id : true))?.key ?? []), x, y) });
    if (n.target || (group && list.length)) {
      add(...lookItems(host), ...showItems(host, off));
      if (n.only) add({ label: 'Show only this CAD layer', icon: 'isolate', hint: 'Other files stay as they are', run: n.only });
      if (n.all && n.piece) add({ label: 'Show all CAD layers', icon: 'showAll', run: n.all });
      if (edit.anyHidden() && !n.piece) add({ label: 'Show all', icon: 'showAll', run: edit.showAll });
    } else if (n.only) add({ label: 'Show only this', icon: 'isolate', run: n.only }, { label: n.on ? 'Hide' : 'Show', icon: n.on ? 'hide' : 'showAll', run: () => n.set(!n.on) }, { label: 'Show all', icon: 'showAll', run: n.all! });
    else {
      if (n.open) add({ label: 'Open', icon: 'views', run: n.open });
      if (!n.fixed && !n.pick && !n.layer) add({ label: n.on ? 'Hide' : 'Show', icon: n.on ? 'hide' : 'showAll', run: () => n.set(!n.on) });
    }
    const change: MenuItem[] = [];
    if (n.layer) change.push({ label: 'Add files', icon: 'importData', run: () => { this.open.add(n.layer!.id); this.host.addFiles(n.layer!.id); } });
    if (!many && !group && (n.props || n.piece)) change.push(n.target ? settings : { ...settings, label: 'Settings', run: () => this.showSettings(n.id) });
    if (n.rename && !many) change.push({ label: 'Rename', icon: 'pen', run: () => rename(n.name, n.rename!) });
    if (n.target && !n.piece) {
      if (!edit.cannotCopy()) change.push({ label: 'Duplicate', icon: 'duplicate', run: edit.duplicate });
      if (!edit.cannotMove()) change.push({ label: 'Move or turn', icon: 'move', run: () => void edit.openMove() });
      if (n.key) change.push(home());
      if (lines.length) change.push({ label: 'Save as DXF', icon: 'fileDxf', run: () => saveDxf() });
    }
    add(...first(change));
    if (many) add({ label: 'Delete', icon: 'erase', line: true, run: () => removeTargets(state.targets) });
    else if (n.piece && !n.fixed) add({ label: 'Delete', icon: 'erase', line: true, run: () => removeTargets(state.targets) });
    else if (n.remove) add({ label: n.layer ? 'Remove layer' : 'Delete', icon: 'erase', line: true, run: n.remove });
    if (items.length) menuAt(x, y, many ? `${list.length} things selected` : n.name, items);
  }

  /** Choose a layer for some datasets, in a list where the menu was. */
  private askLayer(keys: DataKey[], x: number, y: number) {
    const now = keys.length === 1 ? state.layerOf(keys[0])?.id ?? '' : null, put = (id: string | null) => { if (id) this.open.add(id); state.putIn(keys, id); };
    menuAt(x, y, 'Put in a layer', [
      ...state.layers.map((l): MenuItem => ({ label: l.name, on: l.id === now, run: () => put(l.id) })),
      { label: 'No layer', on: now === '', run: () => put(null) },
      { label: 'New layer…', line: true, run: () => rename(state.freeLayerName(), (n) => { const l = state.addLayer(n); if (l) put(l.id); }, 'New layer') },
    ]);
  }

  private keys(e: KeyboardEvent) {
    const all = [...this.tree.querySelectorAll<HTMLElement>('.tree-name')], i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const id = all[i].closest<HTMLElement>('[data-id]')!.dataset.id!, n = this.nodes.get(id)!;
    if (e.key === 'ArrowDown') all[Math.min(all.length - 1, i + 1)].focus();
    else if (e.key === 'ArrowUp') all[Math.max(0, i - 1)].focus();
    else if (e.key === 'ArrowRight' && n.kids?.length) { this.open.add(id); this.render(true); }
    else if (e.key === 'ArrowLeft') { this.open.delete(id); this.render(true); }
    else if (e.key === ' ') all[i].closest('.tree-row')!.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    else return;
    e.preventDefault();
  }

  // ---------- What is in the project ----------
  /** The user's layers with what they hold, then datasets in no layer, then how holes are drawn. */
  private build(): Node_[] {
    const all = new Map(this.datasets().map((n) => [n.key!, n])), out: Node_[] = [];
    for (const l of state.layers) {
      const kids = l.items.flatMap((k) => { const n = all.get(k); all.delete(k); return n ? [n] : []; });
      out.push({ id: l.id, name: l.name, icon: 'folder', layer: l, on: false, kids, count: String(kids.length),
        set: (v) => { const change = kids.filter((k) => k.on !== v), models = change.flatMap((k) => (k.target?.kind === 'model' ? [k.target.id] : [])); for (const k of change) if (k.target?.kind !== 'model') k.set(v); if (models.length) state.setModelsShown(models, v); },
        rename: (n) => { l.name = n; state.emit('arrange'); }, remove: () => removeLayer(l.id, kids.map((k) => k.key!)) });
    }
    // Dig blocks can be many, so those in no layer of the user's share one row.
    const digs = [...all.values()].filter((n) => n.target?.kind === 'area' && state.areas.find((a) => areaKey(a.id) === n.key)?.dig), rest = [...all.values()].filter((n) => !digs.includes(n));
    if (digs.length) rest.push({ id: 'digs', name: 'Dig blocks', icon: 'dig', on: digs.some((n) => n.on), kids: digs, count: String(digs.length), set: (v) => { for (const a of state.areas) if (digs.some((n) => n.key === areaKey(a.id))) a.hidden = !v; state.emit('mine'); } });
    return [...out, ...rest, ...this.display()];
  }

  private datasets(): Node_[] {
    const p = state.project!, styl = p.style, out: Node_[] = state.holeSets.map((q) => this.holesNode(q));
    if (state.planned.length) {
      const drilled = state.planned.filter((q) => state.paths.has(q.name)).length;
      out.push({ id: 'planned', key: 'planned', name: p.names?.planned ?? 'Planned holes', target: { kind: 'allPlanned' }, rename: (n) => { p.names = { ...p.names, planned: n }; state.emit('arrange'); }, remove: () => removeTarget({ kind: 'allPlanned' }), icon: 'drill', on: state.showPlanned, set: (v) => { state.showPlanned = v; state.emit('mine'); }, count: drilled ? `${drilled} of ${state.planned.length} drilled` : String(state.planned.length), props: () => this.inLayer('planned') });
    }
    const types = state.structureTypes();
    if (types.length) out.push({ id: 'structures', key: 'structures', name: p.names?.structures ?? 'Structures', target: { kind: 'structures' }, rename: (n) => { p.names = { ...p.names, structures: n }; state.emit('arrange'); }, remove: () => removeTarget({ kind: 'structures' }), icon: 'disc', on: state.showStructures, count: String(p.structures?.rows.length ?? 0), what: 'Discs in 3D and ticks on sections, tilted as measured in the core',
      set: (v) => { state.showStructures = v; if (v) this.open.add('structures'); state.emit('structures'); }, props: () => this.inLayer('structures'),
      kids: types.map((t) => ({ id: `struct:${t}`, name: t, on: state.showStructures && !state.hiddenStructureTypes.has(t), count: String(p.structures!.rows.filter((r) => r.type === t).length),
        colour: { get: structureColor(t), set: (v: string) => { (styl.structureColors ??= {})[t] = v; state.emit('structures'); } },
        set: (v: boolean) => { if (v) { if (!state.showStructures) for (const q of types) state.hiddenStructureTypes.add(q); state.hiddenStructureTypes.delete(t); state.showStructures = true; } else state.hiddenStructureTypes.add(t); state.emit('structures'); },
        only: () => { state.hiddenStructureTypes = new Set(types.filter((q) => q !== t)); state.showStructures = true; state.emit('structures'); }, all: () => { state.hiddenStructureTypes.clear(); state.showStructures = true; state.emit('structures'); } })) });
    out.push(...state.models.filter((m) => m.result && m.meta).map((m) => this.modelNode(m)), ...state.mapLayers.map((l) => this.layerNode(l)));
    out.push(...state.areas.map((a, i): Node_ => ({ id: areaKey(a.id), key: areaKey(a.id), name: a.name, icon: 'area', on: !a.hidden, set: (v) => state.setAreasShown(v, a.id), count: a.dig ? (a.dig === 'ore' ? 'Ore' : 'Waste') : state.digName(i),
      rename: (n) => { a.name = n; state.emit('mine'); }, target: { kind: 'area', id: a.id }, remove: () => removeTarget({ kind: 'area', id: a.id }),
      props: () => h('div', null, areaProps(a), a.dig ? h('button', { class: 'btn small', onclick: () => this.host.dig() }, 'Tonnes, grade and dilution') : null, this.inLayer(areaKey(a.id))) })));
    return out;
  }

  private holesNode(q: HoleSet): Node_ {
    const n = state.setCount(q.id);
    return { id: setKey(q.id), key: setKey(q.id), name: q.name, icon: state.closeSets.includes(q.id) ? 'gcholes' : 'holes', on: !state.hiddenSets.has(q.id), set: (v) => state.setHolesShown(v, q.id), count: n ? String(n) : 'no collars yet',
      rename: (v) => { q.name = v; state.emit('arrange'); state.emit('view'); }, target: { kind: 'set', id: q.id }, remove: () => removeTarget({ kind: 'set', id: q.id }), props: () => this.holeProps(q) };
  }

  /** How holes are drawn. These are switches, not data, so they are only there once there are holes. */
  private display(): Node_[] {
    const kids: Node_[] = [];
    if (state.project!.collars.length) {
      kids.push({ id: 'names', name: 'Hole names', icon: 'label', on: state.showLabels, set: (v) => { state.showLabels = v; state.emit('style'); } },
        { id: 'strip', name: 'Second strip', icon: 'strip', on: !!state.secondary, what: 'A second data column drawn as a thin strip beside each hole', set: (v) => { state.secondary = v ? this.stripField() : null; this.sel = 'strip'; state.setTarget(null); state.emit('view'); state.emit('style'); }, props: () => this.stripProps() });
      if (state.fields().length) kids.push({ id: 'values', name: 'Hole values', icon: 'values', on: state.showValues, what: 'The imported data of each interval, written beside it in 3D and on sections', set: (v) => { if (v) this.showSettings('values'); state.setValues({ on: v }); }, props: () => this.valueProps() });
      if (state.project!.collars.length >= 3 && !projectDem(state.mapLayers)) kids.push({ id: 'topo', name: 'Ground from collars', icon: 'dem', what: 'Estimated from collar elevations, shown in 3D. Add an elevation file for the real ground.', on: this.host.topo(),
        colour: { get: state.project!.style.ground ?? GROUND, set: (v) => this.soon(() => { const p = state.project; if (p) { p.style.ground = v; state.emit('layers'); } }) }, set: (v) => { this.host.topo(v); this.later(); } });
    }
    const lines = savedSections();
    if (lines.length) kids.push({ id: 'sections', name: 'Sections', icon: 'section', on: state.sectionLines, count: String(lines.length), what: 'Your saved sections. The tick shows their lines on the map.', set: (v) => { state.sectionLines = v; state.touch(); state.emit('section'); }, remove: () => removeSections(),
      kids: lines.map((q) => ({ id: `section:${q.id}`, name: q.name, on: true, fixed: true, dim: q.id !== state.section?.id, what: `Open ${q.name}`, set: () => {}, open: () => this.host.section(q.id), rename: (n: string) => renameSection(q.id, n), remove: () => removeSections([q.id]) })) });
    const views = savedViews();
    if (views.length) kids.push({ id: 'views', name: 'Saved views', icon: 'views', on: true, fixed: true, count: String(views.length), what: 'Click one to go back to it.', set: () => {}, remove: () => removeViews(),
      kids: views.map((q) => ({ id: `view:${q.id}`, name: q.name, icon: q.view === '3d' ? 'cube' : q.view === 'section' ? 'crosscut' : 'map', on: true, fixed: true, what: `Go to ${q.name}`, set: () => {}, open: () => openView(q.id), rename: (n: string) => renameView(q.id, n), remove: () => removeViews([q.id]),
        props: () => h('div', null, h('p', { class: 'hint' }, 'Where you look from, the level, the colours shown and what is switched on.'), h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => updateView(q.id) }, 'Change it to what is on screen'))) })) });
    if (state.section && !savedNow()) kids.push({ id: 'section', name: 'Section line', icon: 'section', on: true, fixed: true, set: () => {}, target: { kind: 'section' }, remove: () => removeTarget({ kind: 'section' }) });
    return kids.length ? [{ id: 'display', name: 'Display', on: true, fixed: true, set: () => {}, kids }] : [];
  }

  /** Which layer a dataset is in, to change it without dragging. */
  private inLayer(key: DataKey): HTMLElement {
    return field('In layer', select([{ value: '', label: 'No layer' }, ...state.layers.map((l) => ({ value: l.id, label: l.name })), { value: '+', label: 'New layer…' }], state.layerOf(key)?.id ?? '', (v) => {
      if (v !== '+') { if (v) this.open.add(v); state.putIn([key], v || null); return; }
      rename(state.freeLayerName(), (n) => { const l = state.addLayer(n); if (l) { this.open.add(l.id); state.putIn([key], l.id); } }, 'New layer');
      this.renderProps();
    }));
  }

  private modelNode(m: ModelEntry): Node_ {
    const ref = m.meta!.field, shown = m.visible;
    let kids: Node_[] = [];
    const only = (all: (string | number)[], keep: string | number | null) => () => { for (const k of all) if (keep === null || k === keep) state.hiddenClasses.delete(`${ref}|${k}`); else state.hiddenClasses.add(`${ref}|${k}`); state.touch(); state.emit('style'); };
    if (shown && m.kind === 'grade') {
      const mat = state.materials(ref);
      kids = mat.names.map((n, i) => ({ id: `class:${m.id}:${i}`, name: n, on: state.classShown(ref, i), count: `${i ? `≥ ${mat.breaks[i - 1]}` : `< ${mat.breaks[0]}`} ${m.meta!.unit}`.trim(), set: (v: boolean) => state.setClassShown(ref, i, v), only: only(mat.names.map((_, k) => k), i), all: only(mat.names.map((_, k) => k), null),
        colour: { get: mat.colors[i], set: (v: string) => { state.materials(ref).colors[i] = v; state.touch(); state.emit('style'); } } })).reverse();
    } else if (shown) {
      const map = (state.project!.style.categoryColors[ref] ??= {});
      kids = m.result!.categories.map((c) => ({ id: `class:${m.id}:${c}`, name: c, on: state.classShown(ref, c), set: (v: boolean) => state.setClassShown(ref, c, v), only: only(m.result!.categories, c), all: only(m.result!.categories, null), colour: { get: map[c] ?? '#999999', set: (v: string) => { map[c] = v; state.touch(); state.emit('style'); } } }));
    }
    // Which column of the model is on screen comes first, so the colours below it always say what they mean.
    if (shown) kids.unshift({ id: `attr:${m.id}`, name: 'Showing', on: true, set: () => {}, what: `Data shown from ${m.name}`, pick: { options: m.attrs.map((a) => ({ value: a.meta.field, label: a.meta.label })), value: ref, set: (v) => state.setAttr(m.id, v) } });
    if (shown && !this.seen.has(m.id)) { this.seen.add(m.id); this.open.add(modelKey(m.id)); }
    return { id: modelKey(m.id), key: modelKey(m.id), name: m.name, icon: m.imported ? 'blocks' : 'model', on: shown, kids, what: m.note ?? m.summary, count: shown ? undefined : `${m.attrs.length} ${m.attrs.length === 1 ? 'column' : 'columns'}`,
      set: (v) => { if (v) this.sel = modelKey(m.id); state.setModelsShown([m.id], v); },
      rename: (n) => { m.name = n; state.emit('model'); }, target: { kind: 'model', id: m.id }, remove: () => removeTarget({ kind: 'model', id: m.id }),
      props: () => this.modelProps(m) };
  }

  private layerNode(l: MapLayer): Node_ {
    const kids: Node_[] = l.kind === 'lines' && l.groupNames.length > 1 ? l.groupNames.map((g, i) => ({ id: `${l.id}:${i}`, name: g, target: { kind: 'layer' as const, id: l.id }, piece: { id: l.id, group: i },
      rename: (n: string) => state.updateMapLayer(l.id, { groupNames: l.groupNames.map((q, k) => (k === i ? n : q)) }),
      only: () => state.updateMapLayer(l.id, { visible: true, hiddenGroups: l.groupNames.map((_, k) => k).filter((k) => k !== i) }), all: () => state.updateMapLayer(l.id, { visible: true, hiddenGroups: [] }),
      on: l.visible && !l.hiddenGroups?.includes(i), colour: this.lineColour(l, i),
      set: (v: boolean) => { const off = new Set(l.hiddenGroups ?? (l.visible ? [] : l.groupNames.map((_, k) => k))); if (v) off.delete(i); else off.add(i); state.updateMapLayer(l.id, { hiddenGroups: [...off], ...(v ? { visible: true } : {}) }); } })) : [];
    return { id: mapKey(l.id), key: mapKey(l.id), name: l.name, icon: l.kind === 'dem' ? 'dem' : l.kind === 'image' ? 'photo' : l.kind === 'points' ? 'samples' : closedIn(l).length ? 'solid' : 'lines', on: l.visible, count: l.kind === 'points' ? String(l.rows.length) : undefined, dim: !l.visible, set: (v) => state.updateMapLayer(l.id, { visible: v }), kids, what: l.source,
      colour: l.kind === 'lines' && l.groupNames.length === 1 ? this.lineColour(l, 0) : l.kind === 'dem' && l.plain ? this.demColour(l) : undefined,
      rename: (n) => state.updateMapLayer(l.id, { name: n }), target: { kind: 'layer', id: l.id }, remove: () => removeTarget({ kind: 'layer', id: l.id }),
      props: () => {
        const op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(l.opacity) });
        op.addEventListener('change', () => state.updateMapLayer(l.id, { opacity: parseFloat(op.value) }));
        if (l.kind === 'points') return h('div', null, samplesProps(l, () => this.renderProps()), field('Opacity', op), l.note ? h('div', { class: 'hint' }, l.note) : null, this.inLayer(mapKey(l.id)));
        const d = l.kind === 'dem' ? `Elevation, ${l.zmin.toFixed(0)} to ${l.zmax.toFixed(0)} RL, ${Math.round(l.dx * 10) / 10} m cells` : l.kind === 'image' ? `Photo, ${l.width} × ${l.height} px` : closedIn(l).length ? `${closedIn(l).length === 1 ? 'Closed solid' : `${closedIn(l).length} closed solids`}, ${int(closedIn(l).reduce((s, q) => s + q.volume, 0))} m³` : l.pit ? `Pit design, floor at ${l.pit.floor} m, benches of ${l.pit.bench} m` : l.heights ? `Contours, ${int(l.starts.length - 1)} lines` : l.kinds.every((k) => k === 2) ? `Surface, ${int(l.starts.length - 1)} triangles` : `CAD lines, ${int(l.starts.length - 1)} items`;
        return h('div', null, l.kind === 'dem' ? this.demColours(l) : null, field('Opacity', op), h('div', { class: 'hint' }, d), l.note ? h('div', { class: `hint ${/overlap/.test(l.note) ? 'warn-text' : ''}` }, l.note) : null, this.inLayer(mapKey(l.id)));
      } };
  }

  private lineColour(l: LinesLayer, i: number) {
    return { get: l.groupColors[i], set: (v: string) => { l.groupColors[i] = v; state.updateMapLayer(l.id, { groupColors: [...l.groupColors] }); } };
  }

  /** Colours of a surface: one all over, or a set from its lowest to its highest point. */
  private demColours(l: DemLayer): HTMLElement {
    const set = (p: { plain?: boolean; color?: string; ramp?: RampName }) => { state.updateMapLayer(l.id, p); this.renderProps(); };
    const w = h('div', null, h('div', { class: 'field-label', style: 'margin-top:8px' }, 'Colours'), h('div', { class: 'seg small' },
      h('button', { class: l.plain ? '' : 'active', 'aria-pressed': String(!l.plain), onclick: () => set({ plain: false }) }, 'By height'),
      h('button', { class: l.plain ? 'active' : '', 'aria-pressed': String(!!l.plain), onclick: () => set({ plain: true, color: l.color ?? GROUND }) }, 'One colour')));
    if (l.plain) {
      const c = this.demColour(l), i = h('input', { type: 'color', value: c.get });
      i.addEventListener('input', () => c.set(i.value));
      i.addEventListener('change', () => { i.blur(); this.later(); });
      w.append(h('label', { class: 'cat-row' }, i, h('span', null, 'Surface colour')));
    } else {
      w.append(h('div', { class: 'ramp-picker' }, ...[undefined, ...RAMP_NAMES].map((r) => h('button', { class: `ramp ${l.ramp === r ? 'active' : ''}`, title: SETS[r ?? 'natural'], 'aria-label': SETS[r ?? 'natural'], 'aria-pressed': String(l.ramp === r), style: `background:${r ? rampCss(r) : NATURAL}`, onclick: () => set({ ramp: r }) }))),
        h('div', { class: 'legend-ramp', style: `background:${l.ramp ? rampCss(l.ramp) : NATURAL}` }),
        h('div', { class: 'legend-scale' }, h('span', null, `${l.zmin.toFixed(0)} RL`), h('span', null, `${l.zmax.toFixed(0)} RL`)));
    }
    return w;
  }

  private demColour(l: DemLayer) { return { get: l.color ?? GROUND, set: (v: string) => this.soon(() => state.updateMapLayer(l.id, { color: v })) }; }

  /** A large surface takes a moment to redraw, so while a colour is dragged only the last one counts. */
  private soon(run: () => void) { clearTimeout(this.wait); this.wait = window.setTimeout(run, 120); }
  private wait = 0;

  // ---------- Settings of the selected layer ----------
  private opts() { return state.fields().map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })); }
  private stripField() { const fs = state.fields(), other = fs.filter((f) => f.ref !== state.colorBy); return (other.find((f) => f.kind === 'numeric') ?? other[0])?.ref ?? null; }

  private holeProps(q: HoleSet): HTMLElement {
    const p = state.project!, w = h('div'), meta = state.modelMeta;
    if (meta) {
      const other = this.opts().filter((o) => o.value !== meta.field);
      w.append(field('With this model, holes show', select([{ value: 'model', label: `Same data as the model (${state.field(meta.field)?.label ?? ''})` }, ...(other.length ? [{ value: 'other', label: 'Other data' }] : [])], state.holesWithModel === 'other' ? 'other' : 'model', (v) => state.setHolesWithModel(v as 'model' | 'other'))));
      if (state.holesShowOther) w.append(field('Data', select(other, state.secondary, (v) => { state.secondary = v; state.emit('view'); state.emit('style'); })), styleEditor(state.secondary!));
    } else {
      w.append(field('Colour by', select([{ value: '', label: 'None' }, ...this.opts()], state.displayField ?? '', (v) => { state.colorBy = v || null; state.emit('style'); this.renderProps(); })));
      if (state.displayField) w.append(styleEditor(state.displayField));
    }
    const list = h('div', { class: 'hole-list' }), find = h('input', { type: 'search', placeholder: `Search ${state.setCount(q.id)} holes`, 'aria-label': 'Search holes' });
    const fill = () => list.replaceChildren(...p.collars.filter((c) => state.setOf(c.holeId) === q.id && c.holeId.toLowerCase().includes(find.value.toLowerCase())).slice(0, 300).map((c) => h('button', { class: `hole-item ${c.holeId === state.selectedHole ? 'sel' : ''}`, onclick: () => state.select(c.holeId, true) }, h('span', { class: 'hole-dot', 'aria-hidden': 'true' }), h('span', { class: 'hole-name' }, c.holeId), h('span', { class: 'hint' }, `${Math.round(c.depth)} m`))));
    find.addEventListener('input', fill);
    fill();
    w.append(h('details', { class: 'side-sub', open: !!state.selectedHole }, h('summary', null, 'Find a hole'), h('div', { class: 'side-sub-body' }, find, list)), this.inLayer(setKey(q.id)));
    return w;
  }

  /** Open the way to a dataset or one of the user's layers and select it there. */
  reveal(key: string) {
    const l = state.layerOf(key as DataKey);
    this.open.add(l ? l.id : key);
    this.sel = key;
    this.render();
    requestAnimationFrame(() => this.tree.querySelector(`[data-key="${CSS.escape(key)}"], [data-layer="${CSS.escape(key)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }

  /** Select a row under Display, so its settings open. */
  showSettings(id: string) { this.open.add('display'); this.sel = id; state.setTarget(null); }

  private valueProps(): HTMLElement {
    const shown = state.valueFields(), colours = valueColours(shown), w = h('div', { class: 'value-props' }), on = new Set(shown.map((f) => f.ref)), tick = (label: string | HTMLElement, checked: boolean, set: (v: boolean) => void) => { const i = h('input', { type: 'checkbox', checked }); i.addEventListener('change', () => { const at = [...this.props.querySelectorAll('input')].indexOf(i), y = this.props.querySelector('.value-list')?.scrollTop ?? 0; set(i.checked); this.renderProps(); const l = this.props.querySelector('.value-list'); if (l) l.scrollTop = y; this.props.querySelectorAll('input')[at]?.focus({ preventScroll: true }); }); return h('label', { class: 'inline' }, i, label); };
    if (!state.showValues) w.append(h('div', { class: 'hint' }, 'Tick it to write the data of each interval beside the holes.'));
    const list = h('div', { class: 'value-list' });
    for (const t of state.project!.tables) {
      const own = state.fields().filter((f) => f.table.id === t.id);
      if (own.length) list.append(h('div', { class: 'field-label' }, t.name), ...own.map((f) => tick(on.has(f.ref) ? h('b', { style: `color: var(${colours[shown.findIndex((q) => q.ref === f.ref)]})` }, f.label) : f.label, on.has(f.ref), (v) => { if (v) on.add(f.ref); else on.delete(f.ref); state.setValues({ fields: [...on], ...(v ? { on: true } : {}) }); })));
    }
    w.append(list, h('hr'), tick('Depths of each interval', state.valueDepths, (v) => state.setValues({ depths: v })));
    return w;
  }

  private stripProps(): HTMLElement {
    if (!state.secondary) return h('div', { class: 'hint' }, 'Tick it to draw a second data column as a thin strip beside each hole.');
    return h('div', null, field('Shows', select(this.opts(), state.secondary, (v) => { state.secondary = v; state.emit('style'); this.renderProps(); })), styleEditor(state.secondary));
  }

  private modelProps(m: ModelEntry): HTMLElement {
    const w = h('div', null, m.note || m.summary ? h('div', { class: 'hint' }, m.note ?? m.summary) : null), meta = m.meta!;
    if (!m.visible) w.append(field('Data shown', // on screen, the same choice is under its name in the list
       select(m.attrs.map((a) => ({ value: a.meta.field, label: a.meta.label })), meta.field, (v) => state.setAttr(m.id, v))));
    if (m.kind === 'grade') w.append(h('div', { class: 'field-label', style: 'margin-top:8px' }, `Material classes for ${meta.label}`), classEditor(meta.field, () => this.later()));
    else w.append(h('div', { class: 'field-label', style: 'margin-top:8px' }, `Colours for ${meta.label}`), styleEditor(meta.field));
    w.append(filterEditor(m));
    if (m.visible) {
      const look = this.host.modelLook(undefined, m.id), op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(look.opacity) });
      op.addEventListener('change', () => this.host.modelLook({ opacity: parseFloat(op.value) }, m.id));
      w.append(field('Opacity in 3D', op));
      { const b = h('input', { type: 'checkbox', checked: look.blocks }); b.addEventListener('change', () => this.host.modelLook({ blocks: b.checked }, m.id)); w.append(h('label', { class: 'inline' }, b, 'Draw as blocks in 3D')); }
      if (!m.imported) w.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => this.host.buildModel(m.id) }, 'Change or rebuild')));
    }
    w.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => this.host.report(m.id) }, 'Volumes and grades')), this.inLayer(modelKey(m.id)));
    return w;
  }
}

const SETS: Record<RampName | 'natural', string> = { natural: 'Natural', geo: 'Rainbow', turbo: 'Strong rainbow', viridis: 'Purple to yellow', heat: 'Yellow to dark red', grey: 'Black to white' };
/** The greens and tans surfaces have at first. */
const NATURAL = 'linear-gradient(90deg, rgb(120, 150, 105), rgb(165, 155, 120), rgb(210, 140, 135))';

function rename(old: string, done: (n: string) => void, title = 'Rename') {
  const i = h('input', { type: 'text', value: old });
  modal(title, field('Name', i), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { const n = i.value.trim(); if (n) done(n); } }]);
  i.focus(); i.select();
}
