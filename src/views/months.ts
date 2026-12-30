// Grade control > Reconciliation: the reserve model against grade control against the plant, month by month.
import { digStats, sumDig, type DigStats } from '../core/digBlocks';
import { between, type Surface } from '../core/betweenSurfaces';
import { benchesFor } from '../core/mine';
import { gap, gapOver, isMonth, metalOf, monthAfter, monthName, monthsCsv, PAIRS, SIDES, sumMonths, type Amount, type Gap, type Month, type Months, type Side } from '../core/months';
import { digAreas, digCount, digModels, digRange, digSetup, setupOf, type DigSetup } from '../dig';
import { int } from '../measure';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { ask, download, field, h, modal, numInput, select, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { surfaces } from '../ui/shapes';
import { keepUndo } from '../ui/undo';

const TITLE: Record<Side, string> = { reserve: 'Reserve model', control: 'Grade control', mill: 'Plant' };
const pct = (v: number | null) => { if (v === null) return '–'; const t = Math.abs(v * 100).toFixed(1); return t === '0.0' ? '0.0%' : `${v > 0 ? '+' : '−'}${t}%`; };
const tone = (v: number | null) => (v === null ? '' : Math.abs(v) < 0.05 ? 'good' : Math.abs(v) < 0.1 ? 'fair' : 'bad');
const all = (): Months => state.project!.months ?? { unit: digSetup().unit || '%', list: [] };
const step = (m: Months, label: string, redraw: () => void) => { state.project!.months = m; state.touch(); keepUndo(label); redraw(); };

export function renderMonths(redraw: () => void): HTMLElement {
  const now = all(), list = now.list, page = h('div', { class: 'model-report months' }), metal = metalOf(now.unit);
  const add = () => { const last = list.map((m) => m.month).filter(isMonth).sort().pop(), d = new Date(), none = (): Amount => ({ t: null, g: null }), month = last ? monthAfter(last) : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; step({ ...now, list: [...list, { id: newId(), month, reserve: none(), control: none(), mill: none() }] }, monthName(month), redraw); };
  if (!list.length) {
    page.append(h('div', { class: 'empty-state' }, h('div', { class: 'box' }, h('h3', null, 'Did the plant get what the model promised?'),
      h('div', null, 'For each month, put three numbers beside each other: the ore your reserve model expected in the ground you mined, the ore grade control sent, and what the plant weighed and sampled. The differences show whether the model, the digging or the plant needs a look.'),
      h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: add }, 'Add the first month')))));
    return page;
  }
  const units = [...new Set(['%', 'g/t', now.unit].filter(Boolean))];
  page.append(h('div', { class: 'report-bar' }, h('button', { class: 'btn primary', onclick: add }, icon('plus', 14), 'Add a month'),
    h('label', { class: 'area-filter' }, h('span', null, 'Grades in'), select(units.map((u) => ({ value: u, label: u })), now.unit, (v) => step({ ...now, unit: v }, 'Unit of the grades', redraw))),
    h('button', { class: 'btn', onclick: () => download('reconciliation.csv', monthsCsv(now)) }, icon('download', 14), 'Save as CSV')));

  // In words, over all months that have both numbers.
  const cards = PAIRS.map(([a, b]) => {
    const { gap: d, months, a: x, b: y } = gapOver(list, a, b), who = { reserve: 'the reserve model', control: 'grade control', mill: 'the plant' };
    const title = `${TITLE[a]} against ${TITLE[b].toLowerCase()}`, kg = (q: Amount) => (metal ? `${int(q.t! * q.g! * metal.per)} ${metal.unit}` : '');
    if (!months || d.metal === null) return h('div', { class: 'insight check' }, h('div', { class: 'insight-title' }, title), h('div', null, `Needs a month with tonnes and grade for both.`));
    const same = Math.abs(d.metal) < 0.0005, verb = a === 'mill' ? 'received' : 'sent';
    return h('div', { class: `insight check ${tone(d.metal)}` }, h('div', { class: 'insight-title' }, title), h('div', { class: 'check-value' }, `${pct(d.metal)} metal`),
      h('div', null, `${who[a][0].toUpperCase()}${who[a].slice(1)} ${verb} ${same ? 'the same metal as' : `${Math.abs(d.metal * 100).toFixed(1)}% ${d.metal > 0 ? 'more' : 'less'} metal than`} ${who[b]} said${metal ? `: ${kg(x)} against ${kg(y)}` : ''}. Tonnes ${pct(d.t)}, grade ${pct(d.g)}, over ${months === 1 ? 'one month' : `${months} months`}.`));
  });
  page.append(h('div', { class: 'insight-grid' }, ...cards));

  // The numbers.
  const put = (m: Month, p: Partial<Month>, label = monthName(m.month)) => step({ ...now, list: list.map((q) => (q === m ? { ...m, ...p } : q)) }, label, () => setTimeout(redraw)); // after Tab has reached the next number
  const cell = (m: Month, s: Side, k: 't' | 'g') => {
    const box = h('input', { type: 'number', min: '0', step: 'any', value: m[s][k] === null ? '' : String(Number(m[s][k]!.toFixed(k === 't' ? 0 : 3))), 'aria-label': `${TITLE[s]} ${k === 't' ? 'tonnes' : 'grade'}, ${monthName(m.month)}` });
    box.addEventListener('change', () => { const v = parseFloat(box.value); put(m, { [s]: { ...m[s], [k]: Number.isFinite(v) && v >= 0 ? v : null } }); });
    return h('td', { class: 'num' }, box);
  };
  const twice = new Set(list.map((m) => m.month).filter((v, i, l) => l.indexOf(v) !== i)), g3 = (v: number | null) => (v === null ? '–' : v.toFixed(3));
  const row = (m: Month) => {
    const when = h('input', { type: 'month', value: m.month, 'aria-label': 'Month' });
    when.addEventListener('change', () => { if (isMonth(when.value)) put(m, { month: when.value }, monthName(when.value)); });
    return h('tr', null, h('th', null, when, m.note || twice.has(m.month) ? h('div', { class: 'hint' }, twice.has(m.month) ? `${monthName(m.month)} is here twice.` : m.note!) : null), ...SIDES.flatMap((s) => [cell(m, s, 't'), cell(m, s, 'g')]),
      h('td', null, h('div', { class: 'row-actions' }, h('button', { class: 'btn small', title: 'Reserve model and grade control, from the ground mined in this month', onclick: () => fill(m, (p) => put(m, p)) }, 'Count'),
        h('button', { class: 'icon-btn', title: 'Delete this month', 'aria-label': `Delete ${monthName(m.month)}`, onclick: async () => { if (await ask(`Delete ${monthName(m.month)}?`, 'Its six numbers go with it. You can undo this.', 'Delete')) step({ ...now, list: list.filter((q) => q !== m) }, `${monthName(m.month)} deleted`, redraw); } }, icon('trash', 14)))));
  };
  const rows = [...list].sort((a, b) => a.month.localeCompare(b.month));
  page.append(h('h3', null, 'Ore of each month'), h('div', { class: 'report-table' }, h('table', { class: 'grid months-in' },
    h('thead', null, h('tr', null, h('th', { rowspan: '2' }, 'Month'), ...SIDES.map((s) => h('th', { colspan: '2', class: 'span' }, TITLE[s])), h('th', { rowspan: '2' })), h('tr', null, ...SIDES.flatMap(() => [h('th', { class: 'num' }, 'Tonnes'), h('th', { class: 'num' }, `Grade, ${now.unit}`)]))),
    h('tbody', null, ...rows.map(row), rows.length > 1 ? h('tr', { class: 'total' }, h('th', null, 'All months'), ...SIDES.flatMap((s) => { const t = sumMonths(list.map((m) => m[s])); return [h('td', { class: 'num' }, t.t === null ? '–' : int(t.t)), h('td', { class: 'num' }, g3(t.g))]; }), h('td')) : null))),
  h('div', { class: 'hint' }, '"Count" fills the reserve model and grade control from your block models, over the dig blocks you mined or the ground between two surveys. The plant numbers are yours to type, dry tonnes and feed grade. Everything can be typed over.'));

  // How they compare.
  const three = (d: Gap) => [d.t, d.g, d.metal].map((v) => h('td', { class: `num ${tone(v)}` }, pct(v)));
  page.append(h('h3', null, 'How they compare'), h('div', { class: 'report-table' }, h('table', { class: 'grid months-out' },
    h('thead', null, h('tr', null, h('th', { rowspan: '2' }, 'Month'), ...PAIRS.map(([a, b]) => h('th', { colspan: '3', class: 'span' }, `${TITLE[a]} against ${TITLE[b].toLowerCase()}`))), h('tr', null, ...PAIRS.flatMap(() => ['Tonnes', 'Grade', 'Metal'].map((w) => h('th', { class: 'num' }, w))))),
    h('tbody', null, ...rows.map((m) => h('tr', null, h('th', null, monthName(m.month)), ...PAIRS.flatMap(([a, b]) => three(gap(m[a], m[b]))))), rows.length > 1 ? h('tr', { class: 'total' }, h('th', null, 'All months'), ...PAIRS.flatMap(([a, b]) => three(gapOver(list, a, b).gap))) : null))),
  h('div', { class: 'hint' }, 'Plus means more than was said, minus less. Green is within 5%, amber within 10%, red beyond. "All months" takes only the months that have both numbers.'));
  return page;
}

