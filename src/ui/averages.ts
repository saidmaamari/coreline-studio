// Bench averages: the weighted average of every column on each flitch or bench, from drill holes or a block model.
import { averageBlocks, averageSamples, stretchesOf, type Average } from '../core/benchAverage';
import { benchesFor, flitchHeight, type Range } from '../core/mine';
import type { CellValue, FieldRef } from '../core/types';
import { toCsv } from '../io/parse';
import { int, r2 } from '../measure';
import { state, type ModelEntry } from '../state';
import { download, field, h, select } from './dom';
import { icon } from './icons';

/** Called when a project gets its first samples or blocks. Set by the shell. */
export const firstData = { show: () => {} };

/** Columns shown before the user chooses. */
const START = { numeric: 6, text: 3 };
/** Text with more different values than this is a comment or a sample number, not a material. */
const MOST_CODES = 40;
const MOST_LEVELS = 2000;
const EVERYTHING: Range = { lo: -Infinity, hi: Infinity };

interface Column { ref: FieldRef; label: string; unit: string; numeric: boolean; /** Different codes, for text. */ codes: number }
interface Source { key: string; name: string; model: ModelEntry | null; /** Datasets of holes; null = every hole. */ sets: string[] | null }
interface Report { columns: Column[]; levels: Range[]; rows: Average[][]; all: Average[]; at(level: Range): Average[]; /** What the averages are weighted by. */ unit: 'm' | 'm³' | 't' }

const sampled = () => state.project?.tables.some((t) => t.rows.length > 0 && t.columns.length > 0) && state.paths.size > 0;
export const noAverages = () => (sampled() || state.builtModels().length ? null : 'Add samples, logging or a block model first.');

export function sources(): Source[] {
  const sets = state.holeSets.filter((q) => state.setCount(q.id));
  return [
    ...(sampled() ? [{ key: 'holes', name: sets.length > 1 ? 'All drill holes' : 'Drill holes', model: null, sets: null }] : []),
    ...(sampled() && sets.length > 1 ? sets.map((q) => ({ key: `set:${q.id}`, name: q.name, model: null, sets: [q.id] })) : []),
    ...state.builtModels().map((m) => ({ key: `model:${m.id}`, name: m.name, model: m, sets: null })),
  ];
}
/** The block model on screen, else the holes, else any model. */
export function onScreen(list: Source[]): Source | undefined {
  const model = list.find((s) => s.model?.visible), all = state.holeSets.filter((q) => state.setCount(q.id)), on = all.filter((q) => !state.hiddenSets.has(q.id));
  if (model || !sampled() || !on.length || on.length === all.length) return model ?? list[0];
  return on.length === 1 ? list.find((s) => s.key === `set:${on[0].id}`) : { key: `shown:${on.map((q) => q.id).join()}`, name: 'Drill holes shown', model: null, sets: on.map((q) => q.id) };
}

/** A number for each thing that a report was worked out from, so a report is made again only when one of them changes. */
const ids = new WeakMap<object, number>();
let nextId = 0;
const idOf = (o: object | null | undefined): number => { if (!o) return 0; let n = ids.get(o); if (!n) ids.set(o, (n = ++nextId)); return n; };
const kept = new Map<string, Report>();

const levelsOver = (r: Range, whole: boolean): Range[] => benchesFor(state.benching, r.lo, r.hi, MOST_LEVELS).flatMap((b) => (whole ? [{ lo: b.lo, hi: b.hi }] : b.flitches));

export function reportFor(s: Source, whole: boolean, byVolume: boolean): Report {
  const { height, flitches, base } = state.benching, m = s.model, dense = m && !byVolume && hasDensity(m) ? m.density! : null;
  const key = [s.key, whole, height, flitches, base, ...(m ? [idOf(dense), ...m.attrs.flatMap((a) => [a.meta.field, a.meta.label, a.meta.unit, idOf(a.result.values)])] : [idOf(state.byHole)])].join('|');
  let r = kept.get(key);
  if (!r) {
    r = m ? fromModel(m, dense, whole) : fromHoles(s.sets, whole);
    if (kept.size >= 6) kept.delete(kept.keys().next().value!);
    kept.set(key, r);
  }
  return r;
}

