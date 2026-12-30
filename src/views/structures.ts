// Data & analysis > Structures: load oriented-core measurements, stereonet, set statistics.
import { above, along, angleBetween, buildStructures, dipToNormal, meanPlane, netDensity, normalToDip, planeAt, poleXY, type OrientedStructure } from '../core/structures';
import { look, type Row } from '../ui/look';
import { keepUndo } from '../ui/undo';
import { demoStructures } from '../demo/synth';
import { parseFile, toCsv } from '../io/parse';
import { state } from '../state';
import { ask, download, h, toast } from '../ui/dom';
import { icon } from '../ui/icons';

const SVGNS = 'http://www.w3.org/2000/svg';
const KNOWN: Record<string, string> = { vein: '#ffd166', fault: '#ef476f', joint: '#8ecae6', bedding: '#06d6a0', foliation: '#c77dff', contact: '#f4a261', shear: '#e76f51', fracture: '#90be6d' };
const PALETTE = ['#ffd166', '#ef476f', '#8ecae6', '#06d6a0', '#c77dff', '#f4a261', '#90be6d', '#e76f51'];

/** Colour for a structure type (shared by 3D, sections and the stereonet). */
export function structureColor(type: string): string {
  const k = state.project?.style.structureColors?.[type] ?? KNOWN[type.toLowerCase()];
  if (k) return k;
  const i = state.structureTypes().indexOf(type);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

function svg<K extends keyof SVGElementTagNameMap>(tag: K, a: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  return e;
}

async function importStructures(rerender: () => void) {
  const i = h('input', { type: 'file', accept: '.csv,.txt,.tsv,.xlsx' }) as HTMLInputElement;
  i.addEventListener('change', async () => {
    const f = i.files?.[0];
    if (!f || !state.project) return;
    try {
      const [t] = await parseFile(f);
      if (!t) throw new Error('No rows found');
      state.setStructures(buildStructures(t));
      const o = state.orientedStructures();
      toast(`Loaded ${o.items.length} structures${o.skipped ? `; ${o.skipped} skipped (unknown hole or vertical hole without dip/dip direction)` : ''}`, o.items.length ? 'ok' : 'error', 7000);
      rerender();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error', 7000);
    }
  });
  i.click();
}

/** The set picked on the net: everything within an angle of a plane. */
let picked: { of: object; dip: number; dipDir: number; angle: number } | null = null;
let contours = true;
const NET = 49;
const degrees = (p: { dip: number; dipDir: number }) => `${p.dip.toFixed(0)}° → ${p.dipDir.toFixed(0).padStart(3, '0')}°`;
const inPick = (i: { dip: number; dipDir: number }) => !!picked && angleBetween(i, picked) <= picked.angle;

/** Steps for the contours: about six, at round multiples of an even spread. */
function levelsOf(v: Float64Array): number[] {
  let max = 0;
  for (const q of v) max = Math.max(max, q);
  const st = [0.5, 1, 2, 3, 5, 10, 20, 50, 100].find((s) => max / s <= 7) ?? max / 6;
  return Array.from({ length: Math.floor(max / st) }, (_, i) => (i + 1) * st).filter((l) => l > 1);
}

function stereonet(items: OrientedStructure[], levels: number[], dens: Float64Array | null, rerender: () => void): SVGSVGElement {
  const S = 300, R = 130, c = S / 2;
  const el = svg('svg', { viewBox: `0 0 ${S} ${S}`, class: 'stereonet', role: 'img', 'aria-label': 'Stereonet of poles to planes' });
  el.append(svg('circle', { cx: c, cy: c, r: R, class: 'sn-rim' }));
  if (dens && levels.length) {
    const clip = svg('clipPath', { id: 'sn-clip' }), g = svg('g', { 'clip-path': 'url(#sn-clip)' }), at = (q: [number, number]) => `${(c + ((2 * q[0]) / (NET - 1) - 1) * R).toFixed(1)},${(c - ((2 * q[1]) / (NET - 1) - 1) * R).toFixed(1)}`;
    clip.append(svg('circle', { cx: c, cy: c, r: R }));
    for (const l of levels) g.append(svg('path', { d: above(dens, NET, l).map((s) => `M${s.map(at).join('L')}Z`).join(''), class: 'sn-band' }));
    el.append(clip, g);
  }
  for (const a of [0, 90]) {
    const t = (a * Math.PI) / 180;
    el.append(svg('line', { x1: c - R * Math.sin(t), y1: c - R * Math.cos(t), x2: c + R * Math.sin(t), y2: c + R * Math.cos(t), class: 'sn-grid' }));
  }
  for (const [lab, x, y] of [['N', c, c - R - 8], ['E', c + R + 9, c + 4], ['S', c, c + R + 16], ['W', c - R - 9, c + 4]] as const) {
    const t = svg('text', { x, y, class: 'sn-label', 'text-anchor': 'middle' });
    t.textContent = lab;
    el.append(t);
  }
  for (const it of items) {
    const [x, y] = poleXY(it.dip, it.dipDir);
    const dot = svg('circle', { cx: c + x * R, cy: c - y * R, r: items.length > 500 ? 2 : 3.2, fill: structureColor(it.row.type), class: `sn-pole${picked && !inPick(it) ? ' off' : ''}` });
    const tt = svg('title', {});
    tt.textContent = `${it.row.type} · ${it.row.holeId} @ ${it.row.depth} m · dip ${degrees(it)}. Click to see it in 3D.`;
    dot.append(tt);
    dot.addEventListener('click', () => {
      if (moved) return;
      state.select(it.row.holeId);
      if (!state.showStructures) { state.showStructures = true; state.emit('structures'); }
      look.at(it.pos.x, it.pos.y, it.pos.z, it.row.holeId, `${it.row.type} at ${it.row.depth} m`, [['Dip', `${it.dip.toFixed(0)}°`], ['Dip direction', `${it.dipDir.toFixed(0)}°`], ...(it.row.alpha === null ? [] : [['Alpha', `${it.row.alpha}°`] as Row]), ...(it.row.beta === null ? [] : [['Beta', `${it.row.beta}°`] as Row])]);
    });
    el.append(dot);
  }
  if (dens) el.append(svg('path', { d: levels.map((l) => along(dens, NET, l).filter((s) => s.every(([i, j]) => Math.hypot((2 * i) / (NET - 1) - 1, (2 * j) / (NET - 1) - 1) <= 1.01)).map((s) => `M${s.map(([i, j]) => `${(c + ((2 * i) / (NET - 1) - 1) * R).toFixed(1)},${(c - ((2 * j) / (NET - 1) - 1) * R).toFixed(1)}`).join('L')}`).join('')).join(''), class: 'sn-line' }));
  // A set: press in its middle and drag outwards. Near the rim it goes on at the other side, as planes do.
  const ring = svg('path', { class: 'sn-ring' });
  el.append(ring);
  const draw = () => {
    if (!picked) { ring.setAttribute('d', ''); return; }
    const n = dipToNormal(picked.dip, picked.dipDir), side = Math.abs(n[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0], cr = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], one = (a: number[]) => { const l = Math.hypot(...a); return a.map((q) => q / l); };
    const u = one(cr(n, side)), v = cr(n, u), t = (picked.angle * Math.PI) / 180;
    let d = '', was: [number, number] | null = null;
    for (let i = 0; i <= 120; i++) {
      const f = (i / 120) * 2 * Math.PI, w = [0, 1, 2].map((k) => n[k] * Math.cos(t) + (u[k] * Math.cos(f) + v[k] * Math.sin(f)) * Math.sin(t)) as [number, number, number], q = normalToDip(w), [x, y] = poleXY(q.dip, q.dipDir), at: [number, number] = [c + x * R, c - y * R];
      d += `${was && Math.hypot(at[0] - was[0], at[1] - was[1]) < R / 2 ? 'L' : 'M'}${at[0].toFixed(1)},${at[1].toFixed(1)}`;
      was = at;
    }
    ring.setAttribute('d', d);
  };
  draw();
  let from: { dip: number; dipDir: number } | null = null, moved = false, sx = 0, sy = 0;
  const place = (e: PointerEvent) => { const b = el.getBoundingClientRect(), x = (((e.clientX - b.left) / b.width) * S - c) / R, y = (c - ((e.clientY - b.top) / b.height) * S) / R; return Math.hypot(x, y) <= 1.02 ? planeAt(x, y) : null; };
  el.addEventListener('pointerdown', (e) => { if (e.button) return; from = place(e); moved = false; sx = e.clientX; sy = e.clientY; });
  el.addEventListener('pointermove', (e) => {
    if (!from) return;
    if (!moved && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) return;
    if (!moved) { moved = true; el.setPointerCapture(e.pointerId); }
    const to = place(e);
    if (to) { picked = { of: state.project!, ...from, angle: Math.max(2, angleBetween(from, to)) }; draw(); }
  });
  const end = () => { if (from && moved) { from = null; rerender(); } from = null; };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  return el;
}

/** What is in the picked set, and what can be done with it. */
function pickedCard(items: OrientedStructure[], rerender: () => void): HTMLElement | null {
  if (!picked) return null;
  const set = items.filter(inPick), m = meanPlane(set), name = h('input', { type: 'text', placeholder: 'Set 1', style: 'width:110px', 'aria-label': 'Name of the set', maxlength: 40 }) as HTMLInputElement;
  const save = () => {
    const d = state.project?.structures, rows = new Set(set.map((i) => i.row)), to = name.value.trim() || name.placeholder;
    if (!d) return;
    picked = null;
    state.setStructures({ ...d, rows: d.rows.map((r) => (rows.has(r) ? { ...r, type: to } : r)) });
    keepUndo(`Set ${to}`);
    toast(`${rows.size} measurements are now ${to}.`, 'ok', 5000);
    rerender();
  };
  let k = 1;
  while (state.structureTypes().includes(`Set ${k}`)) k++;
  name.placeholder = `Set ${k}`;
  return h('div', { class: 'struct-pick' }, h('div', { class: 'panel-head' }, 'Picked set', h('span', { class: 'spacer' }), h('button', { class: 'btn link', onclick: () => { picked = null; rerender(); } }, 'Clear')),
    m ? h('div', { class: 'struct-mean' }, degrees(m)) : null, h('div', { class: 'hint' }, `${set.length} of ${items.length} planes, within ${picked.angle.toFixed(0)}° of the place you pressed.`),
    set.length ? h('div', { class: 'row-actions' }, name, h('button', { class: 'btn small', onclick: save }, 'Make it a set'), m ? h('button', { class: 'btn small', title: 'Use this direction for the true width of intercepts', onclick: () => { state.setOrePlane(m); toast('Intercepts now show their true width across this plane.', 'ok', 5000); } }, 'Use for true width') : null) : null);
}

export function renderStructures(rerender: () => void): HTMLElement {
  const p = state.project!;
  const wrap = h('div', { class: 'structures' });
  if (!p.structures) {
    const isDemo = p.collars.some((c) => c.holeId.startsWith('MZD'));
    wrap.append(h('div', { class: 'explain-box' },
      h('p', null, h('b', null, 'Oriented core. '), 'Load a table of structural measurements (veins, faults, joints, bedding…). Each row needs a hole ID and a depth, plus either:'),
      h('ul', null,
        h('li', null, h('b', null, 'Alpha and beta '), 'from oriented core. Alpha is the angle between the core axis and the plane; beta is measured clockwise from the bottom-of-hole line, looking down the hole. Coreline Studio uses your surveys to turn them into true dip and dip direction.'),
        h('li', null, h('b', null, 'Dip and dip direction '), 'if they are already calculated.'),
      ),
      h('p', null, 'An optional ', h('b', null, 'type'), ' column (Vein, Fault…) groups and colours them. Structures appear as small discs on the holes in 3D, as ticks on sections, and on a stereonet here.'),
    ));
    wrap.append(h('div', { class: 'row-actions' },
      h('button', { class: 'btn primary', onclick: () => void importStructures(rerender) }, 'Load structure file…'),
      isDemo ? h('button', { class: 'btn', onclick: () => { state.setStructures(demoStructures(p)); rerender(); } }, 'Load demo structures') : null,
    ));
    return wrap;
  }
  const { items, skipped } = state.orientedStructures();
  const types = state.structureTypes();
  const show = h('input', { type: 'checkbox', checked: state.showStructures }) as HTMLInputElement;
  show.addEventListener('change', () => { state.showStructures = show.checked; state.emit('structures'); });
  wrap.append(h('div', { class: 'row-actions' },
    h('label', { class: 'inline' }, show, 'Show on holes (3D and sections)'),
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', onclick: () => {
      const rows = items.map((it) => [it.row.holeId, it.row.depth, it.row.type, it.row.alpha ?? '', it.row.beta ?? '', it.dip.toFixed(1), it.dipDir.toFixed(1), it.pos.x.toFixed(2), it.pos.y.toFixed(2), it.pos.z.toFixed(2)]);
      download('structures_oriented.csv', toCsv(['HoleID', 'Depth', 'Type', 'Alpha', 'Beta', 'Dip', 'DipDirection', 'X', 'Y', 'Z'], rows), 'text/csv');
    } }, icon('download', 13), 'CSV with dip and dip direction'),
    h('button', { class: 'btn small', onclick: () => void importStructures(rerender) }, 'Replace file…'),
    h('button', { class: 'btn small danger', onclick: async () => { if (await ask('Remove the structures?', 'All structural measurements go from this project.', 'Remove')) { state.setStructures(undefined); rerender(); } } }, 'Remove'),
  ));
  if (skipped) wrap.append(h('div', { class: 'hint warn-text' }, `${skipped} measurement${skipped === 1 ? '' : 's'} skipped: the hole is not in your collars, or it is a vertical hole (beta needs an inclined hole).`));
  // Set summary cards with type toggles
  const cards = h('div', { class: 'struct-cards' });
  for (const t of types) {
    const set = items.filter((i) => i.row.type === t);
    const m = meanPlane(set);
    const on = !state.hiddenStructureTypes.has(t);
    const cb = h('input', { type: 'checkbox', checked: on }) as HTMLInputElement;
    cb.addEventListener('change', () => { if (cb.checked) state.hiddenStructureTypes.delete(t); else state.hiddenStructureTypes.add(t); state.emit('structures'); rerender(); });
    const spread = m ? (m.rbar > 0.95 ? 'tight set' : m.rbar > 0.8 ? 'fairly consistent' : 'scattered') : '';
    cards.append(h('label', { class: `struct-card ${on ? '' : 'dim'}` },
      h('div', { class: 'struct-card-head' }, cb, h('span', { class: 'swatch', style: `background:${structureColor(t)}` }), h('b', null, t), h('span', { class: 'hint' }, `${set.length}`)),
      m ? h('div', { class: 'struct-mean' }, `${m.dip.toFixed(0)}° → ${m.dipDir.toFixed(0).padStart(3, '0')}°`) : h('div', { class: 'hint' }, 'no orientations'),
      m ? h('div', { class: 'hint' }, `mean dip → dip direction · ${spread}`) : null,
    ));
  }
  const visible = items.filter((i) => !state.hiddenStructureTypes.has(i.row.type));
  if (picked?.of !== p) picked = null;
  const dens = contours && visible.length > 9 ? netDensity(visible, NET) : null, levels = dens ? levelsOf(dens) : [], lines = h('input', { type: 'checkbox', checked: contours }) as HTMLInputElement;
  lines.addEventListener('change', () => { contours = lines.checked; rerender(); });
  wrap.append(h('div', { class: 'struct-grid' },
    h('div', { class: 'struct-net' }, h('div', { class: 'sub-head' }, 'Stereonet · poles to planes'), stereonet(visible, levels, dens, rerender), h('label', { class: 'inline' }, lines, 'Contours'),
      levels.length ? h('div', { class: 'hint' }, `Shaded from ${levels[0]} to ${levels[levels.length - 1]} times as crowded as an even spread, in steps of ${levels.length > 1 ? levels[1] - levels[0] : levels[0]}.`) : null,
      pickedCard(visible, rerender) ?? h('div', { class: 'hint' }, 'Press in the middle of a cluster and drag outwards to pick a set. Click a dot to see it in 3D.'), h('div', { class: 'hint' }, 'Lower hemisphere, equal area. Each dot is the pole of one plane.')),
    h('div', null, h('div', { class: 'sub-head' }, 'Sets'), cards,
      h('div', { class: 'explain-box' }, h('b', null, 'Reading this. '), 'The mean is the average plane of each set. A "tight set" means the planes are nearly parallel, which is typical of a vein or fault system; "scattered" usually means joints or mixed structures.')),
  ));
  // Table
  const rows = items.slice(0, 400);
  wrap.append(h('div', { class: 'sub-head' }, `Measurements${items.length > 400 ? ` (first 400 of ${items.length})` : ''}`),
    h('div', { class: 'table-wrap' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, ...['Hole', 'Depth', 'Type', 'Alpha', 'Beta', 'Dip', 'Dip dir.'].map((x) => h('th', { class: x === 'Hole' || x === 'Type' ? '' : 'num' }, x)))),
      h('tbody', null, ...rows.map((it) => h('tr', null,
        h('td', null, it.row.holeId), h('td', { class: 'num' }, String(it.row.depth)), h('td', null, it.row.type),
        h('td', { class: 'num' }, it.row.alpha === null ? '' : String(it.row.alpha)), h('td', { class: 'num' }, it.row.beta === null ? '' : String(it.row.beta)),
        h('td', { class: 'num' }, `${it.dip.toFixed(0)}°`), h('td', { class: 'num' }, `${it.dipDir.toFixed(0).padStart(3, '0')}°`),
      ))),
    )));
  return wrap;
}
