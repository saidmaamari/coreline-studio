// Dig blocks: draw ore and waste outlines on a flitch, see tonnes, grade and dilution, and save them for the field.
import { digCornersCsv, digDxf, digTableCsv, sharedArea, sumDig, type DigKind, type DigStats } from '../core/digBlocks';
import { gridCorners } from '../core/grid';
import { areaRange, flitchFloor, flitchHeight, polyArea, type Pt } from '../core/mine';
import type { Area, ProjectSettings } from '../core/types';
import { digAreas, digColour, digCount, digModels, digRange, digSetup, fieldBlocks, statsOf, type DigSetup } from '../dig';
import { int, r2 } from '../measure';
import { state } from '../state';
import { newId } from '../store/db';
import { download, field, h, numInput, select } from './dom';
import { icon } from './icons';
import { menu } from './menu';
import { removeTarget } from './remove';
import type { ToolHost } from './toolPanels';
import { keepUndo } from './undo';

/** On the picked level; all of them when no level is picked. */
const here = () => digAreas().filter((a) => !state.picked || areaRange(a, state.picked));
const save = (p: Partial<ProjectSettings>) => { state.project!.settings = { ...state.project!.settings, ...p }; state.emit('mine'); };
const pct = (v: number) => `${(v * 100).toFixed(v > 0 && v < 0.1 ? 1 : 0)}%`;
const g2 = (v: number | null) => (v === null ? '–' : v.toFixed(2));

/** Name for a block that no other has: RAK-480-03. */
function freeName(z: { lo: number; hi: number }): string {
  const used = new Set(state.areas.map((a) => a.name));
  let n = 0;
  while (used.has(state.digName(n, z))) n++;
  return state.digName(n, z);
}

async function draw(host: ToolHost, again?: Area) {
  const p = state.project;
  if (!p) return;
  if (!again && !state.picked) { const b = state.benching, lo = flitchFloor(b, state.workZ === null ? state.level.rl : state.workZ + 1e-6); state.setSlice(lo, lo + flitchHeight(b)); }
  const z = again ? digRange(again) : { ...state.picked! }, set = digSetup();
  if (!state.model && set.base) state.setModelsShown([set.base.id], true); // what the outline is drawn on
  const o = await host.drawOutline(digAreas().filter((a) => a !== again && !a.hidden && areaRange(a, z)).map((a) => a.outline as Pt[]), true);
  if (!o || state.project !== p) return;
  if (again) { again.outline = o; state.emit('mine'); keepUndo(`${again.name} drawn again`); return; }
  // Counted on one choice from the first block on, whatever is on screen later.
  if (set.m && !p.settings?.digModel) p.settings = { ...p.settings, digModel: set.base!.id, digField: set.m.meta!.field };
  const id = newId(), s = digCount(id, o, z, set), a: Area = { id, name: freeName(z), outline: o, ...z, dig: s?.grade != null && s.grade < set.from ? 'waste' : 'ore' };
  (p.areas ??= []).push(a);
  state.emit('mine');
  keepUndo(a.name);
  state.setTarget({ kind: 'area', id });
}

