// Where things in the project are.
import { gridBox } from './core/grid';
import { layerBounds } from './core/layers';
import { plannedToe } from './core/mine';
import { measure } from './io/parts';
import { state, type Target } from './state';

/** Ground covered by some of the things in the project. `pieces`: of files, only the parts that are selected. */
export function groundOf(list: Target[], pieces = false): ReturnType<typeof state.extent> {
  const x: number[] = [], y: number[] = [], z: number[] = [], add = (a: number, b: number, c?: number) => { x.push(a); y.push(b); if (c !== undefined && Number.isFinite(c)) z.push(c); };
  const hole = (id: string) => { const p = state.paths.get(id); if (p) for (let i = 0; i < p.md.length; i++) add(p.x[i], p.y[i], p.z[i]); };
  for (const t of list) {
    if (t.kind === 'hole') hole(t.id);
    if (t.kind === 'set') for (const c of state.project?.collars ?? []) if (state.setOf(c.holeId) === t.id) hole(c.holeId);
    if (t.kind === 'planned' || t.kind === 'allPlanned') for (const p of state.planned) if (!('id' in t) || p.id === t.id) { add(p.x, p.y, p.z); add(...plannedToe(p)); }
    if (t.kind === 'area') { const a = state.areas.find((q) => q.id === t.id); for (const [i, q] of (a?.outline ?? []).entries()) add(q[0], q[1], i % 2 ? a!.lo : a!.hi); }
    if (t.kind === 'layer') { const l = state.mapLayers.find((q) => q.id === t.id); const parts = pieces && l ? state.partsOf(l.id) : [], m = l?.kind === 'lines' && parts.length ? measure(l, parts, (x, y) => state.topoAt(x, y)).box : null, one = l?.kind === 'points' && parts.length ? parts.flatMap((p) => l.rows[p.row ?? -1] ?? []) : [];
      if (m) { add(m[0], m[1], m[2]); add(m[3], m[4], m[5]); } else if (one.length) for (const r of one) add(r.x, r.y, r.z ?? undefined); else if (l) { const b = layerBounds(l), e = l.kind === 'dem' ? [l.zmin, l.zmax] : l.kind === 'lines' && !l.draped ? [l.bbox[2], l.bbox[5]] : []; add(b[0], b[1], e[0]); add(b[2], b[3], e[1]); } }
    if (t.kind === 'model') { const g = state.models.find((q) => q.id === t.id)?.result?.grid; if (g) { const b = gridBox(g); add(b[0], b[1], g.oz - g.dz / 2); add(b[2], b[3], g.oz + (g.nz - 0.5) * g.dz); } }
    if (t.kind === 'section' && state.section) { const s = state.section, a = (s.azimuth * Math.PI) / 180; for (const k of [-1, 1]) add(s.cx + k * Math.sin(a) * s.halfLength, s.cy + k * Math.cos(a) * s.halfLength); }
  }
  if (!x.length) return null;
  const least = (l: number[]) => l.reduce((a, b) => Math.min(a, b)), most = (l: number[]) => l.reduce((a, b) => Math.max(a, b));
  if (!z.length) z.push(state.topoAt((least(x) + most(x)) / 2, (least(y) + most(y)) / 2));
  return { minX: least(x), maxX: most(x), minY: least(y), maxY: most(y), minZ: least(z), maxZ: most(z) };
}
