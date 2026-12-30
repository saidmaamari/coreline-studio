// Dig blocks: ore and waste outlines on a flitch, and the files that take them to the field.
import { toCsv } from '../io/parse';
import { bbox, densityPerClass, labelPoint, type Pt, type VolumeReport } from './mine';

export type DigKind = 'ore' | 'waste';
export interface DigStats {
  volume: number;
  /** Null while no density is known. */
  tonnes: number | null;
  /** Average of everything inside, waste included. */
  grade: number | null;
  /** Share below the cut-off, 0 to 1: by tonnes when they are known, otherwise by volume. */
  below: number | null;
  /** Tonnes (or cubic metres without density) at or above the cut-off, and their grade. */
  ore: number; oreGrade: number | null;
  /** Share of the outline that has no blocks. */
  empty: number;
}

/** `r` is counted in two classes: below the cut-off, and from it up. `density`: one value for everything, 'model', or null. */
export function digStats(r: VolumeReport, density: number | 'model' | null): DigStats {
  const per = density === 'model' ? densityPerClass(r) : r.classes.map(() => density), known = r.classes.every((c, i) => per[i] !== null || c.volume <= 0) && r.classes.some((c, i) => per[i] !== null && c.volume > 0);
  const w = r.classes.map((c, i) => (known ? c.volume * (per[i] ?? 0) : c.volume)), g = r.classes.map((c) => (density === 'model' && c.mass > 0 ? c.massMetal / c.mass : c.volume > 0 ? c.metal / c.volume : 0));
  const all = w[0] + w[1], volume = r.classes[0].volume + r.classes[1].volume;
  return { volume, tonnes: known ? all : null, grade: all > 0 ? (w[0] * g[0] + w[1] * g[1]) / all : null, below: all > 0 ? w[0] / all : null, ore: w[1], oreGrade: w[1] > 0 ? g[1] : null, empty: r.total > 0 ? r.missing / r.total : 0 };
}

/** Add up blocks. Grades are weighted by what each block weighs. */
export function sumDig(list: DigStats[]): DigStats {
  const known = list.every((s) => s.tonnes !== null || s.volume <= 0) && list.some((s) => s.tonnes !== null), size = (s: DigStats) => (known ? s.tonnes ?? 0 : s.volume);
  const all = list.reduce((n, s) => n + size(s), 0), ore = list.reduce((n, s) => n + s.ore, 0), volume = list.reduce((n, s) => n + s.volume, 0), ground = list.reduce((n, s) => n + (s.empty < 1 ? s.volume / (1 - s.empty) : 0), 0);
  return { volume, tonnes: known ? all : null, grade: all > 0 ? list.reduce((n, s) => n + size(s) * (s.grade ?? 0), 0) / all : null, below: all > 0 ? 1 - ore / all : null, ore, oreGrade: ore > 0 ? list.reduce((n, s) => n + s.ore * (s.oreGrade ?? 0), 0) / ore : null, empty: ground > 0 ? 1 - volume / ground : 0 };
}

/** Area that two outlines share, measured along `n` lines across them. Neighbours that only touch share nothing. */
export function sharedArea(a: Pt[], b: Pt[], n = 200): number {
  const A = bbox(a), B = bbox(b), y0 = Math.max(A[1], B[1]), y1 = Math.min(A[3], B[3]);
  if (y1 <= y0 || Math.min(A[2], B[2]) <= Math.max(A[0], B[0])) return 0;
  const runs = (p: Pt[], y: number) => { const x: number[] = []; for (let i = 0; i < p.length; i++) { const q = p[i], r = p[(i + 1) % p.length]; if (q[1] > y !== r[1] > y) x.push(q[0] + ((y - q[1]) / (r[1] - q[1])) * (r[0] - q[0])); } return x.sort((m, k) => m - k); };
  let len = 0;
  for (let k = 0; k < n; k++) {
    const y = y0 + ((k + 0.5) / n) * (y1 - y0), u = runs(a, y), v = runs(b, y);
    for (let i = 0; i + 1 < u.length; i += 2) for (let j = 0; j + 1 < v.length; j += 2) len += Math.max(0, Math.min(u[i + 1], v[j + 1]) - Math.max(u[i], v[j]));
  }
  return (len * (y1 - y0)) / n;
}