export function digPanel(host: ToolHost, again: () => void): HTMLElement {
  const set = digSetup(), list = here(), t = state.target, sel = t?.kind === 'area' ? digAreas().find((a) => a.id === t.id) ?? null : null, level = state.picked;
  const el = h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, 'Outline what goes to the plant as ore and what goes to the dump as waste, on one flitch. Each outline gets its tonnes, grade and dilution, and can be saved for the field.')));
  el.append(h('button', { class: 'btn primary', onclick: () => void draw(host) }, icon('pen', 14), level ? `Draw a block on ${state.levelName(level.lo, level.hi)}` : 'Draw a block'),
    h('div', { class: 'hint' }, level ? `Level ${r2(level.lo)} to ${r2(level.hi)} m. Change it in the bar below.` : 'No level is picked, so it starts on the one in the middle. Pick a flitch in the bar below to choose.'));
  if (sel) el.append(card(host, sel, set));
  if (list.length) el.append(...table(list, sel, set));
  // What it is counted on.
  const models = digModels();
  if (models.length) {
    const cols = set.base!.attrs.filter((a) => a.kind === 'grade');
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Counted on'),
      field('Block model', select(models.map((m) => ({ value: m.id, label: m.name })), set.base!.id, (v) => save({ digModel: v, digField: undefined, digFrom: undefined }))),
      h('div', { class: 'row2' }, cols.length > 1 ? field('Data', select(cols.map((a) => ({ value: a.meta.field, label: a.meta.label })), set.m!.meta!.field, (v) => save({ digModel: set.base!.id, digField: v, digFrom: undefined }))) : null,
        field(`Ore from${set.unit ? `, ${set.unit}` : ''}`, numInput(set.from, (v) => save({ digModel: set.base!.id, digField: set.m!.meta!.field, digFrom: v }), { min: '0' }))),
      h('div', { class: 'hint' }, 'Blocks below this number are waste. Dilution is the share of waste inside an ore outline.')));
  } else el.append(h('div', { class: 'hint' }, 'Without a block model with grades, only volumes can be given.'));
  const s = state.project!.settings;
  if (set.density !== 'model') {
    const box = h('input', { type: 'number', min: '0', step: 'any', value: s?.density ? String(s.density) : '', placeholder: 'For example 2.7' });
    box.addEventListener('change', () => { const v = parseFloat(box.value); save({ density: v > 0 ? v : undefined }); });
    el.append(field('Density, t/m³', box, s?.density ? undefined : 'Write yours to see tonnes.'));
  }
  const pre = h('input', { type: 'text', value: s?.digPrefix ?? '', placeholder: 'For example RAK' });
  pre.addEventListener('change', () => { save({ digPrefix: pre.value.trim() || undefined }); again(); });
  el.append(field('Names start with', pre, `The next block here will be ${freeName(level ?? { lo: flitchFloor(state.benching, state.level.rl), hi: flitchFloor(state.benching, state.level.rl) + flitchHeight(state.benching) })}.`));
  return el;
}

function card(host: ToolHost, a: Area & { dig: DigKind }, set: DigSetup): HTMLElement {
  const s = statsOf(a, set), z = digRange(a), name = h('input', { type: 'text', value: a.name, 'aria-label': 'Name of this block' });
  name.addEventListener('change', () => { a.name = name.value.trim() || a.name; state.emit('mine'); });
  const as = (k: DigKind, label: string) => h('button', { class: a.dig === k ? 'active' : '', 'aria-pressed': String(a.dig === k), onclick: () => { a.dig = k; state.emit('mine'); } }, label);
  const fact = (k: string, v: string) => [h('span', null, k), h('b', null, v)];
  const others = digAreas().filter((b) => b !== a && areaRange(b, z)), clash = others.find((b) => sharedArea(a.outline as Pt[], b.outline as Pt[]) > 0.01 * Math.min(polyArea(a.outline as Pt[]), polyArea(b.outline as Pt[])));
  const usual: DigKind | null = s?.grade == null ? null : s.grade >= set.from ? 'ore' : 'waste', u = set.unit ? ` ${set.unit}` : '';
  return h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, a.name, h('button', { class: 'btn link', onclick: () => state.setTargets([]) }, 'Done')),
    field('Name', name), h('div', { class: 'field-label' }, 'Sent as'), h('div', { class: 'seg small' }, as('ore', 'Ore'), as('waste', 'Waste')),
    h('div', { class: 'facts' }, ...fact('Level', `${r2(z.lo)} to ${r2(z.hi)} m`), ...(s ? [
      ...(s.tonnes !== null ? fact('Tonnes', `${int(s.tonnes)} t`) : []), ...fact('Volume', `${int(s.volume)} m³`), ...fact('Average grade', `${g2(s.grade)}${u}`),
      ...(s.below === null ? [] : a.dig === 'ore' ? fact('Dilution (waste inside)', pct(s.below)) : fact('Ore lost in it', s.ore > 0 ? `${int(s.ore)} ${s.tonnes !== null ? 't' : 'm³'} at ${g2(s.oreGrade)}${u}` : 'none')),
    ] : fact('Volume', `${int(polyArea(a.outline as Pt[]) * (z.hi - z.lo))} m³`))),
    usual && usual !== a.dig ? h('div', { class: 'verdict warn' }, usual === 'waste' ? 'Its average is below the ore cut-off.' : 'Its average is above the ore cut-off.') : null,
    s && s.empty > 0.005 ? h('div', { class: 'verdict warn' }, `${pct(s.empty)} of this outline has no blocks, so it is not counted.`) : null,
    clash ? h('div', { class: 'verdict warn' }, `It lies partly over ${clash.name}, so that ground is counted twice.`) : null,
    h('div', { class: 'btn-row' }, h('button', { class: 'btn small', onclick: () => void draw(host, a) }, 'Draw it again'), h('button', { class: 'btn small danger', onclick: () => removeTarget({ kind: 'area', id: a.id }) }, 'Delete')));
}

