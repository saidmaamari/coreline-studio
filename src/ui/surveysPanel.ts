// Mined volume: the ground between two surveys, on each bench, with the tonnes and grade of a block model.
import { between, type Between, type Surface } from '../core/betweenSurfaces';
import { layerBounds } from '../core/layers';
import { benchesFor, type Range } from '../core/mine';
import { solidsIn } from '../io/solids';
import { toCsv } from '../io/parse';
import { classesOf, columnsOf, int, r2, type Classes } from '../measure';
import { attrOf, through } from '../models';
import { state, type ModelEntry } from '../state';
import { download, field, h, numInput, select } from './dom';
import { answerFrom, hasDensity, result, type Answer, type Density } from './queryPanel';

const ask: { before: string | null; after: string | null; model: string | null; column: string | null; own: boolean; ignore: number } = { before: null, after: null, model: null, column: null, own: false, ignore: 0 };

/** What can stand for the ground: elevation grids, and faces that do not close into solids. */
export const surfaces = (): Surface[] => state.mapLayers.filter((l): l is Surface => l.kind === 'dem' || (l.kind === 'lines' && !l.draped && l.kinds.includes(2) && solidsIn(l).some((s) => !s.closed)));

let kept: { key: string; a: unknown; b: unknown; v: unknown; d: unknown; r: Between | null } | null = null;
let levels: Range[] = [];
/** Worked out again only when something it depends on has changed. */
function work(a: Surface, b: Surface, m: ModelEntry | null, k: Classes | null): Between | null {
  const src = m && k ? k.source(m) : null, raw = (s: Surface) => (s.kind === 'dem' ? s.z : s.xyz), key = JSON.stringify([a.id, b.id, ask.ignore, state.benching.height, state.benching.base, k?.breaks]);
  if (kept && kept.key === key && kept.a === raw(a) && kept.b === raw(b) && kept.v === src?.values && kept.d === src?.density) return kept.r;
  levels = [];
  const r = between(a, b, (lo, hi) => (levels = benchesFor(state.benching, lo, hi, 400).map(({ lo, hi }) => ({ lo, hi }))), { ignore: ask.ignore, model: src, breaks: k?.breaks });
  kept = { key, a: raw(a), b: raw(b), v: src?.values, d: src?.density, r };
  return r;
}

