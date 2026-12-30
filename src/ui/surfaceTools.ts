// Surfaces: made from points and lines, drawn as contours, and cut by each other. Solids: joined with and cut by others.
import { layerBounds } from '../core/layers';
import { combineSolids, cutSolid, cutSurfaces, ShapeError, type SurfaceCut } from '../core/kernel';
import { solidLayer } from '../core/makeSolid';
import type { Pt } from '../core/mine';
import { addLine, contours, loose, makeSurface, outerLine, type Strings, type Surface } from '../core/tin';
import type { LinesLayer } from '../core/types';
import { parseFile, parseText, type RawTable } from '../io/parse';
import { closedIn } from '../io/solids';
import { int, r2 } from '../measure';
import { state } from '../state';
import { newId } from '../store/db';
import { field, h, numInput, pickFiles, select, toast } from './dom';
import { icon } from './icons';
import { keepShape, newLayer, nextColour, shapeOf, surfaces, tinFrom, type ShapeHost } from './shapes';
import { freeName, solidLayers, solidVolume } from './solidTools';

const intro = (text: string) => h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('p', null, text)));
const later = () => new Promise((ok) => setTimeout(ok, 30)); // lets the button show that it is working
const why = (e: unknown, name: string) => { console.error(e); return e instanceof ShapeError ? `This does not work with ${name}: ${e.message}.` : 'This did not work. Reload the page and try again.'; };
/** A button that works for a moment: it cannot be pressed twice. */
function worker(label: string, run: () => Promise<void> | void, off = false): HTMLButtonElement {
  const b = h('button', { class: 'btn primary', disabled: off, onclick: async () => { b.disabled = true; b.textContent = 'Working…'; await later(); try { await run(); } finally { b.disabled = off; b.textContent = label; } } }, label);
  return b;
}
const nameBox = (value: string, placeholder: string, set: (v: string) => void) => { const i = h('input', { type: 'text', value, placeholder }); i.addEventListener('input', () => set(i.value)); return i; };

// ---------- Make surface ----------
interface PointFile { id: string; name: string; table: RawTable; cols: [number, number, number] }
const make = { of: null as object | null, on: new Set<string>(), files: [] as PointFile[], longest: 0, edge: true, name: '' };
const MOST = 200_000;

