// Modelling > Methods: every setting behind the models, the data they came from and what was found, on pages that can be saved.
import { crsName } from '../core/crs';
import { gridCorners } from '../core/grid';
import { projectDem } from '../core/layers';
import { nameOf } from '../core/eventOrder';
import { numericStats, toNumber } from '../core/intervals';
import type { Aniso, Variogram } from '../model/engine';
import { state, type ModelEntry } from '../state';
import { fromEvents } from '../ui/eventsPanel';
import { AROUND, CONTACT_SMOOTH, METHOD, type Plan, type Settings } from '../ui/modelRequest';
import { fmt, h } from '../ui/dom';
import { icon } from '../ui/icons';
import { saveDoc } from '../ui/docPages';

export type Part = { kind: 'title' | 'head' | 'sub' | 'text'; text: string } | { kind: 'facts'; rows: [string, string][] } | { kind: 'table'; head: string[]; rows: string[][] };
const title = (text: string): Part => ({ kind: 'title', text }), head = (text: string): Part => ({ kind: 'head', text }), sub = (text: string): Part => ({ kind: 'sub', text }), say = (text: string): Part => ({ kind: 'text', text });
const int = (n: number) => Math.round(n).toLocaleString('en-US'), m1 = (n: number) => String(Math.round(n * 10) / 10), many = (n: number, one: string, more = `${one}s`) => `${int(n)} ${n === 1 ? one : more}`;
const DETAIL = { draft: 'Draft', standard: 'Standard', fine: 'Fine' };

const way = (a: Aniso) => `Azimuth ${a.azimuth.toFixed(0)}°, plunge ${a.plunge.toFixed(0)}°, tilt ${a.tilt.toFixed(0)}°. Middle to long ${a.ratioSemi.toFixed(2)}, short to long ${a.ratioMinor.toFixed(2)}`;
const even = (a: Aniso) => a.ratioSemi > 0.99 && a.ratioMinor > 0.99;
const vario = (v: { nugget: number; sill: number; range: number }) => `Nugget ${fmt(v.nugget, 3)}, sill ${fmt(v.sill, 3)}, range ${v.range.toFixed(0)} m (${((v.nugget / (v.nugget + v.sill || 1)) * 100).toFixed(0)}% nugget)`;

