// The layer list: everything in the project as a tree of tick boxes, with the settings of the selected layer below it.
import type { LinesLayer, MapLayer, Team } from '../core/types';
import { projectDem } from '../core/layers';
import { removeTarget } from './remove';
import { state, type ModelEntry, type Target } from '../state';
import { structureColor } from '../views/structures';
import { areaProps } from './areaDepth';
import { classEditor } from './classEditor';
import { field, h, modal, select } from './dom';
import { icon, type IconName } from './icons';
import { menu } from './menu';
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
  /** What Delete removes while this row is selected. */
  target?: Target;
}
export interface TreeHost {
  importTable(): void; importDxf(): void; importTif(): void; drawArea(): void; buildModel(id: string): void;
  modelLook(p?: { opacity?: number; blocks?: boolean }): { opacity: number; blocks: boolean };
  topo(v?: boolean): boolean;
}

export class LayerTree {
  readonly el = h('aside', { class: 'sidebar', 'aria-label': 'Layers' });
  private tree = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Layers' });
  private props = h('div', { class: 'props' });
  private open = new Set(['exp', 'gc', 'models', 'surfaces', 'areas', 'display']);
  private sel: string | null = 'drill';
  private due = 0;
  private shown: string | null = null;
  /** Models opened once by themselves; after that the user decides. */
  private seen = new Set<string>();
  private nodes = new Map<string, Node_>();

  constructor(private host: TreeHost) {
    const add = tip(h('button', { class: 'icon-btn add', onclick: () => menu(add, [
      { label: 'CSV or Excel file', hint: '.csv  .txt  .tsv  .xlsx', icon: 'fileCsv', run: () => host.importTable() },
      { label: 'DXF file', hint: '.dxf', icon: 'fileDxf', run: () => host.importDxf() },
      { label: 'GeoTIFF file', hint: '.tif  .tiff', icon: 'fileTif', run: () => host.importTif() },
      { label: 'Draw an outline', hint: 'On the map', icon: 'area', run: () => host.drawArea() },
    ]) }, icon('plus', 18)), 'Add a layer', 'Open a file, or draw one. You name it.');
    this.el.append(h('div', { class: 'tree-head' }, h('h2', null, 'Layers'), add), this.tree, this.props);
    for (const e of ['project', 'view', 'style', 'model', 'mine', 'structures', 'layers', 'section', 'selection', 'target'] as const) state.on(e, () => this.later());
    state.on('target', () => { const t = state.target; if (t && (t.kind === 'area' || t.kind === 'layer')) { this.sel = t.kind === 'area' ? `area:${t.id}` : t.id; this.open.add(t.kind === 'area' ? 'areas' : 'surfaces'); } });
    this.tree.addEventListener('keydown', (e) => this.keys(e));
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
    const live = state.activeModel(), id = live?.visible && live.result ? live.id : null;
    if (id !== this.shown) { if (id) { this.sel = id; if (state.target && !state.isTarget('model', id)) state.setTarget(null); } else if (this.sel === this.shown) this.sel = 'drill'; this.shown = id; }
    this.nodes.clear();
    this.tree.replaceChildren(...this.build().map((n) => this.row(n, 0)));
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
    if (kids.length && depth === 0 && !['exp', 'gc', 'display'].includes(n.id)) { const some = kids.some((k) => k.on), all = kids.every((k) => k.on); cb.checked = n.id === 'models' ? some : all; cb.indeterminate = n.id !== 'models' && some && !all; }
    cb.addEventListener('change', () => n.set(cb.checked));
    let col: HTMLInputElement | null = null;
    if (n.colour) {
      col = h('input', { type: 'color', value: n.colour.get, title: 'Change colour', 'aria-label': `Colour of ${n.name}` });
      col.addEventListener('input', () => n.colour!.set(col!.value));
      col.addEventListener('change', () => { col!.blur(); this.later(); });
    }
    const act = (i: IconName, label: string, fn: () => void) => h('button', { class: 'icon-btn row-act', title: label, 'aria-label': `${label} ${n.name}`, tabindex: -1, onclick: (e: Event) => { e.stopPropagation(); fn(); } }, icon(i, 14));
    return h('div', { class: `tree-item d${depth} ${n.dim ? 'dim' : ''}`, 'data-id': n.id, role: 'treeitem', 'aria-selected': String(this.isSel(n)), ...(kids.length ? { 'aria-expanded': String(open) } : {}) },
      h('div', { class: `tree-row ${this.isSel(n) ? 'sel' : ''}` },
        kids.length ? h('button', { class: `caret ${open ? 'open' : ''}`, 'aria-label': open ? 'Close' : 'Open', tabindex: -1, onclick: () => { if (open) this.open.delete(n.id); else this.open.add(n.id); this.render(true); } }, icon('right', 14)) : h('span', { class: 'caret' }),
        n.pick ? null : n.fixed ? h('span', { class: 'no-tick' }) : cb, col, n.icon ? icon(n.icon, 20) : null,
        n.pick ? h('label', { class: 'tree-pick' }, h('span', null, n.name), select(n.pick.options, n.pick.value, n.pick.set, { 'aria-label': n.what ?? n.name, title: n.what ?? n.name })) : h('button', { class: 'tree-name', title: n.what ?? n.name, onclick: () => { this.sel = n.id; state.setTarget(n.target ?? null); if (!n.props && kids.length) { if (open) this.open.delete(n.id); else this.open.add(n.id); } this.render(); } }, n.name),
        n.rename ? act('pen', 'Rename', () => rename(n.name, n.rename!)) : null,
        n.remove ? act('trash', 'Remove', n.remove) : null,
        n.count ? h('span', { class: 'tree-count' }, n.count) : null),
      kids.length && open ? h('div', { role: 'group' }, ...kids.map((k) => this.row(k, depth + 1))) : null);
  }

