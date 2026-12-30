// Modelling > Check model: does a model agree with the samples behind it?
import { int, r2 } from '../measure';
import { toGrid } from '../core/grid';
import type { CellValue } from '../core/types';
import { toCsv } from '../io/parse';
import { checkModelAsync } from '../model/client';
import { fitOf, type CheckResult, type Rows } from '../model/grade';
import type { ModelRequest } from '../model/engine';
import { columnOf, isModelOnly, type ModelAttr } from '../models';
import { state, type ModelEntry } from '../state';
import { groundOver, kindOf, partsOf, requestFor, samplesOf, signOf, type Plan, type Samples, type Settings } from '../ui/modelRequest';
import { short, svg, ticks } from '../ui/variogram';
import { download, fluid, fmt, h, select, toast } from '../ui/dom';
import { icon } from '../ui/icons';

/** What the user chose here. Anything that is no longer there falls back to what is on screen. */
const chosen = { model: '', field: '', from: '', wide: 0, holes: 'all' };
export interface CheckHost { redraw(): void; importModel(): void; buildModel(): void }

/** Dataset of holes a model from a file is compared with. */
const holesUsed = () => (state.holeSets.some((q) => q.id === chosen.holes && state.setCount(q.id)) ? chosen.holes : 'all');

interface Done { res: CheckResult; smp: Samples; req: ModelRequest; /** The settings or the data are no longer those of the model. */ stale: boolean }
const known = new WeakMap<Float32Array, { key: string; done?: Done; failed?: string }>();
let running: { key: string; cancel: () => void; pct: number; msg: string } | null = null;

const builtWith = (m: ModelEntry, ref: string): { p: Plan; s: Settings } | null => { const p = m.settings as Plan | null, s = p?.per?.[ref]; return !m.imported && s && state.field(ref) ? { p, s } : null; };

/** The samples and the question behind a grade column. A model from a file only has samples to compare with, not a way of estimating. */
function prepare(m: ModelEntry, a: ModelAttr, from: string): { smp: Samples; req: ModelRequest; cross: boolean; stale: boolean } {
  const grid = a.result.grid, own = from === a.meta.field ? builtWith(m, from) : null, surface = groundOver(grid);
  if (!own) {
    const lens = state.field(from)!.table.rows.slice(0, 5000).map((r) => r.to - r.from).filter((v) => v > 0).sort((x, y) => x - y);
    const s: Settings = { method: 'idw', composite: Math.max(1, lens[lens.length >> 1] ?? 2), neighbours: 1, maxDist: Math.max(15, state.holeSpacing() * 0.75, grid.dx), power: 2, aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, anisoSet: true, topCut: false, smooth: 0, composites: 0 };
    const smp = samplesOf(from, s.composite, { team: holesUsed(), holePrefix: '' });
    return { smp, req: requestFor(from, s, smp, grid, surface, null), cross: false, stale: false };
  }
  const { p, s } = own, parts = partsOf(s), r = a.result, smp = samplesOf(from, s.composite, p, s), rock = parts?.by.by === 'rock' ? m.attrs.find((q) => q.meta.field === parts.by.ref)?.result ?? null : null;
  const req = requestFor(from, s, smp, grid, surface, rock), stale = !!s.made && !s.made.endsWith(' demo') && s.made !== signOf(s, req);
  // The direction and variogram of the build, so the check looks at that model and does not search again.
  if (req.domains) for (const d of req.domains.list) { const q = r.domains?.find((x) => x.name === d.name); if (q) d.fit = fitOf(q.aniso, q.variogram); }
  else if (r.aniso) req.fit = fitOf(r.aniso, r.variogram);
  return { smp, req, cross: true, stale };
}

