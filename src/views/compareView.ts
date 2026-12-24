// Compare screen: the two models side by side at one level, and the volumes underneath.
import type { Pt } from '../core/mine';
import { change, compareNow, int, nameOf, shortName, sideNames, signed, windowOf, type Comparison, type Problem, type Row } from '../compare';
import { state, type ModelEntry } from '../state';
import { download, fmt, h } from '../ui/dom';
import { cssVar, onThemeChange } from '../ui/theme';
import { toCsv } from '../io/parse';
import { drawBlocks, gradeAt } from './blockDraw';
import { Compare3D } from './compare3d';
import { renderLegend } from '../ui/legend';

export class CompareView {
  readonly el = h('div', { class: 'view compare-view' });
  private maps: { cv: HTMLCanvasElement; read: HTMLElement; m: ModelEntry }[] = [];
  private now: Comparison | null = null;
  readonly solid = new Compare3D();
  private tf = { s: 1, x0: 0, y1: 0 };
  /** Buttons in the empty state. */
  actions = { importModel: () => {}, buildModel: () => {} };

  constructor() {
    for (const e of ['project', 'model', 'level', 'mine', 'style'] as const) state.on(e, () => { if (this.el.classList.contains('active')) this.render(); });
    onThemeChange(() => this.paint());
    new ResizeObserver(() => this.paint()).observe(this.el);
  }

  activate() { this.render(); }

  render() {
    if (!state.project) return;
    const c = compareNow();
    if (typeof c === 'string') { this.now = null; this.maps = []; this.el.replaceChildren(this.empty(c)); return; }
    this.now = c;
    const set = state.compare, three = set.view === '3d', show = set.show ?? 'both', shown = show === 'a' ? [c.a] : show === 'b' ? [c.b] : [c.a, c.b];
    const pick = <T extends string>(label: string, now: T, list: [T, string][], put: (v: T) => void) => h('div', { class: 'seg', role: 'group', 'aria-label': label }, ...list.map(([v, t]) => h('button', { class: v === now ? 'active' : '', 'aria-pressed': String(v === now), onclick: () => { put(v); state.touch(); this.render(); } }, t)));
    const holes = h('input', { type: 'checkbox', checked: this.solid.holes });
    holes.addEventListener('change', () => { this.solid.holes = holes.checked; this.solid.show(c); });
    const bar = h('div', { class: 'compare-bar' },
      pick('View', three ? '3d' : 'map', [['map', 'Map'], ['3d', '3D']], (v) => { set.view = v; }),
      pick('Models shown', show, [['both', 'Side by side'], ['a', shortName(c.a.name, 24)], ['b', shortName(c.b.name, 24)]], (v) => { set.show = v; }),
      three ? h('label', { class: 'inline' }, holes, 'Drill holes') : null);
    this.maps = three ? [] : shown.map((m) => {
      const cv = h('canvas', { role: 'img', 'aria-label': `${m.name}, ${c.field}, ${c.span}` }), read = h('span', { class: 'coords' });
      cv.addEventListener('pointermove', (e) => this.hover(e, cv));
      cv.addEventListener('pointerleave', () => { this.maps.forEach((q) => { q.read.textContent = ''; }); this.paint(); });
      return { cv, read, m };
    });
    const keys = [c.a, c.b].slice(0, c.a.meta!.field === c.b.meta!.field ? 1 : 2).map((m) => { const el = h('div', { class: 'map-legend' }); renderLegend(el, m.meta!.field, m.meta!.label); return el; });
    const side = (m: ModelEntry) => `${sideNames()[m === c.a ? 0 : 1]}, ${m.meta!.label}`;
    const pics = three
      ? h('div', { class: 'compare-solid' }, h('div', { class: `compare-heads n${shown.length}` }, ...shown.map((m) => h('div', null, h('b', null, m.name), h('span', { class: 'hint' }, side(m))))), h('div', { class: 'c3-wrap' }, this.solid.el, ...(show === 'b' ? keys.slice(-1) : keys)))
      : h('div', { class: `compare-maps n${shown.length}` }, ...this.maps.map((q) => h('figure', null, h('figcaption', null, h('b', null, q.m.name), h('span', { class: 'hint' }, side(q.m)), q.read), q.cv)));
    this.el.replaceChildren(bar, h('div', { class: 'compare-body' }, c.note ? h('div', { class: 'compare-note', role: 'note' }, c.note) : null, pics, this.table(c)));
    if (three) { this.solid.side = show; this.solid.show(c); }
    this.paint();
  }

