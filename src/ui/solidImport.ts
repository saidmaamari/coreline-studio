// Closed solids from a DXF or OBJ become a column of a block model: rock types, or grade zones.
import { int } from '../compare';
import { blocksFrom, gridAround, type Solid } from '../io/solids';
import { modelOnlyRef, useAttr, ZONES, type ModelAttr } from '../models';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { rolePick } from './blockImport';
import { field, h, modal, numInput, select, toast } from './dom';

const close = (a: string, b: string) => { const q = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''); return q(a) === q(b) || (q(b).length > 1 && q(a).split(/[0-9]+$/)[0].endsWith(q(b))); };

export function openSolids(name: string, all: Solid[], done: () => void) {
  const solids = all.filter((s) => s.closed), open = all.filter((s) => !s.closed), fields = state.fields();
  const rocks = fields.filter((f) => f.kind === 'categorical'), grades = fields.filter((f) => f.kind === 'numeric'), had = state.reserveModel();
  // Names that match logged rock codes are rock types; otherwise they are most likely grade zones.
  const best = rocks.map((f) => ({ f, n: solids.filter((s) => state.categories(f.ref).some((c) => close(s.name, c))).length })).sort((a, b) => b.n - a.n)[0];
  let holds = best?.n ? best.f.ref : grades.length ? ZONES + grades[0].ref : '', into = had ? had.id : '', role: ModelEntry['role'] = 'reserve', size = Math.max(1, Math.min(10, state.benching.height / state.benching.flitches));
  let codes: string[] = [];
  const choices = () => (holds.startsWith(ZONES) ? state.materials(holds.slice(ZONES.length)).names : holds ? state.categories(holds) : []);
  const guess = () => {
    const c = choices();
    if (!holds.startsWith(ZONES)) { codes = solids.map((s) => c.find((q) => close(s.name, q)) ?? s.name); return; }
    const words: [RegExp, RegExp][] = [[/high|hg|rich/i, /high/i], [/med|mg|mid/i, /med/i], [/low|lg/i, /low/i], [/waste|barren/i, /waste/i]];
    const cuts = state.materials(holds.slice(ZONES.length)).breaks;
    codes = solids.map((s) => { const w = words.find(([a]) => a.test(s.name)), v = parseFloat(/(\d+(?:\.\d+)?)(?!.*\d)/.exec(s.name)?.[1] ?? ''), i = cuts.filter((q) => v >= q).length; return (w && c.find((q) => w[1].test(q))) ?? (Number.isFinite(v) && i ? c[i] : c[c.length > 1 ? 1 : 0]); });
  };
  guess();
  const list = h('div', { class: 'import-cols' }), nameIn = h('input', { type: 'text', value: 'Reserve model' });
  const draw = () => {
    const c = choices(), fixed = holds.startsWith(ZONES);
    list.replaceChildren(h('div', { class: 'import-row solid head' }, h('span', null, 'Solid in the file'), h('span', { class: 'num' }, 'Volume, m³'), h('span', null, fixed ? 'Material' : 'Code')),
      ...solids.map((s, i) => h('div', { class: 'import-row solid' }, h('b', null, s.name), h('span', { class: 'num' }, int(s.volume)),
        select([...c.map((q) => ({ value: q, label: q })), ...(fixed || c.includes(s.name) ? [] : [{ value: s.name, label: `${s.name} (new)` }]), { value: '', label: 'Leave out' }], codes[i], (v) => { codes[i] = v; }, { 'aria-label': `What ${s.name} is` }))),
      ...open.map((s) => h('div', { class: 'import-row solid off' }, h('b', null, s.name), h('span', { class: 'num' }, 'open'), h('span', { class: 'hint' }, 'Left out: its surface has gaps, so it has no inside'))));
  };
  draw();
  const sizeBox = field('Block size, m', numInput(size, (v) => { if (v > 0) size = v; })), nameBox = field('Name', nameIn), roleBox = rolePick(role, (r) => { role = r; });
  const sync = () => { for (const b of [sizeBox, nameBox, roleBox]) b.classList.toggle('hidden', !!into); };
  sync();
  modal(name, h('div', { class: 'block-import' },
    had ? field('Put them in', select([{ value: had.id, label: `${had.name}, on its own blocks` }, { value: '', label: 'A new block model' }], into, (v) => { into = v; sync(); })) : null,
    h('div', { class: 'row2' }, nameBox, sizeBox), roleBox,
    field('These solids show', select([...rocks.map((f) => ({ value: f.ref, label: f.label })), ...grades.map((f) => ({ value: ZONES + f.ref, label: `Zones of ${f.label}, by material class` })), { value: '', label: 'Something else' }], holds, (v) => { holds = v; guess(); draw(); }), 'Matched to the data in your holes, so it can be compared with a model built from them.'),
    list), [{ label: 'Cancel', onClick: done }, { label: 'Import', primary: true, onClick: () => {
    try {
      const names = [...new Set(codes.filter(Boolean))];
      if (!names.length) throw new Error('Choose what at least one solid is.');
      const host = state.models.find((m) => m.id === into), grid = host?.result?.grid ?? gridAround(solids, size), n = grid.nx * grid.ny * grid.nz;
      if (n > 12e6) throw new Error(`${Math.round(n / 1e6)} million blocks is more than a browser can hold. Use larger blocks.`);
      const ref = holds || modelOnlyRef(name), f = state.field(holds.startsWith(ZONES) ? holds.slice(ZONES.length) : holds), values = blocksFrom(solids, codes.map((c) => names.indexOf(c)), grid);
      if (!values.some((v) => v >= 0)) throw new Error('These solids are not where the model is. Check that both use the same coordinates.');
      const label = holds.startsWith(ZONES) ? `${f!.column} zones` : f?.label ?? name;
      const attr: ModelAttr = { kind: 'geology', meta: { field: ref, label, unit: '', sg: 0, method: 'Solids' }, result: { kind: 'geology', grid, values, variogram: null, elapsedMs: 0, categories: names, proportions: [], meshes: names.map((label) => ({ label, ...join(solids.filter((_, i) => codes[i] === label)) })) } };
      let m = host;
      if (m) m.attrs = [...m.attrs.filter((a) => a.meta.field !== ref), attr];
      else { m = { id: newId(), kind: 'geology', name: nameIn.value.trim() || name, visible: false, imported: true, density: null, settings: null, summary: '', attrs: [attr], result: null, meta: null, note: `${name}, ${solids.length} solids on blocks of ${size} m` }; state.models.push(m); }
      useAttr(m, ref);
      state.colourAttrs(m);
      if (!host && role) state.setRole(m.id, role);
      state.showModel(m.id);
      const real = solids.reduce((s, q, i) => s + (codes[i] ? q.volume : 0), 0), made = values.reduce((s, v) => s + (v >= 0 ? 1 : 0), 0) * grid.dx * grid.dy * grid.dz;
      toast(`${label} added to ${m.name}. ${int(made)} m³ in blocks, ${int(real)} m³ in the solids${Math.abs(made / real - 1) > 0.05 ? '. They differ where solids overlap, or because the blocks are large' : ''}.`, 'ok', 9000);
      done();
      return true;
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error', 8000); return false; }
  } }], true);
}

function join(s: Solid[]): { positions: Float32Array; indices: Uint32Array } {
  const n = s.reduce((q, x) => q + x.tris.length, 0), positions = new Float32Array(n);
  let at = 0;
  for (const x of s) { positions.set(x.tris, at); at += x.tris.length; }
  return { positions, indices: Uint32Array.from({ length: n / 3 }, (_, i) => i) };
}
