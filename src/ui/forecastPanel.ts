// Forecast: the rock and grade every planned hole should meet, read from block models along its path.
import { blocksAlong, meanOf, runsOf, type Piece } from '../core/forecast';
import { classOf, plannedToe } from '../core/mine';
import type { PlannedHole } from '../core/types';
import { classesOf, type Classes } from '../measure';
import { through } from '../models';
import { toCsv } from '../io/parse';
import { state, type ModelEntry } from '../state';
import { download, field, h, numInput, select } from './dom';

/** Null = the app picks. `target`: 'grade', or the name of a rock. */
const ask: { grade: string | null; rock: string | null; target: string | null; cut: { of: string; at: number } | null } = { grade: null, rock: null, target: null, cut: null };

interface Read { m: ModelEntry; k: Classes; values: Float32Array }
const read = (key: string | null): Read | null => { if (!key) return null; const i = key.indexOf('|'), base = state.builtModels().find((q) => q.id === key.slice(0, i)), m = base && through(base, key.slice(i + 1)); if (!m) return null; const k = classesOf(m); return { m, k, values: k.source(m).values }; };
const listed = (kind: 'grade' | 'geology') => state.builtModels().flatMap((m) => m.attrs.filter((a) => a.kind === kind).map((a) => ({ value: `${m.id}|${a.meta.field}`, label: `${m.name}, ${through(m, a.meta.field)?.meta?.label ?? a.meta.label}`, on: m.id === state.activeModelId && m.meta?.field === a.meta.field, near: m.id === state.activeModelId })));
const pick = (l: ReturnType<typeof listed>, want: string | null) => (want === '' ? null : l.find((q) => q.value === want) ?? l.find((q) => q.on) ?? l.find((q) => q.near) ?? l[0] ?? null)?.value ?? null;

export interface HoleForecast { hole: PlannedHole; hits: { from: number; to: number; grade: number | null }[]; metres: number; grade: number | null; rows: { from: number; to: number; rock: string | null; rockColor: string | null; band: string | null; bandColor: string | null; grade: number | null; hit: boolean }[]; known: number }
export function forecast(p: PlannedHole, g: Read | null, r: Read | null, target: string, cut: number): HoleForecast {
  const own = (q: Read | null) => (q ? blocksAlong(q.m.result!.grid, p) : []), gp = own(g), rp = own(r);
  // Both models are cut at the same depths, so every piece has one rock and one grade.
  const at = [...new Set([...gp, ...rp].flatMap((q) => [q.from, q.to]))].sort((a, b) => a - b).filter((v, i, l) => !i || v - l[i - 1] > 1e-6), both: { from: number; to: number; g: number; r: number }[] = [];
  let i = 0, j = 0;
  for (let n = 1; n < at.length; n++) {
    const m = (at[n] + at[n - 1]) / 2;
    while (i < gp.length && gp[i].to < m) i++;
    while (j < rp.length && rp[j].to < m) j++;
    both.push({ from: at[n - 1], to: at[n], g: gp[i]?.block ?? -1, r: rp[j]?.block ?? -1 });
  }
  const gradeOf = (q: (typeof both)[number]) => (g && q.g >= 0 ? g.values[q.g] : NaN), rockOf = (q: (typeof both)[number]) => (r && q.r >= 0 && r.values[q.r] >= 0 ? r.values[q.r] : -1);
  const isHit = (q: (typeof both)[number]) => (target === 'grade' ? gradeOf(q) >= cut : rockOf(q) >= 0 && r!.k.names[rockOf(q)] === target);
  const pieces: Piece[] = both.map((q, n) => ({ from: q.from, to: q.to, block: n })), vals = Float32Array.from(both, gradeOf), mean = (a: number, b: number) => meanOf(pieces.filter((q) => q.from >= a - 1e-9 && q.to <= b + 1e-9), vals).mean;
  const hits = runsOf(pieces, (n) => isHit(both[n])).filter((q) => q.is).map((q) => ({ from: q.from, to: q.to, grade: mean(q.from, q.to) }));
  const rows = runsOf(pieces, (n) => { const v = gradeOf(both[n]); return `${rockOf(both[n])}|${g && !Number.isNaN(v) ? classOf(g.k.breaks, v) : -1}|${isHit(both[n]) ? 1 : 0}`; }).map((q) => { const [a, b, hit] = q.is.split('|').map(Number); return { from: q.from, to: q.to, rock: a < 0 ? null : r!.k.names[a], rockColor: a < 0 ? null : r!.k.colors[a], band: b < 0 ? null : g!.k.names[b], bandColor: b < 0 ? null : g!.k.colors[b], grade: b < 0 ? null : mean(q.from, q.to), hit: hit === 1 }; });
  return { hole: p, hits, metres: hits.reduce((s, q) => s + q.to - q.from, 0), grade: meanOf(pieces, vals, (q) => isHit(both[q.block])).mean, rows, known: both.reduce((s, q) => s + (q.g >= 0 && !Number.isNaN(gradeOf(q)) || rockOf(q) >= 0 ? q.to - q.from : 0), 0) };
}

