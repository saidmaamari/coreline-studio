// Draws a block model in 3D: smooth solids, or the blocks themselves.
import * as THREE from 'three';
import { blockCentre } from '../core/grid';
import type { ModelResult } from '../model/engine';
import { state, type ModelEntry } from '../state';
import { classSolids, codeSolids } from './shells';

export interface ModelLook { origin: THREE.Vector3; clip: THREE.Plane[]; /** Elevations shown when the view is cut to a level. */ band: { lo: number; hi: number } | null; opacity: number; blocks: boolean; /** Ground kept when only the section is shown, in project coordinates. */ corridor: Corridor | null; /** Planes for blocks, when these differ from `clip`. */ blockClip?: THREE.Plane[]; /** Number of models drawn in front of this one where they share the same ground. */ behind?: number }
/** A vertical slab: its middle, the direction across it, and half its width. */
export interface Corridor { cx: number; cy: number; vx: number; vy: number; half: number }
/** Models with more cells than this are drawn as blocks; smooth solids would take too long to make. */
const MOST = 1_500_000;
/** Blocks drawn at once. A model of 2 million blocks shows a few hundred thousand from outside. */
const MOST_DRAWN = 600_000;
interface DisplayMesh { shown: boolean; key: string; hex: string; below: boolean; positions: Float32Array; indices: Uint32Array }

/** Solids to draw for a model: one per rock unit, or one per material class. */
function displayMeshes(m: ModelEntry): DisplayMesh[] {
  const r = m.result!, field = m.meta!.field;
  if (r.kind === 'geology') return (r.meshes.length ? r.meshes : codeSolids(r)).map((q) => ({ shown: state.classShown(field, q.label), key: q.label, hex: state.project?.style.categoryColors[field]?.[q.label] ?? '#999999', below: false, positions: q.positions, indices: q.indices }));
  const { breaks, colors } = state.materials(field);
  return classSolids(r, breaks).map((q, i) => ({ shown: state.classShown(field, i), key: String(i), hex: colors[i], below: i === 0, positions: q.positions, indices: q.indices }));
}

/** Add the shown data of a model to a group, in coordinates relative to `origin`. */
export function addModel(to: THREE.Group, m: ModelEntry, o: ModelLook) {
  const r = m.result!;
  // A cut level or section is shown as filled blocks; shells cut that thin would only be outlines.
  const big = r.values.length > MOST, list = o.band || o.corridor || o.blocks || (big && !r.meshes.length) ? [] : displayMeshes(m), nShell = list.length, ore = list.some((q) => q.shown && !q.below);
  list.forEach((q, i) => {
    if (!q.indices.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(q.positions.slice(), 3));
    g.setIndex(new THREE.BufferAttribute(q.indices, 1));
    g.translate(-o.origin.x, -o.origin.y, -o.origin.z);
    g.computeVertexNormals();
    // Waste is only a hint around the ore. On its own it stays see-through, so the gaps left by the ore can be seen.
    const op = q.below ? o.opacity * (ore ? 0.12 : 0.4) : r.kind === 'grade' ? Math.min(1, o.opacity * (0.45 + 0.55 * ((i + 1) / nShell))) : o.opacity;
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
      color: new THREE.Color(q.hex), roughness: 0.65, metalness: 0.05, transparent: op < 1, opacity: op,
      side: THREE.DoubleSide, depthWrite: op >= 0.95, clippingPlanes: o.clip, polygonOffset: true, polygonOffsetFactor: 1 + (o.behind ?? 0), polygonOffsetUnits: (o.behind ?? 0) * 4,
    }));
    mesh.name = q.key;
    mesh.userData.faint = q.below && ore;
    mesh.visible = q.shown;
    mesh.renderOrder = 10 + i;
    to.add(mesh);
  });
  if (!list.length) addBlocks(to, m, o);
}

