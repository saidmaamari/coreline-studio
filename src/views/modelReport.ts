// Data > Block model: what one model holds at the level in the bar below. No second model is needed.
import { classesOf, int, meanGrade, r2, type Classes } from '../compare';
import { tallyInside, tallyLevels, type Counted } from '../core/blockReport';
import { areaRange, benchesFor, mergeTotals, type ClassTotal, type Pt, type Range } from '../core/mine';
import type { CellValue } from '../core/types';
import { toCsv } from '../io/parse';
import { columnOf, through } from '../models';
import { state, type ModelEntry } from '../state';
import { download, fmt, h, select } from '../ui/dom';
import { icon } from '../ui/icons';

/** What the user chose on this page. Anything not chosen, or no longer there, falls back to what is on screen. */
const chosen = { model: '', rock: '', grade: '', bench: '' };
export interface ReportHost { redraw(): void; importModel(): void; buildModel(): void }
/** Open the page on this model. */
export const reportOn = (id: string) => { chosen.model = id; };

/** One column of the model, ready to count. */
interface Column extends Counted { field: string; label: string; unit: string; graded: boolean; classes: Classes }
function columnsIn(m: ModelEntry): Column[] {
  return m.attrs.map((a) => {
    const v = through(m, a.meta.field)!, classes = classesOf(v);
    return { field: a.meta.field, label: a.meta.label, unit: a.meta.unit, graded: a.kind === 'grade', classes, values: classes.source(v).values, breaks: classes.breaks };
  });
}
const reach = (m: ModelEntry): Range => { const g = m.attrs[0].result.grid; return { lo: g.oz - g.dz / 2, hi: g.oz + (g.nz - 0.5) * g.dz }; };
const sum = (c: ClassTotal[]) => c.reduce((s, q) => s + q.volume, 0);
/** Tonnes of a class. Where some of its blocks have no density, they are given the average of the ones that do. */
export const tonnesOf = (c: ClassTotal): number | null => (c.volume === 0 ? 0 : c.massVolume > 0 ? (c.volume * c.mass) / c.massVolume : null);
/** Tonnes of several classes, each with its own density. Unknown as soon as one of them is. */
const tonnesIn = (cs: ClassTotal[]): number | null => cs.reduce<number | null>((s, c) => { const t = tonnesOf(c); return s === null || t === null ? null : s + t; }, 0);