const m1 = (v: number) => String(Math.round(v * 10) / 10), g3 = (v: number | null) => (v === null ? '–' : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) >= 10 ? 1 : 2));

export function forecastPanel(again: () => void, place: () => void): HTMLElement {
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'The rock, grade and target depth each planned hole should meet, read from your block model along the hole.')));
  if (!state.planned.length) { el.append(h('div', { class: 'hint' }, 'There are no planned holes yet.'), h('button', { class: 'btn primary', onclick: place }, 'Place holes')); return el; }
  const grades = listed('grade'), rocks = listed('geology'), gk = pick(grades, ask.grade), rk = pick(rocks, ask.rock), g = read(gk), r = read(rk);
  if (!g && !r) { el.append(h('div', { class: 'hint' }, 'Open or build a block model first. The forecast is read from its blocks.')); return el; }
  const target = ask.target && ask.target !== 'grade' && r?.k.names.includes(ask.target) ? ask.target : g ? 'grade' : r!.k.names[0];
  const cut = ask.cut && ask.cut.of === gk ? ask.cut.at : g ? g.k.breaks[0] ?? 0 : 0, unit = g?.m.meta?.unit ? ` ${g.m.meta.unit}` : '';
  if (grades.length) el.append(field('Grade from', select([...grades, { value: '', label: 'None' }], gk ?? '', (v) => { ask.grade = v; again(); })));
  if (rocks.length) el.append(field('Rock from', select([...rocks, { value: '', label: 'None' }], rk ?? '', (v) => { ask.rock = v; again(); })));
  el.append(h('div', { class: target === 'grade' ? 'row2' : '' }, field('Target', select([...(g ? [{ value: 'grade', label: 'Grade' }] : []), ...(r?.k.names ?? []).map((n) => ({ value: n, label: n }))], target, (v) => { ask.target = v; again(); })), target === 'grade' ? field(`At or above${unit ? `,${unit}` : ''}`, numInput(cut, (v) => { ask.cut = { of: gk!, at: v }; again(); })) : null));
  const all = (state.drillPlan.length ? state.drillPlan : state.planned).map((p) => forecast(p, g, r, target, cut)), met = all.filter((q) => q.hits.length), metres = met.reduce((s, q) => s + q.metres, 0), what = target === 'grade' ? `${g3(cut)}${unit} or more` : target;
  const graded = met.filter((q) => q.grade !== null), mean = graded.length ? graded.reduce((s, q) => s + q.grade! * q.metres, 0) / graded.reduce((s, q) => s + q.metres, 0) : null;
  el.append(h('div', { class: `verdict ${met.length ? 'ok' : 'warn'}` }, met.length ? `${met.length} of ${all.length} ${all.length === 1 ? 'hole meets' : 'holes meet'} ${what}: ${m1(metres)} m in all${mean === null ? '' : `, ${g3(mean)}${unit} on average`}.` : `No planned hole meets ${what}.`));
  const sel = all.find((q) => q.hole.id === state.selectedPlanned) ?? null, num = (t: string) => h('td', { class: 'num' }, t);
  if (sel) {
    const t = plannedToe(sel.hole), rl = (d: number) => sel.hole.z + ((t[2] - sel.hole.z) * d) / sel.hole.depth, sw = (c: string | null) => (c ? h('span', { class: 'swatch', style: `background:${c}` }) : null);
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, sel.hole.name, h('button', { class: 'btn link', onclick: () => state.setTargets([]) }, 'All holes')),
      h('div', { class: 'hint' }, sel.hits.length ? `Target from ${m1(sel.hits[0].from)} m, at RL ${m1(rl(sel.hits[0].from))}${sel.hits.length > 1 ? `, in ${sel.hits.length} parts: ${sel.hits.map((q) => `${m1(q.from)} to ${m1(q.to)}`).join(', ')} m` : `, to ${m1(sel.hits[0].to)} m`}.` : 'Does not meet the target.'),
      h('table', { class: 'grid mini parts' }, h('thead', null, h('tr', null, h('th', { class: 'num' }, 'From'), h('th', { class: 'num' }, 'To'), r ? h('th', null, 'Rock') : null, g ? h('th', { class: 'num' }, unit.trim() || 'Grade') : null)),
        h('tbody', null, ...sel.rows.map((q) => h('tr', { class: q.hit ? 'hit' : '' }, num(m1(q.from)), num(m1(q.to)), r ? h('td', null, sw(q.rockColor), q.rock ?? 'Not in the model') : null, g ? h('td', { class: 'num', title: q.band ?? 'Not in the model' }, sw(q.bandColor), g3(q.grade)) : null))))));
  }
  el.append(h('table', { class: 'grid mini pick-rows' }, h('thead', null, h('tr', null, h('th', null, 'Hole'), h('th', { class: 'num' }, 'Target from, m'), h('th', { class: 'num' }, 'Target, m'), g ? h('th', { class: 'num' }, unit.trim() || 'Grade') : null)),
    h('tbody', null, ...all.slice(0, 500).map((q) => h('tr', { class: q === sel ? 'sel' : '', onclick: () => state.setTargets([{ kind: 'planned', id: q.hole.id }]) }, h('td', null, h('button', { class: 'btn link' }, q.hole.name)), num(q.hits.length ? m1(q.hits[0].from) : '–'), num(q.hits.length ? m1(q.metres) : '–'), g ? num(g3(q.grade)) : null)))));
  if (all.length > 500) el.append(h('div', { class: 'hint' }, `The first 500 of ${all.length} holes. The file has all of them.`));
  const blind = all.reduce((s, q) => s + Math.max(0, q.hole.depth - q.known), 0);
  if (blind > 0.5) el.append(h('div', { class: 'hint' }, `${m1(blind)} m of ${m1(all.reduce((s, q) => s + q.hole.depth, 0))} m go through ground without blocks. Nothing is forecast there.`));
  el.append(h('button', { class: 'btn', onclick: () => save(all, unit.trim(), !!g, !!r) }, 'Save forecast as CSV'),
    h('div', { class: 'hint' }, 'A forecast is only as good as the model. Close to the holes it was built from it is better than far away.'));
  return el;
}

function save(all: HoleForecast[], unit: string, g: boolean, r: boolean) {
  const n = (v: number | null, d = 2) => (v === null ? '' : Number(v.toFixed(d)));
  download('planned holes forecast.csv', toCsv(['HoleID', 'From', 'To', 'RL from', 'RL to', ...(r ? ['Rock'] : []), ...(g ? ['Material', `Grade${unit ? ` ${unit}` : ''}`] : []), 'Target'],
    all.flatMap((q) => { const t = plannedToe(q.hole), rl = (d: number) => q.hole.z + ((t[2] - q.hole.z) * d) / q.hole.depth; return q.rows.map((k) => [q.hole.name, n(k.from), n(k.to), n(rl(k.from)), n(rl(k.to)), ...(r ? [k.rock ?? ''] : []), ...(g ? [k.band ?? '', n(k.grade, 4)] : []), k.hit ? 'yes' : '']); })));
}
