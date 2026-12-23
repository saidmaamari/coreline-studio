import { positionAt } from '../core/desurvey';
import type { CellValue, IntervalTable } from '../core/types';
import { blockCentre } from '../core/grid';
import type { ModelResult } from '../model/engine';
import { state } from '../state';
import { toCsv } from './parse';

/** Block model as CSV: block centres, sizes, and one column per attribute. Blocks with nothing in them are skipped. */
export function blockModelCsv(attrs: { name: string; result: ModelResult }[]): string {
  const g = attrs[0].result.grid, lines: string[] = [toCsv(['X', 'Y', 'Z', 'DX', 'DY', 'DZ', ...attrs.map((a) => a.name)], []).trim()];
  const size = `${g.dx.toFixed(2)},${g.dy.toFixed(2)},${g.dz.toFixed(2)}`, quote = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const places = g.rot ? 3 : 2; // turned centres are not round numbers
  for (let iz = 0, i = 0; iz < g.nz; iz++) for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++, i++) {
    const v = attrs.map(({ result: r }) => { const q = r.values[i]; return r.kind === 'grade' ? (Number.isNaN(q) ? '' : String(Math.round(q * 10000) / 10000)) : q < 0 ? '' : quote(r.categories[q]); });
    if (v.every((q) => q === '')) continue;
    const [x, y] = blockCentre(g, ix, iy);
    lines.push(`${x.toFixed(places)},${y.toFixed(places)},${(g.oz + iz * g.dz).toFixed(2)},${size},${v.join(',')}`);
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
