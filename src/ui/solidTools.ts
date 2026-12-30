// The Solids tools: make solids in the app from outlines and block models, turn them into blocks, and save them for other software.
import { areaKey, mapKey, modelKey } from '../core/arrange';
import { aroundBlocks, link, raise, solidLayer } from '../core/makeSolid';
import { hasDepth, type Pt } from '../core/mine';
import type { Area, LinesLayer } from '../core/types';
import { classesOf, int, r2 } from '../measure';
import { drawn } from '../models';
import { closedIn, partsOf, solidsDxf } from '../io/solids';
import { state } from '../state';
import { newId } from '../store/db';
import { askArea } from './areaDepth';
import { download, h, modal, toast } from './dom';
import { menu } from './menu';
import { keepUndo } from './undo';
import { openSolids } from './solidImport';

export interface SolidHost { /** `under`: outlines to show while drawing. */ drawOutline(under?: Pt[][]): Promise<Pt[] | null>; /** The user's layer that is selected. */ here(): string | null; /** Bring the 3D view up, on the thing just made. */ show(): void }
export const COLOURS = ['#e0a458', '#5fa8a0', '#c97b84', '#8fae5d', '#6d9bc9', '#a98bc4'];

export const solidLayers = (): LinesLayer[] => state.mapLayers.filter((l): l is LinesLayer => l.kind === 'lines' && closedIn(l).length > 0);
export const noSolids = () => (solidLayers().length ? null : 'Make or open a solid first.');
export const solidVolume = (l: LinesLayer) => closedIn(l).reduce((s, q) => s + q.volume, 0);
/** Solid 1, Solid 2 and so on. */
const nextName = (base: string) => { let i = 1; while (state.mapLayers.some((l) => l.name === `${base} ${i}`)) i++; return `${base} ${i}`; };
export const freeName = (base: string) => { let n = base, i = 2; while (state.mapLayers.some((l) => l.name === n)) n = `${base} ${i++}`; return n; };

function add(host: SolidHost, made: { name: string; tris: Float64Array; layer: string | null }[], how: string, say = '') {
  const p = state.project;
  if (!p || !made.length) return;
  const list = made.map((m, i) => {
    const l = solidLayer(newId(), freeName(m.name), m.tris, COLOURS[(state.mapLayers.length + i) % COLOURS.length], how);
    (p.mapLayers ??= []).push(l);
    if (m.layer) state.putIn([mapKey(l.id)], m.layer);
    return l;
  });
  const what = list.length === 1 ? list[0].name : `${list.length} solids`;
  state.emit('layers');
  keepUndo(what);
  state.setTargets(list.map((l) => ({ kind: 'layer', id: l.id })));
  host.show();
  const open = list.some((l) => !closedIn(l).length);
  toast(open ? `${what} made, but its surface crosses itself, so it has no certain volume.` : `${what} made, ${int(list.reduce((s, l) => s + solidVolume(l), 0))} m³.${say}`, open ? 'info' : 'ok', 7000);
}

/** Give the selected areas a height, or draw a new outline when none is selected. */
export async function fromOutline(host: SolidHost) {
  const picked = state.areas.filter((a) => state.isTarget('area', a.id));
  if (!picked.length) {
    const o = await host.drawOutline(), z = o && state.project ? await ask(nextName('Solid'), o) : null;
    if (o && z) add(host, [{ name: z.name, tris: raise(o, z.lo, z.hi), layer: host.here() }], 'Made from an outline');
    return;
  }
  const made: Parameters<typeof add>[1] = [];
  for (const a of picked) {
    const o = a.outline as Pt[], z = hasDepth(a) ? { name: `${a.name} solid`, lo: a.lo, hi: a.hi } : await ask(`${a.name} solid`, o);
    if (z) made.push({ name: z.name, tris: raise(o, z.lo, z.hi), layer: state.layerOf(areaKey(a.id))?.id ?? null });
  }
  add(host, made, 'Made from an outline');
}
const ask = (name: string, o: Pt[]) => askArea(name, o, 'New solid', 'Make the solid', 'The outline is raised from the bottom to the top.');

interface Flat { id: string; name: string; outline: Pt[]; lo: number; hi: number; layer: string | null }
/** Draw outlines at different levels and join them, such as one outline of the ore on each bench. Areas an older project has can be used too. */
export async function linkOutlines(host: SolidHost) {
  const p = state.project;
  if (!p) return;
  const layer = host.here(), list: Flat[] = state.areas.filter((a): a is Area & { lo: number; hi: number } => hasDepth(a)).map((a) => ({ id: a.id, name: a.name, outline: a.outline as Pt[], lo: a.lo, hi: a.hi, layer: state.layerOf(areaKey(a.id))?.id ?? null }));
  const on = new Set(list.filter((a) => state.isTarget('area', a.id)).map((a) => a.id));
  let drawn = 0;
  for (;;) {
    const use = await chooseLinked(list, on);
    if (!use || state.project !== p) return;
    if (use !== 'draw') {
      const top = use[0], low = use[use.length - 1];
      add(host, [{ name: `${low.name} to ${top.name}`, tris: link(use.map((a, i) => ({ outline: a.outline, z: levelIn(use, i) }))), layer: low.layer }], 'Linked from outlines');
      return;
    }
    const o = await host.drawOutline(list.map((a) => a.outline)), n = drawn + 1;
    if (state.project !== p) return;
    const z = o && await askArea(`Outline ${n}`, o, 'New outline', 'Add the outline', 'Give each outline its own level, such as one bench.');
    if (state.project !== p) return;
    if (o && z) { const id = newId(); drawn++; list.push({ id, outline: o, ...z, layer }); on.add(id); }
  }
}
/** Where an outline sits in the solid: the top of the highest, the bottom of the lowest, the middle of the others. */
const levelIn = (use: Flat[], i: number) => (i === 0 ? use[i].hi : i === use.length - 1 ? use[i].lo : (use[i].lo + use[i].hi) / 2);

