// Surfaces, lines and solids that the tools make: put in the project in one way, with a name, a colour and one step to undo.
import { mapKey } from '../core/arrange';
import { boxOf } from '../core/makeSolid';
import { projectDem } from '../core/layers';
import { facesOf, gridTin, heightOn, makeSurface, type Strings, type Surface, type Tin } from '../core/tin';
import type { Pt } from '../core/mine';
import type { LinesLayer } from '../core/types';
import { solidsIn } from '../io/solids';
import { state } from '../state';
import { newId } from '../store/db';
import { toast } from './dom';
import { COLOURS, freeName } from './solidTools';
import { keepUndo } from './undo';

export interface ShapeHost { /** Bring what was just made into view. */ show(): void; again(): void; here(): string | null }
export interface Group { name: string; color: string }
export interface Piece { group: number; /** 0 open line, 1 closed line, 2 face. */ kind: 0 | 1 | 2; xyz: ArrayLike<number> }

export const nextColour = () => COLOURS[state.mapLayers.length % COLOURS.length];

/** Lines and faces as a dataset. `tris`: loose triangles, all in group 0, before the other pieces. */
export function shapeOf(tris: Float64Array, rest: Piece[]): Pick<LinesLayer, 'xyz' | 'starts' | 'kinds' | 'group' | 'bbox'> {
  const n = tris.length / 9, xyz = new Float64Array(tris.length + rest.reduce((s, p) => s + p.xyz.length, 0)), starts = new Uint32Array(n + rest.length + 1), kinds = new Uint8Array(n + rest.length).fill(2, 0, n), group = new Uint16Array(n + rest.length);
  xyz.set(tris);
  for (let i = 0; i <= n; i++) starts[i] = 3 * i;
  let at = tris.length;
  rest.forEach((p, i) => { xyz.set(p.xyz, at); at += p.xyz.length; starts[n + i + 1] = at / 3; kinds[n + i] = p.kind; group[n + i] = p.group; });
  return { xyz, starts, kinds, group, bbox: boxOf(xyz) };
}
export function newLayer(name: string, source: string, shape: ReturnType<typeof shapeOf>, groups: Group[], more: Partial<LinesLayer> = {}): LinesLayer {
  return { id: newId(), kind: 'lines', name: freeName(name), source, visible: true, opacity: 1, draped: false, groupNames: groups.map((g) => g.name), groupColors: groups.map((g) => g.color), ...shape, ...more };
}
export function keepShape(host: ShapeHost, l: LinesLayer, say: string, show = true) {
  const layer = host.here();
  state.addMapLayer(l);
  if (layer) state.putIn([mapKey(l.id)], layer);
  keepUndo(l.name);
  state.setTargets([{ kind: 'layer', id: l.id }]);
  if (show) host.show();
  toast(say, 'ok', 7000);
}

/** What can stand for the ground: elevation grids, and faces that do not close into solids. */
export const surfaces = (): Surface[] => state.mapLayers.filter((l): l is Surface => l.kind === 'dem' || (l.kind === 'lines' && !l.draped && l.kinds.includes(2) && solidsIn(l).some((s) => !s.closed)));

const laid = new WeakMap<Float64Array, { tin: Tin; at: (x: number, y: number) => number }>();
/** Faces of a dataset and the height on them, worked out once for each shape. */
export function facesAt(l: LinesLayer) {
  let r = laid.get(l.xyz);
  if (!r) { const tin = facesOf(l); laid.set(l.xyz, (r = { tin, at: heightOn(tin) })); }
  return r;
}
type Box4 = [number, number, number, number];
/** Triangles of a surface; `box` limits an elevation grid to the ground that matters. `step`: metres between the points taken from a grid. */
export const tinFrom = (s: Surface, box?: Box4 | null, most = 160_000): { tin: Tin; step: number | null; coarse: boolean } => { if (s.kind === 'lines') return { tin: facesAt(s).tin, step: null, coarse: false }; const g = gridTin(s, box, most); return { tin: g.tin, step: g.step, coarse: g.step > s.dx * 1.001 }; };

/** A flat or gently changing surface over some ground, from any height function. */
export function plateOver(b: Box4, z: (x: number, y: number) => number, n: number): Tin {
  const s: Strings = { xyz: [], seg: [] };
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const x = b[0] + ((b[2] - b[0]) * i) / n, y = b[1] + ((b[3] - b[1]) * j) / n; s.xyz.push(x, y, z(x, y)); }
  return makeSurface(s)!.tin;
}
/** The ground of the project: an elevation grid when there is one, otherwise estimated from the collars. */
export const groundGrid = () => projectDem(state.project?.mapLayers) ?? null;

/** Closed lines that can be used as an outline, from drawings and CAD files that are switched on, and areas of older projects. */
export function closedLines(): { name: string; size: string; outline: Pt[]; z: number | null }[] {
  const out: { name: string; size: string; outline: Pt[]; z: number | null; area: number }[] = [];
  const put = (name: string, outline: Pt[], z: number | null) => {
    let a = 0;
    outline.forEach((p, i) => { const q = outline[(i + 1) % outline.length]; a += (p[0] - outline[0][0]) * (q[1] - outline[0][1]) - (q[0] - outline[0][0]) * (p[1] - outline[0][1]); });
    a = Math.abs(a) / 2;
    if (outline.length > 2 && a > 20) out.push({ name, outline, z, area: a, size: `${Math.round(a).toLocaleString('en-US')} m²` });
  };
  for (const a of state.areas) if (!a.hidden) put(a.name, a.outline as Pt[], a.lo ?? null);
  for (const l of state.mapLayers) {
    if (l.kind !== 'lines' || !l.visible || l.heights || l.pit) continue;
    for (let k = 0; k < l.starts.length - 1; k++) {
      const a = l.starts[k];
      let b = l.starts[k + 1];
      // Some programs write a closed line as an open one that ends where it began.
      const ends = b - a > 3 && [0, 1].every((d) => Math.abs(l.xyz[3 * a + d] - l.xyz[3 * (b - 1) + d]) < 1e-3);
      if (l.kinds[k] === 2 || (l.kinds[k] === 0 && !ends) || l.hiddenGroups?.includes(l.group[k])) continue;
      if (ends) b--;
      const p: Pt[] = [];
      let z = 0;
      for (let i = a; i < b; i++) { p.push([l.xyz[3 * i], l.xyz[3 * i + 1]]); z += l.xyz[3 * i + 2] / (b - a); }
      put(l.groupNames.length > 1 ? `${l.name}, ${l.groupNames[l.group[k]]}` : l.name, p, l.draped || !Number.isFinite(z) ? null : z);
    }
  }
  return out.sort((p, q) => q.area - p.area).slice(0, 60);
}
