// Simple schedule: which benches of a pit are dug in which month or year, and what the plant gets out of it.
import { layerBounds } from '../core/layers';
import { mapKey, modelKey } from '../core/arrange';
import { cellsOf, columnsAt, cutoffOf, floorOf, ontoModel, pitFaces, type Cells, type Money, type WorkGrid } from '../core/pitLimit';
import { enoughTotal, orderOf, periodName, PER_YEAR, presentValue, schedule, tidy, usualOre, type Dig, type Limits, type Order, type Schedule, type Unit } from '../core/schedule';
import type { SchedulePlan } from '../core/types';
import { toCsv } from '../io/parse';
import { r2 } from '../measure';
import { state, type ModelEntry } from '../state';
import { download, field, fluid, h, numInput, select, toast } from './dom';
import { hasDensity } from './queryPanel';
import { surfaces } from './surveysPanel';
import { keepUndo } from './undo';
import { svg } from './variogram';
import { barKey, bars, cash, densityField, g3, gradeAttr, grounds, groundOf, hideLayer, lineOver, modelOf, moneyOf, mt, pitBusy, pitDone, pitName, plainLabel, planOf, putColumn, putSurface, rockDensity, runPits, sampler, stale, unitOf, wallsOf, WHEN, workOn, type PitHost } from './pitPanel';

/** A pit that can be put in time: the best pit limit, or a surface somebody designed. */
interface Pit { key: string; name: string; model: ModelEntry; work: WorkGrid; top: Float64Array; cells: Cells; floor?: Float64Array; stage: Uint8Array; /** What each stage is, in words. */ stages: string[]; money: Money | null; cutoff: number; units: string[]; names: string[]; /** The design goes below or beside the blocks. */ out: boolean }

const WORD: Record<Unit, string> = { month: 'month', quarter: 'quarter', year: 'year' };
/** Period the user looks at, from 0, and whether the 3D view follows it. */
let on = -1, follow = false, of = '';

const nextMonth = () => { const d = new Date(); return `${d.getFullYear() + (d.getMonth() === 11 ? 1 : 0)}-${String(((d.getMonth() + 1) % 12) + 1).padStart(2, '0')}`; };

let built: { key: unknown[]; pit: Pit } | null = null;
const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((v, i) => v === b[i]);
function once(key: unknown[], make: () => Pit | null): Pit | null {
  if (built && same(built.key, key)) return built.pit;
  const pit = make();
  if (pit) built = { key, pit };
  return pit;
}

/** Numbers of the pits that make about equal steps in tonnes up to the chosen one. */
export function stagePits(tonnes: number[], last: number, stages: number): number[] {
  const all = tonnes[last - 1], out: number[] = [];
  for (let s = 1; s < stages; s++) {
    const want = (all * s) / stages;
    let best = 0;
    for (let n = 1; n < last; n++) if (tonnes[n - 1] > 0 && (!best || Math.abs(tonnes[n - 1] - want) < Math.abs(tonnes[best - 1] - want))) best = n;
    // A step smaller than a twentieth of the pit is not worth a stage.
    if (best && all - tonnes[best - 1] > all / 20 && tonnes[best - 1] - (out.length ? tonnes[out[out.length - 1] - 1] : 0) > all / 20) out.push(best);
  }
  return [...out, last];
}