const GUESS: RegExp[] = [/^(x|e|east(ing)?s?|xcoord\w*|x_.*|mid_?x|centro?id_?x)$/i, /^(y|n|north(ing)?s?|ycoord\w*|y_.*|mid_?y|centro?id_?y)$/i, /^(z|rl|elev(ation)?|height|h|level|zcoord\w*|z_.*|mid_?z)$/i];
/** Columns of a point file: by name, otherwise the first three that hold numbers. */
export function pointColumns(t: RawTable): [number, number, number] | null {
  const named = GUESS.map((g) => t.headers.findIndex((c) => g.test(c.trim().replace(/[ (].*$/, ''))));
  if (named.every((i) => i >= 0)) return named as [number, number, number];
  const some = t.rows.slice(0, 200), nums = t.headers.map((_, i) => i).filter((i) => some.filter((r) => typeof r[i] === 'number').length > some.length * 0.8);
  const from = nums.length > 3 && some.every((r, i) => !i || Number(r[nums[0]]) - Number(some[i - 1][nums[0]]) === 1) ? 1 : 0; // point numbers come first
  return nums.length >= from + 3 ? [nums[from], nums[from + 1], nums[from + 2]] : null;
}
/** Survey instruments also write columns apart with spaces, and notes after a #. */
async function readPoints(f: File): Promise<RawTable[]> {
  if (/\.xlsx$/i.test(f.name)) return parseFile(f);
  if (f.size > 300e6) throw new Error(`${f.name} is ${Math.round(f.size / 1e6)} MB, too large to read here.`);
  return pointText(f.name, await f.text());
}
export function pointText(name: string, text: string): RawTable[] {
  const rows = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim() && !/^\s*[#/]/.test(l)), plain = rows.slice(0, 20).every((l) => !/[,;\t]/.test(l));
  return parseText(name, (plain ? rows.map((l) => l.trim().replace(/\s+/g, '\t')) : rows).join('\n'));
}
const pointsIn = (f: PointFile): number[] => f.table.rows.flatMap((r) => { const p = f.cols.map((c) => r[c]); return p.every((v) => typeof v === 'number') ? (p as number[]) : []; });
/** One point for each small square when there are too many; the square grows until they fit. */
export function fewer(xyz: number[], most: number): number[] {
  if (xyz.length / 3 <= most) return xyz;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < xyz.length; i += 3) { x0 = Math.min(x0, xyz[i]); x1 = Math.max(x1, xyz[i]); y0 = Math.min(y0, xyz[i + 1]); y1 = Math.max(y1, xyz[i + 1]); }
  for (let d = Math.sqrt(((x1 - x0) * (y1 - y0)) / most) || 1; ; d *= 1.2) {
    const had = new Set<number>(), nx = Math.ceil((x1 - x0) / d) + 1, out: number[] = [];
    for (let i = 0; i < xyz.length; i += 3) { const k = Math.floor((xyz[i + 1] - y0) / d) * nx + Math.floor((xyz[i] - x0) / d); if (!had.has(k)) { had.add(k); out.push(xyz[i], xyz[i + 1], xyz[i + 2]); } }
    if (out.length / 3 <= most) return out;
  }
}

function gathered() {
  const s: Strings = { xyz: [], seg: [] }, closed: Pt[][] = [];
  let lines = 0, flat = 0, all = 0;
  for (const l of state.mapLayers) {
    if (!make.on.has(l.id) || l.kind !== 'lines' || l.draped) continue;
    for (let k = 0; k < l.starts.length - 1; k++) {
      const p: number[] = [];
      for (let i = l.starts[k]; i < l.starts[k + 1]; i++) { if (Number.isFinite(l.xyz[3 * i + 2])) p.push(l.xyz[3 * i], l.xyz[3 * i + 1], l.xyz[3 * i + 2]); else flat++; }
      if (!p.length) continue;
      lines++;
      addLine(s, p, l.kinds[k] !== 0);
      const n = p.length / 3, ends = n > 3 && Math.hypot(p[0] - p[3 * n - 3], p[1] - p[3 * n - 2]) < 0.01;
      if (l.kinds[k] === 1 || (l.kinds[k] === 0 && ends)) closed.push(Array.from({ length: ends ? n - 1 : n }, (_, i): Pt => [p[3 * i], p[3 * i + 1]]));
    }
  }
  const loosePts: number[] = [];
  if (make.on.has('collars')) for (const c of state.shownCollars()) loosePts.push(c.x, c.y, c.z);
  for (const f of make.files) if (make.on.has(f.id)) for (const v of pointsIn(f)) loosePts.push(v);
  all = loosePts.length / 3;
  const use = fewer(loosePts, MOST);
  for (const v of use) s.xyz.push(v);
  return { s, closed, lines, flat, points: all, used: use.length / 3 };
}

export function surfacePanel(host: ShapeHost): HTMLElement {
  if (make.of !== state.project) Object.assign(make, { of: state.project, on: new Set(), files: [], name: '', longest: 0, edge: true });
  const el = intro('Lay a surface over points and lines, such as a survey, contours or crest and toe lines. It follows every line exactly.');
  const list = state.mapLayers.filter((l): l is LinesLayer => l.kind === 'lines' && !l.draped && (l.kinds.includes(0) || l.kinds.includes(1)));
  if (!make.on.size) for (const l of list) if (state.isTarget('layer', l.id)) make.on.add(l.id);
  const tick = (id: string, label: string, hint: string, more?: HTMLElement) => { const c = h('input', { type: 'checkbox', checked: make.on.has(id) }); c.addEventListener('change', () => { if (c.checked) make.on.add(id); else make.on.delete(id); host.again(); }); return h('div', { class: 'pick-row' }, h('label', { class: 'inline' }, c, label), h('span', { class: 'hint' }, hint), more ?? null); };
  const rows = list.map((l) => tick(l.id, l.name, `${int(l.kinds.reduce((n, k) => n + (k === 2 ? 0 : 1), 0))} lines`));
  if (state.project?.collars.length) rows.push(tick('collars', 'Collars of the drill holes', `${int(state.shownCollars().length)} points`));
  for (const f of make.files) rows.push(tick(f.id, f.name, `${int(pointsIn(f).length / 3)} points`, h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': `Remove ${f.name}`, onclick: () => { make.files = make.files.filter((q) => q !== f); make.on.delete(f.id); host.again(); } }, icon('trash', 14))));
  el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, 'Made from'), rows.length ? h('div', { class: 'pick-list' }, ...rows) : h('div', { class: 'hint' }, 'No lines yet. Add a point file here, open a .dxf or .duf, or draw lines (Modelling tab).'),
    h('button', { class: 'btn', onclick: async () => {
      const files = await pickFiles('.csv,.txt,.xyz,.asc,.pts,.xlsx', true), p = state.project;
      for (const f of files) {
        try {
          for (const t of await readPoints(f)) {
            // A file of bare numbers has no names over its columns, so its first row is a point too.
            if (t.headers.every((c) => Number.isFinite(Number(c)))) { t.rows.unshift(t.headers.map(Number)); t.headers = t.headers.map((_, i) => `Column ${i + 1}`); }
            const cols = pointColumns(t);
            if (!cols) { toast(`${t.source} has no three columns of numbers for X, Y and height.`, 'error', 6000); continue; }
            if (state.project !== p) return;
            const id = newId();
            make.files.push({ id, name: t.source, table: t, cols });
            make.on.add(id);
          }
        } catch (e) { toast(e instanceof Error ? e.message : `Could not read ${f.name}`, 'error', 6000); }
      }
      host.again();
    } }, 'Add a point file')));
  for (const f of make.files.filter((q) => make.on.has(q.id))) {
    const opts = f.table.headers.map((c, i) => ({ value: String(i), label: c })), pick = (k: 0 | 1 | 2, label: string) => field(label, select(opts, String(f.cols[k]), (v) => { f.cols[k] = Number(v); host.again(); }));
    const p = pointsIn(f);
    el.append(h('div', { class: 'form-card' }, h('div', { class: 'card-title' }, f.name), h('div', { class: 'row3' }, pick(0, 'Easting (X)'), pick(1, 'Northing (Y)'), pick(2, 'Height (Z)')), h('div', { class: 'hint' }, p.length ? `First point: ${r2(p[0])}, ${r2(p[1])}, height ${r2(p[2])}. Is that right?` : 'These columns hold no points.')));
  }
  const g = gathered(), edge = g.closed.length ? outerLine(g.closed, g.s.xyz) : null, n = g.s.xyz.length / 3;
  if (n) {
    el.append(h('div', { class: 'facts' }, h('span', null, 'Lines'), h('b', null, int(g.lines)), h('span', null, 'Points'), h('b', null, int(g.points))));
    if (g.used < g.points) el.append(h('div', { class: 'hint' }, `So many points are too heavy for a browser, so ${int(g.used)} of them are used, evenly spread.`));
    if (g.flat) el.append(h('div', { class: 'verdict warn' }, `${int(g.flat)} points without a height are left out.`));
    if (edge) { const c = h('input', { type: 'checkbox', checked: make.edge }); c.addEventListener('change', () => { make.edge = c.checked; }); el.append(h('label', { class: 'inline' }, c, 'Stop at the outer line')); }
    el.append(field('Leave out sides longer than, m', numInput(make.longest, (v) => { make.longest = Math.max(0, v); }, { min: '0' }), 'Keeps the surface from reaching across places without data. 0 joins everything.'));
  }
  el.append(field('Name', nameBox(make.name, freeName('Surface'), (v) => { make.name = v; })), worker('Make the surface', () => {
    const m = makeSurface(g.s, { longest: make.longest, edge: make.edge ? edge : null });
    if (!m) { toast('No surface can be made: it needs at least three points that are not on one line.', 'error', 6000); return; }
    const l = solidLayer(newId(), freeName(make.name.trim() || 'Surface'), loose(m.tin), nextColour(), 'Made from points and lines');
    make.name = ''; make.on.clear();
    keepShape(host, l, `${l.name} made, ${int(m.tin.tri.length / 3)} faces.${m.crossings ? ` ${int(m.crossings)} ${m.crossings === 1 ? 'line crosses' : 'lines cross'} another one at a different height: the surface goes through the middle there.` : ''}${m.lost ? ` ${int(m.lost)} short pieces of line could not be followed.` : ''}`);
  }, n < 3));
  return el;
}