  /** The row of the thing that is selected anywhere; otherwise the row whose settings are open. */
  private isSel(n: Node_): boolean { const t = n.target; return t && state.target ? state.isTarget(t.kind, 'id' in t ? t.id : undefined) : n.id === this.sel && !(state.target && state.target.kind !== 'hole'); }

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
  private build(): Node_[] {
    const p = state.project!, styl = p.style;
    // Two teams work on the same deposit: exploration drills wide and gives the reserve model, grade control drills close and makes its own.
    const n = { exp: state.teamCount('exp'), gc: state.teamCount('gc') };
    const holesOf = (t: Team): Node_ => ({ id: t === 'exp' ? 'drill' : 'gcdrill', name: t === 'exp' && !n.gc && !state.reserveModel() ? 'Drill holes' : t === 'exp' ? 'Exploration holes' : 'Grade control holes', icon: t === 'exp' ? 'holes' : 'gcholes', on: state.shownTeams[t], set: (v) => state.setHolesShown(v, t), count: String(n[t]), props: () => this.holeProps(t) });
    const exp: Node_[] = n.exp ? [holesOf('exp')] : [], gc: Node_[] = [];
    const display: Node_[] = [
      { id: 'names', name: 'Hole names', icon: 'label', on: state.showLabels, set: (v) => { state.showLabels = v; state.emit('style'); } },
      { id: 'strip', name: 'Second strip', icon: 'strip', on: !!state.secondary, what: 'A second data column drawn as a thin strip beside each hole', set: (v) => { state.secondary = v ? this.stripField() : null; this.sel = 'strip'; state.setTarget(null); state.emit('view'); state.emit('style'); }, props: () => this.stripProps() }];
    const types = state.structureTypes();
    if (types.length) exp.push({ id: 'struct', name: 'Structures', target: { kind: 'structures' }, remove: () => removeTarget({ kind: 'structures' }), icon: 'disc', on: state.showStructures, count: String(p.structures?.rows.length ?? 0), what: 'Discs in 3D and ticks on sections, tilted as measured in the core',
      set: (v) => { state.showStructures = v; if (v) this.open.add('struct'); state.emit('structures'); },
      kids: types.map((t) => ({ id: `struct:${t}`, name: t, on: state.showStructures && !state.hiddenStructureTypes.has(t), count: String(p.structures!.rows.filter((r) => r.type === t).length),
        colour: { get: structureColor(t), set: (v: string) => { (styl.structureColors ??= {})[t] = v; state.emit('structures'); } },
        set: (v: boolean) => { if (v) { if (!state.showStructures) for (const q of types) state.hiddenStructureTypes.add(q); state.hiddenStructureTypes.delete(t); state.showStructures = true; } else state.hiddenStructureTypes.add(t); state.emit('structures'); } })) });
    if (state.section) display.push({ id: 'section', name: 'Section line', icon: 'section', on: true, fixed: true, set: () => {}, target: { kind: 'section' }, remove: () => removeTarget({ kind: 'section' }) });
    const drilled = state.planned.filter((q) => state.teamOf(q.name) === 'gc' && state.paths.has(q.name)).length;
    if (state.planned.length) gc.push({ id: 'planned', name: 'Planned holes', target: { kind: 'allPlanned' }, remove: () => removeTarget({ kind: 'allPlanned' }), icon: 'drill', on: state.showPlanned, set: (v) => { state.showPlanned = v; state.emit('mine'); }, count: drilled ? `${drilled} of ${state.planned.length} drilled` : String(state.planned.length) });
    if (n.gc) gc.push(holesOf('gc'));
    const built = state.models.filter((m) => m.result && m.meta), r = state.reserveModel(), g = state.gcModel();
    if (r && built.includes(r)) exp.push(this.modelNode(r));
    if (g && built.includes(g)) gc.push(this.modelNode(g));
    const models = built.filter((m) => m !== r && m !== g).map((m) => this.modelNode(m));
    const surf: Node_[] = p.mapLayers?.map((l) => this.layerNode(l)) ?? [];
    if (!projectDem(p.mapLayers)) surf.unshift({ id: 'topo', name: 'Ground from collars', icon: 'dem', what: 'Estimated from collar elevations, shown in 3D. Add an elevation file for the real ground.', on: this.host.topo(), set: (v) => { this.host.topo(v); this.later(); } });
    const areas: Node_[] = state.areas.map((a, i) => ({ id: `area:${a.id}`, name: a.name, icon: 'area', on: !a.hidden, set: (v) => state.setAreasShown(v, a.id), count: state.digName(i),
      rename: (n) => { a.name = n; state.emit('mine'); }, target: { kind: 'area', id: a.id }, remove: () => removeTarget({ kind: 'area', id: a.id }),
      props: () => areaProps(a) }));
    const each = (list: Node_[]) => (v: boolean) => list.forEach((k) => { if (k.on !== v) k.set(v); });
    const main = (list: Node_[]) => list.filter((k) => k.id !== 'struct');
    const team = (id: string, name: string, kids: Node_[]): Node_ => ({ id, name, on: main(kids).some((k) => k.on), set: (v) => { for (const k of main(kids)) if (k.on !== v && (!v || !this.isModel(k.id) || !state.model)) k.set(v); }, kids });
    const out: Node_[] = [
      team('exp', 'Exploration', exp),
      team('gc', 'Grade control', gc),
      { id: 'models', name: exp.length + gc.length > 1 && (r || g) ? 'Other block models' : 'Block models', on: models.some((k) => k.on), set: (v) => state.showModel(v ? built.find((m) => m !== r && m !== g)?.id ?? null : null), kids: models },
      { id: 'surfaces', name: 'Lines and surfaces', on: false, set: each(surf), kids: surf },
      { id: 'areas', name: 'Areas and dig blocks', on: areas.some((k) => k.on), set: (v) => state.setAreasShown(v), kids: areas },
      { id: 'display', name: 'On the holes', on: state.showLabels || !!state.secondary, set: (v) => { state.showLabels = v; if (!v) state.secondary = null; state.emit('view'); state.emit('style'); }, kids: display },
    ];
    return out.filter((n) => n.kids!.length);
  }