function fromBest(stages: number): Pit | null {
  const got = pitDone();
  if (!got || !got.pit) return null;
  const { d, pit } = got, r = d.r;
  return once([r, pit, stages], () => {
    const nums = stagePits(r.stats.map((s) => s.ore + s.waste), pit, stages), of = new Uint8Array(r.shares.length + 1);
    for (let n = 1; n <= pit; n++) of[n] = nums.findIndex((q) => n <= q) + 1;
    return { key: `best${pit}`, name: pitName(r, pit), model: d.model, work: r.work, top: r.top, cells: r.cells, stage: r.pit.map((n) => of[n]), stages: nums.map((n) => pitName(r, n)), money: d.money, cutoff: 0, units: d.units, names: d.names, out: false };
  });
}
function fromSurface(m: ModelEntry, id: string, cutoff: number): Pit | string {
  const s = surfaces().find((q) => q.id === id), p = planOf(m), rock = rockDensity(m), a = p.products[0] && gradeAttr(m, p.products[0].field);
  if (!s || !a) return 'That surface is no longer in the project.';
  if (!rock) return 'Write the density, so that volumes become tonnes.';
  const g = m.attrs[0].result.grid, ground = groundOf(m, p), raw = s.kind === 'dem' ? s.z : s.xyz;
  if (ground === id) return 'This surface is also the ground today. Choose another ground.';
  const under = surfaces().find((q) => q.id === ground), pit = once([raw, a.result.values, m.density, rock, ground, under && (under.kind === 'dem' ? under.z : under.xyz), cutoff], () => {
    const b = layerBounds(s), w = workOn(m, ground, () => false, wallsOf(p), null, [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]);
    if (!w) return null;
    const k = w.work.grid, floor = columnsAt(k, sampler(s, Math.min(g.dx, g.dy) / 2)), cells = cellsOf({ model: g, work: w.work, grades: [a.result.values], density: m.density && hasDensity(m) ? m.density : null, rock, top: w.top, floor }), bottom = k.oz - k.dz / 2;
    return { key: id, name: s.name, model: m, work: w.work, top: w.top, cells, floor, stage: Uint8Array.from(cells.tonnes, (t) => +(t > 0)), stages: [s.name], money: null, cutoff, units: [unitOf(a) ?? p.products[0].unit ?? a.meta.unit ?? ''], names: [plainLabel(a)], out: floor.some((z, i) => z < bottom - 0.01 && z < w.top[i]) };
  });
  if (!pit) return 'The ground or the pit could not be read over this model.';
  return pit.stage.some((v) => v) ? pit : 'Nothing lies between this surface and the ground today. Choose the pit after digging here, and the ground before it.';
}

interface Plan { pit: Pit; dig: Dig; order: Order; unit: Unit; start: string; ore: number; total: number; ideaOre: number; ideaTotal: number; limits: Limits; s: Schedule; names: string[]; now: number | null }
let last: { key: unknown[]; plan: Plan } | null = null, orders: { key: unknown[]; dig: Dig; order: Order } | null = null, ideas: { key: unknown[]; total: number } | null = null;
/** The app's own choices are the ones a user can leave alone: about Taylor's life for the ore, and just enough rock to keep the plant fed. */
function planned(pit: Pit, q: SchedulePlan | undefined): Plan {
  const b = state.benching, from = q?.from ?? 0, key = [pit, b.height, b.base, from];
  if (!orders || !same(orders.key, key)) {
    const dig: Dig = { grid: pit.work.grid, cells: pit.cells, top: pit.top, stage: pit.stage, stages: pit.stages.length, money: pit.money, cutoff: pit.cutoff };
    orders = { key, dig, order: orderOf(dig, { height: b.height, base: b.base, flitches: 1 }, from) };
  }
  const { dig, order } = orders, yearly = usualOre(order.oreTotal), life = yearly > 0 ? order.oreTotal / yearly : 1, unit = q?.unit ?? (life <= 4 ? 'month' : life <= 12 ? 'quarter' : 'year'), start = q?.start ?? nextMonth(), k = PER_YEAR[unit];
  const ideaOre = tidy(yearly / k), ore = q?.ore === 0 ? Infinity : q?.ore ?? ideaOre, ik = [order, ore];
  if (!ideas || !same(ideas.key, ik)) ideas = { key: ik, total: order.oreTotal > 0 && Number.isFinite(ore) ? enoughTotal(dig, order, ore) : tidy(order.total / Math.max(1, (0.2 * order.total ** 0.25) * k)) };
  const ideaTotal = ideas.total, total = q?.total || ideaTotal, rate = (q?.rate ?? 8) / 100, lk = [order, unit, start, ore, total, rate, JSON.stringify(q?.own ?? null)];
  if (last && same(last.key, lk)) return last.plan;
  const limits: Limits = { ore: ore > 0 ? ore : Infinity, total, ...(q?.own ? { own: q.own as Limits['own'] } : {}) }, s = schedule(dig, order, limits);
  const plan: Plan = { pit, dig, order, unit, start, ore, total, ideaOre, ideaTotal, limits, s, names: s.periods.map((_, i) => periodName(start, unit, i)), now: pit.money ? presentValue(s.periods.map((v) => v.value), unit, rate) : null };
  last = { key: lk, plan };
  return plan;
}