// ---------- Contours ----------
const lines = { of: null as object | null, surface: '', every: 0, main: 5, name: '' };
const NICE = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100];
const heightsOf = (s: Surface): [number, number] => (s.kind === 'dem' ? [s.zmin, s.zmax] : [s.bbox[2], s.bbox[5]]);
const chosen = (all: Surface[], id: string) => all.find((s) => s.id === id) ?? all.find((s) => state.isTarget('layer', s.id)) ?? all[0];
const names = (all: Surface[]) => all.map((s) => ({ value: s.id, label: s.name }));
const none = (el: HTMLElement) => { el.append(h('div', { class: 'hint' }, 'There is no surface yet. Make one from points and lines, or open an elevation grid (.tif) or faces (.dxf, .obj, .duf).')); return el; };

export function contoursPanel(host: ShapeHost): HTMLElement {
  if (lines.of !== state.project) Object.assign(lines, { of: state.project, surface: '', every: 0, name: '' });
  const el = intro('Lines of equal height on a surface, with the height written on the main ones.'), all = surfaces();
  if (!all.length) return none(el);
  const s = chosen(all, lines.surface), [lo, hi] = heightsOf(s), free = NICE.find((v) => (hi - lo) / v <= 25) ?? 200, every = lines.every || free;
  el.append(field('Surface', select(names(all), s.id, (v) => { lines.surface = v; lines.every = 0; host.again(); })),
    h('div', { class: 'row2' }, field('A line every, m', numInput(every, (v) => { lines.every = v > 0 ? v : 0; host.again(); }, { min: '0' })), field('Main line every', select([2, 4, 5, 10].map((v) => ({ value: String(v), label: `${v} lines, ${r2(v * every)} m` })), String(lines.main), (v) => { lines.main = Number(v); }))),
    h('div', { class: 'hint' }, `${s.name} goes from ${r2(lo)} to ${r2(hi)} m, so this gives ${int(Math.max(0, Math.floor(hi / every + 1e-9) - Math.ceil(lo / every - 1e-9) + 1))} levels.`),
    field('Name', nameBox(lines.name, freeName(`${s.name} contours`), (v) => { lines.name = v; })),
    worker('Draw the contours', () => {
      if ((hi - lo) / every > 1000) { toast('That is more than 1,000 levels. Use a larger step.', 'error', 6000); return; }
      const { tin, step, coarse } = tinFrom(s, null, 360_000), c = contours(tin, every, 0, step ? step * 0.12 : 0.02);
      if (!c.length) { toast('No level falls on this surface. Use a smaller step.', 'info', 5000); return; }
      const main = (z: number) => Math.abs(z / (every * lines.main) - Math.round(z / (every * lines.main))) < 1e-6;
      const l = newLayer(lines.name.trim() || `${s.name} contours`, `Contours of ${s.name}`, shapeOf(new Float64Array(), c.map((q) => ({ group: main(q.z) ? 1 : 0, kind: q.closed ? 1 : 0, xyz: q.line }))), [{ name: 'Contours', color: '#b08d57' }, { name: 'Main contours', color: '#8a5a2b' }], { heights: true });
      lines.name = '';
      keepShape(host, l, `${l.name} drawn, ${int(c.length)} lines.${coarse ? ` The grid is large, so its heights were taken every ${r2(step!)} m.` : ''}`);
    }));
  return el;
}

