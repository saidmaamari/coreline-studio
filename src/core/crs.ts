// Coordinate systems: the EPSG register, and mine grids tied to one of its systems by known points.
import proj4 from 'proj4';
import { AREAS, DATUMS, SYSTEMS } from './crsList';
import { find } from './find';

export interface System { key: string; name: string; /** Country or region. */ area: string; also: string }
interface Listed extends System { def: string }

let listed: Map<string, Listed> | null = null;
/** All systems, read when they are first needed. */
function systems(): Map<string, Listed> {
  if (listed) return listed;
  listed = new Map();
  const put = (key: string, name: string, area: string, def: string) => listed!.set(key, { key, name, area, def, also: `${key.replace(':', ' ')} ${area} ${name.replace(/\b(\d+)[NS]\b/, '$1')}` });
  for (const [n, half] of [['N', 326], ['S', 327]] as const) for (let z = 1; z <= 60; z++) put(`EPSG:${half}${String(z).padStart(2, '0')}`, `WGS 84 / UTM zone ${z}${n}`, `${n === 'N' ? 'North' : 'South'} of the equator, ${lonText(z * 6 - 186)} to ${lonText(z * 6 - 180)}`, `+proj=utm +zone=${z}${n === 'S' ? ' +south' : ''} +datum=WGS84`);
  const datums = DATUMS.split('\n'), areas = AREAS.split('\n');
  let code = 0;
  for (const l of SYSTEMS.split('\n')) {
    const [c, name, rest, d, a] = l.split('|');
    code += parseInt(c, 36);
    put(`EPSG:${code}`, name, areas[parseInt(a, 36)], `+proj=${rest.replace(/ /g, ' +')} ${datums[parseInt(d, 36)]}`);
  }
  return listed;
}
const lonText = (d: number) => `${Math.abs(d)}°${d < 0 ? 'W' : d > 0 ? 'E' : ''}`;

/** Shown before anything is typed: Oman, then its neighbours, on the systems in use there. */
const FIRST = [32640, 32639, 9296, 9295, 7375, 7374, 3440, 3439, 32641, 32638, 32637].map((c) => `EPSG:${c}`);
export function findSystems(typed: string, most = 40): { best: System[]; more: number } {
  const all = systems();
  if (!typed.trim()) return { best: FIRST.flatMap((k) => all.get(k) ?? []), more: 0 };
  // Those of WGS 84 are the ones most people look for, so they come first among equals.
  return find(typed, all.values(), most);
}

/** Names as files spell them: "GDA_1994_MGA_Zone_50" is GDA94 / MGA zone 50. */
const spelled = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/^([a-z]+)19(\d\d)/, '$1$2');
let names: Map<string, string> | null = null;
export function systemNamed(name: string): string | null {
  if (!names) { names = new Map(); for (const s of systems().values()) if (!names.has(spelled(s.name))) names.set(spelled(s.name), s.key); }
  return names.get(spelled(name)) ?? null;
}

