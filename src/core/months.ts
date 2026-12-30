// Month by month: what the reserve model promised, what grade control said, and what the plant received.
import { toCsv } from '../io/parse';

/** Tonnes of ore and their grade. */
export interface Amount { t: number | null; g: number | null }
export type Side = 'reserve' | 'control' | 'mill';
export interface Month {
  id: string;
  /** 2026-12 */
  month: string;
  reserve: Amount; control: Amount; mill: Amount;
  /** Dig blocks the first two were counted from. */
  blocks?: string[];
  /** Where the numbers come from, in words. */
  note?: string;
}
export interface Months { unit: string; list: Month[] }

export const SIDES: Side[] = ['reserve', 'control', 'mill'];
/** What is compared with what: each line is "a against b". */
export const PAIRS: [Side, Side][] = [['control', 'reserve'], ['mill', 'control'], ['mill', 'reserve']];

/** Metal in one tonne at a grade of 1, and what it is weighed in. Null for a unit that is not known. */
export function metalOf(unit: string): { per: number; unit: string } | null {
  const u = unit.toLowerCase().replace(/\s/g, '');
  return u === '%' || u === 'pct' || u === 'wt%' ? { per: 0.01, unit: 't' } : ['g/t', 'gpt', 'ppm'].includes(u) ? { per: 0.001, unit: 'kg' } : null;
}
const whole = (a: Amount): a is { t: number; g: number } => a.t !== null && a.g !== null;

export interface Gap { t: number | null; g: number | null; metal: number | null }
const share = (a: number, b: number) => (b > 0 ? a / b - 1 : null);
/** How far `a` is from `b`, as a share of `b`. */
export const gap = (a: Amount, b: Amount): Gap => ({ t: a.t !== null && b.t !== null ? share(a.t, b.t) : null, g: a.g !== null && b.g !== null ? share(a.g, b.g) : null, metal: whole(a) && whole(b) ? share(a.t * a.g, b.t * b.g) : null });

/** Several months together. The grade is weighted by tonnes; a month without both numbers is left out. */
export function sumMonths(list: Amount[]): Amount {
  const l = list.filter(whole), t = l.reduce((n, a) => n + a.t, 0);
  return l.length ? { t, g: t > 0 ? l.reduce((n, a) => n + a.t * a.g, 0) / t : null } : { t: null, g: null };
}
/** The same over all months that have both sides, so that a month still open does not look like a loss. */
export function gapOver(list: Month[], a: Side, b: Side): { gap: Gap; months: number; a: Amount; b: Amount } {
  const l = list.filter((m) => whole(m[a]) && whole(m[b])), x = sumMonths(l.map((m) => m[a])), y = sumMonths(l.map((m) => m[b]));
  return { gap: gap(x, y), months: l.length, a: x, b: y };
}

export const isMonth = (v: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
export const monthName = (v: string) => (isMonth(v) ? `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(v.slice(5)) - 1]} ${v.slice(0, 4)}` : 'No month');
export function monthAfter(v: string): string { const y = Number(v.slice(0, 4)), m = Number(v.slice(5)); return m === 12 ? `${y + 1}-01` : `${v.slice(0, 5)}${String(m + 1).padStart(2, '0')}`; }

export function monthsCsv(all: Months): string {
  const u = all.unit ? ` ${all.unit}` : '', m = metalOf(all.unit), n = (v: number | null, d: number) => (v === null ? '' : Number(v.toFixed(d))), names = { reserve: 'Reserve', control: 'Grade control', mill: 'Plant' };
  return toCsv(['Month', ...SIDES.flatMap((s) => [`${names[s]} tonnes`, `${names[s]} grade${u}`, ...(m ? [`${names[s]} metal ${m.unit}`] : [])]), ...PAIRS.flatMap(([a, b]) => ['tonnes', 'grade', 'metal'].map((w) => `${names[a]} against ${names[b].toLowerCase()} ${w} %`)), 'Counted from'],
    all.list.map((q) => [q.month, ...SIDES.flatMap((s) => { const a = q[s]; return [n(a.t, 1), n(a.g, 4), ...(m ? [whole(a) ? n(a.t * a.g * m.per, 3) : ''] : [])]; }), ...PAIRS.flatMap(([a, b]) => { const d = gap(q[a], q[b]); return [d.t, d.g, d.metal].map((v) => n(v === null ? null : v * 100, 1)); }), q.note ?? '']));
}