export function surveysPanel(again: () => void): HTMLElement {
  const all = surfaces(), el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'What was mined and what was filled between two surveys of the ground.')));
  if (all.length < 2) { el.append(h('div', { class: 'hint' }, 'Add two surveys of the same ground first: elevation grids (.tif), or surfaces with faces (.dxf, .obj, .duf).')); return el; }
  // At first the two that lie over each other, in the order they were added.
  const over = (a: Surface, b: Surface) => { const p = layerBounds(a), q = layerBounds(b); return Math.min(p[2], q[2]) > Math.max(p[0], q[0]) && Math.min(p[3], q[3]) > Math.max(p[1], q[1]); };
  const a = all.find((s) => s.id === ask.before) ?? all.find((s) => s.id !== ask.after && all.some((q) => q !== s && over(s, q))) ?? all[0], b = all.find((s) => s.id === ask.after && s !== a) ?? all.find((s) => s !== a && over(a, s)) ?? all.find((s) => s !== a)!;
  const opts = all.map((s) => ({ value: s.id, label: s.name }));
  const set = (k: 'before' | 'after', v: string) => { const other = k === 'before' ? b : a, mine = k === 'before' ? a : b; ask.before = a.id; ask.after = b.id; ask[k] = v; if (v === other.id) ask[k === 'before' ? 'after' : 'before'] = mine.id; again(); };
  el.append(field('Survey before', select(opts, a.id, (v) => set('before', v))), field('Survey after', select(opts, b.id, (v) => set('after', v))),
    h('button', { class: 'btn small', onclick: () => { ask.before = b.id; ask.after = a.id; again(); } }, 'Swap the two'));
  const models = state.builtModels(), base = ask.model === '' ? null : models.find((m) => m.id === ask.model) ?? (state.activeModel()?.visible ? state.activeModel() : null) ?? models[0] ?? null;
  const column = base && ask.column && attrOf(base, ask.column) ? ask.column : base?.meta?.field ?? null, m = base && column ? through(base, column) : null, k = m ? classesOf(m) : null;
  const known = !!base?.density && hasDensity(base), own = !known || ask.own, typed = state.project!.settings?.density ?? null, density: Density = own ? (typed && typed > 0 ? typed : null) : 'model';
  const answer = h('div', { class: 'btn-col' });
  el.append(answer);
  if (models.length) el.append(field('Block model for tonnes and grade', select([...models.map((q) => ({ value: q.id, label: q.name })), { value: '', label: 'None, only the volume' }], base?.id ?? '', (v) => { ask.model = v; ask.column = null; again(); })));
  if (base && column && base.attrs.length > 1) el.append(field('Data', select(columnsOf(base).map((q) => ({ value: q.field, label: q.label })), column, (v) => { ask.column = v; again(); })));
  if (known) el.append(field('Density', select([{ value: 'model', label: 'From the block model' }, { value: 'own', label: 'One value for everything' }], own ? 'own' : 'model', (v) => { ask.own = v === 'own'; again(); })));
  if (own) {
    const box = h('input', { type: 'number', min: '0', step: 'any', value: typed === null ? '' : String(typed), placeholder: 'For example 2.7' });
    box.addEventListener('change', () => { const v = parseFloat(box.value), p = state.project!; p.settings = { ...p.settings, density: v > 0 ? v : undefined }; state.touch(); again(); });
    el.append(field('Density, t/m³', box, typed === null ? 'Write yours to see tonnes.' : undefined));
  }
  el.append(field('Ignore differences up to, m', numInput(ask.ignore, (v) => { ask.ignore = Math.max(0, v); again(); }, { min: '0' }), 'Two drone surveys of the same ground differ by some centimetres. 0 counts everything.'));
  const r = work(a, b, m, k);
  if (!r) { answer.append(h('div', { class: 'verdict warn' }, `${a.name} and ${b.name} do not cover the same ground.`)); return el; }
  if (!r.levels.length) { answer.append(h('div', { class: 'verdict ok' }, 'No difference between the two surveys.')); return el; }
  const unit = m?.meta?.unit ?? '', graded = m?.kind === 'grade';
  const tonnes = (q: Between['levels'][number]): { t: number | null; g: number | null } => {
    if (!q.report || !k) return { t: typeof density === 'number' ? q.cut * density : null, g: null };
    const l = answerFrom(q.report, k, density, graded, unit).lines, e = l[l.length - 1];
    return { t: typeof density === 'number' ? q.cut * density : e.tonnes, g: e.grade };
  };
  const total = tonnes({ cut: r.cut, fill: r.fill, report: r.report }), span = `${r2(r.lo)} to ${r2(r.hi)} m`;
  answer.append(h('div', { class: 'facts' }, h('span', null, 'Mined'), h('b', null, `${int(r.cut)} m³${total.t === null ? '' : `, ${int(total.t)} t`}`), h('span', null, 'Filled'), h('b', null, `${int(r.fill)} m³`), h('span', null, 'Ground compared'), h('b', null, r.area >= 1e5 ? `${(r.area / 1e4).toFixed(1)} ha` : `${int(r.area)} m²`)));
  const made: Answer | null = r.report && r.cut > 0 && k ? { title: 'What was mined', span, unit, column: m!.meta!.label, total: r.report.total, missing: r.report.missing, ...answerFrom(r.report, k, density, graded, unit) } : null;
  if (made) answer.append(result(made));
  const rows = r.levels.map((q, i) => ({ l: levels[i], q, ...tonnes(q) })).filter((x) => x.q.cut + x.q.fill > 0.5), td = (t: string) => h('td', { class: 'num' }, t), showT = rows.some((x) => x.t !== null), showG = rows.some((x) => x.g !== null);
  answer.append(h('div', { class: 'bench-cut' }, h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, 'Bench'), h('th', { class: 'num' }, 'Mined, m³'), showT ? h('th', { class: 'num' }, 'Tonnes') : null, showG ? h('th', { class: 'num' }, unit || 'Grade') : null, h('th', { class: 'num' }, 'Filled, m³'))),
    h('tbody', null, ...rows.map((x) => h('tr', null, h('td', null, r2(x.l.lo)), td(int(x.q.cut)), showT ? td(x.t === null ? '–' : int(x.t)) : null, showG ? td(x.g === null ? '–' : x.g.toFixed(2)) : null, td(int(x.q.fill)))),
      h('tr', { class: 'sum' }, h('td', null, 'All'), td(int(r.cut)), showT ? td(total.t === null ? '–' : int(total.t)) : null, showG ? td(total.g === null ? '–' : total.g.toFixed(2)) : null, td(int(r.fill)))))),
    h('div', { class: 'hint' }, `Benches of ${r2(state.benching.height)} m, named by their floor. Measured every ${r.step < 1 ? `${Math.round(r.step * 100)} cm` : `${r.step.toFixed(1)} m`}, only where both surveys have ground.${showG ? ' The grade of a bench is the average of all that was mined on it, waste included.' : ''}`),
    h('button', { class: 'btn', onclick: () => save(a, b, rows, k, density, graded, unit) }, 'Save answer as CSV'));
  return el;
}

function save(a: Surface, b: Surface, rows: { l: Range; q: Between['levels'][number]; t: number | null; g: number | null }[], k: Classes | null, density: Density, graded: boolean, unit: string) {
  const n = (v: number | null, d = 1) => (v === null ? '' : Number(v.toFixed(d))), out: (string | number)[][] = [];
  for (const x of rows) {
    const head = [a.name, b.name, x.l.lo, x.l.hi];
    if (x.q.report && k) { const l = answerFrom(x.q.report, k, density, graded, unit).lines; for (const q of l) if (!q.total && q.volume > 0.05) out.push([...head, 'Mined', q.name, n(q.volume), n(q.tonnes), n(q.grade, 4)]); if (x.q.report.missing > 0.05) out.push([...head, 'Mined', 'No blocks here', n(x.q.report.missing), typeof density === 'number' ? n(x.q.report.missing * density) : '', '']); }
    else if (x.q.cut > 0) out.push([...head, 'Mined', '', n(x.q.cut), n(x.t), '']);
    if (x.q.fill > 0.05) out.push([...head, 'Filled', '', n(x.q.fill), '', '']);
  }
  download(`mined ${a.name} to ${b.name}.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['Survey before', 'Survey after', 'Bench floor', 'Bench top', 'Change', 'Material', 'Volume m3', 'Tonnes', `Grade${unit ? ` ${unit}` : ''}`], out));
}
