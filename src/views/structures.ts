// Data & analysis > Structures: load oriented-core measurements, stereonet, set statistics.
import { buildStructures, meanPlane, poleXY, type OrientedStructure } from '../core/structures';
import { demoStructures } from '../demo/synth';
import { parseFile } from '../io/parse';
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

function stereonet(items: OrientedStructure[]): SVGSVGElement {
  const S = 300, R = 130, c = S / 2;
  const el = svg('svg', { viewBox: `0 0 ${S} ${S}`, class: 'stereonet', role: 'img', 'aria-label': 'Stereonet of poles to planes' });
  el.append(svg('circle', { cx: c, cy: c, r: R, class: 'sn-rim' }));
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
    const dot = svg('circle', { cx: c + x * R, cy: c - y * R, r: 3.2, fill: structureColor(it.row.type), class: 'sn-pole' });
    const tt = svg('title', {});
    tt.textContent = `${it.row.type} · ${it.row.holeId} @ ${it.row.depth} m · dip ${it.dip.toFixed(0)}° → ${it.dipDir.toFixed(0).padStart(3, '0')}°`;
    dot.append(tt);
    el.append(dot);
  }
  return el;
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
      const lines = ['HoleID,Depth,Type,Alpha,Beta,Dip,DipDirection,X,Y,Z'];
      for (const it of items) lines.push([it.row.holeId, it.row.depth, it.row.type, it.row.alpha ?? '', it.row.beta ?? '', it.dip.toFixed(1), it.dipDir.toFixed(1), it.pos.x.toFixed(2), it.pos.y.toFixed(2), it.pos.z.toFixed(2)].join(','));
      download('structures_oriented.csv', lines.join('\n'), 'text/csv');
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
  wrap.append(h('div', { class: 'struct-grid' },
    h('div', { class: 'struct-net' }, h('div', { class: 'sub-head' }, 'Stereonet · poles to planes'), stereonet(visible), h('div', { class: 'hint' }, 'Lower hemisphere, equal area. Each dot is the pole of one plane; clusters are sets. Hover a dot for details.')),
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