function table(list: (Area & { dig: DigKind })[], sel: Area | null, set: DigSetup): HTMLElement[] {
  const td = (t: string) => h('td', { class: 'num' }, t), rows = list.map((a) => ({ a, s: statsOf(a, set) })), inT = rows.some((r) => r.s?.tonnes != null), size = (s: DigStats | null, a?: Area) => (s ? int(s.tonnes ?? s.volume) : a ? int(polyArea(a.outline as Pt[]) * (digRange(a).hi - digRange(a).lo)) : '–');
  const sum = (k: DigKind) => { const l = rows.flatMap((r) => (r.a.dig === k && r.s ? [r.s] : [])); return l.length ? sumDig(l) : null; }, ore = sum('ore'), waste = sum('waste'), weigh = inT ? 't' : 'm³', u = set.unit ? ` ${set.unit}` : '';
  // Ore of the whole level that no outline takes. Only for one level: over the whole model it would say nothing.
  const lv = state.picked, g = set.m?.result?.grid, all = lv && g ? digCount('*level', gridCorners(g), lv, set) : null, within = list.every((a) => !lv || (digRange(a).lo >= lv.lo - 1e-6 && digRange(a).hi <= lv.hi + 1e-6));
  const left = all && within ? all.ore - (ore?.ore ?? 0) - (waste?.ore ?? 0) : 0;
  const out: HTMLElement[] = [h('div', { class: 'bench-cut' }, h('table', { class: 'grid mini dig-table' }, h('thead', null, h('tr', null, h('th', null, 'Block'), h('th', { class: 'num' }, inT ? 'Tonnes' : 'm³'), h('th', { class: 'num' }, set.unit || 'Grade'), h('th', { class: 'num', title: 'Share of waste inside an ore outline' }, 'Dilution'))),
    h('tbody', null, ...rows.map(({ a, s }) => h('tr', { class: a === sel ? 'sel' : '' }, h('td', null, h('button', { class: 'btn link', title: a.dig === 'ore' ? 'Ore' : 'Waste', onclick: () => state.setTarget({ kind: 'area', id: a.id }) }, h('span', { class: 'swatch', style: `background:${digColour(a, set)}` }), a.name)), td(size(s, a)), td(g2(s?.grade ?? null)), td(a.dig === 'ore' && s?.below != null ? pct(s.below) : '–'))),
      ore ? h('tr', { class: 'sum' }, h('td', null, 'All ore'), td(size(ore)), td(g2(ore.grade)), td(ore.below === null ? '–' : pct(ore.below))) : null,
      waste ? h('tr', { class: 'sum' }, h('td', null, 'All waste'), td(size(waste)), td(g2(waste.grade)), td('–')) : null)))];
  if (waste?.ore) out.push(h('div', { class: 'hint' }, `${int(waste.ore)} ${weigh} of ore at ${g2(waste.oreGrade)}${u} goes to the dump inside the waste outlines.`));
  if (left > 1 && all && left / all.ore > 0.005) out.push(h('div', { class: 'hint' }, `${int(left)} ${weigh} of ore on this level is not in any outline yet.`));
  const blocks = () => fieldBlocks(list, set), file = (w: string, ext: string) => `dig blocks ${lv ? state.levelName(lv.lo, lv.hi) : 'all levels'} ${w}.${ext}`.replace(/[^\w.\- ]+/g, '').replace(/ +/g, ' ').replace(' .', '.');
  const btn = h('button', { class: 'btn', onclick: () => menu(btn, [
    { label: 'Outlines as DXF', hint: 'For survey, CAD and machine guidance', icon: 'fileDxf', run: () => download(file('', 'dxf'), digDxf(blocks(), set.unit), 'application/dxf') },
    { label: 'Corner points as CSV', hint: 'For setting out with a GPS', icon: 'fileCsv', run: () => download(file('corners', 'csv'), digCornersCsv(blocks())) },
    { label: 'Tonnes and grades as CSV', hint: 'One line for each block', icon: 'fileCsv', run: () => download(file('table', 'csv'), digTableCsv(blocks(), set.unit, set.m ? set.from : null)) },
  ]) }, icon('download', 14), lv ? 'Save this level for the field' : 'Save all levels for the field');
  out.push(btn, h('div', { class: 'hint' }, 'For a printed plan, make a layout: the outlines and their numbers are on its map.'));
  return out;
}
