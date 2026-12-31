// What a dataset holds, as a table with one line per feature: the solids and lines of a CAD file, samples, holes.
import { hasDepth, plannedToe, polyArea } from './core/mine';
import type { CellValue } from './core/types';
import { featuresOf, pieceAt, type Piece } from './io/parts';
import { state, type Target } from './state';

export interface Head { name: string; unit?: string; /** Decimals. Missing: text. */ dec?: number }
export interface Line { cells: CellValue[]; /** What a click on the line selects. */ target?: Target; piece?: Piece; /** A column of a block model, shown by a click. */ column?: string }
export interface Table { title: string; heads: Head[]; lines: Line[]; what: [string, string] }

const M = { unit: 'm', dec: 2 }, XYZ: Head[] = [{ name: 'X', dec: 2 }, { name: 'Y', dec: 2 }, { name: 'Z', dec: 2 }];
/** Leaves out columns that have nothing in them, such as volumes in a file of lines. */
function tidy(t: Table): Table {
  const keep = t.heads.map((_, i) => t.lines.some((l) => l.cells[i] !== null && l.cells[i] !== undefined && l.cells[i] !== ''));
  return { ...t, heads: t.heads.filter((_, i) => keep[i]), lines: t.lines.map((l) => ({ ...l, cells: l.cells.filter((_, i) => keep[i]) })) };
}
const known = (v: number | undefined | null): number | null => (v !== null && v !== undefined && Number.isFinite(v) ? v : null);

/** Is there a table for this? Answers without making it. */
export function hasTable(t: Target): boolean {
  if (t.kind === 'section') return false;
  if (t.kind !== 'layer') return true;
  const l = state.mapLayers.find((q) => q.id === t.id);
  return l?.kind === 'lines' || l?.kind === 'points';
}