export function renderModelReport(host: ReportHost): HTMLElement {
  const models = state.builtModels();
  if (!models.length) return h('div', { class: 'empty-state' }, h('div', { class: 'box' }, h('h3', null, 'No block models yet'), h('div', null, 'Bring in a block model, or build one from your holes. Its volumes and grades are then listed here.'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => host.importModel() }, 'Import a block model'), h('button', { class: 'btn primary', onclick: () => host.buildModel() }, 'Build a model'))));
  const m = models.find((q) => q.id === chosen.model) ?? models.find((q) => q.visible) ?? models[0], g = m.attrs[0].result.grid, cols = columnsIn(m), full = reach(m);
  const area = state.areas.find((a) => a.id === state.inArea) ?? null, outline = area ? (area.outline as Pt[]) : null;
  const within = (l: Range): Range | null => { const z = areaRange(area ?? {}, l); return z && areaRange(full, z); };
  const dense = !!m.density, t = dense && state.compare.tonnes, unit = t ? 't' : 'm³', level = within(state.picked ?? full), where = state.picked ? `RL ${r2(state.picked.lo)} to ${r2(state.picked.hi)} m` : 'All levels';
  const amount = (cs: ClassTotal[]) => (t ? tonnesIn(cs) : sum(cs)), show = (v: number | null) => (v === null ? '–' : int(v));
  const grade = (cs: ClassTotal[]) => { const c = mergeTotals(cs); return t && c.mass > 0 ? c.massMetal / c.mass : meanGrade(c); };
  const num = (s: string) => h('td', { class: 'num' }, s), sw = (c: string) => h('span', { class: 'swatch', style: `background:${c}` });
  const th = (s: string) => h('th', { scope: 'col', class: 'num' }, s);

  const tick = h('input', { type: 'checkbox', checked: t, disabled: !dense });
  tick.addEventListener('change', () => { state.compare.tonnes = tick.checked; state.emit('mine'); host.redraw(); });
  const areas = state.areas.length ? h('label', { class: 'area-filter' }, h('span', null, 'Area'), select([{ value: '', label: 'Whole model' }, ...state.areas.map((a) => ({ value: a.id, label: `Only inside ${a.name}` }))], area?.id ?? '', (v) => state.setInArea(v || null), { 'aria-label': 'Area' })) : null;
  const bar = h('div', { class: 'report-bar' },
    h('label', { class: 'area-filter' }, h('span', null, 'Model'), select(models.map((q) => ({ value: q.id, label: q.name })), m.id, (v) => { chosen.model = v; host.redraw(); }, { 'aria-label': 'Model' })), areas,
    h('label', { class: 'inline', title: dense ? '' : 'This model has no density column' }, tick, 'Show tonnes'),
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', title: 'Every bench, with every column of this model', onclick: () => saveAll() }, icon('download', 13), 'Save all benches as CSV'));
  const page = h('div', { class: 'model-report' }, bar, h('div', { class: 'report-where' }, h('b', null, where), h('span', { class: 'hint' }, `${area ? `Only inside ${area.name}. ` : ''}Change the bench or flitch in the bar below.`)));

  const benches = benchesFor(state.benching, full.lo, full.hi).flatMap((b) => { const z = within(b); return z ? [{ lo: b.lo, hi: b.hi, z }] : []; });
  const name = (more: string) => `${m.name} ${more}${area ? ` ${area.name}` : ''}.csv`.replace(/[^\w.\- ]+/g, '');
  const r = (v: number | null, d = 0): CellValue => (v === null ? null : Math.round(v * 10 ** d) / 10 ** d);

  /** One row per bench, column and class, which any spreadsheet can filter. */
  function saveAll() {
    const all = tallyLevels(g, cols, m.density, outline, benches.map((b) => b.z)), rows: CellValue[][] = [];
    benches.forEach((b, i) => cols.forEach((c, k) => { const cs = all[k][i], total = sum(cs); for (const j of c.classes.order) if (cs[j].volume > 0) rows.push([r2(b.lo), b.z.lo, b.z.hi, columnOf(c.field), c.classes.names[j], r(cs[j].volume), ...(dense ? [r(tonnesOf(cs[j]))] : []), c.graded ? r(meanGrade(cs[j]), 4) : null, c.graded ? c.unit : null, r((cs[j].volume / total) * 100, 2)]); }));
    download(name('all benches'), toCsv(['Bench', 'From RL', 'To RL', 'Data', 'Material', 'Volume m3', ...(dense ? ['Tonnes'] : []), 'Average grade', 'Unit', 'Share of volume %'], rows));
  }

  if (!level) { page.append(h('div', { class: 'verdict warn' }, 'There are no blocks of this model here at this level.'), h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => state.clearSlice() }, 'Show all levels'))); return page; }

  // ---------- Each column on its own ----------
  const now = tallyLevels(g, cols, m.density, outline, [level]).map((q) => q[0]);
  page.append(h('h3', null, t ? 'Tonnes of each material' : 'Volume of each material'), h('div', { class: 'report-cards' }, ...cols.map((c, k) => {
    const cs = now[k], k0 = c.classes, total = sum(cs), rows = k0.order.filter((i) => cs[i].volume > 0 || c.graded), over = cs.slice(k0.from);
    const share = (v: number) => `${((v / total) * 100).toFixed(1)}%`;
    return h('div', { class: 'form-card compare-table' }, h('div', { class: 'card-title' }, c.label), total === 0 ? h('div', { class: 'hint' }, 'No blocks have this data here.')
      : h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, c.graded ? 'Material' : 'Code'), th(unit), c.graded ? th(c.unit || 'Grade') : null, th('Share of volume'))),
        h('tbody', null, ...rows.map((i) => h('tr', null, h('th', { scope: 'row' }, sw(k0.colors[i]), k0.names[i]), num(show(amount([cs[i]]))), c.graded ? num(fmt(grade([cs[i]]))) : null, num(share(cs[i].volume)))),
          h('tr', { class: 'total' }, h('th', { scope: 'row' }, k0.total), num(show(amount(over))), c.graded ? num(fmt(grade(over))) : null, num(share(sum(over)))))));
  })));

  // ---------- Grade inside each rock type ----------
  const rocks = cols.filter((c) => !c.graded), grades = cols.filter((c) => c.graded);
  if (rocks.length && grades.length) {
    const rock = rocks.find((c) => c.field === chosen.rock) ?? rocks[0], gr = grades.find((c) => c.field === chosen.grade) ?? grades[0], k = gr.classes, n = k.names.length;
    const inside = tallyInside(g, rock.values, rock.classes.names.length, gr, m.density, outline, level), used = [...rock.classes.order, rock.classes.names.length].filter((i) => sum(inside[i]) > 0), called = (i: number) => rock.classes.names[i] ?? `No ${columnOf(rock.field)}`, bare = used.some((i) => inside[i][n].volume > 0);
    const all = Array.from({ length: n + 1 }, (_, j) => mergeTotals(used.map((i) => inside[i][j])));
    // Tonnes of the bottom row are the sum of the rows above it, because every rock has its own density.
    const down = (f: (cs: ClassTotal[]) => ClassTotal[]) => (t ? used.reduce<number | null>((s, i) => { const v = tonnesIn(f(inside[i])); return s === null || v === null ? null : s + v; }, 0) : sum(f(all)));
    const line = (label: Node[], cs: ClassTotal[], put: (f: (q: ClassTotal[]) => ClassTotal[]) => number | null, cls = '') => h('tr', { class: cls }, h('th', { scope: 'row' }, ...label), ...k.order.map((j) => num(show(put((q) => [q[j]])))), bare ? num(show(put((q) => [q[n]]))) : null, num(show(put((q) => q.slice(k.from, n)))), num(fmt(grade(cs.slice(k.from, n)))), num(show(put((q) => q))));
    const save = () => download(name(`${columnOf(gr.field)} in ${columnOf(rock.field)} ${where}`), toCsv([columnOf(rock.field), ...k.order.map((j) => `${k.names[j]} ${t ? 't' : 'm3'}`), `No ${columnOf(gr.field)} ${t ? 't' : 'm3'}`, `${k.total} ${t ? 't' : 'm3'}`, `${k.total} average ${gr.unit}`, `Total ${t ? 't' : 'm3'}`],
      used.map((i) => [called(i), ...k.order.map((j) => r(amount([inside[i][j]]))), r(amount([inside[i][n]])), r(amount(inside[i].slice(k.from, n))), r(grade(inside[i].slice(k.from, n)), 4), r(amount(inside[i]))])));
    page.append(h('h3', null, 'Grade inside each rock type'), h('div', { class: 'form-card compare-table' },
      h('div', { class: 'report-bar' }, h('label', { class: 'area-filter' }, h('span', null, 'Grade'), select(grades.map((c) => ({ value: c.field, label: c.label })), gr.field, (v) => { chosen.grade = v; host.redraw(); }, { 'aria-label': 'Grade' })), h('label', { class: 'area-filter' }, h('span', null, 'Inside'), select(rocks.map((c) => ({ value: c.field, label: c.label })), rock.field, (v) => { chosen.rock = v; host.redraw(); }, { 'aria-label': 'Inside' })), h('span', { class: 'spacer' }), h('button', { class: 'btn small', onclick: save }, icon('download', 13), 'CSV')),
      h('div', { class: 'report-wide' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, rock.label), ...k.order.map((j) => th(`${k.names[j]}, ${unit}`)), bare ? th(`No value, ${unit}`) : null, th(`${k.total}, ${unit}`), th(gr.unit || 'Grade'), th(`Total, ${unit}`))),
        h('tbody', null, ...used.map((i) => line([...(rock.classes.colors[i] ? [sw(rock.classes.colors[i])] : []), document.createTextNode(called(i))], inside[i], (f) => amount(f(inside[i])))), line([document.createTextNode('All')], all, down, 'total'))))));
  }

  // ---------- One row per bench ----------
  const c = cols.find((q) => q.field === chosen.bench) ?? cols[0], k = c.classes, per = tallyLevels(g, [c], m.density, outline, benches.map((b) => b.z))[0], order = k.order.filter((i) => c.graded || per.some((cs) => cs[i].volume > 0));
  const total = k.names.map((_, i) => mergeTotals(per.map((cs) => cs[i]))), rowsDown = (pickOf: (cs: ClassTotal[]) => ClassTotal[]) => (t ? per.reduce<number | null>((s, cs) => { const v = tonnesIn(pickOf(cs)); return s === null || v === null ? null : s + v; }, 0) : sum(pickOf(total)));
  const cells = (cs: ClassTotal[], put: (f: (q: ClassTotal[]) => ClassTotal[]) => number | null) => [...order.map((i) => num(show(put((q) => [q[i]])))), num(show(put((q) => q.slice(k.from)))), c.graded ? num(fmt(grade(cs.slice(k.from)))) : null];
  const on = (b: Range) => !!state.picked && Math.abs(state.picked.lo - b.lo) < 1e-6 && Math.abs(state.picked.hi - b.hi) < 1e-6;
  const saveBenches = () => download(name(`${columnOf(c.field)} by bench`), toCsv(['Bench', 'From RL', 'To RL', ...order.map((i) => `${k.names[i]} ${t ? 't' : 'm3'}`), `${k.total} ${t ? 't' : 'm3'}`, ...(c.graded ? [`${k.total} average ${c.unit}`] : [])], benches.map((b, j) => [r2(b.lo), b.z.lo, b.z.hi, ...order.map((i) => r(amount([per[j][i]]))), r(amount(per[j].slice(k.from))), ...(c.graded ? [r(grade(per[j].slice(k.from)), 4)] : [])])));
  page.append(h('h3', null, 'Bench by bench'), h('div', { class: 'form-card compare-table benches' },
    h('div', { class: 'report-bar' }, h('label', { class: 'area-filter' }, h('span', null, 'Data'), select(cols.map((q) => ({ value: q.field, label: q.label })), c.field, (v) => { chosen.bench = v; host.redraw(); }, { 'aria-label': 'Data by bench' })), h('span', { class: 'hint' }, 'Click a bench to go to it.'), h('span', { class: 'spacer' }), h('button', { class: 'btn small', onclick: saveBenches }, icon('download', 13), 'CSV')),
    h('div', { class: 'report-wide' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Bench'), ...order.map((i) => th(`${k.names[i]}, ${unit}`)), th(`${k.total}, ${unit}`), c.graded ? th(c.unit || 'Grade') : null)),
      h('tbody', null, ...benches.map((b, j) => h('tr', { class: on(b) ? 'sel' : '' }, h('th', { scope: 'row' }, h('button', { class: 'btn link', 'aria-pressed': String(on(b)), title: `RL ${r2(b.lo)} to ${r2(b.hi)} m`, onclick: () => (on(b) ? state.clearSlice() : state.setSlice(b.lo, b.hi)) }, r2(b.lo))), ...cells(per[j], (f) => amount(f(per[j]))))),
        h('tr', { class: 'total' }, h('th', { scope: 'row' }, 'All benches'), ...cells(total, rowsDown)))))));
  page.append(h('div', { class: 'hint' }, `${t ? 'Grades are weighted by tonnes.' : 'Volumes in place. Grades are weighted by volume.'} Blocks without a value are not counted. Every class is listed, also those hidden on the map.`));
  return page;
}
