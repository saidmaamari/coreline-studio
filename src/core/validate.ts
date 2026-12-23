import { MAX_DEPTH, inReach } from './desurvey';
import type { Project, ValidationIssue } from './types';

export function validateProject(p: Project): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const collarIds = new Set<string>();
  const depthOf = new Map<string, number>();

  for (const c of p.collars) {
    if (collarIds.has(c.holeId)) issues.push({ severity: 'error', table: 'Collars', holeId: c.holeId, message: 'Duplicate hole ID in collar table' });
    collarIds.add(c.holeId);
    depthOf.set(c.holeId, c.depth);
    if (![c.x, c.y, c.z].every(Number.isFinite)) issues.push({ severity: 'error', table: 'Collars', holeId: c.holeId, message: 'Missing or invalid coordinates' });
    if (!inReach(c.depth)) issues.push({ severity: 'error', table: 'Collars', holeId: c.holeId, message: `Depth ${c.depth} m is over ${MAX_DEPTH} m and is ignored` });
    if (!(c.depth > 0)) issues.push({ severity: 'warning', table: 'Collars', holeId: c.holeId, message: 'Missing total depth (EOH); using deepest interval' });
  }

  const survHoles = new Set<string>();
  for (const s of p.surveys) {
    survHoles.add(s.holeId);
    if (!collarIds.has(s.holeId)) issues.push({ severity: 'warning', table: 'Surveys', holeId: s.holeId, message: 'Survey for hole not in collar table' });
    if (!inReach(s.depth)) issues.push({ severity: 'error', table: 'Surveys', holeId: s.holeId, message: `Survey at ${s.depth} m is over ${MAX_DEPTH} m and is ignored` });
    if (s.dip > 0) issues.push({ severity: 'warning', table: 'Surveys', holeId: s.holeId, message: `Upward dip (${s.dip}) at ${s.depth} m` });
    if (s.azimuth < 0 || s.azimuth > 360) issues.push({ severity: 'warning', table: 'Surveys', holeId: s.holeId, message: `Azimuth out of range (${s.azimuth}) at ${s.depth} m` });
  }
  const noSurvey = p.collars.filter((c) => !survHoles.has(c.holeId) && c.azimuth === null && c.dip === null);
  if (noSurvey.length) issues.push({ severity: 'info', table: 'Surveys', holeId: null, message: `${noSurvey.length} hole(s) have no survey or collar az/dip, drawn vertical` });

  for (const t of p.tables) {
    const missing = new Set<string>();
    const byHole = new Map<string, { from: number; to: number }[]>();
    for (const r of t.rows) {
      if (!collarIds.has(r.holeId)) missing.add(r.holeId);
      if (!(r.to > r.from)) issues.push({ severity: 'error', table: t.name, holeId: r.holeId, message: `Invalid interval ${r.from}–${r.to}` });
      if (!inReach(r.from) || !inReach(r.to)) issues.push({ severity: 'error', table: t.name, holeId: r.holeId, message: `Interval ${r.from}–${r.to} is over ${MAX_DEPTH} m and is not drawn` });
      const d = depthOf.get(r.holeId);
      if (d && d > 0 && r.to > d + 0.5) issues.push({ severity: 'warning', table: t.name, holeId: r.holeId, message: `Interval ${r.from}–${r.to} beyond EOH (${d} m)` });
      let a = byHole.get(r.holeId);
      if (!a) byHole.set(r.holeId, (a = []));
      a.push(r);
    }
    for (const id of missing) issues.push({ severity: 'warning', table: t.name, holeId: id, message: 'Hole not in collar table (rows ignored)' });
    for (const [id, a] of byHole) {
      a.sort((p1, p2) => p1.from - p2.from);
      for (let i = 1; i < a.length; i++) {
        if (a[i].from < a[i - 1].to - 0.001) {
          issues.push({ severity: 'error', table: t.name, holeId: id, message: `Overlapping intervals at ${a[i].from} m` });
          break;
        }
      }
    }
  }
  return issues;
}