function start(m: ModelEntry, a: ModelAttr, from: string, key: string, redraw: () => void) {
  running?.cancel();
  const slot = { key, done: undefined as Done | undefined, failed: undefined as string | undefined };
  const mine = (running = { key, cancel: () => {}, pct: 0, msg: 'Collecting the samples' });
  setTimeout(() => { // the page first, so the user sees that something is happening
    if (running !== mine) return;
    try {
      const { smp, req, cross, stale } = prepare(m, a, from);
      const job = checkModelAsync({ req, values: a.result.values, cross }, (pct, msg) => { mine.pct = pct; mine.msg = msg; const bar = document.querySelector<HTMLElement>('.check-page .bar'), text = document.querySelector('.check-page .msg'); if (bar) bar.style.width = `${pct}%`; if (text) text.textContent = msg; });
      mine.cancel = job.cancel;
      job.promise.then((res) => { slot.done = { res, smp, req, stale }; }, (e) => { slot.failed = e instanceof Error ? e.message : String(e); }).finally(() => { if (running !== mine) return; running = null; known.set(a.result.values, slot); redraw(); });
    } catch (e) { running = null; slot.failed = e instanceof Error ? e.message : String(e); known.set(a.result.values, slot); redraw(); }
  }, 30);
}

const total = (v: Float64Array) => v.reduce((s, q) => s + q, 0);
const pct = (v: number) => { const t = Math.abs(v * 100).toFixed(1); return t === '0.0' ? '0.0%' : `${v > 0 ? '+' : '−'}${t}%`; };
const mean = (v: ArrayLike<number>) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; return v.length ? s / v.length : NaN; };

export function renderModelCheck(host: CheckHost): HTMLElement {
  const models = state.builtModels();
  if (!models.length) return h('div', { class: 'empty-state' }, h('div', { class: 'box' }, h('h3', null, 'No block models yet'), h('div', null, 'Build a model from your holes, or bring one in. This page then compares it with your samples.'),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn', onclick: () => host.importModel() }, 'Import a block model'), h('button', { class: 'btn primary', onclick: () => host.buildModel() }, 'Build a model'))));
  const m = models.find((q) => q.id === chosen.model) ?? models.find((q) => q.visible) ?? models[0];
  const a = m.attrs.find((q) => q.meta.field === chosen.field) ?? m.attrs.find((q) => q.meta.field === m.meta?.field && q.kind === 'grade') ?? m.attrs.find((q) => q.kind === 'grade') ?? m.attrs[0], page = h('div', { class: 'model-report check-page' });
  const same = state.fields().filter((f) => f.kind === (a.kind === 'grade' ? 'numeric' : 'categorical')), plain = (t: string) => t.toLowerCase().replace(/[^a-z0-9]/g, ''), name = plain(columnOf(a.meta.field));
  const from = same.find((f) => f.ref === chosen.from) ?? same.find((f) => f.ref === a.meta.field) ?? same.find((f) => plain(f.column) === name) ?? same.find((f) => plain(f.column).startsWith(name.slice(0, 2))) ?? same[0];
  const pick = (label: string, el: HTMLElement) => h('label', { class: 'area-filter' }, h('span', null, label), el);
  const bar = h('div', { class: 'report-bar' },
    pick('Model', select(models.map((q) => ({ value: q.id, label: q.name })), m.id, (v) => { chosen.model = v; chosen.field = ''; chosen.from = ''; host.redraw(); }, { 'aria-label': 'Model' })),
    pick('Column', select(m.attrs.map((q) => ({ value: q.meta.field, label: q.meta.label })), a.meta.field, (v) => { chosen.field = v; chosen.from = ''; host.redraw(); }, { 'aria-label': 'Column' })),
    !from || (from.ref === a.meta.field && !isModelOnly(a.meta.field) && builtWith(m, a.meta.field)) ? null : pick('Compare with', select(same.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })), from.ref, (v) => { chosen.from = v; host.redraw(); }, { 'aria-label': 'Compare with' })));
  const sets = state.holeSets.filter((q) => state.setCount(q.id));
  if (from && sets.length > 1 && !(from.ref === a.meta.field && builtWith(m, a.meta.field))) bar.append(pick('Holes', select([{ value: 'all', label: 'All holes' }, ...sets.map((q) => ({ value: q.id, label: q.name }))], holesUsed(), (v) => { chosen.holes = v; host.redraw(); }, { 'aria-label': 'Holes' })));
  page.append(bar);
  if (!from) { page.append(h('div', { class: 'empty' }, a.kind === 'grade' ? 'Import assays first: there are no samples to compare this grade with.' : 'Import logging first: there is nothing to compare these rock types with.')); return page; }
  if (a.kind !== 'grade') { page.append(rocks(m, a, from.ref)); return page; }
  const b = builtWith(m, from.ref), key = `${m.id}|${from.ref}|${state.dataVersion}|${b ? JSON.stringify(b.s) : holesUsed()}`, had = known.get(a.result.values);
  if (had?.key !== key) {
    if (running?.key !== key) start(m, a, from.ref, key, host.redraw);
    page.append(h('div', { class: 'progress' }, h('div', { class: 'bar', style: `width:${running?.pct ?? 0}%` }), h('span', { class: 'msg' }, running?.msg ?? '')));
    return page;
  }
  if (had.failed || !had.done) { page.append(h('div', { class: 'empty' }, `This model could not be checked: ${had.failed}`)); return page; }
  page.append(...grade(m, a, had.done, bar, host));
  return page;
}