export function defFor(crs: string): string | null {
  if (crs === 'EPSG:4326') return '+proj=longlat +datum=WGS84 +no_defs';
  const m = /^EPSG:(32[67])(\d\d)$/.exec(crs);
  if (m && +m[2] >= 1 && +m[2] <= 60) return `+proj=utm +zone=${parseInt(m[2], 10)}${m[1] === '327' ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
  if (crs.startsWith('proj4:')) return crs.slice(6);
  const s = systems().get(crs);
  return s ? `${s.def} +units=m +no_defs` : null;
}

// ---------------------------------------------------------------- mine grids

/** A point known in both grids: x and y in the mine grid, e and n in the map system. */
export interface KnownPoint { name: string; x: number; y: number; e: number; n: number }
/** e = e0 + a x - b y, n = n0 + b x + a y: a shift, a turn and one scale, so shapes stay as they are. */
export interface Tie { a: number; b: number; e0: number; n0: number }

/** The mine grid that fits the points best (least squares), and how far each point is from it in metres. Null with fewer than two different points. */
export function tieOf(pts: KnownPoint[]): { tie: Tie; off: number[]; /** Degrees the mine north is turned clockwise from map north. */ turn: number; scale: number } | null {
  const l = pts.filter((p) => [p.x, p.y, p.e, p.n].every(Number.isFinite)), k = l.length;
  if (k < 2) return null;
  const mean = (f: (p: KnownPoint) => number) => l.reduce((s, p) => s + f(p), 0) / k, X = mean((p) => p.x), Y = mean((p) => p.y), E = mean((p) => p.e), N = mean((p) => p.n);
  let ss = 0, sa = 0, sb = 0;
  for (const p of l) { const x = p.x - X, y = p.y - Y, e = p.e - E, n = p.n - N; ss += x * x + y * y; sa += x * e + y * n; sb += x * n - y * e; }
  if (ss < 1e-6) return null;
  const a = sa / ss, b = sb / ss;
  if (Math.hypot(a, b) < 1e-9) return null;
  const tie = { a, b, e0: E - a * X + b * Y, n0: N - b * X - a * Y };
  // The mine's north axis (0, 1) lies along (-b, a) on the map.
  return { tie, off: l.map((p) => Math.hypot(tie.e0 + a * p.x - b * p.y - p.e, tie.n0 + b * p.x + a * p.y - p.n)), turn: (Math.atan2(-b, a) * 180) / Math.PI, scale: Math.hypot(a, b) };
}
/** A mine grid as one text, so that versions that do not know mine grids take it for a local grid. */
export const mineKey = (base: string, t: Tie): string => `mine:${base}|${t.a}|${t.b}|${t.e0}|${t.n0}`;
export function mineOf(crs: string | null): { base: string; tie: Tie } | null {
  if (!crs?.startsWith('mine:')) return null;
  const [base, ...v] = crs.slice(5).split('|'), [a, b, e0, n0] = v.map(Number);
  return v.length === 4 && [a, b, e0, n0].every(Number.isFinite) && a * a + b * b > 0 ? { base, tie: { a, b, e0, n0 } } : null;
}

/** Short name for the bar at the bottom and for map sheets. */
export function crsName(crs: string | null): string {
  if (!crs) return 'Local grid';
  const m = mineOf(crs);
  if (m) return `Mine grid on ${crsName(m.base)}`;
  return systems().get(crs)?.name.replace('UTM zone', 'UTM') ?? crs;
}

type XY = (x: number, y: number) => [number, number];
/** From a system to longitude and latitude (WGS 84), and back. */
function toWorld(crs: string): { out: XY; back: XY } | null {
  const mine = mineOf(crs), def = defFor(mine ? mine.base : crs);
  if (!def || (crs.startsWith('mine:') && !mine)) return null;
  try {
    const p = proj4(def, 'WGS84'), out: XY = (x, y) => { const r = p.forward([x, y]); return [r[0], r[1]]; }, back: XY = (x, y) => { const r = p.inverse([x, y]); return [r[0], r[1]]; };
    if (!mine) return { out, back };
    const { a, b, e0, n0 } = mine.tie, d = a * a + b * b;
    return { out: (x, y) => out(e0 + a * x - b * y, n0 + b * x + a * y), back: (lon, lat) => { const [e, n] = back(lon, lat), u = e - e0, v = n - n0; return [(a * u + b * v) / d, (a * v - b * u) / d]; } };
  } catch {
    return null;
  }
}

export type Projector = { toLatLon: (x: number, y: number) => [number, number]; fromLatLon: (lat: number, lon: number) => [number, number] };

export function projector(crs: string | null): Projector | null {
  const w = crs ? toWorld(crs) : null;
  return w && { toLatLon: (x, y) => { const [lon, lat] = w.out(x, y); return [lat, lon]; }, fromLatLon: (lat, lon) => w.back(lon, lat) };
}

/** Where a place of a system is on Earth, in words, and whether that is a likely place for it: the way back must return, and a UTM zone reaches only a few degrees to each side. */
export function landsAt(crs: string, x: number, y: number): { text: string; likely: boolean } | null {
  const w = toWorld(crs);
  if (!w) return null;
  const [lon, lat] = w.out(x, y);
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lat) > 90) return { text: 'no place on Earth', likely: false };
  const [bx, by] = w.back(lon, lat), utm = /\+proj=utm \+zone=(\d+)/.exec(defFor(crs) ?? ''), off = utm ? Math.abs(((lon - (+utm[1] * 6 - 183) + 540) % 360) - 180) : 0;
  return { text: `${Math.abs(lat).toFixed(3)}° ${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(3)}° ${lon < 0 ? 'W' : 'E'}`, likely: Math.hypot(bx - x, by - y) < 1 && off < 4.2 && (Math.abs(x) > 20000 || Math.abs(y) > 20000) };
}

/** Point transform between two systems. Null if either is unknown. */
export function transformer(from: string, to: string): XY | null {
  if (mineOf(from) || mineOf(to)) {
    const a = toWorld(from), b = toWorld(to);
    return a && b && ((x, y) => b.back(...a.out(x, y)));
  }
  const a = defFor(from), b = defFor(to);
  if (!a || !b) return null;
  try {
    const t = proj4(a, b);
    return (x, y) => { const r = t.forward([x, y]); return [r[0], r[1]]; };
  } catch {
    return null;
  }
}

/** Degrees, clockwise from the grid's north, at which true north lies here. Add it to a true azimuth to get a grid azimuth. */
export function trueNorth(crs: string | null, x: number, y: number): number | null {
  const w = crs ? toWorld(crs) : null;
  if (!w) return null;
  const [lon, lat] = w.out(x, y), [x1, y1] = w.back(lon, lat + 1e-4), [x0, y0] = w.back(lon, lat - 1e-4), d = (Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI;
  return Number.isFinite(d) && Math.abs(lat) <= 90 ? d : null;
}
/** Degrees to add to an azimuth in one grid to get it in another, at this place of the first one. */
export function gridTurn(t: XY, x: number, y: number): number {
  const [x1, y1] = t(x, y + 10), [x0, y0] = t(x, y - 10);
  return (Math.atan2(x1 - x0, y1 - y0) * 180) / Math.PI;
}