function addBlocks(to: THREE.Group, m: ModelEntry, o: ModelLook) {
  const r = m.result!, meta = m.meta!, { band, origin } = o;
    const g = r.grid;
    const V = r.values, sx = 1, sy = g.nx, sz = g.nx * g.ny;
    const k0 = band ? Math.max(0, Math.floor((band.lo - (g.oz - g.dz / 2)) / g.dz + 1e-6)) : 0, k1 = band ? Math.min(g.nz - 1, Math.ceil((band.hi - (g.oz - g.dz / 2)) / g.dz - 1e-6) - 1) : g.nz - 1;
    // Whole model: solid ore in a glass of waste. Cut to a level or a section: all solid.
    const geo = r.kind === 'geology', unit = state.project?.style.categoryColors[meta.field] ?? {};
    const { breaks, colors } = geo ? { breaks: [], colors: r.categories.map((c) => unit[c] ?? '#999999') } : state.materials(meta.field);
    const n = colors.length, on = colors.map((_, i) => state.classShown(meta.field, geo ? r.categories[i] : i));
    const cls = (v: number) => { if (geo) return v; let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; };
    const cut = o.corridor, inCut = cut ? (i: number) => { const [x, y] = blockCentre(g, i % g.nx, Math.floor((i % sz) / sy)); return Math.abs((x - cut.cx) * cut.vx + (y - cut.cy) * cut.vy) <= reach; } : null;
    // Whole blocks are kept, and never fewer than one row of them.
    const reach = cut ? Math.max(cut.half, Math.min(g.dx, g.dy) * 0.5) : 0;
    // "See through" thins the poorer blocks; waste is only a hint around the ore, unless it is all there is to see.
    const thin = o.opacity < 0.7 ? 0.1 + 0.6 * o.opacity : 1, ore = on.some((q, c) => q && c > 0);
    const alpha = (c: number) => (band || cut ? 1 : geo ? thin : c === 0 ? (ore ? 0.07 : 1) : c === n - 1 ? 1 : thin);
    // Class of every block, -1 for empty or hidden.
    const K = new Int16Array(V.length);
    for (let i = k0 * sz; i < (k1 + 1) * sz; i++) { const c = Number.isNaN(V[i]) || V[i] < 0 && geo ? -1 : cls(V[i]); K[i] = c >= 0 && on[c] && (!inCut || inCut(i)) ? c : -1; }
    // Only blocks touching something else can be seen; skipping the rest keeps big models smooth. Glass needs its edge against richer blocks left out.
    const open = (i: number, c: number) => (alpha(c) < 1 ? K[i] < c : K[i] < 0 || alpha(K[i]) < 1);
    const seenFrom = (i: number, c: number, ix: number, iy: number, iz: number) => ix === 0 || iy === 0 || iz === k0 || ix === g.nx - 1 || iy === g.ny - 1 || iz === k1
      || open(i - sx, c) || open(i + sx, c) || open(i - sy, c) || open(i + sy, c) || open(i - sz, c) || open(i + sz, c);
    const list: number[][] = colors.map(() => []);
    for (let iz = k0, i = k0 * sz; iz <= k1; iz++) for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++, i++) { const c = K[i]; if (c >= 0 && seenFrom(i, c, ix, iy, iz)) list[c].push(i); }
    let room = MOST_DRAWN; // the richest blocks come first and are drawn in full; only the poorest are thinned when there are too many
    const m4 = new THREE.Matrix4().makeRotationZ((-(g.rot ?? 0) * Math.PI) / 180);
    const sizes = { solid: new THREE.BoxGeometry(g.dx * 0.94, g.dy * 0.94, g.dz * 0.94), glass: new THREE.BoxGeometry(g.dx, g.dy, g.dz) };
    for (let c = n - 1; c >= 0; c--) {
      const a = alpha(c), ids = list[c], stride = Math.max(1, Math.ceil(ids.length / Math.max(room, 20_000))), count = Math.ceil(ids.length / stride);
      room -= count;
      if (!count) continue;
      const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colors[c]), clippingPlanes: o.blockClip ?? o.clip, transparent: a < 1, opacity: a, polygonOffset: !!o.behind, polygonOffsetFactor: o.behind ?? 0, polygonOffsetUnits: (o.behind ?? 0) * 4 });
      const inst = new THREE.InstancedMesh(a < 1 ? sizes.glass : sizes.solid, mat, count);
      for (let k = 0; k < count; k++) {
        const i = ids[k * stride], iz = Math.floor(i / sz), iy = Math.floor((i - iz * sz) / sy), ix = i - iz * sz - iy * sy;
        const [x, y] = blockCentre(g, ix, iy);
        m4.setPosition(x - origin.x, y - origin.y, g.oz + iz * g.dz - origin.z);
        inst.setMatrixAt(k, m4);
      }
      inst.name = '__blocks';
      inst.userData.faint = a < 0.1;
      inst.renderOrder = 40 + (n - c) * 2;
      if (a < 1) {
        // First only depth, then colour: every class shows one clean skin instead of stacked faces.
        const depth = new THREE.InstancedMesh(sizes.glass, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, clippingPlanes: o.blockClip ?? o.clip }), count);
        depth.instanceMatrix = inst.instanceMatrix;
        depth.name = '__depth';
        depth.renderOrder = inst.renderOrder - 1;
        to.add(depth);
      }
      to.add(inst);
    }
}
