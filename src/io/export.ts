import { positionAt } from '../core/desurvey';
import type { CellValue, IntervalTable } from '../core/types';
import type { ModelResult } from '../model/engine';
import { state } from '../state';
import { toCsv } from './parse';

/** Block model as CSV (block centroids). Masked blocks are skipped. */
export function blockModelCsv(r: ModelResult, valueName: string): string {
  const g = r.grid;
  const lines: string[] = [`X,Y,Z,DX,DY,DZ,${valueName}`];
  for (let iz = 0; iz < g.nz; iz++) for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) {
    const v = r.values[(iz * g.ny + iy) * g.nx + ix];
    if (r.kind === 'grade' ? Number.isNaN(v) : v < 0) continue;
    const val = r.kind === 'grade' ? (Math.round(v * 10000) / 10000).toString() : r.categories[v];
    lines.push(`${(g.ox + ix * g.dx).toFixed(2)},${(g.oy + iy * g.dy).toFixed(2)},${(g.oz + iz * g.dz).toFixed(2)},${g.dx.toFixed(2)},${g.dy.toFixed(2)},${g.dz.toFixed(2)},${val}`);
  }
  return lines.join('\n');
}

/** Wavefront OBJ with one object per shell / unit (real-world coordinates). */
export function meshesObj(r: ModelResult): string {
  const out: string[] = ['# Coreline Studio model export (indicative)'];
  let base = 1;
  for (const m of r.meshes) {
    if (!m.indices.length) continue;
    out.push(`o ${m.label.replace(/\s+/g, '_')}`);
    for (let i = 0; i < m.positions.length; i += 3) out.push(`v ${m.positions[i].toFixed(3)} ${m.positions[i + 1].toFixed(3)} ${m.positions[i + 2].toFixed(3)}`);
    for (let i = 0; i < m.indices.length; i += 3) out.push(`f ${m.indices[i] + base} ${m.indices[i + 1] + base} ${m.indices[i + 2] + base}`);
    base += m.positions.length / 3;
  }
  return out.join('\n');
}

/** Interval table with desurveyed midpoint/from/to XYZ. */
export function desurveyedCsv(t: IntervalTable): string {
  const headers = ['HoleID', 'From', 'To', 'X_mid', 'Y_mid', 'Z_mid', 'X_from', 'Y_from', 'Z_from', 'X_to', 'Y_to', 'Z_to', ...t.columns.map((c) => c.name)];
  const rows: CellValue[][] = [];
  const r3 = (n: number) => Math.round(n * 100) / 100;
  for (const r of t.rows) {
    const p = state.paths.get(r.holeId);
    if (!p) continue;
    const a = positionAt(p, r.from), b = positionAt(p, r.to), m = positionAt(p, (r.from + r.to) / 2);
    rows.push([r.holeId, r.from, r.to, r3(m.x), r3(m.y), r3(m.z), r3(a.x), r3(a.y), r3(a.z), r3(b.x), r3(b.y), r3(b.z), ...t.columns.map((c) => r.values[c.name] ?? null)]);
  }
  return toCsv(headers, rows);
}