/** Rows for the levels that hold something. */
function finish(columns: Column[], levels: Range[], count: (levels: Range[]) => Average[][], unit: Report['unit']): Report {
  const rows = count(levels), used = levels.map((_, i) => i).filter((i) => rows[i].some((a) => a.weight > 0));
  const slabs = new Map<string, Average[]>(), at = (l: Range) => { const k = `${l.lo}|${l.hi}`; let a = slabs.get(k); if (!a) slabs.set(k, (a = count([l])[0])); return a; };
  return { columns, levels: used.map((i) => levels[i]), rows: used.map((i) => rows[i]), all: at(EVERYTHING), at, unit };
}

function fromHoles(sets: string[] | null, whole: boolean): Report {
  const tables = state.project!.tables.map((t) => {
    const rows = sets ? t.rows.filter((r) => sets.includes(state.setOf(r.holeId))) : t.rows;
    return { rows, stretches: stretchesOf(rows, state.paths), fields: state.fields().filter((f) => f.table === t) };
  });
  let lo = Infinity, hi = -Infinity;
  for (const t of tables) for (const s of t.stretches) { lo = Math.min(lo, s.za, s.zb); hi = Math.max(hi, s.za, s.zb); }
  const names = tables.flatMap((t) => t.fields.map((f) => f.label)), twice = (n: string) => names.indexOf(n) !== names.lastIndexOf(n);
  const columns = tables.flatMap((t) => t.fields.map((f): Column => ({ ref: f.ref, label: twice(f.label) ? `${f.label}, ${f.table.name}` : f.label, unit: f.unit, numeric: f.kind === 'numeric', codes: f.kind === 'numeric' ? 0 : new Set(t.rows.map((r) => r.values[f.column]).filter((v) => v !== null && v !== undefined && v !== '')).size })));
  const count = (levels: Range[]) => { const parts = tables.map((t) => averageSamples(t.rows, t.stretches, t.fields.map((f) => ({ name: f.column, numeric: f.kind === 'numeric' })), levels)); return levels.map((_, i) => parts.flatMap((p) => p[i])); };
  // A hair above the top, so that a flat hole exactly on a bench floor still has a level.
  return finish(columns, hi >= lo ? levelsOver({ lo, hi: hi + 1e-3 }, whole) : [], count, 'm');
}

function fromModel(m: ModelEntry, density: Float32Array | null, whole: boolean): Report {
  const g = m.attrs[0].result.grid;
  const columns = m.attrs.map((a): Column => ({ ref: a.meta.field, label: a.meta.label, unit: a.meta.unit, numeric: a.kind === 'grade', codes: a.kind === 'grade' ? 0 : a.result.categories.length }));
  const cols = m.attrs.map((a) => ({ values: a.result.values, codes: a.kind === 'grade' ? null : a.result.categories }));
  return finish(columns, levelsOver({ lo: g.oz - g.dz / 2, hi: g.oz + (g.nz - 0.5) * g.dz }, whole), (levels) => averageBlocks(g, cols, density, levels), density ? 't' : 'm³');
}
const known = new WeakMap<Float32Array, boolean>();
function hasDensity(m: ModelEntry): boolean {
  if (!m.density) return false;
  let is = known.get(m.density);
  if (is === undefined) known.set(m.density, (is = m.density.some((d) => d > 0)));
  return is;
}

/** Columns to show: the user's choice, else the first grades and materials and whatever colours the screen. */
export function shownColumns(r: Report): number[] {
  const chosen = state.averages.columns ?? {}, left = { numeric: START.numeric, text: START.text };
  return r.columns.flatMap((c, i) => {
    const fits = r.all[i].weight > 0 && (c.numeric ? left.numeric-- > 0 : c.codes <= MOST_CODES && left.text-- > 0);
    return chosen[c.ref] ?? (fits || c.ref === state.colorBy) ? [i] : [];
  });
}

const number = (v: number) => { const a = Math.abs(v); return a >= 1000 ? int(v) : a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 || a === 0 ? v.toFixed(2) : v.toFixed(3); };
const percent = (v: number) => `${v > 0 && v < 0.005 ? '<1' : Math.round(v * 100)}%`;
const same = (a: Range, b: Range) => Math.abs(a.lo - b.lo) < 1e-6 && Math.abs(a.hi - b.hi) < 1e-6;
const weightText = (r: Report, w: number) => (r.unit === 'm' ? `${w >= 100 ? int(w) : w.toFixed(1)} m of samples` : `${int(w)} ${r.unit}`);
function swatch(ref: FieldRef, v: CellValue) { const c = state.colorOf(ref, v); return c && h('span', { class: 'swatch', style: `background:rgb(${c.map(Math.round).join(',')})` }); }

