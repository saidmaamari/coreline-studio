// Query: volume, tonnes and grade of a solid, a whole model, or an area in projects that have them.
import { classesOf, columnsOf, coverOf, countAreas, int, levelText } from '../measure';
import { gridCorners } from '../core/grid';
import { densityPerClass, hasDepth, polyArea, sumReports, type Pt, type VolumeReport } from '../core/mine';
import type { Area, LinesLayer } from '../core/types';
import { closedIn, solidsIn, volumeBetween, volumeInSolid } from '../io/solids';
import { toCsv } from '../io/parse';
import { attrOf, through } from '../models';
import { state, type ModelEntry } from '../state';
import { download, field, h, numInput, select } from './dom';
import { solidLayers } from './solidTools';

/** What is being asked. `of`: area:<id>, solid:<id>, areas or model. Null = the app picks what fits best. */
const ask: { of: string | null; model: string | null; column: string | null; own: boolean } = { of: null, model: null, column: null, own: false };
/** Something can be measured. */
export const cannotAsk = () => (state.areas.length || state.builtModels().length || solidLayers().length ? null : 'Add a block model or a solid first.');
/** Look at this area or solid when the panel is drawn. */
export const askAbout = (of: string) => { ask.of = of; };
/** Follow what the user clicks. True when that changed the question. */
export function followTarget(): boolean {
  const t = state.target, of = t?.kind === 'area' ? `area:${t.id}` : t?.kind === 'layer' && solidLayers().some((l) => l.id === t.id) ? `solid:${t.id}` : null;
  if (!of || of === ask.of) return false;
  ask.of = of;
  return true;
}

interface Line { name: string; color: string | null; volume: number; tonnes: number | null; grade: number | null; total?: boolean }
export interface Answer { title: string; span: string; lines: Line[]; missing: number; total: number; unit: string; held: string | null; column: string | null }

/** Metal inside some tonnes, for grades in percent or grams per tonne. */
export function metalIn(tonnes: number, grade: number, unit: string): string | null {
  const u = unit.toLowerCase().replace(/\s/g, '');
  if (u === '%') return `${int((tonnes * grade) / 100)} t`;
  if (u === 'g/t' || u === 'ppm') { const kg = (tonnes * grade) / 1000; return kg >= 1e5 ? `${int(kg / 1000)} t` : `${int(kg)} kg (${int((kg * 1000) / 31.1034768)} oz)`; }
  return null;
}

/** Tonnes per cubic metre: one value for everything, the block model's own, or not known. */
export type Density = number | 'model' | null;
/** Rows of an answer from counted blocks. Grades are weighted by tonnes when each block has its density, otherwise by volume. */
export function answerFrom(r: VolumeReport, k: { names: string[]; colors: string[]; order: number[]; from: number; total: string }, density: Density, graded: boolean, unit: string): Pick<Answer, 'lines' | 'held'> {
  const per = density === 'model' ? densityPerClass(r) : r.classes.map(() => density);
  const lines: Line[] = k.order.map((i) => {
    const c = r.classes[i], d = per[i];
    return { name: k.names[i], color: k.colors[i], volume: c.volume, tonnes: d === null ? null : c.volume * d, grade: !graded || c.volume <= 0 ? null : density === 'model' && c.mass > 0 ? c.massMetal / c.mass : c.metal / c.volume };
  });
  const sum = (name: string, l: Line[]): Line => {
    const volume = l.reduce((s, q) => s + q.volume, 0), known = l.every((q) => q.tonnes !== null || q.volume <= 0), tonnes = known && l.some((q) => q.tonnes !== null) ? l.reduce((s, q) => s + (q.tonnes ?? 0), 0) : null, by = (q: Line) => (tonnes ? q.tonnes ?? 0 : q.volume), w = l.reduce((s, q) => s + by(q), 0);
    return { name, color: null, volume, tonnes, grade: graded && w > 0 ? l.reduce((s, q) => s + by(q) * (q.grade ?? 0), 0) / w : null, total: true };
  };
  const ore = k.from > 0 ? sum(k.total, lines.filter((_, n) => k.order[n] >= k.from)) : null, all = sum(k.from > 0 ? 'Everything' : k.total, lines);
  const best = ore ?? all, held = graded && best.tonnes && best.grade !== null ? metalIn(best.tonnes, best.grade, unit) : null;
  return { lines: [...lines, ...(ore ? [ore] : []), all], held: held && `${held} in ${best.name.toLowerCase()}` };
}