function grade(m: ModelEntry, a: ModelAttr, { res, smp, req, stale }: Done, bar: HTMLElement, host: CheckHost): Node[] {
  const unit = a.meta.unit ? ` ${a.meta.unit}` : '', g = req.grid, [east] = res.rows, n = total(east.blocks), out: Node[] = [], show = (v: number) => (Number.isFinite(v) ? `${fmt(v, 3)}${unit}` : '–');
  if (stale) out.push(h('div', { class: 'warn' }, 'Your data or the settings changed after this model was built. Build it again before you rely on this page.'));
  if (!n) { out.push(h('div', { class: 'empty' }, 'No blocks of this model lie near these samples.')); return out; }
  const model = total(east.model) / n, near = total(east.near) / n, off = near ? model / near - 1 : NaN, far = Math.abs(off);
  const card = (title: string, value: string, text: string, state_: 'good' | 'fair' | 'bad' | '') => h('div', { class: `insight check ${state_}` }, h('div', { class: 'insight-title' }, title), h('div', { class: 'check-value' }, value), h('div', null, text));
  const cards = [card('Average grade', `${show(model)} in the model`, `${show(near)} in the samples, evened out for uneven drilling. The difference is ${pct(off)}${far < 0.05 ? ', which is small.' : far < 0.1 ? '. That is acceptable, but look where it happens below.' : '. That is a lot: look below at where it happens, and check the top cut and the direction.'}`, far < 0.05 ? 'good' : far < 0.1 ? 'fair' : 'bad')];
  const k = res.real.length;
  if (k > 10) {
    const mr = mean(res.real), mm = mean(res.made);
    let sxy = 0, sxx = 0, syy = 0, miss = 0;
    for (let i = 0; i < k; i++) { const x = res.real[i] - mr, y = res.made[i] - mm; sxy += x * y; sxx += x * x; syy += y * y; miss += Math.abs(res.real[i] - res.made[i]); }
    const corr = sxx && syy ? sxy / Math.sqrt(sxx * syy) : NaN, bias = mr ? mm / mr - 1 : NaN;
    cards.push(card('Hidden holes, on average', `${show(mm)} predicted`, `${show(mr)} was really there, a difference of ${pct(bias)}. Each hole was hidden in turn and predicted from the holes around it.`, Math.abs(bias) < 0.05 ? 'good' : Math.abs(bias) < 0.1 ? 'fair' : 'bad'));
    cards.push(card('Hidden holes, sample by sample', Number.isFinite(corr) ? `${Math.round(corr * 100)} out of 100` : '–', `${corr > 0.6 ? 'Neighbouring holes predict each other well.' : corr > 0.3 ? 'Neighbouring holes predict each other partly. Good for averages of large areas, less so for single blocks.' : 'Neighbouring holes hardly predict each other. Single blocks are not reliable: closer drilling, or the right direction, would help.'} Typical miss ${show(miss / k)}. This is the correlation: 100 is perfect, 0 is chance.`, corr > 0.6 ? 'good' : corr > 0.3 ? 'fair' : 'bad'));
  }
  out.push(h('div', { class: 'insight-grid' }, ...cards));

  const names = g.rot === undefined && a.result.grid.rot ? ['Along the rows of blocks', 'Across the rows of blocks', 'By level'] : ['West to east', 'South to north', 'By level'];
  const widths = [2, 5, 10, 20, 25, 50, 100, 200].filter((w) => w >= Math.min(g.dx, g.dz) && w < Math.max(g.nx * g.dx, g.ny * g.dy) / 2);
  bar.append(h('label', { class: 'area-filter' }, h('span', null, 'Slices'), select([{ value: '0', label: 'Automatic width' }, ...widths.map((w) => ({ value: String(w), label: `${w} m wide` }))], String(chosen.wide), (v) => { chosen.wide = +v; host.redraw(); }, { 'aria-label': 'Slice width' })), h('span', { class: 'spacer' }));
  const cut = res.rows.map((r) => slices(r, chosen.wide));
  bar.append(h('button', { class: 'btn small', onclick: () => download(`${m.name} ${columnOf(a.meta.field)} check.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['Direction', 'From', 'To', 'Model grade', 'Samples evened out', 'Plain sample average', 'Metres sampled'], cut.flatMap((q, i) => q.map((s): CellValue[] => [names[i], r2(s.lo), r2(s.hi), ...[s.model, s.near, s.raw].map((v) => (Number.isFinite(v) ? Number(v.toPrecision(5)) : null)), r2(s.metres)])))) }, icon('download', 13), 'Slices CSV'));
  out.push(h('div', { class: 'check-grid' }, ...cut.map((q, i) => h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, names[i]),
    h('div', { class: 'chart-key' }, h('span', { style: '--k:var(--s1)' }, 'Model'), h('span', { style: '--k:var(--s2)' }, 'Samples, evened out'), h('span', { style: '--k:var(--c-grid-2)' }, 'Metres sampled')),
    fluid((w) => swath(q, w, a.meta.unit, i === 2))))));
  out.push(h('div', { class: 'hint' }, `Each point is the average of one slice through the model. The two lines should rise and fall together; the model is normally a little smoother. They can part where few metres are sampled. "Evened out" gives each block the grade of its closest sample${req.topCut || req.topCutShare ? ', after the top cut' : ''}.`));

  if (a.result.domains?.length && res.part.length) {
    const rowsOf = a.result.domains.map((d) => { const i = res.names.indexOf(d.name), r: number[] = [], p: number[] = []; res.part.forEach((q, j) => { if (q === i) { r.push(res.real[j]); p.push(res.made[j]); } }); return h('tr', null, h('td', null, d.name), h('td', { class: 'num' }, int(d.samples)), h('td', { class: 'num' }, show(d.blocks ? d.mean : NaN)), h('td', { class: 'num' }, show(mean(r))), h('td', { class: 'num' }, show(mean(p)))); });
    out.push(h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, 'Each part on its own'), h('div', { class: 'table-scroll short' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Part'), ...['Samples', 'Model grade', 'Hidden holes, really', 'Hidden holes, predicted'].map((t) => h('th', { class: 'num' }, t)))), h('tbody', null, ...rowsOf)))));
  }
  if (k > 10) {
    const by = new Map<number, { r: number; p: number; n: number }>();
    res.sample.forEach((s, i) => { const q = by.get(smp.hole[s]) ?? { r: 0, p: 0, n: 0 }; q.r += res.real[i]; q.p += res.made[i]; q.n++; by.set(smp.hole[s], q); });
    const holes = [...by].map(([i, q]) => ({ id: smp.ids[i], n: q.n, real: q.r / q.n, made: q.p / q.n })).sort((x, y) => Math.abs(y.made - y.real) * Math.sqrt(y.n) - Math.abs(x.made - x.real) * Math.sqrt(x.n));
    out.push(h('div', { class: 'check-grid two' },
      h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, 'Hidden holes: real against predicted'), fluid((w) => cloud(res, smp, Math.min(w, 460), a.meta.unit)), h('div', { class: 'hint' }, `${k.toLocaleString('en-US')} samples${k > 2000 ? ', 2,000 of them drawn' : ''}. On the line the prediction is exact. High samples normally come out lower and low ones higher.${res.alone ? ` ${res.alone.toLocaleString('en-US')} samples have no other hole within reach and are left out.` : ''}`)),
      h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, 'Holes that surprise their neighbours', h('span', { class: 'spacer' }), h('button', { class: 'btn small', onclick: () => download(`${m.name} ${columnOf(a.meta.field)} hidden holes.csv`.replace(/[^\w.\- ]+/g, ''), toCsv(['Hole', 'Samples', 'Real average', 'Predicted average', 'Difference'], holes.map((q) => [q.id, q.n, ...[q.real, q.made, q.made - q.real].map((v) => Number(v.toPrecision(5)))]))) }, icon('download', 13), 'CSV')),
        h('div', { class: 'table-scroll short' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Hole'), ...['Samples', 'Real', 'Predicted'].map((t) => h('th', { class: 'num' }, t)))), h('tbody', null, ...holes.slice(0, 100).map((q) => { const tr = h('tr', { title: 'Select this hole' }, h('td', null, q.id), h('td', { class: 'num' }, String(q.n)), h('td', { class: 'num' }, fmt(q.real, 3)), h('td', { class: 'num' }, fmt(q.made, 3))); tr.addEventListener('click', () => { state.select(q.id); toast(`${q.id} is selected`, 'info', 2000); }); return tr; })))),
        h('div', { class: 'hint' }, 'Largest surprises first. Look at these for a wrong survey, a wrong lab value, or real geology the model misses.'))));
  } else if (!builtWith(m, a.meta.field)) out.push(h('div', { class: 'hint' }, 'Predicting hidden holes works only for models built here, because the app has to know how the grade was estimated.'));
  return out;
}

interface Slice { lo: number; hi: number; model: number; near: number; raw: number; metres: number }
/** Rows of blocks joined into slices of a handy width. */
function slices(r: Rows, wide: number): Slice[] {
  let a = r.blocks.findIndex((v) => v > 0), b = r.blocks.length - 1;
  while (b > a && !r.blocks[b]) b--;
  if (a < 0) return [];
  const span = (b - a + 1) * r.step, want = wide || [1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 500, 1000].find((w) => span / w <= 30) || span / 30, per = Math.max(1, Math.round(want / r.step)), out: Slice[] = [];
  for (let i = Math.floor(a / per) * per; i <= b; i += per) {
    const s = (v: Float64Array) => { let q = 0; for (let j = i; j < Math.min(i + per, v.length); j++) q += v[j]; return q; }, n = s(r.blocks), w = s(r.metres);
    out.push({ lo: r.from + i * r.step, hi: r.from + (i + per) * r.step, model: n ? s(r.model) / n : NaN, near: n ? s(r.near) / n : NaN, raw: w ? s(r.sample) / w : NaN, metres: w });
  }
  return out;
}

function swath(q: Slice[], W: number, unit: string, level: boolean): SVGSVGElement {
  const H = 210, L = 44, B = 20, S = 34, el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Model and samples ${level ? 'by level' : 'slice by slice'}` });
  if (!q.length) return el;
  const lo = q[0].lo, hi = q[q.length - 1].hi, top = Math.max(...q.flatMap((s) => [s.model, s.near]).filter(Number.isFinite), 1e-9) * 1.08, most = Math.max(...q.map((s) => s.metres), 1), floor = H - B - S - 8;
  const X = (v: number) => L + ((v - lo) / (hi - lo)) * (W - L - 10), Y = (v: number) => floor - (v / top) * (floor - 14);
  for (const t of ticks(0, top, 4)) el.append(svg('line', { x1: L, x2: W - 10, y1: Y(t), y2: Y(t), class: 'axis', opacity: t ? 0.5 : 1 }), svg('text', { x: L - 5, y: Y(t) + 4, 'text-anchor': 'end', class: 'tick' }, short(t)));
  el.append(svg('text', { x: L, y: 9, class: 'tick' }, unit));
  for (const t of ticks(lo, hi, Math.max(2, Math.floor(W / 110)))) if (X(t) < W - 24) el.append(svg('text', { x: X(t), y: H - 5, 'text-anchor': 'middle', class: 'tick' }, String(Math.round(t))));
  for (const s of q) { const t = (s.metres / most) * S; if (t > 0) el.append(svg('rect', { x: X(s.lo) + 1, y: H - B - t, width: Math.max(1, X(s.hi) - X(s.lo) - 2), height: t, class: 'bars' })); }
  for (const [k, cls] of [['near', 's2'], ['model', 's1']] as const) {
    let d = '', on = false;
    for (const s of q) { const v = s[k]; if (!Number.isFinite(v)) { on = false; continue; } d += `${on ? 'L' : 'M'}${X((s.lo + s.hi) / 2).toFixed(1)},${Y(v).toFixed(1)}`; on = true; }
    el.append(svg('path', { d, class: cls }));
    for (const s of q) if (Number.isFinite(s[k])) el.append(svg('circle', { cx: X((s.lo + s.hi) / 2), cy: Y(s[k]), r: 2.5, class: `d${cls[1]}` }));
  }
  for (const s of q) {
    const hit = svg('rect', { x: X(s.lo), y: 0, width: X(s.hi) - X(s.lo), height: H - B, class: 'hit' });
    hit.append(svg('title', {}, `${level ? 'RL ' : ''}${r2(s.lo)} to ${r2(s.hi)} m\nModel ${fmt(s.model, 3)} ${unit}\nSamples, evened out ${fmt(s.near, 3)} ${unit}\nPlain sample average ${Number.isFinite(s.raw) ? `${fmt(s.raw, 3)} ${unit}` : 'none here'}\n${int(s.metres)} m sampled`));
    el.append(hit);
  }
  return el;
}

function cloud(res: CheckResult, smp: Samples, W: number, unit: string): SVGSVGElement {
  const S = Math.max(240, W), L = 44, B = 34, el = svg('svg', { viewBox: `0 0 ${S} ${S}`, class: 'chart', style: `max-width:${S}px`, role: 'img', 'aria-label': 'Real grade of each hidden sample against its prediction' }), sorted = Array.from(res.real).sort((a, b) => a - b), top = Math.max(sorted[Math.floor(sorted.length * 0.99)], 1e-9) * 1.1;
  const X = (v: number) => L + (Math.min(v, top) / top) * (S - L - 10), Y = (v: number) => S - B - (Math.min(v, top) / top) * (S - B - 10), step = Math.max(1, res.real.length / 2000);
  for (const t of ticks(0, top, 4)) el.append(svg('line', { x1: L, x2: S - 10, y1: Y(t), y2: Y(t), class: 'axis', opacity: t ? 0.5 : 1 }), svg('text', { x: L - 5, y: Y(t) + 4, 'text-anchor': 'end', class: 'tick' }, short(t)), svg('text', { x: X(t), y: S - B + 14, 'text-anchor': 'middle', class: 'tick' }, short(t)));
  for (let q = 0; q < res.real.length; q += step) { const i = Math.floor(q), c = svg('circle', { cx: X(res.real[i]), cy: Y(res.made[i]), r: 2.6, class: 'd1', opacity: 0.45 }); c.append(svg('title', {}, `${smp.ids[smp.hole[res.sample[i]]]}: real ${fmt(res.real[i], 3)}, predicted ${fmt(res.made[i], 3)} ${unit}`)); el.append(c); }
  el.append(svg('line', { x1: X(0), y1: Y(0), x2: X(top), y2: Y(top), class: 'cut' }), svg('text', { x: (S + L) / 2, y: S - 4, 'text-anchor': 'middle', class: 'tick' }, `Real grade${unit ? `, ${unit}` : ''}`), svg('text', { x: 10, y: (S - B) / 2, 'text-anchor': 'middle', class: 'tick', transform: `rotate(-90 10 ${(S - B) / 2})` }, `Predicted${unit ? `, ${unit}` : ''}`));
  return el;
}

/** Rock types: how much of each was logged and modelled, and how often the block at a sample is the rock that was logged there. */
function rocks(m: ModelEntry, a: ModelAttr, from: string): HTMLElement {
  if (kindOf(from) !== 'geology') return h('div');
  const b = from === a.meta.field ? builtWith(m, from) : null, smp = samplesOf(from, b?.s.composite ?? 2, b?.p ?? { team: holesUsed(), holePrefix: '' }), r = a.result, g = r.grid;
  const names = [...new Set([...smp.cats, ...r.categories])], tally = names.map(() => ({ logged: 0, right: 0, met: 0, blocks: 0 })), at = new Map(names.map((n, i) => [n, i]));
  for (const v of r.values) if (v >= 0) { const t = tally[at.get(r.categories[v]) ?? -1]; if (t) t.blocks++; }
  for (let i = 0; i < smp.vals.length; i++) {
    const t = tally[at.get(smp.cats[smp.vals[i]])!], [x, y] = toGrid(g, smp.xs[i], smp.ys[i]), ix = Math.round((x - g.ox) / g.dx), iy = Math.round((y - g.oy) / g.dy), iz = Math.round((smp.zs[i] - g.oz) / g.dz);
    t.logged += smp.len[i];
    if (ix < 0 || iy < 0 || iz < 0 || ix >= g.nx || iy >= g.ny || iz >= g.nz) continue;
    const v = r.values[(iz * g.ny + iy) * g.nx + ix];
    if (!(v >= 0)) continue;
    t.met += smp.len[i];
    if (r.categories[v] === smp.cats[smp.vals[i]]) t.right += smp.len[i];
  }
  const sum = (k: 'logged' | 'right' | 'met' | 'blocks') => tally.reduce((s, t) => s + t[k], 0), share = (v: number, of: number) => (of ? `${((v / of) * 100).toFixed(1)}%` : '–'), all = sum('right') / sum('met');
  return h('div', null,
    h('div', { class: 'insight-grid' }, h('div', { class: `insight check ${all > 0.9 ? 'good' : all > 0.75 ? 'fair' : 'bad'}` }, h('div', { class: 'insight-title' }, 'Blocks that match the logging'), h('div', { class: 'check-value' }, share(sum('right'), sum('met'))), h('div', null, 'Of the logged metres inside the model, this much lies in a block of the same rock type. Blocks at a contact hold two rocks, so it is never quite 100%.'))),
    h('div', { class: 'table-scroll' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, h('th', null, 'Rock type'), ...['Logged, m', 'Share of logging', 'Share of model', 'Matches'].map((t) => h('th', { class: 'num' }, t)))),
      h('tbody', null, ...names.map((n, i) => { const t = tally[i]; return h('tr', null, h('td', null, n), h('td', { class: 'num' }, int(t.logged)), h('td', { class: 'num' }, share(t.logged, sum('logged'))), h('td', { class: 'num' }, share(t.blocks, sum('blocks'))), h('td', { class: 'num' }, share(t.right, t.met))); })))),
    h('div', { class: 'hint' }, 'The two shares need not be equal, because holes are usually drilled closer together in the ore. A rock type that is logged but hardly in the model is worth a look.'));
}