/** Kept while the panel is drawn again. */
const scroll = { top: 0, left: 0, seen: '' };

export function averagesPanel(again: () => void, heights: () => void): HTMLElement {
  const el = h('div', { class: 'tool-body averages' }), list = sources(), v = state.averages, auto = onScreen(list);
  const s = list.find((q) => q.key === v.from) ?? auto;
  if (!s) { el.append(h('div', { class: 'hint' }, 'Nothing to average yet. Add samples, logging or a block model.')); return el; }
  const set = (patch: Partial<typeof v>) => { Object.assign(state.averages, patch); state.touch(); again(); };
  const b = state.benching, whole = b.flitches === 1 || !!v.bench, dense = !!s.model && hasDensity(s.model), r = reportFor(s, whole, !!v.volume), cols = shownColumns(r), picked = state.picked;

  el.append(
    field('From', select([{ value: '', label: `On screen: ${auto!.name}` }, ...list.map((q) => ({ value: q.key, label: q.name }))], list.some((q) => q.key === v.from) ? v.from! : '', (x) => set({ from: x || undefined }))),
    h('div', { class: dense ? 'row2' : '' },
      field('One row for each', select([...(b.flitches > 1 ? [{ value: 'f', label: `Flitch, ${r2(flitchHeight(b))} m` }] : []), { value: 'b', label: `Bench, ${r2(b.height)} m` }], whole ? 'b' : 'f', (x) => set({ bench: x === 'b' }))),
      dense ? field('Weighted by', select([{ value: 't', label: 'Tonnes' }, { value: 'v', label: 'Volume' }], v.volume ? 'v' : 't', (x) => set({ volume: x === 'v' }))) : null),
    h('button', { class: 'btn link', onclick: heights }, 'Change bench and flitch heights'));

  // ---------- One row per level ----------
  const cell = (i: number, a: Average) => {
    const c = r.columns[i];
    if (!a.weight) return h('td', { class: 'num' }, '–');
    if (a.mean !== null) return h('td', { class: 'num', title: weightText(r, a.weight) }, swatch(c.ref, a.mean), number(a.mean));
    return h('td', { title: `${a.shares.slice(0, 12).map(([k, p]) => `${k} ${percent(p)}`).join(', ')}. ${weightText(r, a.weight)}` }, swatch(c.ref, a.shares[0][0]), `${a.shares[0][0]} ${percent(a.shares[0][1])}`);
  };
  let sel: HTMLElement | null = null;
  const body = r.levels.map((l, n) => {
    const on = !!picked && same(picked, l);
    const tr = h('tr', { class: on ? 'sel' : '', onclick: () => (on ? state.clearSlice() : state.setSlice(l.lo, l.hi)) },
      h('th', { scope: 'row' }, h('button', { class: 'btn link', 'aria-pressed': String(on), title: `RL ${r2(l.lo)} to ${r2(l.hi)} m` }, whole ? r2(l.lo) : state.levelName(l.lo, l.hi))), ...cols.map((i) => cell(i, r.rows[n][i])));
    if (on) sel = tr;
    return tr;
  });
  const wrap = h('div', { class: 'avg-table', tabindex: 0, role: 'region', 'aria-label': 'Averages by level' }, h('table', { class: 'grid' },
    h('thead', null, h('tr', null, h('th', { scope: 'col' }, whole ? 'Bench' : 'Flitch'), ...cols.map((i) => h('th', { scope: 'col', class: r.columns[i].numeric ? 'num' : '' }, r.columns[i].label)))),
    h('tbody', null, ...body),
    h('tfoot', null, h('tr', null, h('th', { scope: 'row' }, 'All'), ...cols.map((i) => cell(i, r.all[i]))))));
  if (!r.levels.length) el.append(h('div', { class: 'hint' }, `${s.name} has no data to average.`));
  if (cols.length && r.levels.length) {
    el.append(wrap);
    const at = picked ? `${picked.lo}|${picked.hi}` : '';
    requestAnimationFrame(() => {
      wrap.scrollTop = scroll.top; wrap.scrollLeft = scroll.left;
      if (sel && at !== scroll.seen) { const top = sel.offsetTop, tall = wrap.clientHeight; if (top < wrap.scrollTop + 40 || top > wrap.scrollTop + tall - 70) wrap.scrollTop = top - tall / 2; }
      scroll.seen = at;
      wrap.addEventListener('scroll', () => { scroll.top = wrap.scrollTop; scroll.left = wrap.scrollLeft; });
    });
    if (r.levels.length >= MOST_LEVELS) el.append(h('div', { class: 'verdict warn' }, 'There are too many levels to list them all. Use a larger bench or flitch height.'));
  }

  // The level the views are on, with every material in it.
  const now = picked ? r.at(picked) : r.all;
  el.append(h('div', { class: 'form-card' },
    h('div', { class: 'card-title' }, picked ? `RL ${r2(picked.lo)} to ${r2(picked.hi)} m` : 'All levels', picked ? h('button', { class: 'btn link', onclick: () => state.clearSlice() }, 'Show all levels') : null),
    !cols.length ? h('div', { class: 'hint' }, 'Tick some data below.') : cols.every((i) => !now[i].weight) ? h('div', { class: 'hint' }, `${s.name} has no data on this level.`)
      : h('dl', { class: 'avg-now' }, ...cols.flatMap((i) => {
        const c = r.columns[i], a = now[i];
        return [h('dt', null, c.label), h('dd', { title: a.weight ? weightText(r, a.weight) : '' }, a.mean !== null ? [swatch(c.ref, a.mean), h('b', null, number(a.mean))] : !a.shares.length ? '–' : [...a.shares.slice(0, 5).map(([code, part]) => h('span', { class: 'avg-share' }, swatch(c.ref, code), `${code} ${percent(part)}`)), a.shares.length > 5 ? h('span', { class: 'hint' }, ` and ${a.shares.length - 5} more`) : null])];
      }))));

  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Data to show'), h('div', { class: 'avg-cols' }, ...r.columns.map((c, i) => {
    const tick = h('input', { type: 'checkbox', checked: cols.includes(i) });
    tick.addEventListener('change', () => set({ columns: { ...v.columns, [c.ref]: tick.checked } }));
    return h('label', { class: 'inline' }, tick, c.label);
  }))));
  if (cols.length && r.levels.length) el.append(h('button', { class: 'btn', onclick: () => save(r, cols, s, whole) }, icon('download', 13), 'Save as CSV'));
  el.append(h('div', { class: 'hint' }, r.unit === 'm' ? 'Weighted by the metres of each sample inside the level. Every metre counts the same, so closely drilled ground counts more. Missing values are left out.'
    : r.unit === 't' ? 'Weighted by the tonnes of each block inside the level. Blocks without a value or a density are left out.' : 'Weighted by the volume of each block inside the level. Blocks without a value are left out.',
  r.columns.some((c) => !c.numeric) ? ' Text, such as rock type, shows the main one and its share.' : ''));
  return el;
}

