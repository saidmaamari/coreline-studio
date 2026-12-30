// What to look at in imported data. Every check explains; none of them changes or refuses anything.
import { boxesOverlap, demSample, layerBounds, projectDem } from './layers';
import { dirVector, inReach, MAX_DEPTH } from './desurvey';
import type { Collar, LinesLayer, Project, ValidationIssue } from './types';

/** A hole that turns this much between two surveys, and this fast, is more likely a typing error than a bend. */
export const BEND = 5, BEND_RATE = 10;
/** Metres a collar may be off the ground before it is worth a look. */
export const OFF_GROUND = 5;
const m = (v: number) => String(+v.toFixed(2));
const D = 180 / Math.PI;

export function validateProject(p: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const add = (severity: ValidationIssue['severity'], kind: string, table: string, holeId: string | null, message: string, more: Partial<ValidationIssue> = {}) => issues.push({ severity, kind, table, holeId, message, ...more });
  const collarIds = new Set<string>();
  const depthOf = new Map<string, number>();

  for (const c of p.collars) {
    if (collarIds.has(c.holeId)) add('error', 'Hole ID used twice', 'Collars', c.holeId, 'Duplicate hole ID in collar table');
    collarIds.add(c.holeId);
    depthOf.set(c.holeId, c.depth);
    if (![c.x, c.y, c.z].every(Number.isFinite)) add('error', 'No coordinates', 'Collars', c.holeId, 'Missing or invalid coordinates');
    if (!inReach(c.depth)) add('error', 'Impossible depth', 'Collars', c.holeId, `Depth ${c.depth} m is over ${MAX_DEPTH} m and is ignored`);
    if (!(c.depth > 0)) add('warning', 'No total depth', 'Collars', c.holeId, 'Missing total depth (EOH); using deepest interval');
  }

  const stations = new Map<string, Project['surveys']>();
  const strange = new Set<string>();
  for (const s of p.surveys) {
    let l = stations.get(s.holeId);
    if (!l) stations.set(s.holeId, (l = []));
    l.push(s);
    if (!collarIds.has(s.holeId)) strange.add(s.holeId);
    if (!inReach(s.depth)) add('error', 'Impossible depth', 'Surveys', s.holeId, `Survey at ${s.depth} m is over ${MAX_DEPTH} m and is ignored`);
    if (s.dip > 0) add('warning', 'Hole points up', 'Surveys', s.holeId, `Upward dip (${s.dip}) at ${s.depth} m`, { at: s.depth });
    if (s.azimuth < 0 || s.azimuth > 360) add('warning', 'Azimuth out of range', 'Surveys', s.holeId, `Azimuth ${s.azimuth} at ${s.depth} m`, { at: s.depth });
  }
  for (const id of strange) add('warning', 'Hole without a collar', 'Surveys', id, 'Survey for hole not in collar table');
  for (const [id, l] of stations) {
    const st = l.filter((s) => inReach(s.depth) && [s.depth, s.azimuth, s.dip].every(Number.isFinite)).sort((a, b) => a.depth - b.depth);
    for (let i = 1; i < st.length; i++) {
      const a = st[i - 1], b = st[i], len = b.depth - a.depth, u = dirVector(a.azimuth, a.dip), v = dirVector(b.azimuth, b.dip);
      const turn = Math.acos(Math.min(1, Math.max(-1, u.x * v.x + u.y * v.y + u.z * v.z))) * D;
      if (turn < BEND || (turn / Math.max(len, 1e-9)) * 30 < BEND_RATE) continue;
      add('warning', 'Sudden bends in surveys', 'Surveys', id, len > 0 ? `Turns ${turn.toFixed(0)}° between ${m(a.depth)} and ${m(b.depth)} m: azimuth ${m(a.azimuth)} to ${m(b.azimuth)}, dip ${m(a.dip)} to ${m(b.dip)}` : `Two surveys at ${m(b.depth)} m point ${turn.toFixed(0)}° apart`, { at: (a.depth + b.depth) / 2 });
      i++; // one wrong survey bends the hole twice: there and back
    }
  }
  const noSurvey = p.collars.filter((c) => !stations.has(c.holeId) && c.azimuth === null && c.dip === null);
  if (noSurvey.length) add('info', 'No direction', 'Surveys', noSurvey.length === 1 ? noSurvey[0].holeId : null, `${noSurvey.length === 1 ? '1 hole has' : `${noSurvey.length} holes have`} no survey or collar azimuth and dip, drawn vertical`);

  for (const t of p.tables) {
    const missing = new Set<string>();
    const byHole = new Map<string, { from: number; to: number }[]>();
    for (const r of t.rows) {
      if (!collarIds.has(r.holeId)) missing.add(r.holeId);
      if (!(r.to > r.from)) add('error', 'From is not above To', t.name, r.holeId, `Invalid interval ${r.from} to ${r.to} m`, { at: r.from });
      if (!inReach(r.from) || !inReach(r.to)) add('error', 'Impossible depth', t.name, r.holeId, `Interval ${r.from} to ${r.to} is over ${MAX_DEPTH} m and is not drawn`);
      const d = depthOf.get(r.holeId);
      if (d && d > 0 && r.to > d + 0.5) add('warning', 'Deeper than the hole', t.name, r.holeId, `Interval ${r.from} to ${r.to} m, but the hole ends at ${d} m`, { at: r.from });
      let a = byHole.get(r.holeId);
      if (!a) byHole.set(r.holeId, (a = []));
      a.push(r);
    }
    for (const id of missing) add('warning', 'Hole without a collar', t.name, id, 'Hole not in collar table (rows ignored)');
    for (const [id, a] of byHole) {
      if (missing.has(id)) continue;
      a.sort((p1, p2) => p1.from - p2.from);
      let over = false, end = a[0].to, gaps = 0, lost = 0, first: [number, number] | null = null;
      for (let i = 1; i < a.length; i++) {
        if (!over && a[i].from < a[i - 1].to - 0.001) { over = true; add('error', 'Overlapping samples', t.name, id, `Overlapping intervals at ${a[i].from} m`, { at: a[i].from }); }
        const gap = a[i].from - end;
        if (gap > 0.01) { gaps++; lost += gap; first ??= [end, a[i].from]; }
        end = Math.max(end, a[i].to);
      }
      if (first) add('info', `Gaps in ${t.name}`, t.name, id, gaps === 1 ? `Nothing from ${m(first[0])} to ${m(first[1])} m` : `${gaps} gaps, ${m(lost)} m in all. The first is from ${m(first[0])} to ${m(first[1])} m`, { at: (first[0] + first[1]) / 2 });
    }
  }
  offGround(p, add);
  for (const l of p.mapLayers ?? []) if (l.kind === 'lines') wrongUnits(p, l, add);
  return issues;
}