function chooseLinked(list: Flat[], on: Set<string>): Promise<Flat[] | 'draw' | null> {
  return new Promise((ok) => {
    list.sort((a, b) => b.lo + b.hi - a.lo - a.hi);
    const rows = list.map((a) => { const c = h('input', { type: 'checkbox', checked: on.has(a.id) }); c.addEventListener('change', () => { if (c.checked) on.add(a.id); else on.delete(a.id); }); return h('label', { class: 'inline' }, c, `${a.name}, RL ${r2(a.lo)} to ${r2(a.hi)}`); });
    modal('Link outlines into a solid', h('div', { class: 'btn-col' }, h('div', { class: 'hint' }, 'Draw an outline at each level. The solid follows them and is straight in between, from the bottom of the lowest to the top of the highest.'), ...rows), [
      { label: 'Cancel', onClick: () => ok(null) },
      { label: list.length ? 'Draw another outline' : 'Draw the first outline', primary: list.length < 2, onClick: () => ok('draw') },
      ...(list.length < 2 ? [] : [{ label: 'Make the solid', primary: true, onClick: () => {
        const use = list.filter((a) => on.has(a.id));
        if (use.length < 2) { toast('Tick at least two outlines', 'info'); return false; }
        if (use.some((_, i) => i > 0 && levelIn(use, i - 1) - levelIn(use, i) < 0.01)) { toast('Two of these outlines are at the same level. Give them different levels, or tick only one of them.', 'error', 6000); return false; }
        ok(use);
        return true;
      } }]),
    ], false, () => ok(null));
  });
}

/** A solid around the blocks of the shown model that are above a cut-off, or of one rock type. */
export function fromModel(host: SolidHost, btn: HTMLElement) {
  const lead = state.activeModel(), m = lead && drawn(lead); // only the blocks that are drawn
  if (!m?.visible || !m.result || !m.meta) return;
  const r = m.result, meta = m.meta, k = classesOf(m), g = r.grid, block = g.dx * g.dy * g.dz, layer = state.layerOf(modelKey(m.id))?.id ?? null;
  const make = (name: string, pick: { from: number } | { code: number }) => {
    const t = aroundBlocks(r, pick);
    if (!t) { toast('No block is that rich.', 'info'); return; }
    let n = 0;
    for (const v of r.values) if ('code' in pick ? v === pick.code : v >= pick.from) n++;
    add(host, [{ name, tris: t, layer }], `Made from ${m.name}`, ` The blocks themselves hold ${int(n * block)} m³; a smooth surface rounds their corners.`);
  };
  menu(btn, m.kind === 'grade'
    ? k.breaks.map((c, i) => ({ label: `${meta.label} above ${c}`, hint: `${k.names[i + 1]}${i + 2 < k.names.length ? ' and richer' : ''}`, run: () => make(`${m.name}, above ${c}`, { from: c }) }))
    : r.categories.map((c, i) => ({ label: c, run: () => make(`${m.name}, ${c}`, { code: i }) })));
}
export const noModel = () => (state.model ? null : 'Tick a block model in the Layers list first.');

/** The solid a tool works on: the selected one, the only one, or one chosen from a list. */
export function withSolid(btn: HTMLElement, run: (l: LinesLayer) => void) {
  const all = solidLayers(), picked = all.filter((l) => state.isTarget('layer', l.id)), list = picked.length ? picked : all;
  if (list.length === 1) run(list[0]); else menu(btn, list.map((l) => ({ label: l.name, hint: `${int(solidVolume(l))} m³`, run: () => run(l) })));
}
export const toBlocks = (btn: HTMLElement) => withSolid(btn, (l) => openSolids(l.name, closedIn(l), () => {}, (keys) => { const to = state.layerOf(mapKey(l.id)); if (to) state.putIn(keys, to.id); }));
const cadLayers = () => state.mapLayers.filter((l): l is LinesLayer => l.kind === 'lines');
export const noCad = () => (cadLayers().length ? null : 'Make or open a solid, a surface or lines first.');
/** Solids, surfaces and lines: the selected ones, or all. */
export function saveDxf(only?: LinesLayer) {
  const all = cadLayers(), picked = only ? [only] : all.filter((l) => state.isTarget('layer', l.id)), list = picked.length ? picked : all;
  if (!list.length) return;
  download(`${(list.length === 1 ? list[0].name : `${state.project?.name ?? 'project'} solids and lines`).replace(/[^\w.\- ]+/g, '').trim() || 'solids'}.dxf`, solidsDxf(list.flatMap(partsOf)), 'application/dxf');
  toast(`${list.length === 1 ? list[0].name : `${list.length} layers`} saved as DXF`, 'ok');
}