  private isModel(id: string): boolean { return state.models.some((m) => m.id === id); }

  private modelNode(m: ModelEntry): Node_ {
    const ref = m.meta!.field, shown = m.visible;
    let kids: Node_[] = [];
    if (shown && m.kind === 'grade') {
      const mat = state.materials(ref);
      kids = mat.names.map((n, i) => ({ id: `class:${m.id}:${i}`, name: n, on: state.classShown(ref, i), count: `${i ? `≥ ${mat.breaks[i - 1]}` : `< ${mat.breaks[0]}`} ${m.meta!.unit}`.trim(), set: (v: boolean) => state.setClassShown(ref, i, v),
        colour: { get: mat.colors[i], set: (v: string) => { state.materials(ref).colors[i] = v; state.touch(); state.emit('style'); } } })).reverse();
    } else if (shown) {
      const map = (state.project!.style.categoryColors[ref] ??= {});
      kids = m.result!.categories.map((c) => ({ id: `class:${m.id}:${c}`, name: c, on: state.classShown(ref, c), set: (v: boolean) => state.setClassShown(ref, c, v), colour: { get: map[c] ?? '#999999', set: (v: string) => { map[c] = v; state.touch(); state.emit('style'); } } }));
    }
    // Which column of the model is on screen comes first, so the colours below it always say what they mean.
    if (shown) kids.unshift({ id: `attr:${m.id}`, name: 'Showing', on: true, set: () => {}, what: `Data shown from ${m.name}`, pick: { options: m.attrs.map((a) => ({ value: a.meta.field, label: a.meta.label })), value: ref, set: (v) => state.setAttr(m.id, v) } });
    if (shown && !this.seen.has(m.id)) { this.seen.add(m.id); this.open.add(m.id); }
    return { id: m.id, name: m.name, icon: m.imported ? 'blocks' : 'model', on: shown, kids, what: m.note ?? m.summary, count: shown ? undefined : `${m.attrs.length} ${m.attrs.length === 1 ? 'column' : 'columns'}`,
      set: (v) => { if (v) this.sel = m.id; state.showModel(v ? m.id : null); },
      rename: (n) => { m.name = n; state.emit('model'); }, target: { kind: 'model', id: m.id }, remove: () => removeTarget({ kind: 'model', id: m.id }),
      props: () => this.modelProps(m) };
  }