/** Rows are benches, columns are periods; the filled part of a box is the ore in it. */
function benchChart(p: Plan, pick: (i: number) => void): HTMLElement {
  const s = p.s, nb = s.benches.length, np = s.periods.length, by = new Map<number, { t: number; o: number; st: Set<number> }>();
  for (const q of s.parcels) { const id = q.period * nb + q.bench, c = by.get(id) ?? { t: 0, o: 0, st: new Set<number>() }; c.t += q.tonnes; c.o += q.ore; c.st.add(q.stage); by.set(id, c); }
  const row = Math.max(5, Math.min(14, 260 / nb)), T = 4, H = T + nb * row + 18;
  return fluid((W) => {
    const L = 40, step = (W - L - 4) / np, el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Benches mined in each period' }), every = Math.ceil(13 / row);
    s.benches.forEach((b, i) => { if (i % every === 0) el.append(svg('line', { x1: L, x2: W - 4, y1: T + i * row, y2: T + i * row, class: 'axis', opacity: 0.5 }), svg('text', { x: L - 5, y: T + i * row + row / 2 + 3, 'text-anchor': 'end', class: 'tick' }, r2(b.lo))); });
    if (on >= 0) el.append(svg('rect', { x: L + on * step, y: T, width: step, height: nb * row, class: 'col-on' }));
    const gap = step > 6 ? 1 : 0;
    for (const [id, c] of by) {
      const i = Math.floor(id / nb), b = id % nb, x = L + i * step + gap / 2, y = T + b * row + 0.5, w = Math.max(0.8, step - gap), t = row - 1, share = Math.min(1, c.o / c.t);
      const g = svg('g', { class: 'box' });
      g.append(svg('title', {}, `${p.names[i]}, bench ${r2(s.benches[b].lo)}${p.pit.stages.length > 1 ? `, stage ${[...c.st].sort().join(' and ')}` : ''}: ${mt(c.o)} ore, ${mt(c.t - c.o)} waste`), svg('rect', { x, y, width: w, height: t, class: 'waste' }));
      if (share > 0) g.append(svg('rect', { x, y: y + t * (1 - share), width: w, height: t * share, class: 'ore' }));
      g.addEventListener('click', () => pick(i));
      el.append(g);
    }
    const label = (i: number, anchor: string, x: number) => el.append(svg('text', { x, y: H - 5, 'text-anchor': anchor, class: 'tick' }, p.names[i]));
    if (np > 1) { label(0, 'start', L); label(np - 1, 'end', W - 4); } else label(0, 'middle', (W + L) / 2);
    return el;
  }, H);
}

function showAt(host: PitHost, p: Plan, i: number, fit: boolean) {
  const f = floorOf(p.pit, (c) => p.s.when[c] > 0 && p.s.when[c] <= i + 1, p.pit.floor), xyz = pitFaces(p.pit.work.grid, f.z, f.any), q = state.project!.schedule ?? base(p);
  if (!xyz) return;
  const had = state.mapLayers.some((l) => l.id === q.layer), name = `Pit at the end of ${p.names[i]}`, id = putSurface(q.layer, name, xyz, '#c9b36e', 'Schedule', p.pit.work.grid.dz), home = state.layerOf(modelKey(p.pit.model.id));
  state.project!.schedule = { ...q, layer: id };
  hideLayer(state.project!.pit?.layer); if (p.pit.floor) hideLayer(p.pit.key);
  if (!had && home) state.putIn([mapKey(id)], home.id);
  state.emit('layers');
  keepUndo(name);
  if (fit) host.show(id);
}
const base = (p: Plan | null): SchedulePlan => ({ unit: p?.unit ?? 'month', start: p?.start ?? nextMonth(), stages: 2, from: 0, rate: 8 });