function save(r: Report, cols: number[], s: Source, whole: boolean) {
  const round = (v: number, d: number) => Number(v.toFixed(d)), head = cols.flatMap((i) => { const c = r.columns[i], w = `${c.label} weight, ${r.unit === 'm³' ? 'm3' : r.unit}`; return c.numeric ? [c.label, w] : [`${c.label}, main`, `${c.label}, main %`, `${c.label}, all`, w]; });
  const line = (as: Average[]): CellValue[] => cols.flatMap((i): CellValue[] => { const a = as[i], w = round(a.weight, 2); return r.columns[i].numeric ? [a.mean === null ? null : Number(a.mean.toPrecision(6)), w] : a.shares.length ? [a.shares[0][0], round(a.shares[0][1] * 100, 1), a.shares.map(([c, p]) => `${c} ${round(p * 100, 1)}%`).join('; '), w] : [null, null, null, w]; });
  download(`${s.name} averages by ${whole ? 'bench' : 'flitch'}.csv`.replace(/[^\w.\- ]+/g, ''), toCsv([whole ? 'Bench' : 'Flitch', 'From RL', 'To RL', ...head], [...r.levels.map((l, n) => [whole ? r2(l.lo) : state.levelName(l.lo, l.hi), l.lo, l.hi, ...line(r.rows[n])]), ['All', null, null, ...line(r.all)]]));
}
