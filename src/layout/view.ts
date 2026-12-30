// The layout space: a sheet of paper you arrange yourself. Every item is its own small canvas, so moving things is instant.
import type { Layout, LayoutItem, LayoutMap, MapPart, PaperSize, SectionPart } from '../core/types';
import { state } from '../state';
import { newId } from '../store/db';
import { download, field, h, modal, numInput, pickFiles, select, toast } from '../ui/dom';
import { icon, type IconName } from '../ui/icons';
import { closeMenu, menu } from '../ui/menu';
import { bindPointer, boxTakes } from '../ui/move';
import { clearOffers, isTyping } from '../ui/remove';
import { jpegPdf } from '../io/mineExport';
import { levelText } from '../measure';
import { COORD_BELOW, COORD_LEFT, drawItem, FIELDS, fillFields, frameFor, frameName, frames, legendRows, levelOf, type Frame, modelOf, pageCanvas, paperOf, SCALES, textHeight, viewOf } from './draw';
import { makeItem, makeLayout, type Start } from './make';
import { savedSections, sectionForPage } from '../ui/sections';

const NAMES: Record<LayoutItem['type'], string> = { map: 'Map', section: 'Section', text: 'Text', legend: 'Legend', scale: 'Scale', north: 'North arrow', table: 'Table', picture: 'Picture', frame: 'Frame' };
const ICONS: Record<LayoutItem['type'], IconName> = { map: 'map', section: 'crosscut', text: 'text', legend: 'legend', scale: 'ruler', north: 'compass', table: 'table', picture: 'image', frame: 'frame' };
const PARTS: [MapPart, string][] = [['blocks', 'Blocks'], ['grid', 'Grid lines'], ['coords', 'Coordinates'], ['design', 'Design lines'], ['areas', 'Dig blocks and areas'], ['labels', 'Dig block labels'], ['holes', 'Drill holes'], ['planned', 'Planned holes'], ['holeNames', 'Hole names']];
const CUTS: [SectionPart, string][] = [['blocks', 'Blocks'], ['grid', 'Grid lines'], ['coords', 'Coordinates'], ['ground', 'Ground'], ['design', 'Design lines and solids'], ['holes', 'Drill holes'], ['holeNames', 'Hole names'], ['intercepts', 'Intercepts'], ['planned', 'Planned holes']];
const SIDES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
const r1 = (v: number) => Math.round(v * 10) / 10;

export class LayoutView {
  readonly el = h('section', { class: 'layout-view hidden', 'aria-label': 'Layout' });
  /** Strip with Model and the layouts, above the bottom bar. */
  readonly tabs = h('nav', { class: 'space-tabs', 'aria-label': 'Model and layouts' });
  private stage = h('div', { class: 'lay-stage' });
  private paper = h('div', { class: 'lay-paper' });
  private guides = h('div', { class: 'lay-guides' });
  private side = h('aside', { class: 'tool-panel lay-side', 'aria-label': 'Layout settings' });
  private boxes = new Map<string, { el: HTMLElement; cv: HTMLCanvasElement }>();
  private open: string | null = null;
  private sel = new Set<string>();
  /** Map being moved from the inside. */
  private inside: string | null = null;
  private k = 2; private ox = 0; private oy = 0;
  private past: { items: LayoutItem[]; note: string }[] = [];
  private future: LayoutItem[][] = [];
  private lastNote = ''; private lastAt = 0;
  private redrawAt = 0; private due = 0;
  private copied: LayoutItem[] = [];
  /** Set by the shell. */
  onSpace: (inLayout: boolean) => void = () => {};
  /** Ground the model window shows. */
  modelWindow: () => Layout['view'] = () => null;
  capture: (what: '3d' | 'section') => HTMLCanvasElement | null = () => null;

  constructor() {
    this.stage.append(this.paper);
    this.el.append(this.stage, this.side);
    bindPointer(this.stage, {
      move: (dx, dy) => { const m = this.insideMap(); if (m) this.panInside(m, dx, dy); else { this.ox += dx; this.oy += dy; this.place(); } },
      box: (b) => {
        const hit = this.items.filter((i) => { const x = this.ox + i.x * this.k, y = this.oy + i.y * this.k, w = i.w * this.k, q = i.h * this.k; return boxTakes(b, [[x, y], [x + w, y], [x + w, y + q], [x, y + q], [x, y]]); }).map((i) => i.id);
        this.select(b.add ? [...this.sel, ...hit] : hit);
      },
      busy: () => this.dragging || !!this.inside || !!this.placing,
    });
    this.stage.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.stage.addEventListener('pointerdown', (e) => this.down(e));
    this.stage.addEventListener('dblclick', (e) => this.dbl(e));
    new ResizeObserver(() => { if (this.shown) this.place(); }).observe(this.stage);
    for (const e of ['model', 'level', 'mine', 'style', 'layers'] as const) state.on(e, () => {
      if (!this.shown) return;
      this.later();
      const f = document.activeElement;
      if (!(this.side.contains(f) && (f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement))) this.renderSide();
    });
    state.on('project', () => { this.open = null; this.past = []; this.future = []; this.sel.clear(); this.show(null); });
    document.addEventListener('keydown', (e) => this.keys(e));
  }

  get shown(): boolean { return this.open !== null; }
  private get list(): Layout[] { return state.project?.layouts ?? []; }
  get page(): Layout | null { return this.list.find((l) => l.id === this.open) ?? null; }
  private get items(): LayoutItem[] { return this.page?.items ?? []; }
  private insideMap(): Frame | null { const m = this.items.find((i) => i.id === this.inside); return m?.type === 'map' || m?.type === 'section' ? m : null; }

  // ---------- Opening and the tabs ----------
  show(id: string | null) {
    const was = this.open;
    this.open = id && this.list.some((l) => l.id === id) ? id : null;
    if (this.open !== was) { this.placing = null; this.stage.classList.remove('placing'); this.sel.clear(); this.inside = null; this.past = []; this.future = []; }
    this.el.classList.toggle('hidden', !this.open);
    document.body.classList.toggle('in-layout', !!this.open);
    this.renderTabs();
    this.onSpace(!!this.open);
    if (this.open) { this.rebuild(); requestAnimationFrame(() => this.fit()); }
  }