  private layerNode(l: MapLayer): Node_ {
    const kids: Node_[] = l.kind === 'lines' && l.groupNames.length > 1 ? l.groupNames.map((g, i) => ({ id: `${l.id}:${i}`, name: g, on: l.visible && !l.hiddenGroups?.includes(i), colour: this.lineColour(l, i),
      set: (v: boolean) => { const off = new Set(l.hiddenGroups ?? (l.visible ? [] : l.groupNames.map((_, k) => k))); if (v) off.delete(i); else off.add(i); state.updateMapLayer(l.id, { hiddenGroups: [...off], ...(v ? { visible: true } : {}) }); } })) : [];
    return { id: l.id, name: l.name, icon: l.kind === 'dem' ? 'dem' : l.kind === 'image' ? 'photo' : 'lines', on: l.visible, dim: !l.visible, set: (v) => state.updateMapLayer(l.id, { visible: v }), kids, what: l.source,
      colour: l.kind === 'lines' && l.groupNames.length === 1 ? this.lineColour(l, 0) : undefined,
      rename: (n) => state.updateMapLayer(l.id, { name: n }), target: { kind: 'layer', id: l.id }, remove: () => removeTarget({ kind: 'layer', id: l.id }),
      props: () => {
        const op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(l.opacity) });
        op.addEventListener('change', () => state.updateMapLayer(l.id, { opacity: parseFloat(op.value) }));
        const d = l.kind === 'dem' ? `Elevation, ${l.zmin.toFixed(0)} to ${l.zmax.toFixed(0)} RL, ${Math.round(l.dx * 10) / 10} m cells` : l.kind === 'image' ? `Photo, ${l.width} × ${l.height} px` : `CAD lines, ${l.starts.length - 1} items`;
        return h('div', null, field('Opacity', op), h('div', { class: 'hint' }, d), l.note ? h('div', { class: `hint ${/overlap/.test(l.note) ? 'warn-text' : ''}` }, l.note) : null);
      } };
  }

  private lineColour(l: LinesLayer, i: number) {
    return { get: l.groupColors[i], set: (v: string) => { l.groupColors[i] = v; state.updateMapLayer(l.id, { groupColors: [...l.groupColors] }); } };
  }

  // ---------- Settings of the selected layer ----------
  private opts() { return state.fields().map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })); }
  private stripField() { const fs = state.fields(), other = fs.filter((f) => f.ref !== state.colorBy); return (other.find((f) => f.kind === 'numeric') ?? other[0])?.ref ?? null; }

  private holeProps(team: Team): HTMLElement {
    const p = state.project!, w = h('div'), meta = state.modelMeta;
    if (meta) {
      const other = this.opts().filter((o) => o.value !== meta.field);
      w.append(field('With this model, holes show', select([{ value: 'model', label: `Same data as the model (${state.field(meta.field)?.label ?? ''})` }, ...(other.length ? [{ value: 'other', label: 'Other data' }] : [])], state.holesWithModel === 'other' ? 'other' : 'model', (v) => state.setHolesWithModel(v as 'model' | 'other'))));
      if (state.holesShowOther) w.append(field('Data', select(other, state.secondary, (v) => { state.secondary = v; state.emit('view'); state.emit('style'); })), styleEditor(state.secondary!));
    } else {
      w.append(field('Colour by', select([{ value: '', label: 'None' }, ...this.opts()], state.displayField ?? '', (v) => { state.colorBy = v || null; state.emit('style'); this.renderProps(); })));
      if (state.displayField) w.append(styleEditor(state.displayField));
    }
    const list = h('div', { class: 'hole-list' }), find = h('input', { type: 'search', placeholder: `Search ${state.teamCount(team)} holes`, 'aria-label': 'Search holes' });
    const fill = () => list.replaceChildren(...p.collars.filter((c) => (c.team ?? 'exp') === team && c.holeId.toLowerCase().includes(find.value.toLowerCase())).slice(0, 300).map((c) => h('button', { class: `hole-item ${c.holeId === state.selectedHole ? 'sel' : ''}`, onclick: () => state.select(c.holeId, true) }, h('span', { class: 'hole-dot', 'aria-hidden': 'true' }), h('span', { class: 'hole-name' }, c.holeId), h('span', { class: 'hint' }, `${Math.round(c.depth)} m`))));
    find.addEventListener('input', fill);
    fill();
    w.append(h('details', { class: 'side-sub', open: !!state.selectedHole }, h('summary', null, 'Find a hole'), h('div', { class: 'side-sub-body' }, find, list)));
    return w;
  }

  private stripProps(): HTMLElement {
    if (!state.secondary) return h('div', { class: 'hint' }, 'Tick it to draw a second data column as a thin strip beside each hole.');
    return h('div', null, field('Shows', select(this.opts(), state.secondary, (v) => { state.secondary = v; state.emit('style'); this.renderProps(); })), styleEditor(state.secondary));
  }

  private modelProps(m: ModelEntry): HTMLElement {
    const w = h('div', null, m.note || m.summary ? h('div', { class: 'hint' }, m.note ?? m.summary) : null), meta = m.meta!;
    w.append(field('This is', select([{ value: 'reserve', label: 'The reserve model, from exploration' }, { value: 'gc', label: 'The grade control model' }, { value: '', label: 'Another block model' }], m.role ?? '', (v) => state.setRole(m.id, (v || undefined) as ModelEntry['role']))));
    w.append(field('Data shown', select(m.attrs.map((a) => ({ value: a.meta.field, label: a.meta.label })), meta.field, (v) => state.setAttr(m.id, v))));
    if (m.kind === 'grade') w.append(h('div', { class: 'field-label', style: 'margin-top:8px' }, `Material classes for ${meta.label}`), classEditor(meta.field, () => this.later()));
    else w.append(h('div', { class: 'field-label', style: 'margin-top:8px' }, `Colours for ${meta.label}`), styleEditor(meta.field));
    if (m.visible) {
      const look = this.host.modelLook(), op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(look.opacity) });
      op.addEventListener('change', () => this.host.modelLook({ opacity: parseFloat(op.value) }));
      w.append(field('Opacity in 3D', op));
      { const b = h('input', { type: 'checkbox', checked: look.blocks }); b.addEventListener('change', () => this.host.modelLook({ blocks: b.checked })); w.append(h('label', { class: 'inline' }, b, 'Draw as blocks in 3D')); }
      if (!m.imported) w.append(h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => this.host.buildModel(m.id) }, 'Change or rebuild')));
    }
    return w;
  }
}

function rename(old: string, done: (n: string) => void) {
  const i = h('input', { type: 'text', value: old });
  modal('Rename', field('Name', i), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { const n = i.value.trim(); if (n) done(n); } }]);
  i.focus(); i.select();
}