// ---------- Counting a month from the block models ----------

/** What was chosen last, for the next month. */
const last: { way: 'dig' | 'surveys' | ''; reserve?: string; reserveField?: string; control?: string; controlField?: string; from?: number; before?: string; after?: string } = { way: '' };
const volume = (m: ModelEntry) => { const g = m.attrs[0].result.grid; return g.dx * g.dy * g.dz; };

function fill(m: Month, put: (p: Partial<Month>) => void) {
  const models = digModels(), blocks = digAreas(), grounds = surfaces(), now = all();
  if (!models.length) { toast('Open or build a block model with grades first', 'info'); return; }
  if (!blocks.length && grounds.length < 2) { toast('Outline the ground first with Dig blocks (Grade control tab), or add two surveys of it', 'info', 6000); return; }
  // At first the model with the largest blocks stands for the reserve, the one with the smallest for grade control.
  const bySize = [...models].sort((a, b) => volume(b) - volume(a)), has = (id?: string) => id === '' || models.some((q) => q.id === id);
  if (!has(last.reserve)) { last.reserve = bySize[0].id; last.reserveField = undefined; } if (!has(last.control)) { last.control = bySize.length > 1 ? bySize[bySize.length - 1].id : ''; last.controlField = undefined; }
  if (!last.way || (last.way === 'dig' && !blocks.length) || (last.way === 'surveys' && grounds.length < 2)) last.way = blocks.length ? 'dig' : 'surveys';
  if (!grounds.some((g) => g.id === last.before)) last.before = grounds[0]?.id; if (!grounds.some((g) => g.id === last.after) || last.after === last.before) last.after = grounds.find((g) => g.id !== last.before)?.id;
  const used = new Map(now.list.filter((q) => q !== m).flatMap((q) => (q.blocks ?? []).map((id) => [id, q.month] as const))), picked = new Set((m.blocks ?? []).filter((id) => blocks.some((b) => b.id === id)));
  const body = h('div', { class: 'btn-col' });
  const setup = (s: 'reserve' | 'control'): DigSetup | null => { const q = models.find((x) => x.id === last[s]); return q ? setupOf(q, last[`${s}Field`], last.from) : null; };
  const draw = () => {
    const r = setup('reserve'), c = setup('control'), either = r ?? c, side = (s: 'reserve' | 'control', set: DigSetup | null) => {
      const cols = set?.base?.attrs.filter((a) => a.kind === 'grade') ?? [];
      return h('div', { class: 'row2' }, field(TITLE[s], select([...models.map((q) => ({ value: q.id, label: q.name })), { value: '', label: 'Leave as it is' }], last[s] ?? '', (v) => { last[s] = v; last[`${s}Field`] = undefined; draw(); })),
        cols.length > 1 ? field('Data', select(cols.map((a) => ({ value: a.meta.field, label: a.meta.label })), set!.m!.meta!.field, (v) => { last[`${s}Field`] = v; draw(); })) : null);
    };
    const levels = new Map<string, typeof blocks>();
    if (last.way === 'dig') for (const b of blocks) { const z = digRange(b), k = `${z.lo} to ${z.hi} m`; levels.set(k, [...(levels.get(k) ?? []), b]); }
    const tick = (on: boolean, l: typeof blocks) => { for (const b of l) if (on) picked.add(b.id); else picked.delete(b.id); draw(); };
    const box = (label: string, on: boolean, run: (v: boolean) => void, hint = '') => h('label', { class: 'inline' }, h('input', { type: 'checkbox', checked: on, onchange: (e: Event) => run((e.target as HTMLInputElement).checked) }), label, hint ? h('span', { class: 'hint' }, hint) : null);
    const density = (r && r.density !== 'model') || (c && c.density !== 'model'), typed = state.project!.settings?.density;
    body.replaceChildren(
      ...[blocks.length && grounds.length > 1 ? field('Ground mined in this month', select([{ value: 'dig', label: 'Dig blocks' }, { value: 'surveys', label: 'Between two surveys' }], last.way, (v) => { last.way = v as 'dig'; draw(); })) : null,
      last.way === 'dig' ? h('div', null, h('div', { class: 'field-label' }, 'Dig blocks mined in this month'), h('div', { class: 'month-blocks' }, ...[...levels].map(([k, l]) => h('div', null, box(k, l.every((b) => picked.has(b.id)), (v) => tick(v, l.filter((b) => !v || !used.has(b.id)))), h('div', { class: 'month-level' }, ...l.map((b) => box(b.name, picked.has(b.id), (v) => tick(v, [b]), used.has(b.id) ? `in ${monthName(used.get(b.id)!)}` : b.dig === 'ore' ? 'ore' : 'waste'))))))) :
        h('div', { class: 'row2' }, field('Survey at the start', select(grounds.map((g) => ({ value: g.id, label: g.name })), last.before!, (v) => { last.before = v; draw(); })), field('Survey at the end', select(grounds.map((g) => ({ value: g.id, label: g.name })), last.after!, (v) => { last.after = v; draw(); }))),
      side('reserve', r), side('control', c),
      either ? field(`Ore from${either.unit ? `, ${either.unit}` : ''}`, numInput(either.from, (v) => { last.from = v; draw(); }, { min: '0' })) : null,
      density ? field('Density, t/m³', numInput(typed ?? NaN, (v) => { if (v > 0) { state.project!.settings = { ...state.project!.settings, density: v }; state.touch(); draw(); } }, { min: '0', placeholder: 'For example 2.7', value: typed ? String(typed) : '' }), `${[...new Set([r, c].filter((q) => q && q.density !== 'model').map((q) => q!.base!.name))].join(' and ')} has no density in it, so this value is used.`) : null,
      h('div', { class: 'hint' }, last.way === 'dig' ? 'Reserve model: all its ore in this ground, whatever it was sent as. Grade control: everything inside the ore outlines, with the waste in them, as it went to the plant.' : 'Both models: all their ore between the two surveys.')].filter((x) => x !== null));
  };
  draw();
  modal(`Count ${monthName(m.month)}`, body, [{ label: 'Cancel', onClick: () => {} }, { label: 'Fill in', primary: true, onClick: () => {
    (document.activeElement as HTMLElement | null)?.blur();
    const r = setup('reserve'), c = setup('control');
    if (!r && !c) { toast('Choose a block model first', 'info'); return false; }
    const units = [...new Set([r?.unit, c?.unit].filter((u): u is string => !!u))];
    if (units.length > 1) { toast(`One column is in ${units[0]}, the other in ${units[1]}. Choose two of the same kind.`, 'error', 6000); return false; }
    const say: string[] = [], lost: string[] = [], out: Partial<Month> = {}, take = (s: 'reserve' | 'control', set: DigSetup, v: DigStats | null, t: number | null, g: number | null): boolean => {
      if (v && v.volume > 0 && v.tonnes === null) { toast('Write the density to get tonnes', 'info'); return false; }
      if (!v || v.empty > 0.005) lost.push(`${v ? Math.round(v.empty * 100) : 100}% of the ground has no blocks in ${set.base!.name}`);
      out[s] = !v || v.empty > 0.999 ? { t: null, g: null } : { t: v.volume ? t : 0, g }; return true;
    };
    if (last.way === 'dig') {
      const list = blocks.filter((b) => picked.has(b.id));
      if (!list.length) { toast('Tick the dig blocks mined in this month', 'info'); return false; }
      const count = (set: DigSetup, k: string, l: typeof blocks) => sumDig(l.flatMap((b) => digCount(`${k}|${b.id}`, b.outline as [number, number][], digRange(b), set) ?? []));
      if (r) { const v = count(r, 'reserve', list); if (!take('reserve', r, v, v.ore, v.oreGrade)) return false; }
      if (c) { const v = count(c, 'control', list.filter((b) => b.dig === 'ore')); if (!take('control', c, v, v.tonnes, v.grade)) return false; }
      out.blocks = list.map((b) => b.id); say.push(`From ${list.length === 1 ? 'one dig block' : `${list.length} dig blocks`}`);
    } else {
      const a = grounds.find((g) => g.id === last.before) as Surface, b = grounds.find((g) => g.id === last.after) as Surface;
      if (a === b) { toast('Choose two different surveys', 'info'); return false; }
      const count = (set: DigSetup) => { const q = between(a, b, (lo, hi) => benchesFor(state.benching, lo, hi, 400).map(({ lo, hi }) => ({ lo, hi })), { model: { grid: set.m!.result!.grid, values: set.m!.result!.values, density: set.density === 'model' ? set.m!.density : null }, breaks: [set.from] }); return q?.report ? digStats(q.report, set.density) : null; };
      for (const [s, set] of [['reserve', r], ['control', c]] as const) if (set) { const v = count(set); if (!v) { toast(`Nothing was mined between ${a.name} and ${b.name}`, 'info', 5000); return false; } if (!take(s, set, v, v.ore, v.oreGrade)) return false; }
      out.blocks = undefined; say.push(`From ${a.name} to ${b.name}`);
    }
    out.note = [...say, ...lost].join('. ');
    // The unit of the page follows the first numbers that are counted, never numbers already there.
    if (units[0] && units[0] !== now.unit) { if (now.list.some((q) => SIDES.some((s) => q[s].g !== null))) toast(`These grades are in ${units[0]}, the page is in ${now.unit}. Check that they mean the same.`, 'error', 8000); else state.project!.months = Object.assign(now, { unit: units[0] }); }
    put(out);
    return;
  } }], true);
}