function column(m: ModelEntry, a: ModelEntry['attrs'][number], s: Settings | undefined): Part[] {
  const r = a.result, out: Part[] = [sub(a.meta.label)], rows: [string, string][] = [];
  if (s && a.kind === 'grade') {
    const shared = new Map<string, Variogram | null>([['', r.variogram]]);
    rows.push(['Estimator', s.method === 'ok' ? 'Ordinary kriging' : `Inverse distance, power ${s.power}`],
      ['Samples joined to', s.composite > 0 ? `${s.composite} m` : 'As sampled'], ['Samples used after joining', s.composites ? int(s.composites) : 'Not recorded'],
      ['Samples for one block', `Up to ${s.neighbours}${s.perHole ? `, not more than ${s.perHole} from one hole` : ''}`], ['Furthest sample', `${s.maxDist} m`],
      ['Direction', r.aniso ? (even(r.aniso) ? 'The same in every direction' : `${way(r.aniso)}, ${s.anisoSet ? 'typed' : 'found from the holes'}`) : s.anisoSet ? `${way(s.aniso)}, typed` : 'Found from the holes'],
      ['High samples', !s.topCut ? 'Not cut' : s.topCutAt ? `Cut to ${s.topCutAt} ${a.meta.unit}`.trim() : 'The highest 0.5% cut']);
    if (s.method === 'ok' && !r.domains?.length) for (const v of shared.values()) rows.push(['Variogram', v ? `${vario(v)}, ${s.fits?.[''] ? 'typed' : 'fitted by the app'}` : 'Not recorded']);
    if (s.inside) {
      const by = s.inside, f = state.field(by.ref), l = state.mapLayers.find((q) => q.id === by.ref);
      rows.push(['Kept inside', `${by.by === 'rock' ? `Rock types of ${f?.column ?? by.ref}` : `Solids of ${l?.name ?? 'a layer that is gone'}`}: ${by.names?.join(', ') ?? (by.by === 'rock' ? 'every one' : `every one but not "${AROUND}"`)}`], ['At the contact', by.soft > 0 ? `Samples up to ${by.soft} m across count too` : 'Hard: only samples from the same side']);
    } else rows.push(['Kept inside', 'No limit: all samples together']);
  } else if (s) {
    const imp = (s.geoMethod ?? 'implicit') === 'implicit';
    rows.push(['Way of building', imp ? 'Smooth surfaces through the logged contacts (implicit)' : 'The nearest samples vote (indicator)'], ['Logging joined to', s.composite > 0 ? `${s.composite} m` : 'As logged'], ...(imp ? [['Contact smoothness', `${s.contactSmooth ?? 2} of ${CONTACT_SMOOTH.length}`] as [string, string]] : [['Samples for one block', `Up to ${s.neighbours}`] as [string, string]]), ['Furthest sample', `${s.maxDist} m`]);
    if (r.aniso) rows.push(['Direction', even(r.aniso) ? 'The same in every direction' : `${way(r.aniso)}, ${s.anisoSet ? 'typed' : 'found from the logged units'}`]);
  }
  if (a.kind === 'grade') {
    let n = 0, t = 0, lo = Infinity, hi = -Infinity;
    for (const v of r.values) if (!Number.isNaN(v)) { n++; t += v; lo = Math.min(lo, v); hi = Math.max(hi, v); }
    rows.push(['Blocks with a value', `${int(n)} of ${int(r.values.length)}`]);
    if (n) rows.push(['Values in the blocks', `${fmt(lo, 3)} to ${fmt(hi, 3)}, mean ${fmt(t / n, 3)} ${a.meta.unit}`.trim()]);
  } else if (r.categories.length) rows.push(['Share of the blocks', r.categories.map((c, i) => ({ c, p: r.proportions[i] ?? 0 })).filter((q) => q.p > 0).sort((x, y) => y.p - x.p).slice(0, 12).map((q) => `${q.c} ${(q.p * 100).toFixed(q.p < 0.1 ? 1 : 0)}%`).join(', ')]);
  if (s?.made && !s.made.startsWith(METHOD)) rows.push(['Note', 'Built with an earlier version of the app. Building it again can give other numbers.']);
  out.push({ kind: 'facts', rows });
  if (r.domains?.length) out.push({ kind: 'table', head: ['Part', 'Samples', 'Blocks', 'Mean', 'Cut to', 'Direction', ...(s?.method === 'ok' ? ['Variogram'] : [])], rows: r.domains.map((d) => [d.name, int(d.samples), int(d.blocks), fmt(d.mean, 3), d.topCut === null ? 'not cut' : fmt(d.topCut, 3), even(d.aniso) ? 'the same all round' : `${d.aniso.azimuth.toFixed(0)}° / ${d.aniso.plunge.toFixed(0)}° / ${d.aniso.tilt.toFixed(0)}°, ${d.aniso.ratioSemi.toFixed(2)} / ${d.aniso.ratioMinor.toFixed(2)}`, ...(s?.method === 'ok' ? [d.variogram ? `${fmt(d.variogram.nugget, 3)} + ${fmt(d.variogram.sill, 3)}, ${d.variogram.range.toFixed(0)} m` : 'none'] : [])]) });
  for (const n of r.notes ?? []) out.push(say(n));
  return out;
}

