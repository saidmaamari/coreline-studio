// Solids of a grade model, one per material class. Each solid is only the ground of that class:
// waste has holes where the ore is, and low grade has holes where the high grade is.
import { surfaceNets, type MeshData, type ModelResult } from '../model/engine';

const cache = new WeakMap<Float32Array, Map<string, MeshData>>();

/** Ground with lo <= grade < hi. Blocks without an estimate are never inside. */
export function classSolid(r: ModelResult, lo: number, hi: number): MeshData {
  let made = cache.get(r.values);
  if (!made) cache.set(r.values, (made = new Map()));
  const key = `${lo}|${hi}`;
  let m = made.get(key);
  if (!m) {
    const f = Float32Array.from(r.values, (v) => (Number.isNaN(v) ? -Infinity : v >= lo && v < hi ? Math.max(1e-9, Math.min(v - lo, hi - v, 1e9)) : v < lo ? v - lo : Math.min(-1e-9, hi - v)));
    m = { label: key, ...surfaceNets(f, r.grid, 2) };
    if (made.size > 24) made.clear();
    made.set(key, m);
  }
  return m;
}

/** One solid per class, waste first. */
export const classSolids = (r: ModelResult, breaks: number[]): MeshData[] => [-Infinity, ...breaks].map((lo, i) => classSolid(r, lo, breaks[i] ?? Infinity));

const rocks = new WeakMap<Float32Array, MeshData[]>();
/** One solid per rock unit, made from the blocks. For models that were stored without their solids. */
export function codeSolids(r: ModelResult): MeshData[] {
  let m = rocks.get(r.values);
  if (!m) rocks.set(r.values, (m = r.categories.map((label, c) => ({ label, ...surfaceNets(Float32Array.from(r.values, (v) => (v < 0 ? -Infinity : v === c ? 1 : -1)), r.grid, 3) }))));
  return m;
}