// ---------- Cut a surface ----------
const cut = { of: null as object | null, first: '', second: '', how: 'below' as SurfaceCut, name: '' };
const HOW: { value: SurfaceCut; label: string; what: string }[] = [
  { value: 'below', label: 'The first, only below the second', what: 'For example a pit, cut off at the ground.' },
  { value: 'above', label: 'The first, only above the second', what: 'For example a dump, only where it stands above the ground.' },
  { value: 'lowest', label: 'The lowest of both, as one surface', what: 'For example the ground as it will look with the pit in it.' },
  { value: 'highest', label: 'The highest of both, as one surface', what: 'For example the ground with a dump on it.' },
  { value: 'between', label: 'A solid of what lies between', what: 'Where the first is below the second. For example all rock between a pit and the ground.' },
];
export function cutSurfacePanel(host: ShapeHost): HTMLElement {
  if (cut.of !== state.project) Object.assign(cut, { of: state.project, first: '', second: '', name: '' });
  const el = intro('Cut one surface by another, put two together, or make a solid of the ground between them.'), all = surfaces();
  if (all.length < 2) { el.append(h('div', { class: 'hint' }, `${all.length ? 'There is only one surface. ' : ''}Add two surfaces that lie over each other: make them from points and lines, or open elevation grids (.tif) or faces (.dxf, .obj, .duf).`)); return el; }
  const a = chosen(all, cut.first), over = (p: Surface, q: Surface) => { const b = layerBounds(p), c = layerBounds(q); return Math.min(b[2], c[2]) > Math.max(b[0], c[0]) && Math.min(b[3], c[3]) > Math.max(b[1], c[1]); };
  const b = all.find((s) => s.id === cut.second && s !== a) ?? all.find((s) => s !== a && over(a, s)) ?? all.find((s) => s !== a)!, how = HOW.find((q) => q.value === cut.how)!;
  const free = how.value === 'between' ? `Between ${a.name} and ${b.name}` : how.value === 'below' || how.value === 'above' ? `${a.name} ${how.value} ${b.name}` : `${a.name} and ${b.name}`;
  el.append(field('First surface', select(names(all), a.id, (v) => { cut.first = v; if (v === b.id) cut.second = a.id; host.again(); })), field('Second surface', select(names(all), b.id, (v) => { cut.first = v === a.id ? b.id : a.id; cut.second = v; host.again(); })),
    field('Keep', select(HOW, how.value, (v) => { cut.how = v as SurfaceCut; host.again(); }), how.what), field('Name', nameBox(cut.name, freeName(free), (v) => { cut.name = v; })));
  if (!over(a, b)) { el.append(h('div', { class: 'verdict warn' }, 'These two do not lie over each other.')); return el; }
  el.append(worker(how.value === 'between' ? 'Make the solid' : 'Make the surface', async () => {
    const p = state.project, x = layerBounds(a), y = layerBounds(b), box: [number, number, number, number] | null = how.value === 'lowest' || how.value === 'highest' ? null : [Math.max(x[0], y[0]), Math.max(x[1], y[1]), Math.min(x[2], y[2]), Math.min(x[3], y[3])];
    try {
      const f = tinFrom(a, box), g = tinFrom(b, box), r = await cutSurfaces(f.tin, g.tin, how.value);
      if (state.project !== p) return;
      if (!r) { toast('Nothing is left: the first surface is never on that side of the second one.', 'info', 6000); return; }
      const l = solidLayer(newId(), freeName(cut.name.trim() || free), r.tris, nextColour(), `Made from ${a.name} and ${b.name}`), coarse = [f, g].filter((q) => q.coarse).map((q) => r2(q.step!));
      cut.name = '';
      keepShape(host, l, `${l.name} made${r.volume === null ? '' : `, ${int(r.volume)} m³`}.${r.walls ? ` ${a.name} ends before it meets ${b.name}, so an upright wall was put at its edge.` : ''}${coarse.length ? ` Heights of large grids were taken every ${coarse.join(' and ')} m.` : ''}`);
    } catch (e) { toast(why(e, `${a.name} or ${b.name}`), 'error', 8000); }
  }));
  return el;
}