  /** Open the last layout, or offer the starting pages when there is none. */
  enter(anchor: HTMLElement) { const l = this.list[this.list.length - 1]; if (l) this.show(l.id); else this.startMenu(anchor); }

  add(start: Start) {
    if (!state.project) return;
    const l = makeLayout(start, this.modelWindow());
    (state.project.layouts ??= []).push(l);
    state.touch();
    this.show(l.id);
  }

  startMenu(anchor: HTMLElement) {
    menu(anchor, [
      { label: 'One map', hint: 'With legend, scale, table and title', icon: 'map', run: () => this.add('one') },
      ...(state.section || savedSections().length ? [{ label: 'One section', hint: 'At a true scale, with legend and title', icon: 'crosscut' as const, run: () => { sectionForPage(); this.add('section'); } }] : []),
      { label: 'Blank page', hint: 'Add only what you want', icon: 'fileBlank', run: () => this.add('blank') },
    ]);
  }

  renderTabs() {
    const tab = (id: string | null, label: string, ico: IconName) => {
      const on = this.open === id, b = h('button', { class: `space-tab ${on ? 'active' : ''}`, 'aria-current': on ? 'page' : false, title: id && on ? 'Click again for rename, copy and delete' : label, onclick: () => { if (id && on) this.tabMenu(b, id); else this.show(id); } }, icon(ico, 18), label, id && on ? h('span', { class: 'pt-caret' }, '▾') : null);
      if (id) b.addEventListener('dblclick', () => this.rename(id));
      return b;
    };
    const plus = h('button', { class: 'space-tab add', title: 'New layout', 'aria-label': 'New layout', onclick: () => this.startMenu(plus) }, icon('plus', 16), this.list.length ? '' : 'Layout');
    this.tabs.replaceChildren(tab(null, 'Model', 'cube'), ...this.list.map((l) => tab(l.id, l.name, 'sheet')), plus);
  }

  private tabMenu(b: HTMLElement, id: string) {
    menu(b, [
      { label: 'Rename', icon: 'pen', run: () => this.rename(id) },
      { label: 'Make a copy', icon: 'copy', run: () => { const l = this.list.find((q) => q.id === id)!, c: Layout = { ...structuredClone(l), id: newId(), name: `${l.name} copy` }; state.project!.layouts!.push(c); state.touch(); this.show(c.id); } },
      { label: 'Delete', icon: 'trash', run: () => { const all = state.project!.layouts!, i = all.findIndex((q) => q.id === id), [l] = all.splice(i, 1); state.touch(); this.show(null); toast(`${l.name} deleted`, 'info', 7000, { label: 'Undo', run: () => { state.project?.layouts?.splice(i, 0, l); state.touch(); this.show(l.id); } }); } },
    ]);
  }