  private empty(p: Problem): HTMLElement {
    const box = (title: string, text: string, ...btn: Node[]) => h('div', { class: 'empty-state' }, h('div', { class: 'box' }, h('h3', null, title), h('div', null, text), h('div', { class: 'btn-row' }, ...btn)));
    const imp = h('button', { class: 'btn', onclick: () => this.actions.importModel() }, 'Import a block model'), build = h('button', { class: 'btn primary', onclick: () => this.actions.buildModel() }, 'Build a model');
    if (p === 'no-model') return box('No block models yet', 'Bring in any two models, or build them from holes, whenever you want to compare. Nothing here is needed for the rest of the software.', imp, build);
    if (p === 'not-chosen') return box('Choose two models', 'Use the panel on the right to say which model goes on each side, and which data to look at. Any model can be compared with any other.');
    if (p === 'off-level') return box('No ground at this level', 'The chosen area is above or below the level in the bar below. Pick another level, or show all levels.', h('button', { class: 'btn primary', onclick: () => state.clearSlice() }, 'Show all levels'));
    return box('The models do not overlap', 'They cover different places. Check that both use the same coordinates, or choose another model on the right.');
  }

  private table(c: Comparison): HTMLElement {
    const t = c.byTonnes, unit = t ? 't' : 'm³', graded = c.kind === 'grade';
    const val = (r: Row, k: 0 | 1) => (t ? r.tonnes[k] ?? 0 : r.volume[k]);
    const num = (s: string, cls = '') => h('td', { class: `num ${cls}` }, s);
    const row = (r: Row, foot = false) => h('tr', { class: foot ? 'total' : '' },
      h('th', { scope: 'row' }, r.color ? h('span', { class: 'swatch', style: `background:${r.color}` }) : null, r.name),
      ...(r.only !== undefined ? [num(r.only === 0 ? int(val(r, 0)) : '–'), num(r.only === 1 ? int(val(r, 1)) : '–'), num('–'), num('–')] : [
      num(int(val(r, 0))), graded && num(fmt(r.grade[0])), num(int(val(r, 1))), graded && num(fmt(r.grade[1])), num(signed(Math.round(val(r, 1)) - Math.round(val(r, 0)))), num(change(val(r, 0), val(r, 1)))]));
    const [ma, mb] = c.reports.map((r) => r.missing);
    const g = c.unit || 'grade';
    return h('div', { class: 'compare-table' },
      h('table', { class: 'grid' },
        h('thead', null, h('tr', null, h('th', { scope: 'col' }, h('div', null, c.label), h('div', { class: 'hint' }, `${c.field}, ${c.span}`)), ...[`${shortName(c.a.name, 26)}, ${unit}`, ...(graded ? [g] : []), `${shortName(c.b.name, 26)}, ${unit}`, ...(graded ? [g] : []), `Difference, ${unit}`, 'Change'].map((x) => h('th', { class: 'num', scope: 'col' }, x)))),
        h('tbody', null, ...c.rows.map((r) => row(r)), row(c.ore, true),
          Math.round(ma) || Math.round(mb) ? h('tr', { class: 'missing' }, h('th', { scope: 'row' }, c.fair ? 'Left out: air, or not in both models, m³' : 'No blocks (air or not estimated), m³'), num(int(ma)), graded && num(''), num(int(mb)), graded && num(''), num(''), num('')) : null)),
      h('div', { class: 'table-foot' },
        h('span', { class: 'hint' }, `${state.picked ? '' : `Maps are seen from above; numbers cover ${c.span}. `}${!graded ? 'Volumes in place.' : t ? 'Grades are weighted by tonnes.' : 'Volumes in place. Grades are weighted by volume.'}`),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: () => this.csv(c) }, 'Save table as CSV')),
    );
  }

  /** The 3D comparison as a picture for a layout, or null when it is not open. */
  picture(): HTMLCanvasElement | null { return this.now && state.compare.view === '3d' ? this.solid.picture([this.now.a, this.now.b].map((m) => `${m.name}, ${m.meta!.label}`)) : null; }

  private csv(c: Comparison) {
    const graded = c.kind === 'grade';
    const head = [graded ? 'Material' : c.field, `${c.a.name} m3`, ...(graded ? [`${c.a.name} ${c.field}`] : []), `${c.b.name} m3`, ...(graded ? [`${c.b.name} ${c.field}`] : []), 'Difference m3', ...(c.byTonnes ? [`${c.a.name} t`, `${c.b.name} t`] : [])];
    const n = (v: number | null, d = 0) => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);
    const rows = [...c.rows, c.ore].map((r) => [r.name, r.only === 1 ? null : n(r.volume[0]), ...(graded ? [n(r.grade[0], 4)] : []), r.only === 0 ? null : n(r.volume[1]), ...(graded ? [n(r.grade[1], 4)] : []), r.only !== undefined ? null : n(r.volume[1] - r.volume[0]), ...(c.byTonnes ? [n(r.tonnes[0]), n(r.tonnes[1])] : [])]);
    rows.push([c.fair ? 'Left out: air, or not in both models' : 'No blocks (air or not estimated)', n(c.reports[0].missing), ...(graded ? [null] : []), n(c.reports[1].missing), ...(graded ? [null] : []), null, ...(c.byTonnes ? [null, null] : [])]);
    download(`comparison ${c.field} ${c.label} ${c.span}.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(head, rows));
  }

  private paint(cross?: [number, number]) {
    const c = this.now;
    if (!c || !this.maps.length) return;
    const W = this.maps[0].cv.parentElement!.clientWidth, H = Math.max(220, Math.min(W * 0.85, this.el.clientHeight - 370));
    if (!W) return;
    const win = windowOf(c.areas), s = Math.min(W / (win[2] - win[0]), H / (win[3] - win[1]));
    const x0 = (win[0] + win[2]) / 2 - W / 2 / s, y1 = (win[1] + win[3]) / 2 + H / 2 / s;
    this.tf = { s, x0, y1 };
    const dpr = Math.min(2, devicePixelRatio || 1);
    for (const { cv, m } of this.maps) {
      cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`;
      const ctx = cv.getContext('2d')!;
      ctx.fillStyle = cssVar('--bg-3d'); ctx.fillRect(0, 0, cv.width, cv.height);
      const sx = (x: number) => (x - x0) * s * dpr, sy = (y: number) => (y1 - y) * s * dpr;
      drawBlocks(ctx, m, state.mapRl, sx, sy, [x0, y1 - H / s, x0 + W / s, y1], true, true);
      if (!c.whole) for (const a of c.areas) {
        const path = () => { ctx.beginPath(); (a.outline as Pt[]).forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y)))); ctx.closePath(); };
        ctx.lineJoin = 'round';
        path(); ctx.strokeStyle = cssVar('--bg-3d'); ctx.lineWidth = 6 * dpr; ctx.stroke();
        path(); ctx.strokeStyle = cssVar('--c-area'); ctx.lineWidth = 2.5 * dpr; ctx.stroke();
      }
      if (cross) {
        ctx.strokeStyle = cssVar('--text'); ctx.lineWidth = dpr;
        const X = sx(cross[0]), Y = sy(cross[1]), r = 9 * dpr;
        ctx.beginPath(); ctx.moveTo(X - r, Y); ctx.lineTo(X + r, Y); ctx.moveTo(X, Y - r); ctx.lineTo(X, Y + r); ctx.stroke();
      }
    }
  }

  private hover(e: PointerEvent, cv: HTMLCanvasElement) {
    const b = cv.getBoundingClientRect(), { s, x0, y1 } = this.tf;
    const x = x0 + (e.clientX - b.left) / s, y = y1 - (e.clientY - b.top) / s;
    for (const q of this.maps) { const g = gradeAt(q.m, x, y, state.mapRl); q.read.textContent = `E ${x.toFixed(0)}  N ${y.toFixed(0)}  ${g === null ? 'no block' : q.m.kind === 'geology' ? nameOf(q.m, g) : `${fmt(g)} ${q.m.meta!.unit}`}`; }
    this.paint([x, y]);
  }
}