type Add = (severity: ValidationIssue['severity'], kind: string, table: string, holeId: string | null, message: string, more?: Partial<ValidationIssue>) => void;

/** Collars above or below the elevation grid. A whole dataset that is off is one line, not one for every hole. */
function offGround(p: Project, add: Add) {
  const dem = projectDem(p.mapLayers), kind = 'Collars off the ground';
  if (!dem) return;
  const sets = new Map<string, { c: Collar; off: number }[]>();
  for (const c of p.collars) {
    const off = c.z - demSample(dem, c.x, c.y), key = c.set ?? '';
    if (Number.isFinite(off)) (sets.get(key) ?? sets.set(key, []).get(key)!).push({ c, off });
  }
  for (const [key, l] of sets) {
    const far = l.filter((q) => Math.abs(q.off) > OFF_GROUND), name = p.holeSets?.find((q) => q.id === key)?.name ?? 'Collars';
    if (!far.length) continue;
    const s = l.map((q) => q.off).sort((a, b) => a - b), mid = s[s.length >> 1], spread = l.map((q) => Math.abs(q.off - mid)).sort((a, b) => a - b)[Math.floor(l.length * 0.8)];
    const say = (v: number) => `${Math.abs(v).toFixed(1)} m ${v > 0 ? 'above' : 'below'}`;
    if (l.length >= 5 && Math.abs(mid) > OFF_GROUND && spread < 2) add('warning', kind, name, null, `All collars are about ${say(mid)} ${dem.name}. The two may measure height from a different zero, such as sea level and GPS height`);
    else if (l.length >= 5 && far.length > l.length * 0.3) add('info', kind, name, null, `${far.length} of ${l.length} collars are more than ${OFF_GROUND} m above or below ${dem.name}. This is normal when the ground was mined or filled between the survey and the drilling`);
    else for (const { c, off } of far) add('warning', kind, name, c.holeId, `Collar at ${m(c.z)} m is ${say(off)} ${dem.name}`, { at: 0 });
  }
}

const UNITS: [number, string][] = [[0.3048, 'feet'], [0.001, 'millimetres'], [0.0254, 'inches'], [0.01, 'centimetres']];
/** A drawing that is far away as it is, but on the data once it is converted, was made in another unit. */
function wrongUnits(p: Project, l: LinesLayer, add: Add) {
  const box = around(p);
  if (!box) return;
  const b = layerBounds(l), size = Math.max(box[2] - box[0], box[3] - box[1]), at = (f: number) => boxesOverlap(b.map((v) => v * f) as typeof b, box, size * 0.1);
  if (boxesOverlap(b, box, size)) return;
  const u = UNITS.find(([f]) => at(f));
  if (u) add('warning', 'Drawings in another unit', l.name, null, `Looks drawn in ${u[1]}: it is far from your data now, and would lie on it in metres`, { layer: l.id, scale: u[0] });
  else add('info', 'Drawings away from the data', l.name, null, 'Does not overlap your data. Check its coordinate system', { layer: l.id });
}

/** Ground covered by the holes, else by the elevation grids and pictures. */
function around(p: Project): [number, number, number, number] | null {
  const c = p.collars.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
  const boxes = c.length ? c.map((q) => [q.x, q.y, q.x, q.y]) : (p.mapLayers ?? []).filter((l) => l.kind !== 'lines').map(layerBounds);
  if (!boxes.length) return null;
  const o: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const b of boxes) { o[0] = Math.min(o[0], b[0]); o[1] = Math.min(o[1], b[1]); o[2] = Math.max(o[2], b[2]); o[3] = Math.max(o[3], b[3]); }
  return o;
}

/** Problems under their headings, the most serious first. */
export function grouped(l: ValidationIssue[]): { kind: string; severity: ValidationIssue['severity']; list: ValidationIssue[] }[] {
  const rank = { error: 0, warning: 1, info: 2 }, by = new Map<string, ValidationIssue[]>();
  for (const i of l) (by.get(i.kind) ?? by.set(i.kind, []).get(i.kind)!).push(i);
  return [...by].map(([kind, list]) => ({ kind, list, severity: list.reduce((a, b) => (rank[b.severity] < rank[a.severity] ? b : a)).severity })).sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Every coordinate of a drawing times `f`, about the zero of its grid. */
export function rescaled(l: LinesLayer, f: number): Partial<LinesLayer> {
  return { xyz: l.xyz.map((v) => v * f), bbox: l.bbox.map((v) => v * f) as LinesLayer['bbox'] };
}
