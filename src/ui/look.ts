// From a point on a chart to its place in 3D. The shell says how to get there.
import { state } from '../state';
import { rgbToHex } from '../core/color';

export type Row = [string, string, string?];
export const look = { at: (_x: number, _y: number, _z: number, _title: string, _sub: string, _rows: Row[]): void => {} };

/** Show an interval of a hole in 3D with everything measured in it. */
export function lookAtInterval(holeId: string, from: number, to: number, tableId?: string) {
  const at = state.positionAt(holeId, (from + to) / 2);
  if (!at) return;
  state.select(holeId);
  const t = state.project?.tables.find((q) => q.id === tableId), r = t?.rows.find((q) => q.holeId === holeId && q.from === from && q.to === to);
  const rows = t && r ? t.columns.flatMap((c): Row[] => {
    const v = r.values[c.name];
    if (v === null || v === undefined || v === '') return [];
    const rgb = state.colorOf(`${t.id}::${c.name}`, v);
    return [[c.name, `${v}${c.unit ? ` ${c.unit}` : ''}`, rgb ? rgbToHex(rgb) : undefined]];
  }) : [];
  look.at(at.x, at.y, at.z, holeId, `${from} to ${to} m${t ? ` · ${t.name}` : ''}`, rows);
}