export function modelParts(m: ModelEntry): Part[] {
  const g = m.attrs[0].result.grid, plan = m.settings as Plan | null, ev = fromEvents(m), at = gridCorners(g), out: Part[] = [head(m.name)], rows: [string, string][] = [];
  rows.push(['Made', m.imported ? 'Read from a file. Its settings are not in the file.' : ev ? 'In Coreline Studio, from an order of events' : 'In Coreline Studio']);
  if (m.note) rows.push(['Note', m.note]);
  rows.push(['Blocks', `${m1(g.dx)} × ${m1(g.dy)} × ${m1(g.dz)} m, ${int(g.nx)} × ${int(g.ny)} × ${int(g.nz)}${g.rot ? `, turned ${m1(g.rot)}°` : ''}`],
    ['Ground covered', `E ${m1(Math.min(...at.map((q) => q[0])))} to ${m1(Math.max(...at.map((q) => q[0])))}, N ${m1(Math.min(...at.map((q) => q[1])))} to ${m1(Math.max(...at.map((q) => q[1])))}, RL ${m1(g.oz - g.dz / 2)} to ${m1(g.oz + (g.nz - 0.5) * g.dz)}`]);
  if (!m.imported && plan?.fields) rows.push(['Block size from', plan.blocks === 'size' ? 'Typed' : plan.blocks === 'match' ? `The blocks of ${state.models.find((q) => q.id === plan.like)?.name ?? 'another model'}` : `Automatic, detail ${DETAIL[plan.res] ?? plan.res}`],
    ['Holes used', `${plan.team === 'all' ? 'All' : state.holeSets.find((q) => q.id === plan.team)?.name ?? 'A set of holes that is gone'}${plan.holePrefix ? `, names starting with ${plan.holePrefix}` : ''}`]);
  const dens = state.project?.settings?.density;
  rows.push(['Density', m.density ? 'Its own, for each block' : dens ? `${dens} t/m³ everywhere, from Settings` : 'Not given: volumes only']);
  out.push({ kind: 'facts', rows });
  if (ev) {
    out.push(sub('Order of events, youngest first'), { kind: 'table', head: ['Event', 'Kind', 'Codes', 'Direction', 'Lines'], rows: ev.list.map((e) => [nameOf(e), e.kind === 'base' ? 'oldest rock' : e.kind, [e.code, ...(e.also ?? [])].filter(Boolean).join(', '), e.dip !== undefined ? `dip ${e.dip}° to ${e.dipDir ?? 0}°` : 'found from the holes', state.mapLayers.find((l) => l.id === e.lines)?.name ?? '']) },
      { kind: 'facts', rows: [['Reach from holes and lines', `${ev.reach} m`], ...(ev.out.length ? [['Codes left out', ev.out.join(', ')] as [string, string]] : [])] });
  }
  for (const a of m.attrs) out.push(...column(m, a, ev ? undefined : plan?.per?.[a.meta.field]));
  return out;
}