// ---------- Join and cut solids ----------
type SolidHow = 'join' | 'inside' | 'minus' | 'below' | 'above';
const both = { of: null as object | null, first: '', second: '', how: 'inside' as SolidHow, name: '' };
const SOLID_HOW: { value: SolidHow; label: string; what: string }[] = [
  { value: 'join', label: 'Join it with another solid', what: 'Ground that is in both counts once.' },
  { value: 'inside', label: 'Keep only what is inside another solid', what: 'For example the ore inside the pit.' },
  { value: 'minus', label: 'Take another solid out of it', what: 'For example the pit without what is already mined.' },
  { value: 'below', label: 'Keep the part below a surface', what: 'For example the ore below the ground of today.' },
  { value: 'above', label: 'Keep the part above a surface', what: 'For example the ore above a pit floor.' },
];
let had: { key: string; a: unknown; b: unknown; r: { tris: Float64Array; volume: number } | null | string } | null = null, asked = 0;
export function joinPanel(host: ShapeHost): HTMLElement {
  if (both.of !== state.project) Object.assign(both, { of: state.project, first: '', second: '', name: '' });
  const el = intro('Join two solids, keep what they share, or cut one by the other or by a surface.'), all = solidLayers(), over = surfaces();
  if (!all.length) { el.append(h('div', { class: 'hint' }, 'Make or open a solid first.')); return el; }
  const picked = all.filter((l) => state.isTarget('layer', l.id)), a = all.find((l) => l.id === both.first) ?? picked[0] ?? all[0], how = SOLID_HOW.find((q) => q.value === both.how)!, open = how.value === 'below' || how.value === 'above';
  const list: (LinesLayer | Surface)[] = open ? over : all.filter((l) => l !== a), b = list.find((l) => l.id === both.second) ?? list.find((l) => state.isTarget('layer', l.id)) ?? list[0];
  el.append(field('Solid', select(all.map((l) => ({ value: l.id, label: l.name })), a.id, (v) => { both.first = v; if (v === both.second) both.second = a.id; host.again(); })), field('What to do', select(SOLID_HOW, how.value, (v) => { both.how = v as SolidHow; both.second = ''; host.again(); }), how.what));
  if (!b) { el.append(h('div', { class: 'hint' }, open ? 'There is no surface yet. Make one from points and lines, or open an elevation grid (.tif) or faces.' : 'There is only one solid. Make or open another one first.')); return el; }
  el.append(field(open ? 'Surface' : 'Other solid', select(list.map((l) => ({ value: l.id, label: l.name })), b.id, (v) => { both.second = v; host.again(); })));
  const free = { join: `${a.name} and ${b.name}`, inside: `${a.name} inside ${b.name}`, minus: `${a.name} without ${b.name}`, below: `${a.name} below ${b.name}`, above: `${a.name} above ${b.name}` }[how.value];
  const raw = (l: LinesLayer | Surface) => (l.kind === 'dem' ? l.z : l.xyz), key = `${a.id} ${how.value} ${b.id}`, now = had && had.key === key && had.a === raw(a) && had.b === raw(b) ? had.r : undefined, v = solidVolume(a);
  if (now === undefined) {
    const turn = ++asked, tris = closedIn(a).map((s) => s.tris), keep = (r: NonNullable<typeof had>['r']) => { if (turn !== asked) return; had = { key, a: raw(a), b: raw(b), r }; host.again(); };
    void later().then(() => (turn !== asked ? null : open ? cutSolid(tris, tinFrom(b as Surface, a.bbox && [a.bbox[0], a.bbox[1], a.bbox[3], a.bbox[4]]).tin, how.value as 'below' | 'above') : combineSolids(tris, closedIn(b as LinesLayer).map((s) => s.tris), how.value as 'join' | 'inside' | 'minus'))).then(keep, (e) => keep(why(e, `${a.name} and ${b.name}`)));
  }
  if (typeof now === 'string') { el.append(h('div', { class: 'verdict warn' }, now)); return el; }
  el.append(h('div', { class: 'facts' }, h('span', null, a.name), h('b', null, `${int(v)} m³`), ...(open ? [] : [h('span', null, b.name), h('b', null, `${int(solidVolume(b as LinesLayer))} m³`)]), h('span', null, 'Result'), h('b', null, now === undefined ? 'Working…' : now ? `${int(now.volume)} m³` : 'Nothing left')),
    field('Name', nameBox(both.name, freeName(free), (q) => { both.name = q; })),
    h('button', { class: 'btn primary', disabled: !now, onclick: () => {
      if (!now) return;
      const l = solidLayer(newId(), freeName(both.name.trim() || free), now.tris, nextColour(), `Made from ${a.name} and ${b.name}`);
      both.name = ''; both.first = a.id; both.second = b.id;
      keepShape(host, l, `${l.name} made, ${int(now.volume)} m³. The solids it was made from are still there.`);
    } }, 'Make the solid'), h('div', { class: 'hint' }, 'For tonnes and grade of the new solid, use Query (General tab).'));
  return el;
}