type Subject = { key: string; label: string; areas?: Area[]; solid?: LinesLayer };
function subjects(m: ModelEntry | null): Subject[] {
  const g = m?.result?.grid;
  return [
    ...state.areas.map((a) => ({ key: `area:${a.id}`, label: a.name, areas: [a] })),
    ...(state.areas.length > 1 ? [{ key: 'areas', label: `All ${state.areas.length} areas`, areas: state.areas }] : []),
    ...solidLayers().map((l) => ({ key: `solid:${l.id}`, label: `${l.name} (solid)`, solid: l })),
    ...(m && g ? [{ key: 'model', label: `All of ${m.name}`, areas: [{ id: '*', name: m.name, outline: gridCorners(g), lo: g.oz - g.dz / 2, hi: g.oz + (g.nz - 0.5) * g.dz }] }] : []),
  ];
}
const modelNow = () => { const all = state.builtModels(); return ask.model === '' ? null : all.find((m) => m.id === ask.model) ?? (state.activeModel()?.visible ? state.activeModel() : null) ?? all[0] ?? null; };

function work(s: Subject, m: ModelEntry | null, density: Density): Answer | string {
  const level = state.picked, full = level ?? { lo: -Infinity, hi: Infinity }, base = { title: s.label, held: null, column: null, unit: '' };
  if (s.solid) {
    const parts = closedIn(s.solid), lo = Math.max(full.lo, Math.min(...parts.map((q) => q.box[2]))), hi = Math.min(full.hi, Math.max(...parts.map((q) => q.box[5])));
    if (hi <= lo) return 'This solid has no ground at the level in the bar below.';
    const span = levelText(lo, hi, true);
    if (!m) { const v = parts.reduce((t, q) => t + volumeBetween(q, lo, hi), 0); return plain({ ...base, span }, v, density); }
    const k = classesOf(m), src = k.source(m), r = sumReports(parts.map((q) => volumeInSolid(src, q, lo, hi, k.breaks)));
    return { ...base, span, ...fill(r, k, m, density) };
  }
  // Areas without a depth follow the picked level, or the whole height of the project.
  const lv = level ?? state.fullRange(), wide = level ?? { lo: Math.min(lv.lo, ...s.areas!.map((a) => a.lo ?? lv.lo)), hi: Math.max(lv.hi, ...s.areas!.map((a) => a.hi ?? lv.hi)) };
  const use = s.areas!.map((a) => ({ ...a, lo: a.lo ?? lv.lo, hi: a.hi ?? lv.hi })), cover = coverOf(use, wide);
  if (!cover) return 'This area has no ground at the level in the bar below.';
  const span = levelText(cover.lo, cover.hi, true);
  if (!m) return plain({ ...base, span }, use.reduce((t, a) => t + polyArea(a.outline as Pt[]) * Math.max(0, Math.min(a.hi, wide.hi) - Math.max(a.lo, wide.lo)), 0), density);
  const k = classesOf(m), r = countAreas(m, use, wide, k);
  return r ? { ...base, span, ...fill(r, k, m, density) } : 'This area has no ground at the level in the bar below.';
}
const plain = (a: Pick<Answer, 'title' | 'span' | 'held' | 'column' | 'unit'>, v: number, d: Density): Answer => ({ ...a, total: v, missing: 0, lines: [{ name: 'Volume', color: null, volume: v, tonnes: typeof d === 'number' ? v * d : null, grade: null, total: true }] });
const fill = (r: VolumeReport, k: ReturnType<typeof classesOf>, m: ModelEntry, d: Density) => ({ total: r.total, missing: r.missing, column: m.meta!.label, unit: m.meta!.unit, ...answerFrom(r, k, d, m.kind === 'grade', m.meta!.unit) });

const g3 = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2));