/** The nearest corner within `reach`, or else the nearest place on an edge, or null. */
export function snapTo(p: Pt, outlines: Pt[][], reach: number): Pt | null {
  let best: Pt | null = null, d = reach;
  for (const o of outlines) for (const q of o) { const k = Math.hypot(q[0] - p[0], q[1] - p[1]); if (k < d) { d = k; best = [q[0], q[1]]; } }
  if (best) return best;
  for (const o of outlines) for (let i = 0; i < o.length; i++) {
    const a = o[i], b = o[(i + 1) % o.length], dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0, q: Pt = [a[0] + dx * t, a[1] + dy * t], k = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (k < d) { d = k; best = q; }
  }
  return best;
}

export interface FieldBlock { name: string; kind: DigKind; outline: Pt[]; lo: number; hi: number; stats: DigStats | null; area: number }
const r3 = (n: number) => Math.round(n * 1000) / 1000, n1 = (v: number | null | undefined, d = 1) => (v === null || v === undefined ? '' : Number(v.toFixed(d)));
const word = (k: DigKind) => (k === 'ore' ? 'Ore' : 'Waste');

/** One line for each block. */
export function digTableCsv(list: FieldBlock[], unit: string, from: number | null): string {
  const u = unit ? ` ${unit}` : '';
  return toCsv(['Block', 'Sent as', 'Floor RL', 'Top RL', 'Area m2', 'Volume m3', 'Tonnes', `Grade${u}`, `Dilution % (below ${from ?? 'cut-off'}${u})`], list.map((b) => [b.name, word(b.kind), r3(b.lo), r3(b.hi), n1(b.area), n1(b.stats?.volume ?? b.area * (b.hi - b.lo)), n1(b.stats?.tonnes), n1(b.stats?.grade, 4), b.kind === 'ore' && b.stats?.below != null ? n1(b.stats.below * 100) : '']));
}
/** Every corner, for setting out with a GPS or total station. */
export const digCornersCsv = (list: FieldBlock[]): string => toCsv(['Point', 'Easting', 'Northing', 'RL', 'Block', 'Sent as'], list.flatMap((b) => b.outline.map(([x, y], i) => [`${b.name}-${i + 1}`, r3(x), r3(y), r3(b.lo), b.name, word(b.kind)])));

/** DXF R12, which every CAD, survey and machine guidance package reads: closed outlines at the floor of each block, and its name and grade as text. */
export function digDxf(list: FieldBlock[], unit: string): string {
  const o: (string | number)[] = [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 3];
  for (const [name, colour] of [['DIG_ORE', 1], ['DIG_WASTE', 8], ['DIG_NAMES', 7]] as const) o.push(0, 'LAYER', 2, name, 70, 0, 62, colour, 6, 'CONTINUOUS');
  o.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  for (const b of list) {
    const layer = b.kind === 'ore' ? 'DIG_ORE' : 'DIG_WASTE', z = r3(b.lo), [x0, , x1] = bbox(b.outline), [lx, ly] = labelPoint(b.outline);
    o.push(0, 'POLYLINE', 8, layer, 66, 1, 10, 0, 20, 0, 30, z, 70, 9); // closed, in 3D
    for (const [x, y] of b.outline) o.push(0, 'VERTEX', 8, layer, 10, r3(x), 20, r3(y), 30, z, 70, 32);
    o.push(0, 'SEQEND', 8, layer);
    const lines = [b.name, word(b.kind), ...(b.stats?.grade != null ? [`${b.stats.grade.toFixed(2)} ${unit}`.trim()] : []), ...(b.stats?.tonnes != null ? [`${Math.round(b.stats.tonnes)} t`] : [])], size = r3(Math.max(0.3, Math.min(2, (x1 - x0) / Math.max(12, b.name.length * 1.2))));
    lines.forEach((s, i) => o.push(0, 'TEXT', 8, 'DIG_NAMES', 10, r3(lx), 20, r3(ly - i * size * 1.5), 30, z, 40, size, 1, s.normalize('NFKD').replace(/[^\x20-\x7e]/g, '')));
  }
  o.push(0, 'ENDSEC', 0, 'EOF');
  return `${o.join('\r\n')}\r\n`;
}
