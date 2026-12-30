// Between the files of QGIS and Google Earth and what the project keeps: lines and areas become a layer of lines, points become a table that the import window reads.
import { newId } from '../store/db';
import type { CellValue, LinesLayer, MapLayer, PointsLayer } from '../core/types';
import type { Feature, GisSet, KmlSet } from './gis';
import type { RawTable } from './parse';

const flat = (l: Feature[]) => l.every((f) => f.parts.every((p) => p.every((v, i) => i % 3 !== 2 || !v || Number.isNaN(v))));

/** Which value tells lines apart: a type or a name with a handful of different ones. */
export function groupColumn(features: Feature[]): string | null {
  const seen = new Map<string, Set<string>>();
  for (const f of features) for (const [k, v] of Object.entries(f.values)) if (typeof v === 'string' && v) { let s = seen.get(k); if (!s) seen.set(k, (s = new Set())); if (s.size <= 40) s.add(v); }
  const ok = [...seen].filter(([, s]) => s.size > 1 && s.size <= 30).map(([k]) => k);
  for (const re of [/^(layer|folder)$/i, /type|class|kind|unit|lith|rock|geol|code|zone|structure/i, /name|label/i]) { const k = ok.find((q) => re.test(q)); if (k) return k; }
  return ok[0] ?? null;
}

export function linesOf(s: GisSet, source: string, palette: string[], shift = 0): LinesLayer | null {
  const use = s.features.filter((f) => f.kind !== 'point');
  if (!use.length) return null;
  const by = groupColumn(use), names: string[] = [], at = new Map<string, number>(), xyz: number[] = [], starts = [0], kinds: number[] = [], group: number[] = [], draped = flat(use);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const f of use) {
    const name = by ? String(f.values[by] ?? '') || 'Other' : s.name;
    let g = at.get(name);
    if (g === undefined) { g = names.length; names.push(name); at.set(name, g); }
    for (const p of f.parts) {
      let n = p.length;
      if (f.kind === 'area' && n > 9 && p[0] === p[n - 3] && p[1] === p[n - 2]) n -= 3;
      for (let i = 0; i < n; i++) { const v = draped && i % 3 === 2 ? 0 : p[i]; xyz.push(v); if (Number.isFinite(v)) { lo[i % 3] = Math.min(lo[i % 3], v); hi[i % 3] = Math.max(hi[i % 3], v); } }
      starts.push(xyz.length / 3); kinds.push(f.kind === 'area' ? 1 : 0); group.push(g);
    }
  }
  return { id: newId(), kind: 'lines', name: s.name, source, visible: true, opacity: 1, xyz: Float64Array.from(xyz), starts: Uint32Array.from(starts), kinds: Uint8Array.from(kinds), group: Uint16Array.from(group), groupNames: names, groupColors: names.map((_, i) => palette[(i + shift) % palette.length]), draped, bbox: [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]] };
}

/** Points as a table with their coordinates first, as if they came from a spreadsheet. */
export function tableOf(s: GisSet, source: string): RawTable | null {
  const pts = s.features.filter((f) => f.kind === 'point');
  if (!pts.length) return null;
  const high = !flat(pts), names = [...new Set(pts.flatMap((f) => Object.keys(f.values)))], own = ['Easting', 'Northing', ...(high ? ['Elevation'] : [])];
  const rest = names.filter((n) => !own.some((q) => q.toLowerCase() === n.toLowerCase()) && !/^(x|y|xcoord|ycoord|easting|northing|east|north|long(itude)?|lat(itude)?)$/i.test(n) && pts.some((f) => (f.values[n] ?? null) !== null));
  return { source, headers: [...own, ...rest], rows: pts.map((f): CellValue[] => { const [x, y, z] = f.parts[0]; return [x, y, ...(high ? [Number.isFinite(z) ? z : null] : []), ...rest.map((n) => f.values[n] ?? null)]; }) };
}

// ---------------------------------------------------------------- out of the project

export const linesSet = (l: LinesLayer): KmlSet => {
  const features: Feature[] = [], colors: string[] = [];
  for (let k = 0; k < l.starts.length - 1; k++) {
    if (l.kinds[k] === 2) continue;
    const p: number[] = [];
    for (let i = l.starts[k]; i < l.starts[k + 1]; i++) p.push(l.xyz[i * 3], l.xyz[i * 3 + 1], l.draped ? NaN : l.xyz[i * 3 + 2]);
    if (p.length < 6) continue;
    features.push({ kind: l.kinds[k] === 1 && p.length >= 9 ? 'area' : 'line', parts: [p], values: { Layer: l.groupNames[l.group[k]] ?? '' } });
    colors.push(l.groupColors[l.group[k]]);
  }
  return { name: l.name, crs: null, features, colors, label: 'Layer' };
};
export const samplesSet = (l: PointsLayer, colour: (r: PointsLayer['rows'][number]) => string | null): KmlSet => ({
  name: l.name, crs: null, label: 'Sample', colors: l.rows.map((r) => colour(r) ?? '#ffffff'),
  features: l.rows.map((r) => ({ kind: 'point', parts: [[r.x, r.y, r.z ?? NaN]], values: { Sample: r.name || null, ...Object.fromEntries(l.columns.map((c) => [c.name, r.values[c.name] ?? null])) } })),
});
export const hasLines = (l: MapLayer): l is LinesLayer => l.kind === 'lines' && l.kinds.some((k) => k !== 2);
