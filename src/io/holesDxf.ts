// Planned holes as CAD lines, for Deswik and other mine planning software. DXF R12, metres, in the project's own coordinates.
import { plannedToe } from '../core/mine';
import type { PlannedHole } from '../core/types';

type Cell = string | number;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** DXF R12 text is plain ASCII; other letters go in as \U+0639, which CAD programs turn back. */
const text = (s: string) => s.replace(/[\x00-\x1f]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => `\\U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`).slice(0, 250);
const layerOf = (p: PlannedHole) => `HOLES_${p.type.normalize('NFKD').replace(/[^\w-]+/g, '_').toUpperCase().slice(0, 20) || 'PLANNED'}`;

/** What travels with each hole: [name, value], text or number. */
const facts = (p: PlannedHole, dip: number): [string, Cell][] => [['HOLEID', p.name], ['DEPTH', r3(p.depth)], ['AZIMUTH', r3(p.azimuth)], ['DIP', r3(dip)], ['COLLAR_RL', r3(p.z)], ['TYPE', p.type]];
/** Extended data, one registered name for each value. */
const attached = (p: PlannedHole, dip: number): Cell[] => facts(p, dip).flatMap(([k, v]): Cell[] => [1001, k, ...(typeof v === 'number' ? [1040, v] : [1000, text(v)])]);

/** A letter height that keeps names apart: from the usual distance between neighbours. */
export function letterHeight(holes: PlannedHole[]): number {
  const step = Math.max(1, Math.floor(holes.length / 200)), near: number[] = [];
  for (let i = 0; i < holes.length; i += step) {
    let d = Infinity;
    for (const q of holes) { const e = Math.hypot(q.x - holes[i].x, q.y - holes[i].y); if (e > 0.01 && e < d) d = e; }
    if (d < Infinity) near.push(d);
  }
  if (!near.length) return 2;
  const gap = near.sort((a, b) => a - b)[near.length >> 1], long = holes.reduce((n, p) => Math.max(n, p.name.length), 14);
  return r3(Math.max(0.2, Math.min(5, gap / (long + 2))));
}

/**
 * '3d': a line from collar to toe at its true level, a point on the collar and the hole's name.
 * 'plan': everything flat at level 0: a circle on the collar, the hole seen from above, and its name, level, depth, azimuth and dip in words.
 */
export function holesDxf(holes: PlannedHole[], view: '3d' | 'plan', dipDown: 'negative' | 'positive' = 'negative'): string {
  const flat = view === 'plan', size = letterHeight(holes), o: Cell[] = [];
  const layers: [string, number][] = [...[...new Set(holes.map(layerOf))].map((n, i): [string, number] => [n, [2, 1, 4, 3, 6, 5][i % 6]]), ['HOLE_COLLARS', 7], [flat ? 'HOLE_LABELS' : 'HOLE_NAMES', 7]];
  const apps = facts({ name: '', depth: 0, azimuth: 0, z: 0, type: '' } as PlannedHole, 0).map(([k]) => k);
  const at = (k: number, x: number, y: number, z: number): Cell[] => [10 + k, r3(x), 20 + k, r3(y), 30 + k, r3(z)];
  o.push(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES');
  o.push(0, 'TABLE', 2, 'LTYPE', 70, 1, 0, 'LTYPE', 2, 'CONTINUOUS', 70, 0, 3, 'Solid line', 72, 65, 73, 0, 40, 0, 0, 'ENDTAB');
  o.push(0, 'TABLE', 2, 'LAYER', 70, layers.length);
  for (const [n, c] of layers) o.push(0, 'LAYER', 2, n, 70, 0, 62, c, 6, 'CONTINUOUS');
  o.push(0, 'ENDTAB', 0, 'TABLE', 2, 'APPID', 70, apps.length);
  for (const a of apps) o.push(0, 'APPID', 2, a, 70, 0);
  o.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  for (const p of holes) {
    const layer = layerOf(p), dip = dipDown === 'negative' ? p.dip : -p.dip, z = flat ? 0 : p.z, [tx, ty, tz] = plannedToe(p), more = attached(p, dip);
    if (!flat || Math.hypot(tx - p.x, ty - p.y) > 0.01) {
      o.push(0, 'POLYLINE', 8, layer, 66, 1, ...at(0, 0, 0, 0), 70, 8, ...more);
      for (const q of [[p.x, p.y, z], [tx, ty, flat ? 0 : tz]]) o.push(0, 'VERTEX', 8, layer, ...at(0, q[0], q[1], q[2]), 70, 32);
      o.push(0, 'SEQEND', 8, layer);
    }
    if (flat) o.push(0, 'CIRCLE', 8, 'HOLE_COLLARS', ...at(0, p.x, p.y, 0), 40, r3(size * 0.6), ...more);
    else o.push(0, 'POINT', 8, 'HOLE_COLLARS', ...at(0, p.x, p.y, z), ...more);
    // Words stand on the side the hole does not run to.
    const left = flat && p.azimuth > 0 && p.azimuth < 180 && Math.abs(p.dip) < 89.9, x = p.x + (left ? -size : size);
    const words = flat ? [p.name, `RL ${p.z.toFixed(1)}`, `${r3(p.depth)} m`, `Az ${r3(p.azimuth)}, dip ${r3(dip)}`] : [p.name];
    words.forEach((s, i) => { const y = p.y + size * (0.2 - i * 1.5); o.push(0, 'TEXT', 8, flat ? 'HOLE_LABELS' : 'HOLE_NAMES', ...at(0, x, y, z), 40, size, 1, text(s), ...(left ? [72, 2, ...at(1, x, y, z)] : [])); });
  }
  o.push(0, 'ENDSEC', 0, 'EOF');
  return `${o.join('\r\n')}\r\n`;
}