export function schedulePanel(host: PitHost): HTMLElement {
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Which benches are mined when, and how much ore, waste and grade that gives.')));
  const m = modelOf(state.project!.pit);
  if (!m) { el.append(h('div', { class: 'hint' }, 'Open or build a block model with grades first.')); return el; }
  const q = state.project!.schedule, list = grounds(m).filter((s) => s.id !== groundOf(m, planOf(m))), id = q?.pit && list.some((s) => s.id === q.pit) ? q.pit : '';
  let plan: Plan | null = null;
  const set = (patch: Partial<SchedulePlan>) => { state.project!.schedule = { ...(state.project!.schedule ?? base(plan)), ...patch }; state.touch(); host.again(); };
  if (list.length) el.append(field('Pit', select([{ value: '', label: 'Best pit limit' }, ...list.map((s) => ({ value: s.id, label: s.name }))], id, (v) => { on = -1; follow = false; set({ pit: v || undefined, ore: undefined, total: undefined, own: undefined }); })));

  // ---------- The pit ----------
  const pp = planOf(m), first = pp.products[0], a = first && gradeAttr(m, first.field), busy = pitBusy(host);
  let pit: Pit | null = null;
  if (!id) {
    const got = pitDone();
    if (busy) { el.append(busy); return el; }
    if (!got || !got.pit) {
      el.append(h('div', { class: 'hint' }, got ? 'No pit pays at these prices and costs.' : 'The schedule starts from the best pit for your prices and costs.'), pp.example ? h('div', { class: 'verdict warn' }, 'The prices and costs are still examples.') : '',
        h('button', { class: 'btn primary', disabled: !!got, onclick: () => runPits(host) }, 'Find the best pit'), h('button', { class: 'btn', onclick: () => host.open('pit') }, 'Prices, costs and wall angles'));
      return el;
    }
    if (stale(got.d)) el.append(h('div', { class: 'verdict warn' }, 'Something changed since the best pit was worked out.'), h('button', { class: 'btn primary', onclick: () => runPits(host) }, 'Find the best pit again'));
    pit = fromBest(q?.stages ?? 2);
  } else {
    const idea = first && a && unitOf(a) && !pp.example ? cutoffOf(moneyOf(m, pp), moneyOf(m, pp).products[0]) : 0, cut = q?.cutoff ?? (Number.isFinite(idea) ? tidy(idea) : 0), read = fromSurface(m, id, cut);
    const grades = m.attrs.filter((x) => x.kind === 'grade');
    el.append(grades.length > 1 && a ? field('Grade', select(grades.map((x) => ({ value: x.meta.field, label: x.meta.label })), a.meta.field, (v) => { const n = planOf(m); state.project!.pit = { ...n, products: [n.products.find((o) => o.field === v) ?? { field: v, price: 0, per: 't', selling: 0, recovery: 90 }, ...n.products.filter((o) => o.field !== v && o.price > 0)] }; set({ cutoff: undefined }); })) : '',
      field(`Lowest ore grade${a?.meta.unit ? `, ${a.meta.unit}` : ''}`, numInput(cut, (v) => set({ cutoff: Math.max(0, v) }), { min: '0' }), cut ? undefined : 'With 0, all rock with a grade is ore.'), densityField(m, host.again));
    if (typeof read === 'string') { el.append(h('div', { class: 'verdict warn' }, read)); return el; }
    pit = read;
  }
  if (!pit) return el;
  const p = (plan = planned(pit, q)), s = p.s, n = s.periods.length, word = WORD[p.unit], unit = pit.units[0], mill = (i: number, k: number) => (s.periods[i].ore > 0 ? s.periods[i].metal[k] / s.periods[i].ore : null);
  if (of !== pit.key || on >= n) { of = pit.key; on = -1; follow = false; }
  const pick = (i: number) => { on = i === on ? -1 : i; if (on >= 0 && follow) showAt(host, p, on, false); host.again(); document.querySelector('.period-card')?.scrollIntoView({ block: 'nearest' }); };

  // ---------- The answer ----------
  if (!n) { el.append(h('div', { class: 'verdict warn' }, 'There is nothing to mine in this pit.')); return el; }
  const ore = s.periods.reduce((t, v) => t + v.ore, 0), waste = s.periods.reduce((t, v) => t + v.waste, 0), years = n / PER_YEAR[p.unit], fact = (k: string, v: string) => [h('span', null, k), h('b', null, v)], title = (i: number) => { const v = s.periods[i]; return `${p.names[i]}: ${mt(v.ore)} ore${v.ore > 0 ? ` at ${g3(mill(i, 0)!)} ${unit}` : ''}, ${mt(v.waste)} waste`; };
  el.append(h('div', { class: 'card-title' }, pit.name), h('div', { class: 'facts' }, ...fact('Mined in', `${n} ${word}${n > 1 ? 's' : ''}${p.unit === 'year' || years < 1.5 ? '' : `, ${years.toFixed(1)} years`}`), ...fact('Ends', p.names[n - 1]), ...fact('Ore', mt(ore)), ...pit.names.flatMap((l, k) => (ore > 0 ? fact(`${l} at the plant`, `${g3(s.periods.reduce((t, v) => t + v.metal[k], 0) / ore)} ${pit.units[k]}`) : [])), ...fact('Waste', mt(waste)), ...(p.now === null ? [] : [...fact('Earns', cash(s.periods.reduce((t, v) => t + v.value, 0))), ...fact(`Worth today at ${q?.rate ?? 8}% a year`, cash(p.now))])));
  if (pit.money && pp.example) el.append(h('div', { class: 'verdict warn' }, 'The prices and costs are still examples.'));
  if (s.cut) el.append(h('div', { class: 'verdict warn' }, `Not everything fits in ${n} ${word}s. Move more each ${word}, or use longer periods.`));
  const all = s.periods.map((v, i) => ({ name: p.names[i], ore: v.ore, waste: v.waste, title: title(i) }));
  el.append(h('div', { class: 'chart-title' }, `Ore and waste each ${word}`), barKey(all), bars(all, on, pick, `Ore and waste each ${word}`),
    ore > 0 ? h('div', { class: 'chart-title' }, `${pit.names[0]} at the plant${unit ? `, ${unit}` : ''}`) : '', ore > 0 ? lineOver(s.periods.map((_, i) => ({ v: mill(i, 0), title: title(i) })), 'Grade at the plant', 70) : '',
    h('div', { class: 'chart-title' }, 'Benches mined, by floor RL'), h('div', { class: 'sched-benches' }, benchChart(p, pick)));

  // ---------- One period ----------
  if (on >= 0) {
    const v = s.periods[on], own = q?.own?.[on] ?? {}, box = (label: string, k: 'ore' | 'total', usual: number) => {
      const i = h('input', { type: 'number', min: '0', step: 'any', value: own[k] === undefined ? '' : String(own[k]), placeholder: Number.isFinite(usual) ? String(Math.round(usual)) : 'No limit' });
      i.addEventListener('change', () => { const t = parseFloat(i.value), next = { ...own }; if (t >= 0) next[k] = t; else delete next[k]; const o = { ...(state.project!.schedule?.own ?? {}) }; if (Object.keys(next).length) o[on] = next; else delete o[on]; set({ own: Object.keys(o).length ? o : undefined }); });
      return field(label, i);
    };
    const go = (d: number, label: string) => h('button', { class: 'btn small', disabled: on + d < 0 || on + d >= n, onclick: () => pick(on + d) }, label);
    el.append(h('div', { class: 'form-card period-card' }, h('div', { class: 'card-title' }, p.names[on], h('button', { class: 'btn link', onclick: () => pick(on) }, 'Close')),
      h('div', { class: 'facts plain' }, ...fact('Ore', mt(v.ore)), ...pit.names.flatMap((l, k) => (v.ore > 0 ? fact(`${l} at the plant`, `${g3(mill(on, k)!)} ${pit!.units[k]}`) : [])), ...fact('Waste', mt(v.waste)), ...(v.from < 0 ? [] : fact('Benches', benchText(p, on))), ...(pit.money ? fact('Earns', cash(v.value)) : [])),
      h('div', { class: 'row2' }, go(-1, 'Previous'), go(1, 'Next')), h('button', { class: 'btn', onclick: () => { follow = true; showAt(host, p, on, true); host.again(); } }, 'Show the pit at its end'),
      h('div', { class: 'row2' }, box('Most ore here, t', 'ore', p.limits.ore), box('Most rock here, t', 'total', p.limits.total)), h('div', { class: 'hint' }, `Only for this ${word}. Write 0 to stop, or leave empty to do as in the others.`)));
  } else el.append(h('div', { class: 'hint' }, `Click a ${word} to see its benches, show the pit in 3D or give it its own limits.`));
  const short = Number.isFinite(p.ore) ? s.periods.filter((v, i) => i < n - 1 && !q?.own?.[i] && v.ore < p.ore * 0.9).length : 0, before = s.periods.findIndex((v) => v.ore > 0);
  if (ore > 0 && before > 0) el.append(h('div', { class: 'hint' }, `The first ${before === 1 ? word : `${before} ${word}s`} only ${before === 1 ? 'removes' : 'remove'} waste.`));
  if (ore > 0 && short - Math.max(0, before) > 0) el.append(h('div', { class: 'verdict warn' }, `In ${short - Math.max(0, before)} of ${n} ${word}s the plant gets less ore than planned. Move more rock each ${word}, or plan less ore.`));
  if (ore === 0) el.append(h('div', { class: 'verdict warn' }, 'No ore at this grade in this pit.'));
  if (pit.out) el.append(h('div', { class: 'verdict warn' }, 'The pit goes below the block model. What is down there is not counted.'));

  // ---------- The limits ----------
  const typed = (label: string, v: number | undefined, idea: number, put: (v: number | undefined) => void, hint: string) => { const i = h('input', { type: 'number', min: '0', step: 'any', value: v === undefined ? '' : String(v), placeholder: String(Math.round(idea)) }); i.addEventListener('change', () => { const t = parseFloat(i.value); put(t >= 0 ? t : undefined); }); return field(label, i, hint); };
  const start = h('input', { type: 'month', value: p.start });
  start.addEventListener('change', () => { if (/^\d{4}-(0[1-9]|1[0-2])$/.test(start.value)) set({ start: start.value }); });
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'How fast'),
    field('Plan by', select([{ value: 'month', label: 'Month' }, { value: 'quarter', label: 'Quarter' }, { value: 'year', label: 'Year' }], p.unit, (v) => {
      const k = PER_YEAR[p.unit] / PER_YEAR[v as Unit], to = (t: number | undefined) => (t === undefined ? undefined : +(t * k).toPrecision(6));
      if (q?.own) toast('The limits of single periods were removed, because the periods are different now. Undo brings them back.', 'info', 6000);
      on = -1; set({ unit: v as Unit, ore: to(q?.ore), total: to(q?.total), own: undefined });
    })), field('First month', start),
    typed(`Ore each ${word}, t`, q?.ore, p.ideaOre, (v) => set({ ore: v }), q?.ore === undefined ? 'Empty = a usual rate for a pit of this size.' : 'Empty = the suggestion. 0 = no limit.'),
    typed(`All rock moved each ${word}, t`, q?.total || undefined, p.ideaTotal, (v) => set({ total: v || undefined }), q?.total ? 'Empty = the suggestion.' : 'Empty = just enough to keep the plant fed.')));
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'In which order'),
    id ? null : field('Stages', select([1, 2, 3, 4].map((v) => ({ value: String(v), label: v === 1 ? 'One pit, no stages' : `${v} stages` })), String(q?.stages ?? 2), (v) => { on = -1; set({ stages: +v }); }), pit.stages.length > 1 ? `A small, rich pit first, then wider ones: ${pit.stages.map((t) => t.replace(/^Pit at (\d+%) of the price$/, '$1 of the price').replace('Best pit', 'best pit')).join(', ')}.` : (q?.stages ?? 2) > 1 ? 'The smaller pits are too much like this one to make stages.' : 'Dug from the top down.'),
    field('Each bench starts in the', select([{ value: '0', label: 'North' }, { value: '90', label: 'East' }, { value: '180', label: 'South' }, { value: '270', label: 'West' }], String(q?.from ?? 0), (v) => set({ from: +v }))),
    pit.money ? field('Discount rate, % a year', numInput(q?.rate ?? 8, (v) => set({ rate: Math.min(100, Math.max(0, v)) }), { min: '0' }), 'Money that comes later counts less by this much.') : null,
    h('div', { class: 'hint' }, `Benches of ${r2(state.benching.height)} m, as in Settings.`)));

  // ---------- All of it ----------
  const old = !id && stale(pitDone()!.d);
  el.append(h('div', { class: 'sched-table' }, h('table', { class: 'grid mini pick-rows' }, h('thead', null, h('tr', null, h('th', null, word[0].toUpperCase() + word.slice(1)), h('th', { class: 'num' }, 'Ore'), h('th', { class: 'num' }, unit || 'Grade'), h('th', { class: 'num' }, 'Waste'), h('th', null, 'Benches'), pit.money ? h('th', { class: 'num' }, 'Earns') : null)),
    h('tbody', null, ...s.periods.map((v, i) => h('tr', { class: i === on ? 'sel' : '', onclick: () => pick(i) }, h('td', null, h('button', { class: 'btn link', 'aria-pressed': String(i === on) }, p.names[i])), h('td', { class: 'num' }, mt(v.ore)), h('td', { class: 'num' }, v.ore > 0 ? g3(mill(i, 0)!) : '–'), h('td', { class: 'num' }, mt(v.waste)), h('td', null, benchText(p, i)), pit!.money ? h('td', { class: 'num' }, cash(v.value)) : null))))),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small', disabled: old, onclick: () => colour(p) }, 'Colour the blocks by time'), h('button', { class: 'btn small', onclick: () => saveTable(p) }, 'Table as CSV'), h('button', { class: 'btn small', onclick: () => saveBenches(p) }, 'Benches as CSV')),
    h('div', { class: 'hint' }, 'A first look at the timing. It does not know about ramps, trucks, stockpiles or blending.'));
  return el;
}

