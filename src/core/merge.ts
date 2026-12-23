// Add new interval data to a project: into the table that already holds the same kind of data, so copper stays one column whoever drilled it.
import { plainName, unitFactor, unitIn } from '../io/blockModel';
import type { IntervalRow, IntervalTable } from './types';

export interface Merged { /** Table the rows went into, or null when they became a table of their own. */ into: IntervalTable | null; /** Columns the table did not have before. */ added: string[]; /** Unit changes, in words. */ changed: string[] }

const keyOf = (r: IntervalRow) => `${r.holeId}|${Math.round(r.from * 1000)}|${Math.round(r.to * 1000)}`;
const unitOf = (c: { name: string; unit?: string }) => c.unit ?? unitIn(c.name);

export function addIntervals(tables: IntervalTable[], t: IntervalTable): Merged {
  const alone = (): Merged => { tables.push(t); return { into: null, added: [], changed: [] }; };
  const twin = (a: IntervalTable, c: IntervalTable['columns'][number]) => a.columns.find((q) => q.kind === c.kind && !q.formula && plainName(q.name) === plainName(c.name));
  const score = (a: IntervalTable) => t.columns.filter((c) => twin(a, c)).length;
  const same = tables.filter((a) => a.role === t.role), home = [...same].sort((a, b) => score(b) - score(a))[0];
  if (!home) return alone();
  const rows = new Map(home.rows.map((r) => [keyOf(r), r])), holes = new Set(home.rows.map((r) => r.holeId));
  const again = t.rows.filter((r) => holes.has(r.holeId)), hit = again.filter((r) => rows.has(keyOf(r))).length;
  // Holes already there: only more columns for the same samples may join them. New holes need at least one column in common.
  if (again.length ? hit < again.length * 0.8 : score(home) === 0) return alone();
  const changed: string[] = [], added: string[] = [];
  const plan = t.columns.map((c) => {
    const to = twin(home, c);
    if (!to) { home.columns.push(c); added.push(c.name); return { from: c.name, to: c.name, by: 1 }; }
    const by = c.kind === 'numeric' ? unitFactor(unitOf(c), unitOf(to)) ?? 1 : 1;
    if (by !== 1) changed.push(`${c.name} from ${unitOf(c)} to ${unitOf(to)}`);
    return { from: c.name, to: to.name, by };
  });
  for (const r of t.rows) {
    const values: IntervalRow['values'] = {};
    for (const p of plan) { const v = r.values[p.from] ?? null; values[p.to] = typeof v === 'number' && p.by !== 1 ? +(v * p.by).toPrecision(8) : v; }
    const had = rows.get(keyOf(r));
    if (had) { for (const [k, v] of Object.entries(values)) if (v !== null) had.values[k] = v; } else home.rows.push({ ...r, values });
  }
  return { into: home, added, changed };
}