/** The whole report. `ids`: the models in it. */
export function methodParts(ids: Set<string> | null = null): Part[] {
  const p = state.project!, s = p.settings, out: Part[] = [title(`Methods: ${p.name}`)], b = state.benching, dem = projectDem(p.mapLayers), metres = p.collars.reduce((n, c) => n + (c.depth || 0), 0);
  out.push({ kind: 'facts', rows: [...(s?.company ? [['Company', s.company] as [string, string]] : []), ...(s?.preparedBy ? [['Prepared by', s.preparedBy] as [string, string]] : []), ['Date', new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })], ['Coordinate system', crsName(p.crs)], ['Ground surface', dem ? dem.name : 'Estimated from the hole collars'], ['Benches', `${b.height} m${b.flitches > 1 ? ` in ${b.flitches} flitches` : ''}, from RL ${b.base}`]] });
  if (p.collars.length) {
    const surveyed = new Set(p.surveys.map((q) => q.holeId)), sets = state.holeSets.filter((q) => state.setCount(q.id));
    out.push(head('Drill holes'), { kind: 'table', head: ['Set', 'Holes', 'Metres', 'With a survey'], rows: (sets.length ? sets : [{ id: '', name: 'All' }]).map((q) => { const l = q.id ? p.collars.filter((c) => state.setOf(c.holeId) === q.id) : p.collars; return [q.name, int(l.length), int(l.reduce((n, c) => n + (c.depth || 0), 0)), int(l.filter((c) => surveyed.has(c.holeId)).length)]; }) },
      say(`${many(p.collars.length, 'hole')}, ${int(metres)} m. Paths are worked out by minimum curvature.${s?.magnetic ? ` ${s.magnetic}° was added to every azimuth.` : ''}`));
    const cols = p.tables.flatMap((t) => t.columns.filter((c) => c.kind === 'numeric').map((c) => { const q = numericStats(t.rows.flatMap((r) => { const v = toNumber(r.values[c.name]); return v === null ? [] : [v]; })); return [t.name, `${c.name}${c.formula ? ' (calculated)' : ''}`, int(q.n), fmt(q.min, 3), fmt(q.p50, 3), fmt(q.mean, 3), fmt(q.max, 3)]; }));
    if (cols.length) out.push(sub('Numbers measured in the holes'), { kind: 'table', head: ['Table', 'Column', 'Samples', 'Lowest', 'Median', 'Mean', 'Highest'], rows: cols });
    const f = p.tables.flatMap((t) => t.columns.filter((c) => c.formula).map((c): [string, string] => [c.name, c.formula!]));
    if (f.length) out.push(sub('Calculated columns'), { kind: 'facts', rows: f });
    if (p.qc?.samples.length) out.push(say(`QA/QC: ${many(p.qc.samples.length, 'control sample')} in the project.`));
  }
  for (const m of state.builtModels()) if (!ids || ids.has(m.id)) out.push(...modelParts(m));
  const ip = state.intercept, fi = state.field(ip.field), pl = state.orePlane;
  if (fi) out.push(head('Intercepts'), { kind: 'facts', rows: [['Column', fi.label], ['Cut-off', `${ip.cutoff} ${fi.unit}`.trim()], ['Shortest', `${ip.minLength} m`], ['Most waste inside', `${ip.maxDilution} m in a row`], ...(ip.includeCutoff ? [['Including', `at or above ${ip.includeCutoff}`] as [string, string]] : []), ['True width', pl ? `Across a plane dipping ${pl.dip}° to ${pl.dipDir}°` : 'Not estimated']] });
  out.push(say('This page lists settings and counts. It is not a resource statement: that needs a qualified person who takes responsibility for it.'));
  return out;
}

let left = new Set<string>();
export function renderMethods(rerender: () => void): HTMLElement {
  const models = state.builtModels(), here = new Set(models.filter((m) => !left.has(m.id)).map((m) => m.id)), parts = methodParts(here), name = `${state.project!.name} methods`;
  const tick = (m: ModelEntry) => { const c = h('input', { type: 'checkbox', checked: here.has(m.id) }) as HTMLInputElement; c.addEventListener('change', () => { if (c.checked) left.delete(m.id); else left = new Set([...left, m.id]); rerender(); }); return h('label', { class: 'inline' }, c, m.name); };
  return h('div', null, h('div', { class: 'table-tools wrap' }, ...(models.length ? [h('b', null, 'Models'), ...models.map(tick)] : [h('span', { class: 'hint' }, 'No model yet. Its settings appear here once you build or open one.')]), h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', onclick: () => void saveDoc(parts, name, true) }, 'Print'), h('button', { class: 'btn small', onclick: () => void saveDoc(parts, name, false) }, icon('download', 13), 'Save PDF')),
  h('article', { class: 'methods' }, ...parts.map((q) => q.kind === 'facts' ? h('table', { class: 'facts' }, h('tbody', null, ...q.rows.map(([a, b]) => h('tr', null, h('th', { scope: 'row' }, a), h('td', null, b)))))
    : q.kind === 'table' ? h('div', { class: 'table-scroll' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ...q.head.map((x) => h('th', { scope: 'col' }, x)))), h('tbody', null, ...q.rows.map((r) => h('tr', null, ...r.map((x) => h('td', null, x)))))))
    : h(q.kind === 'title' ? 'h2' : q.kind === 'head' ? 'h3' : q.kind === 'sub' ? 'h4' : 'p', null, q.text))));
}