export function tableOf(t: Target): Table | null {
  const p = state.project;
  if (!p || !hasTable(t)) return null;
  switch (t.kind) {
    case 'layer': {
      const l = state.mapLayers.find((q) => q.id === t.id)!;
      if (l.kind === 'points') return tidy({ title: l.name, what: ['sample', 'samples'], heads: [{ name: 'Name' }, ...XYZ, ...l.columns.map((c): Head => ({ name: c.name, unit: c.unit, dec: c.kind === 'numeric' ? -1 : undefined }))], lines: l.rows.map((r, row) => ({ cells: [r.name, r.x, r.y, r.z, ...l.columns.map((c) => r.values[c.name] ?? null)], target: t, piece: { id: l.id, row } })) });
      if (l.kind !== 'lines') return null;
      const f = featuresOf(l, (x, y) => state.topoAt(x, y)), many = new Set(f.map((q) => q.group)).size > 1;
      return tidy({
        title: l.name, what: ['feature', 'features'],
        heads: [{ name: 'No.', dec: 0 }, { name: 'Type' }, { name: 'CAD layer' }, { name: 'Lowest', ...M }, { name: 'Highest', ...M }, { name: 'Height', ...M }, { name: 'Volume', unit: 'm³', dec: 1 }, { name: 'Surface', unit: 'm²', dec: 1 }, { name: 'Area on map', unit: 'm²', dec: 1 }, { name: 'Length', ...M }, { name: 'Corners', dec: 0 }],
        lines: f.map((q, i) => { const lo = known(q.box?.[2]), hi = known(q.box?.[5]); return { cells: [i + 1, q.kind, many ? q.group : null, lo, hi, lo !== null && hi !== null ? hi - lo : null, q.volume, q.faces ? q.surface : null, q.closedLines ? q.areaMap : q.kind === 'Surface' ? q.cover : null, q.faces ? null : q.length, q.corners], target: t, piece: pieceAt(l, q.piece.item!) }; }),
      });
    }
    case 'hole': case 'set': {
      const id = t.kind === 'set' ? t.id : state.setOf(t.id), rows = p.collars.filter((c) => state.setOf(c.holeId) === id), extra = [...new Set(rows.flatMap((c) => Object.keys(c.extra ?? {})))];
      return tidy({ title: state.holeSets.find((q) => q.id === id)?.name ?? 'Drill holes', what: ['hole', 'holes'], heads: [{ name: 'Hole' }, ...XYZ, { name: 'Depth', ...M }, { name: 'Level at the end', ...M }, { name: 'Azimuth', unit: '°', dec: 1 }, { name: 'Dip', unit: '°', dec: 1 }, ...extra.map((name): Head => ({ name }))],
        lines: rows.map((c) => { const w = state.paths.get(c.holeId); return { cells: [c.holeId, c.x, c.y, c.z, w?.depth ?? c.depth, w ? w.z[w.z.length - 1] : null, c.azimuth, c.dip, ...extra.map((k) => c.extra?.[k] ?? null)], target: { kind: 'hole', id: c.holeId } }; }) });
    }
    case 'planned': case 'allPlanned': return tidy({ title: p.names?.planned ?? 'Planned holes', what: ['planned hole', 'planned holes'], heads: [{ name: 'Hole' }, { name: 'Kind' }, ...XYZ, { name: 'Depth', ...M }, { name: 'Level at the end', ...M }, { name: 'Azimuth', unit: '°', dec: 1 }, { name: 'Dip', unit: '°', dec: 1 }], lines: state.planned.map((q) => ({ cells: [q.name, q.type, q.x, q.y, q.z, q.depth, plannedToe(q)[2], q.azimuth, q.dip], target: { kind: 'planned', id: q.id } })) });
    case 'structures': return tidy({ title: p.names?.structures ?? 'Structures', what: ['measurement', 'measurements'], heads: [{ name: 'Hole' }, { name: 'Depth', ...M }, { name: 'Type' }, { name: 'Dip', unit: '°', dec: 1 }, { name: 'Dip direction', unit: '°', dec: 1 }, { name: 'Alpha', unit: '°', dec: 1 }, { name: 'Beta', unit: '°', dec: 1 }], lines: state.orientedStructures().items.map(({ row: r }) => ({ cells: [r.holeId, r.depth, r.type, r.dip, r.dipDir, r.alpha, r.beta], target: { kind: 'hole', id: r.holeId } })) });
    case 'area': return tidy({ title: 'Areas and dig blocks', what: ['area', 'areas'], heads: [{ name: 'Name' }, { name: 'Sent to' }, { name: 'Lowest', ...M }, { name: 'Highest', ...M }, { name: 'Area', unit: 'm²', dec: 1 }, { name: 'Volume', unit: 'm³', dec: 1 }], lines: state.areas.map((a) => { const s = polyArea(a.outline); return { cells: [a.name, a.dig ? (a.dig === 'ore' ? 'Ore' : 'Waste') : null, a.lo ?? null, a.hi ?? null, s, hasDepth(a) ? s * (a.hi! - a.lo!) : null], target: { kind: 'area', id: a.id } }; }) });
    case 'model': {
      const m = state.models.find((q) => q.id === t.id);
      if (!m?.attrs.length) return null;
      return { title: m.name, what: ['column', 'columns'], heads: [{ name: 'Column' }, { name: 'Holds' }, { name: 'Mean', dec: -1 }, { name: 'Lowest', dec: -1 }, { name: 'Highest', dec: -1 }, { name: 'Blocks with a value', dec: 0 }], lines: m.attrs.map((a) => {
        const v = a.result.values;
        let n = 0, s = 0, lo = Infinity, hi = -Infinity;
        for (let i = 0; i < v.length; i++) if (a.kind === 'geology' ? v[i] >= 0 : !Number.isNaN(v[i])) { n++; s += v[i]; if (v[i] < lo) lo = v[i]; if (v[i] > hi) hi = v[i]; }
        const num = a.kind === 'grade' && n > 0;
        return { cells: [a.meta.label, num || !n ? 'Numbers' : a.result.categories.slice(0, 6).join(', ') + (a.result.categories.length > 6 ? '…' : ''), num ? s / n : null, num ? lo : null, num ? hi : null, n], target: t, column: a.meta.field };
      }) };
    }
    default: return null;
  }
}

/** A number as the table writes it. `dec` -1: as many digits as it needs. */
export const cellText = (v: CellValue | undefined, dec?: number): string => (v === null || v === undefined || v === '' ? '' : typeof v !== 'number' ? String(v) : dec === undefined ? String(v) : dec < 0 ? String(+v.toPrecision(5)) : v.toFixed(dec));

/** The lines that hold these words, in the order of one column. Empty cells come last either way. */
export function arrangeLines(t: Table, words: string, by: number | null, down: boolean): Line[] {
  const w = words.trim().toLowerCase(), list = w ? t.lines.filter((l) => l.cells.some((c, i) => cellText(c, t.heads[i].dec).toLowerCase().includes(w))) : [...t.lines];
  if (by === null) return list;
  const none = (v: CellValue) => v === null || v === undefined || v === '';
  return list.sort((a, b) => { const p = a.cells[by], q = b.cells[by]; if (none(p) || none(q)) return none(p) === none(q) ? 0 : none(p) ? 1 : -1; const d = typeof p === 'number' && typeof q === 'number' ? p - q : String(p).localeCompare(String(q), undefined, { numeric: true }); return down ? -d : d; });
}