  private rename(id: string) {
    const l = this.list.find((q) => q.id === id);
    if (!l) return;
    closeMenu();
    const i = h('input', { type: 'text', value: l.name });
    modal('Rename layout', field('Name', i), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { l.name = i.value.trim() || l.name; state.touch(); this.renderTabs(); } }]);
    i.focus(); i.select();
  }

  // ---------- Changing the page ----------
  private snap() { return this.items.map((i) => ({ ...i, ...(i.type === 'map' || i.type === 'section' ? { show: { ...i.show } } : i.type === 'legend' ? { names: { ...i.names } } : {}) }) as LayoutItem); }
  /** Remember the page before a change. Quick repeats of the same change count as one. */
  private keep(note: string) {
    const now = Date.now();
    if (note === this.lastNote && now - this.lastAt < 900) { this.lastAt = now; return; }
    this.lastNote = note; this.lastAt = now;
    this.past.push({ items: this.snap(), note });
    if (this.past.length > 60) this.past.shift();
    this.future = [];
  }
  private step(back: boolean) {
    const l = this.page;
    if (!l) return;
    const next = back ? this.past.pop()?.items : this.future.pop();
    if (!next) { toast(back ? 'Nothing to undo' : 'Nothing to redo', 'info', 1500); return; }
    if (back) this.future.push(this.snap()); else this.past.push({ items: this.snap(), note: '' });
    this.lastNote = '';
    l.items = next;
    this.sel = new Set([...this.sel].filter((id) => next.some((i) => i.id === id)));
    state.touch();
    this.rebuild();
  }
  private set<T extends LayoutItem>(it: T, p: Partial<T>, note: string) { this.keep(`${note}:${it.id}`); Object.assign(it, p); state.touch(); this.rebuild(false); }

  /** Item waiting for the user to point at its place. */
  placing: { type: LayoutItem['type']; over: Partial<LayoutItem> } | null = null;
  onPlacing: () => void = () => {};
  private setPlacing(v: LayoutView['placing']) {
    this.placing = v;
    this.stage.classList.toggle('placing', !!v);
    if (v) { this.inside = null; this.select([]); }
    this.marks();
    this.onPlacing();
  }
  insert(type: LayoutItem['type'], over: Partial<LayoutItem> = {}) { if (this.page) this.setPlacing(this.placing?.type === type && !over.w ? null : { type, over }); }

  /** Put the waiting item where the user clicked, or in the box they drew. All in mm. */
  private put(x0: number, y0: number, x1: number, y1: number) {
    const l = this.page, w = this.placing;
    this.setPlacing(null);
    if (!l || !w) return;
    this.keep('add'); this.lastNote = '';
    const it = makeItem(l, w.type, w.over), bw = Math.abs(x1 - x0), bh = Math.abs(y1 - y0);
    if (bw > 4 && bh > 2) {
      it.x = Math.min(x0, x1); it.y = Math.min(y0, y1); it.w = bw; it.h = Math.max(4, bh);
      if (it.type === 'picture' && w.over.w && w.over.h) { const s = Math.min(bw / w.over.w, bh / w.over.h); it.w = w.over.w * s; it.h = w.over.h * s; }
    } else { it.x = x0 - it.w / 2; it.y = y0 - it.h / 2; }
    it.x = r1(it.x); it.y = r1(it.y); it.w = r1(it.w); it.h = r1(it.h);
    l.items.push(it);
    state.touch();
    this.sel = new Set([it.id]);
    this.rebuild();
  }

  insertPicture(anchor: HTMLElement) {
    const put = (cv: HTMLCanvasElement | HTMLImageElement, w: number, q: number, png: boolean) => {
      const s = Math.min(1, 2400 / Math.max(w, q)), out = document.createElement('canvas');
      out.width = Math.round(w * s); out.height = Math.round(q * s);
      const c = out.getContext('2d')!;
      if (!png) { c.fillStyle = '#fff'; c.fillRect(0, 0, out.width, out.height); }
      c.drawImage(cv, 0, 0, out.width, out.height);
      const mm = w > 1.6 * q ? 180 : 90; this.insert('picture', { src: out.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9), w: w >= q ? mm : (mm * w) / q, h: w >= q ? (mm * q) / w : mm });
    };
    const view = (what: '3d' | 'section') => () => { const cv = this.capture(what); if (cv) put(cv, cv.width, cv.height, false); else toast(`Open the ${what === '3d' ? '3D' : 'Section'} view once in Model first, then add it here.`, 'info', 5000); };
    menu(anchor, [
      { label: '3D view', hint: 'As it looks now', icon: 'cube', run: view('3d') },
      { label: 'Section view', hint: 'As it looks now, without a scale', icon: 'crosscut', run: view('section') },
      { label: 'Picture or logo', hint: '.png  .jpg', icon: 'image', run: () => void pickFiles('.png,.jpg,.jpeg,.svg', false).then(([f]) => {
        if (!f) return;
        const url = URL.createObjectURL(f), im = new Image();
        im.onload = () => { put(im, im.naturalWidth || 600, im.naturalHeight || 400, !/jpe?g$/i.test(f.name)); URL.revokeObjectURL(url); };
        im.onerror = () => { URL.revokeObjectURL(url); toast('This picture could not be read', 'error'); };
        im.src = url;
      }) },
    ]);
  }

  private remove() {
    const l = this.page;
    if (!l || !this.sel.size) return;
    this.keep('delete');
    this.lastNote = '';
    const n = this.sel.size;
    l.items = l.items.filter((i) => !this.sel.has(i.id));
    this.sel.clear(); this.inside = null;
    state.touch();
    this.rebuild();
    clearOffers();
    toast(n === 1 ? 'Deleted' : `${n} items deleted`, 'info', 5000, { label: 'Undo', run: () => this.step(true) });
  }

  private paste(from: LayoutItem[]) {
    const l = this.page;
    if (!l || !from.length) return;
    this.keep('paste'); this.lastNote = '';
    const made = from.map((i) => ({ ...structuredClone(i), id: newId(), x: i.x + 5, y: i.y + 5 }));
    l.items.push(...made);
    this.copied = made;
    this.sel = new Set(made.map((i) => i.id));
    state.touch();
    this.rebuild();
  }

  private select(ids: string[]) { this.sel = new Set(ids); if (this.inside && !this.sel.has(this.inside)) this.inside = null; this.marks(); this.renderSide(); }

  private keys(e: KeyboardEvent) {
    if (!this.shown || isTyping(e.target as HTMLElement) || document.querySelector('.modal-wrap, .menu')) return;
    const cmd = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
    if (key === 'delete' || key === 'backspace') { e.preventDefault(); this.remove(); }
    else if (key === 'escape') { if (this.placing) this.setPlacing(null); else if (this.inside) { this.inside = null; this.marks(); } else this.select([]); }
    else if (cmd && key === 'z') { e.preventDefault(); this.step(!e.shiftKey); }
    else if (cmd && key === 'y') { e.preventDefault(); this.step(false); }
    else if (cmd && key === 'a') { e.preventDefault(); this.select(this.items.map((i) => i.id)); }
    else if (cmd && key === 'c') this.copied = this.items.filter((i) => this.sel.has(i.id));
    else if (cmd && key === 'v') this.paste(this.copied);
    else if (cmd && key === 'd') { e.preventDefault(); this.paste(this.items.filter((i) => this.sel.has(i.id))); }
    else if (key.startsWith('arrow') && this.sel.size) {
      e.preventDefault();
      const d = e.shiftKey ? 10 : 1, dx = key === 'arrowleft' ? -d : key === 'arrowright' ? d : 0, dy = key === 'arrowup' ? -d : key === 'arrowdown' ? d : 0;
      this.keep('nudge');
      for (const i of this.items) if (this.sel.has(i.id)) { i.x = r1(i.x + dx); i.y = r1(i.y + dy); }
      state.touch(); this.place(); this.renderSide();
    }
  }

  // ---------- Page on screen ----------
  fit() {
    const l = this.page, W = this.stage.clientWidth, H = this.stage.clientHeight;
    if (!l || W < 60) return;
    const [w, q] = paperOf(l);
    this.k = Math.min((W - 48) / w, (H - 40) / q);
    this.ox = (W - w * this.k) / 2; this.oy = (H - q * this.k) / 2;
    this.place(); this.later(0);
  }

  zoom(f: number, x = this.stage.clientWidth / 2, y = this.stage.clientHeight / 2) {
    const k = Math.max(0.4, Math.min(30, this.k * f)), g = k / this.k;
    this.ox = x - (x - this.ox) * g; this.oy = y - (y - this.oy) * g; this.k = k;
    this.place(); this.later(140);
  }

  private wheel(e: WheelEvent) {
    e.preventDefault();
    const s = this.stage.getBoundingClientRect(), x = e.clientX - s.left, y = e.clientY - s.top, m = this.insideMap();
    if (!m) { this.zoom(Math.exp(-e.deltaY * 0.0015), x, y); return; }
    // Inside a map the wheel changes its scale, keeping the ground under the pointer still.
    const l = this.page!, v = viewOf(l, m), next = Math.max(10, Math.round((v.scale * Math.exp(e.deltaY * 0.0012)) / 10) * 10);
    const px = (x - this.ox) / this.k - m.x - m.w / 2, py = m.h / 2 - ((y - this.oy) / this.k - m.y), d = (v.scale - next) / 1000;
    this.set(m, { fit: false, scale: next, cx: v.cx + px * d, cy: v.cy + py * d }, 'scale');
  }

  private panInside(m: Frame, dx: number, dy: number) {
    const v = viewOf(this.page!, m), per = v.scale / 1000 / this.k;
    this.set(m, { fit: false, scale: v.scale, cx: v.cx - dx * per, cy: v.cy + dy * per }, 'pan');
  }

  /** Items on the paper as boxes; call after items were added, removed or changed. */
  private rebuild(side = true) {
    const l = this.page;
    if (!l) return;
    for (const [id, b] of this.boxes) if (!l.items.some((i) => i.id === id)) { b.el.remove(); this.boxes.delete(id); }
    for (const i of l.items) {
      let b = this.boxes.get(i.id);
      if (!b) { const cv = h('canvas'); b = { el: h('div', { class: `lay-item t-${i.type}`, 'data-id': i.id }, cv), cv }; this.boxes.set(i.id, b); }
      this.paper.append(b.el); // page order is drawing order
    }
    this.paper.append(this.guides);
    this.place(); this.marks(); this.later(0);
    if (side) this.renderSide(); else this.syncSide();
  }

  private place() {
    const l = this.page;
    if (!l) return;
    const [W, H] = paperOf(l), k = this.k;
    this.paper.style.cssText = `left:${this.ox}px;top:${this.oy}px;width:${W * k}px;height:${H * k}px`;
    for (const i of l.items) {
      const b = this.boxes.get(i.id);
      if (!b) continue;
      b.el.style.cssText = `left:${i.x * k}px;top:${i.y * k}px;width:${i.w * k}px;height:${i.h * k}px`;
      const [px, py, r, d] = this.pad(i);
      b.cv.style.cssText = `left:${-px * k}px;top:${-py * k}px;width:${(i.w + px + r) * k}px;height:${(i.h + py + d) * k}px`;
    }
  }
  /** Room around an item that its drawing may use: left, top, right, bottom. */
  private pad(i: LayoutItem): [number, number, number, number] { return i.type === 'map' || i.type === 'section' ? [COORD_LEFT + 2, i.type === 'map' ? 1 : 6, 3, COORD_BELOW] : [1, 1, i.type === 'scale' ? 8 : 1, i.type === 'text' ? Math.max(2, textHeight(this.page!, i) - i.h + 1) : 1]; }

  private later(ms = 30) { clearTimeout(this.redrawAt); this.redrawAt = window.setTimeout(() => { cancelAnimationFrame(this.due); this.due = requestAnimationFrame(() => this.paint()); }, ms); }

  private paint() {
    const l = this.page;
    if (!l) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    for (const i of l.items) {
      const b = this.boxes.get(i.id);
      if (!b) continue;
      const [px, py, r, d] = this.pad(i), w = i.w + px + r, q = i.h + py + d, k = Math.min(this.k * dpr, Math.sqrt(12e6 / Math.max(1, w * q)));
      const cw = Math.max(1, Math.round(w * k)), ch = Math.max(1, Math.round(q * k));
      if (b.cv.width !== cw || b.cv.height !== ch) { b.cv.width = cw; b.cv.height = ch; }
      const c = b.cv.getContext('2d')!;
      c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, cw, ch);
      c.translate(px * k, py * k);
      try { drawItem(c, l, i, k, () => this.later()); } catch (err) { console.error(err); }
    }
  }

  private marks() {
    for (const [id, b] of this.boxes) {
      const on = this.sel.has(id), one = on && this.sel.size === 1 && this.inside !== id;
      b.el.classList.toggle('sel', on); b.el.classList.toggle('inside', this.inside === id);
      b.el.querySelectorAll('.lay-h').forEach((x) => x.remove());
      const slim = b.el.offsetHeight < 40, thin = b.el.offsetWidth < 40; // no side handles where they would cover the item
      b.el.classList.toggle('small', slim || thin);
      if (one) b.el.append(...SIDES.filter((s) => !(slim && (s === 'e' || s === 'w')) && !(thin && (s === 'n' || s === 's'))).map((s) => h('i', { class: `lay-h ${s}`, 'data-side': s })));
    }
    const m = this.insideMap();
    this.stage.classList.toggle('in-map', !!m);
    this.stage.querySelector('.map-banner')?.remove();
    const say = m ? `Drag to move the ground inside this ${m.type}, scroll to change its scale.` : this.placing ? `Click where the ${NAMES[this.placing.type].toLowerCase()} should go, or drag a box for its size.` : '';
    if (say) this.stage.append(h('div', { class: 'map-banner' }, say, h('button', { class: 'btn small', onclick: () => { if (this.placing) this.setPlacing(null); else { this.inside = null; this.marks(); this.renderSide(); } } }, m ? 'Done' : 'Cancel')));
  }

  // ---------- Mouse ----------
  private dragging = false;
  private down(e: PointerEvent) {
    if (e.button !== 0 || !this.page || e.metaKey || e.ctrlKey) return;
    if ((e.target as HTMLElement).closest('.map-banner')) return;
    const t = e.target as HTMLElement, id = t.closest<HTMLElement>('.lay-item')?.dataset.id ?? null, side = t.dataset.side as (typeof SIDES)[number] | undefined;
    if (this.placing) {
      const s = this.stage.getBoundingClientRect(), mm = (x: number, y: number): [number, number] => [(x - s.left - this.ox) / this.k, (y - s.top - this.oy) / this.k];
      const a = mm(e.clientX, e.clientY), box = h('div', { class: 'pick-box' });
      let z = a;
      document.body.append(box);
      this.drag(e, (_a, _b, tx, ty) => {
        const x = e.clientX + tx, y = e.clientY + ty;
        z = mm(x, y);
        box.style.cssText = `left:${Math.min(x, e.clientX)}px;top:${Math.min(y, e.clientY)}px;width:${Math.abs(tx)}px;height:${Math.abs(ty)}px`;
      }, false, () => { box.remove(); if (this.placing) this.put(a[0], a[1], z[0], z[1]); });
      return;
    }
    if (this.inside) {
      const m = this.insideMap();
      if (id === this.inside && m) { this.drag(e, (dx, dy) => this.panInside(m, dx, dy), true); return; }
      this.inside = null; this.marks();
    }
    if (!id) { if (!e.shiftKey && this.sel.size) this.select([]); return; }
    if (e.shiftKey && !side) { const s = new Set(this.sel); if (s.has(id)) s.delete(id); else s.add(id); this.select([...s]); return; }
    if (!this.sel.has(id)) this.select([id]);
    this.dragging = true;
    const moving = this.items.filter((i) => this.sel.has(i.id)), from = moving.map((i) => ({ x: i.x, y: i.y, w: i.w, h: i.h }));
    let kept = false;
    this.drag(e, (_a, _b, tx, ty) => {
      if (!kept) { this.keep('drag'); this.lastNote = ''; kept = true; }
      const dx = tx / this.k, dy = ty / this.k;
      if (side) this.resize(moving[0], from[0], side, dx, dy, e.shiftKey || moving[0].type === 'picture');
      else this.shift(moving, from, dx, dy);
      this.place();
      if (side) this.later(0);
      this.syncSide();
    }, false, () => { this.dragging = false; this.guides.replaceChildren(); if (kept) { state.touch(); this.later(0); this.renderSide(); } });
  }

  private drag(e: PointerEvent, fn: (dx: number, dy: number, tx: number, ty: number) => void, live: boolean, end: () => void = () => {}) {
    const x0 = e.clientX, y0 = e.clientY;
    let x = x0, y = y0, on = live;
    const mv = (q: PointerEvent) => { if (!on && Math.hypot(q.clientX - x0, q.clientY - y0) < 3) return; on = true; fn(q.clientX - x, q.clientY - y, q.clientX - x0, q.clientY - y0); x = q.clientX; y = q.clientY; };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); end(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
  }

  /** Lines other things can snap to: page edges, margins, middle, and every other item. */
  private snapLines(skip: Set<string>): { x: number[]; y: number[] } {
    const [W, H] = paperOf(this.page!), x = [0, 10, W / 2, W - 10, W], y = [0, 10, H / 2, H - 10, H];
    for (const i of this.items) if (!skip.has(i.id)) { x.push(i.x, i.x + i.w / 2, i.x + i.w); y.push(i.y, i.y + i.h / 2, i.y + i.h); }
    return { x, y };
  }
  private near(v: number[], lines: number[]): { by: number; at: number } | null {
    let best: { by: number; at: number } | null = null;
    for (const a of v) for (const q of lines) { const by = q - a; if (Math.abs(by) < 5 / this.k && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, at: q }; }
    return best;
  }
  private guide(x: number | null, y: number | null) {
    this.guides.replaceChildren(...(x !== null ? [h('i', { class: 'gx', style: `left:${x * this.k}px` })] : []), ...(y !== null ? [h('i', { class: 'gy', style: `top:${y * this.k}px` })] : []));
  }

  private shift(list: LayoutItem[], from: { x: number; y: number; w: number; h: number }[], dx: number, dy: number) {
    const L = this.snapLines(this.sel), x0 = Math.min(...from.map((f) => f.x)) + dx, x1 = Math.max(...from.map((f) => f.x + f.w)) + dx, y0 = Math.min(...from.map((f) => f.y)) + dy, y1 = Math.max(...from.map((f) => f.y + f.h)) + dy;
    const sx = this.near([x0, (x0 + x1) / 2, x1], L.x), sy = this.near([y0, (y0 + y1) / 2, y1], L.y);
    list.forEach((i, n) => { i.x = r1(from[n].x + dx + (sx?.by ?? 0)); i.y = r1(from[n].y + dy + (sy?.by ?? 0)); });
    this.guide(sx?.at ?? null, sy?.at ?? null);
  }

  private resize(i: LayoutItem, f: { x: number; y: number; w: number; h: number }, side: (typeof SIDES)[number], dx: number, dy: number, ratio: boolean) {
    const L = this.snapLines(new Set([i.id])), min = 4;
    let x0 = f.x, y0 = f.y, x1 = f.x + f.w, y1 = f.y + f.h, gx: number | null = null, gy: number | null = null;
    const snap = (v: number, lines: number[], set: (at: number) => void) => { const q = this.near([v], lines); if (q) { set(q.at); return q.at; } return v; };
    if (side.includes('w')) x0 = Math.min(snap(x0 + dx, L.x, (a) => { gx = a; }), x1 - min);
    if (side.includes('e')) x1 = Math.max(snap(x1 + dx, L.x, (a) => { gx = a; }), x0 + min);
    if (side.includes('n')) y0 = Math.min(snap(y0 + dy, L.y, (a) => { gy = a; }), y1 - min);
    if (side.includes('s')) y1 = Math.max(snap(y1 + dy, L.y, (a) => { gy = a; }), y0 + min);
    if (ratio && side.length === 2) { const s = Math.max((x1 - x0) / f.w, (y1 - y0) / f.h); if (side.includes('w')) x0 = x1 - f.w * s; else x1 = x0 + f.w * s; if (side.includes('n')) y0 = y1 - f.h * s; else y1 = y0 + f.h * s; gx = gy = null; }
    i.x = r1(x0); i.y = r1(y0); i.w = r1(x1 - x0); i.h = r1(y1 - y0);
    this.guide(gx, gy);
  }

  private dbl(e: MouseEvent) {
    const id = (e.target as HTMLElement).closest<HTMLElement>('.lay-item')?.dataset.id, it = this.items.find((i) => i.id === id);
    if (!it) return;
    if (it.type === 'map' || it.type === 'section') { this.sel = new Set([it.id]); this.inside = it.id; this.marks(); this.renderSide(); } else this.side.querySelector<HTMLElement>('[data-main]')?.focus();
  }

  // ---------- Panel on the right ----------
  /** Refresh numbers while dragging, without rebuilding the inputs. */
  private syncSide() {
    const one = this.sel.size === 1 ? this.items.find((i) => this.sel.has(i.id)) : null;
    if (!one) return;
    for (const k of ['x', 'y', 'w', 'h'] as const) { const q = this.side.querySelector<HTMLInputElement>(`[data-k="${k}"]`); if (q && document.activeElement !== q) q.value = String(r1(one[k])); }
    if (one.type === 'map' || one.type === 'section') { const q = this.side.querySelector<HTMLInputElement>('[data-k="scale"]'); if (q && document.activeElement !== q) q.value = String(viewOf(this.page!, one).scale); }
  }

  private renderSide() {
    const l = this.page;
    if (!l) { this.side.replaceChildren(); return; }
    const picked = this.items.filter((i) => this.sel.has(i.id)), one = picked.length === 1 ? picked[0] : null;
    const body = h('div', { class: 'tool-body' }), head = h('b', null, one ? NAMES[one.type] : picked.length ? `${picked.length} items` : 'Page');
    if (one) body.append(...this.itemProps(l, one));
    else if (picked.length) body.append(...this.manyProps(picked));
    else body.append(...this.pageProps(l));
    const top = this.side.querySelector('.tool-scroll')?.scrollTop ?? 0;
    this.side.replaceChildren(h('div', { class: 'tool-bar' }, head, picked.length ? h('button', { class: 'btn link', onclick: () => this.select([]) }, 'Page settings') : null), h('div', { class: 'tool-scroll' }, body));
    this.side.querySelector('.tool-scroll')!.scrollTop = top;
  }

  private check(label: string, on: boolean, fn: (v: boolean) => void) { const c = h('input', { type: 'checkbox', checked: on }); c.addEventListener('change', () => fn(c.checked)); return h('label', { class: 'inline' }, c, label); }
  private text(v: string, fn: (v: string) => void, ph = '') { const i = h('input', { type: 'text', value: v, placeholder: ph }); i.addEventListener('input', () => fn(i.value)); return i; }
  private card(title: string, ...kids: (Node | null)[]) { return h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, title), ...kids); }

  private pageProps(l: Layout): Node[] {
    const change = () => { state.touch(); this.rebuild(); this.fit(); }, lv = levelOf(l);
    const list = h('div', { class: 'lay-list' }, ...[...l.items].reverse().map((i) => h('button', { class: 'menu-item', onclick: () => this.select([i.id]) }, icon(ICONS[i.type], 20), h('span', null, i.type === 'text' ? fillFields(l, i.text).split('\n')[0] || 'Text' : i.type === 'map' ? `Map, ${((m) => (m ? `${m.name}, ${m.meta!.label}` : 'no blocks'))(modelOf(i.model, i.attr))}` : i.type === 'section' ? frameName(i) : NAMES[i.type]))));
    return [
      h('div', { class: 'row2' },
        field('Paper', select((['A4', 'A3', 'A2', 'A1'] as PaperSize[]).map((v) => ({ value: v, label: v })), l.paper, (v) => { l.paper = v as PaperSize; change(); })),
        field('Turned', select([{ value: 'l', label: 'Landscape' }, { value: 'p', label: 'Portrait' }], l.portrait ? 'p' : 'l', (v) => { l.portrait = v === 'p'; change(); }))),
      state.areas.length ? field('Area shown', select([{ value: '*', label: 'Default, the model window' }, ...(state.areas.length > 1 ? [{ value: 'all', label: `All ${state.areas.length} areas` }] : []), ...state.areas.map((a) => ({ value: a.id, label: a.name }))], state.areas.some((a) => a.id === l.area) || l.area === 'all' ? l.area : '*', (v) => { l.area = v; change(); }), 'Maps and tables on this page follow it.') : h('span', { class: 'hidden' }),
      l.area === '*' || !state.areas.length ? h('div', null, h('button', { class: 'btn small', onclick: () => { const v = this.modelWindow(); if (!v) { toast('Open the map in Model first', 'info'); return; } l.view = v; for (const i of l.items) if (i.type === 'map') i.fit = true; change(); } }, 'Take the model window as it is now')) : h('span', { class: 'hidden' }),
      h('div', null, this.check(`Keep this page at ${lv ? levelText(lv.lo, lv.hi, true) : 'all levels'}`, !!l.level, (v) => { if (v && !state.picked) toast('Pick a bench or flitch in the bar below first', 'info'); l.level = v ? state.picked : null; change(); }), h('div', { class: 'hint' }, l.level ? 'It no longer follows the level bar.' : 'Now it follows the bench and flitch in the bar below.')),
      this.card('On this page', l.items.length ? list : h('div', { class: 'hint' }, 'Nothing yet. Add a map, text or scale from the tools above.')),
      h('div', { class: 'hint' }, 'Click an item to change it, drag it to move it, drag its corners to resize it. Double-click a map to move the ground inside it.'),
    ];
  }

  private manyProps(list: LayoutItem[]): Node[] {
    const x0 = Math.min(...list.map((i) => i.x)), x1 = Math.max(...list.map((i) => i.x + i.w)), y0 = Math.min(...list.map((i) => i.y)), y1 = Math.max(...list.map((i) => i.y + i.h));
    const go = (label: string, f: (i: LayoutItem) => void) => h('button', { class: 'btn', onclick: () => { this.keep('align'); this.lastNote = ''; list.forEach(f); list.forEach((i) => { i.x = r1(i.x); i.y = r1(i.y); }); state.touch(); this.rebuild(); } }, label);
    const maps = list.filter((i): i is LayoutMap => i.type === 'map');
    return [
      this.card('Line up', h('div', { class: 'row3' }, go('Left', (i) => { i.x = x0; }), go('Centre', (i) => { i.x = (x0 + x1 - i.w) / 2; }), go('Right', (i) => { i.x = x1 - i.w; })), h('div', { class: 'row3' }, go('Top', (i) => { i.y = y0; }), go('Middle', (i) => { i.y = (y0 + y1 - i.h) / 2; }), go('Bottom', (i) => { i.y = y1 - i.h; }))),
      this.card('Same size', h('div', { class: 'row2' }, go('Same width', (i) => { i.w = list[0].w; }), go('Same height', (i) => { i.h = list[0].h; }))),
      ...(maps.length > 1 ? [h('button', { class: 'btn', onclick: () => { this.keep('same'); const v = viewOf(this.page!, maps[0]); maps.forEach((m) => Object.assign(m, { ...v, fit: false })); state.touch(); this.rebuild(); } }, 'Same ground and scale on these maps')] : []),
      h('button', { class: 'btn danger', onclick: () => this.remove() }, `Delete ${list.length} items`),
    ];
  }

  private itemProps(l: Layout, i: LayoutItem): Node[] {
    const out: Node[] = [];
    const mapPick = (cur: string, fn: (v: string) => void) => { const ms = frames(l); return ms.length > 1 ? [field(ms.some((q) => q.type === 'section') ? 'For the map or section' : 'For the map', select(ms.map((m, n) => ({ value: m.id, label: `${n + 1}. ${frameName(m)}` })), frameFor(l, cur)?.id ?? '', fn))] : []; };
    if (i.type === 'map' || i.type === 'section') {
      const v = viewOf(l, i), scale = numInput(v.scale, (s) => { if (s > 0) { this.set(i, { fit: false, cx: v.cx, cy: v.cy, scale: s }, 'scale'); this.renderSide(); } }, { 'data-k': 'scale', 'data-main': '', list: 'lay-scales', min: '1' });
      const all = state.project?.sections ?? [], ways: [string, string][] = i.type === 'map' ? PARTS.filter(([k]) => state.areas.length || (k !== 'areas' && k !== 'labels')) : CUTS;
      if (i.type === 'section') out.push(field('Section', select([...(all.some((q) => q.id === i.section) ? [] : [{ value: i.section, label: 'Deleted section' }]), ...all.map((q) => ({ value: q.id, label: q.name }))], i.section, (v) => { this.set(i, { section: v, ...(i.fit ? {} : { fit: true }) }, 'section'); this.renderSide(); })));
      out.push(
        field('Blocks from', select([{ value: '', label: 'No blocks' }, ...state.models.filter((m) => m.result && m.meta).map((m) => ({ value: m.id, label: m.name }))], modelOf(i.model) ? i.model : '', (m) => { const q = modelOf(m, i.attr); this.set(i, { model: m, attr: q?.meta?.field }, 'model'); this.renderSide(); })),
        ...((m) => (m && m.attrs.length > 1 ? [field('Data shown', select(m.attrs.map((a) => ({ value: a.meta.field, label: a.meta.label })), m.meta!.field, (v) => { this.set(i, { attr: v }, 'attr'); this.renderSide(); }))] : []))(modelOf(i.model, i.attr)),
        field('Scale, 1 :', scale), h('datalist', { id: 'lay-scales' }, ...SCALES.map((s) => h('option', { value: String(s) }))),
        h('div', { class: 'row2' },
          h('button', { class: `btn ${this.inside === i.id ? 'active' : ''}`, onclick: () => { this.inside = this.inside ? null : i.id; this.marks(); this.renderSide(); } }, this.inside === i.id ? 'Done moving' : 'Move the ground'),
          h('button', { class: 'btn', disabled: i.fit, onclick: () => { this.set(i, { fit: true }, 'fit'); this.renderSide(); } }, i.type === 'map' ? 'Fit the area' : 'Fit the section')),
        this.card('Show', h('div', { class: 'checks' }, ...ways.map(([k, label]) => this.check(label, !!(i.show as Record<string, boolean>)[k], (on) => this.set(i, { show: { ...i.show, [k]: on } } as Partial<Frame>, `show-${k}`))))),
        ...(i.type === 'section' ? [h('div', { class: 'hint' }, 'Lengths and heights have the same scale. Drill holes have the colours they have on screen.')] : []),
      );
    } else if (i.type === 'text') {
      const t = h('textarea', { rows: 5, 'data-main': '' });
      t.value = i.text;
      t.addEventListener('input', () => this.set(i, { text: t.value }, 'text'));
      const put = h('button', { class: 'btn small', onclick: () => menu(put, FIELDS.filter((f) => f.key !== 'area' || state.areas.length).map((f) => ({ label: f.label, hint: f.get(l) || 'empty for now, see Settings', run: () => { const a = t.selectionStart; t.value = `${t.value.slice(0, a)}{${f.key}}${t.value.slice(t.selectionEnd)}`; this.set(i, { text: t.value }, 'text'); } }))) }, 'Insert a value ▾');
      out.push(h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Words'), t), h('div', null, put, h('div', { class: 'hint', style: 'margin-top:6px' }, 'Values in { } fill in and update by themselves.')),
        h('div', { class: 'row2' }, field('Letter height, mm', numInput(i.size, (v) => { if (v > 0.5) this.set(i, { size: v }, 'size'); }, { step: '0.5' })), field('Placed', select([{ value: 'left', label: 'Left' }, { value: 'center', label: 'Centre' }, { value: 'right', label: 'Right' }], i.align, (v) => this.set(i, { align: v as 'left' }, 'align')))),
        h('div', { class: 'checks' }, this.check('Bold', i.bold, (v) => this.set(i, { bold: v }, 'bold')), this.check('Frame around it', i.frame, (v) => this.set(i, { frame: v }, 'frame'))));
    } else if (i.type === 'legend') {
      const t = this.text(i.title, (v) => this.set(i, { title: v }, 'title'), 'No heading'); t.dataset.main = '';
      out.push(field('Heading', t), ...mapPick(i.map, (v) => { this.set(i, { map: v }, 'map'); this.renderSide(); }),
        this.card('Names on this legend', ...legendRows(l, i).map((r) => h('div', { class: 'lay-name' }, h('span', { class: 'swatch', style: `background:${r.color}` }), this.text(r.name, (v) => { const names = { ...i.names }; if (v.trim()) names[r.key] = v; else delete names[r.key]; this.set(i, { names }, `name-${r.key}`); }))),
          Object.keys(i.names).length ? h('button', { class: 'btn link', onclick: () => { this.set(i, { names: {} }, 'names'); this.renderSide(); } }, 'Use the model names again') : null),
        h('div', { class: 'checks' }, this.check('Show cut-offs', i.ranges, (v) => this.set(i, { ranges: v }, 'ranges')), this.check('Frame around it', i.frame, (v) => this.set(i, { frame: v }, 'frame'))));
    } else if (i.type === 'scale') {
      out.push(field('Style', select([{ value: 'both', label: 'Bar and numbers' }, { value: 'bar', label: 'Bar only' }, { value: 'text', label: 'Numbers only (1:1,000)' }], i.style, (v) => this.set(i, { style: v as 'bar' }, 'style'))), ...mapPick(i.map, (v) => this.set(i, { map: v }, 'map')),
        field('Bar length, m', numInput(i.length, (v) => this.set(i, { length: Math.max(0, v) }, 'length'), { min: '0' }), '0 chooses a round length that fits the box.'));
    } else if (i.type === 'north') {
      out.push(field('Style', select([{ value: 'arrow', label: 'Arrow' }, { value: 'compass', label: 'Compass' }, { value: 'simple', label: 'Simple line' }], i.style, (v) => this.set(i, { style: v as 'arrow' }, 'style'))), h('div', { class: 'hint' }, 'Grid north. Maps on the page always have north at the top.'));
    } else if (i.type === 'table') {
      const models = state.builtModels(), own = i.model ? state.models.find((m) => m.id === i.model) : models[0], gone = i.model && !own ? [{ value: i.model, label: 'Removed model' }] : [];
      const data = [...new Map((own?.attrs ?? []).map((q) => [q.meta.field, q.meta.label] as const))];
      out.push(field('Numbers from', select([...models.map((m) => ({ value: m.id, label: m.name })), ...gone], own?.id ?? i.model ?? '', (v) => { this.set(i, { model: v }, 'models'); this.renderSide(); })),
        field('Data', select([{ value: '', label: 'Same as the first map' }, ...data.map(([value, label]) => ({ value, label }))], i.attr ?? '', (v) => this.set(i, { attr: v || undefined }, 'attr'))),
        h('div', { class: 'checks' }, this.check('Show tonnes, if the model has density', i.tonnes, (v) => this.set(i, { tonnes: v }, 'tonnes')), this.check('Frame around it', i.frame, (v) => this.set(i, { frame: v }, 'frame'))));
    } else if (i.type === 'picture') out.push(this.check('Frame around it', i.frame, (v) => this.set(i, { frame: v }, 'frame')), h('div', { class: 'hint' }, 'A 3D or section picture stays as it was when you added it, and has no scale. For a section at a true scale, use Section in the Layout tab.'));
    else out.push(field('Line thickness, mm', numInput(i.line, (v) => this.set(i, { line: Math.max(0.05, v) }, 'line'), { step: '0.1' })));
    const num = (k: 'x' | 'y' | 'w' | 'h', label: string) => field(label, numInput(r1(i[k]), (v) => this.set(i, { [k]: k === 'w' || k === 'h' ? Math.max(4, v) : v } as Partial<LayoutItem>, k), { 'data-k': k, step: '1' }));
    const order = (front: boolean) => () => { this.keep('order'); this.lastNote = ''; const rest = l.items.filter((q) => q !== i); l.items = front ? [...rest, i] : [i, ...rest]; state.touch(); this.rebuild(); };
    out.push(this.card('Place on the page, mm', h('div', { class: 'row2' }, num('x', 'From left'), num('y', 'From top')), h('div', { class: 'row2' }, num('w', 'Width'), num('h', 'Height')), h('div', { class: 'row2' }, h('button', { class: 'btn', onclick: order(true) }, 'To front'), h('button', { class: 'btn', onclick: order(false) }, 'To back'))),
      h('div', { class: 'row2' }, h('button', { class: 'btn', onclick: () => this.paste([i]) }, 'Copy'), h('button', { class: 'btn danger', onclick: () => this.remove() }, 'Delete')));
    return out;
  }

  // ---------- Saving ----------
  private fileName(l: Layout) { const t = l.items.find((i) => i.type === 'text' && i.bold && i.size >= 5 && /title|comparison|plan/i.test(i.text)); return ((t?.type === 'text' ? fillFields(l, t.text) : '') || l.name).split('\n')[0].replace(/[^\w.\- ]+/g, '').trim() || 'layout'; }
  async save(kind: 'png' | 'pdf') {
    const l = this.page;
    if (!l) return;
    if (!l.items.length) { toast('This page is empty', 'info'); return; }
    toast(kind === 'pdf' ? 'Making the PDF…' : 'Making the picture…', 'info', 1500);
    const cv = await pageCanvas(l, 250), [W, H] = paperOf(l), blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, kind === 'pdf' ? 'image/jpeg' : 'image/png', 0.93));
    if (!blob) { toast('The page could not be saved', 'error'); return; }
    download(`${this.fileName(l)}.${kind}`, kind === 'pdf' ? jpegPdf(new Uint8Array(await blob.arrayBuffer()), cv.width, cv.height, W, H) : blob);
  }
}