export function queryPanel(again: () => void): HTMLElement {
  const base = modelNow(), column = base && ask.column && attrOf(base, ask.column) ? ask.column : base?.meta?.field ?? null, m = base && column ? through(base, column) : null;
  const list = subjects(base), s = list.find((q) => q.key === ask.of) ?? list[0] ?? null;
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Volume, tonnes and grade of a solid or a block model. Choose it here, or click a solid in 3D.')));
  if (!s) { el.append(h('div', { class: 'hint' }, 'Nothing to measure yet. Open or build a block model, or make a solid from an outline in the Modelling tab.')); return el; }
  const known = !!base?.density && hasDensity(base), own = !known || ask.own, typed = state.project!.settings?.density ?? null, density: Density = own ? (typed && typed > 0 ? typed : null) : 'model';
  // The answer comes first, and what it was worked out with below it.
  const answer = h('div', { class: 'btn-col' });
  el.append(field('Count inside', select(list.map((q) => ({ value: q.key, label: q.label })), s.key, (v) => { ask.of = v; again(); })), answer);
  const models = state.builtModels();
  if (models.length) el.append(field('Block model', select([...models.map((q) => ({ value: q.id, label: q.name })), { value: '', label: 'None, only the volume' }], base?.id ?? '', (v) => { ask.model = v; ask.column = null; again(); })));
  if (base && column && base.attrs.length > 1) el.append(field('Data', select(columnsOf(base).map((q) => ({ value: q.field, label: q.label })), column, (v) => { ask.column = v; again(); })));
  if (known) el.append(field('Density', select([{ value: 'model', label: 'From the block model' }, { value: 'own', label: 'One value for everything' }], own ? 'own' : 'model', (v) => { ask.own = v === 'own'; again(); })));
  if (own) {
    const box = h('input', { type: 'number', min: '0', step: 'any', value: typed === null ? '' : String(typed), placeholder: 'For example 2.7' });
    box.addEventListener('change', () => { const v = parseFloat(box.value), p = state.project!; p.settings = { ...p.settings, density: v > 0 ? v : undefined }; state.touch(); again(); });
    el.append(field('Density, t/m³', box, known ? undefined : typed === null ? `${base ? 'This model has no density. ' : ''}Write yours to see tonnes.` : 'Your own value, used for all of the ground.'));
  }
  const a = work(s, m, density);
  if (typeof a === 'string') { answer.append(h('div', { class: 'verdict warn' }, a), h('button', { class: 'btn', onclick: () => state.clearSlice() }, 'Count all levels')); return el; }
  answer.append(result(a));
  if (s.solid) { const open = solidsIn(s.solid).length - closedIn(s.solid).length; if (open) answer.append(h('div', { class: 'verdict warn' }, `${open} more ${open === 1 ? 'surface in it has' : 'surfaces in it have'} gaps, so ${open === 1 ? 'it is' : 'they are'} not counted.`)); }
  const area = s.areas?.length === 1 && s.key !== 'model' ? s.areas[0] : null;
  if (area && !hasDepth(area)) answer.append(h('div', { class: 'hint' }, state.picked ? 'This area has no top and bottom of its own, so it follows the level in the bar below.' : 'This area has no top and bottom of its own, so it goes through the whole height. Pick a level in the bar below, or set its depth in the Layers list.'));
  else if (state.picked) answer.append(h('div', { class: 'hint' }, 'Only the level in the bar below is counted.'), h('button', { class: 'btn small', onclick: () => state.clearSlice() }, 'Count all levels'));
  answer.append(h('button', { class: 'btn', onclick: () => save(a) }, 'Save answer as CSV'));
  if (s.key === 'model' && !solidLayers().length) answer.append(h('div', { class: 'hint' }, 'To measure only part of the ground, make a solid from an outline in the Modelling tab.'));
  if (s.key === 'areas') answer.append(h('div', { class: 'hint' }, 'Areas are added up one by one, so ground where two overlap is counted twice.'));
  return el;
}
export const hasDensity = (m: ModelEntry) => { for (const d of m.density!) if (d > 0) return true; return false; };

export function result(a: Answer): HTMLElement {
  const graded = a.lines.some((l) => l.grade !== null), tonnes = a.lines.some((l) => l.tonnes !== null), off = a.missing / a.total > 0.0005;
  const cell = (t: string) => h('td', { class: 'num' }, t);
  return h('div', { class: 'form-card query-card' }, h('div', { class: 'card-title' }, a.title), h('div', { class: 'hint' }, `RL ${a.span}${a.column ? `, ${a.column}` : ''}`),
    h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, ''), h('th', { class: 'num' }, 'm³'), tonnes ? h('th', { class: 'num' }, 'Tonnes') : null, graded ? h('th', { class: 'num' }, a.unit || 'Grade') : null)),
      h('tbody', null, ...a.lines.map((l) => h('tr', { class: l.total ? 'sum' : '' }, h('td', null, l.color ? h('span', { class: 'swatch', style: `background:${l.color}` }) : null, l.name), cell(int(l.volume)), tonnes ? cell(l.tonnes === null ? '–' : int(l.tonnes)) : null, graded ? cell(l.grade === null ? '–' : g3(l.grade)) : null)),
        off ? h('tr', null, h('td', null, 'No blocks here'), cell(int(a.missing)), tonnes ? cell('–') : null, graded ? cell('–') : null) : null)),
    a.held ? h('div', { class: 'hint' }, `Metal: ${a.held}`) : null,
    off ? h('div', { class: 'verdict warn' }, `${((a.missing / a.total) * 100).toFixed(1)}% of this ground has no blocks: it is above the surface or outside the model.`) : null);
}

function save(a: Answer) {
  const r = (v: number | null, d = 1) => (v === null ? '' : Number(v.toFixed(d)));
  download(`query ${a.title}.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['Counted in', 'RL', 'Material', 'Volume m3', 'Tonnes', `Grade${a.unit ? ` ${a.unit}` : ''}`], [...a.lines.map((l) => [a.title, a.span, l.name, r(l.volume), r(l.tonnes), r(l.grade, 4)]), ...(a.missing / a.total > 0.0005 ? [[a.title, a.span, 'No blocks here', r(a.missing), '', '']] : [])]));
}