const benchText = (p: Plan, i: number) => { const v = p.s.periods[i], b = p.s.benches; return v.from < 0 ? '–' : v.from === v.to ? r2(b[v.from].lo) : `${r2(b[v.from].lo)} to ${r2(b[v.to].lo)}`; };

function colour(p: Plan) {
  // More colours than this cannot be told apart, so long lives are shown by year.
  const m = state.models.find((x) => x.id === p.pit.model.id), k = PER_YEAR[p.unit], yearly = p.names.length > 36 && k > 1;
  if (!m) return;
  const names = yearly ? Array.from({ length: Math.ceil(p.names.length / k) }, (_, i) => `Year ${i + 1}`) : p.names;
  putColumn(m, WHEN, 'Schedule', 'Schedule', names, ontoModel(m.attrs[0].result.grid, p.pit.work, (c) => { const w = p.s.when[c] - 1; return w < 0 ? -1 : yearly ? Math.floor(w / k) : w; }));
  toast(`Schedule added to ${m.name} as a column${yearly ? ', by year' : ''}.`, 'ok', 6000);
}
const n0 = (v: number, k = 0) => Number(v.toFixed(k));
function saveTable(p: Plan) {
  const { pit, s } = p, b = s.benches;
  download('schedule.csv', toCsv(['Period', 'Ore t', ...pit.names.map((l, k) => `${l} at the plant ${pit.units[k]}`), 'Waste t', 'Highest bench RL', 'Lowest bench RL', ...(pit.money ? ['Earns'] : [])],
    s.periods.map((v, i) => [p.names[i], n0(v.ore), ...v.metal.map((x) => (v.ore > 0 ? n0(x / v.ore, 4) : '')), n0(v.waste), v.from < 0 ? '' : b[v.from].lo, v.to < 0 ? '' : b[v.to].lo, ...(pit.money ? [n0(v.value)] : [])])));
}
function saveBenches(p: Plan) {
  const { pit, s } = p, list = [...s.parcels].sort((x, y) => x.period - y.period || x.stage - y.stage || x.bench - y.bench);
  download('schedule by bench.csv', toCsv(['Period', 'Stage', 'Bench floor RL', 'Bench top RL', 'Ore t', 'Waste t'], list.map((q) => [p.names[q.period], pit.stages.length > 1 ? q.stage : 1, s.benches[q.bench].lo, s.benches[q.bench].hi, n0(q.ore), n0(q.tonnes - q.ore)])));
}
