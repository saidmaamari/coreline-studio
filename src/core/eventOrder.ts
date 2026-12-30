// The order of events behind a geological model, as the user sets it up, and a first guess at it from the logging.
import type { EventKind } from '../model/events';

export interface EventRow {
  kind: EventKind;
  /** Rock code it was logged with. A fault has a name of its own, and may have a code too. */
  code: string;
  /** Other codes counted as the same rock. */
  also?: string[];
  name?: string;
  /** Drawing that guides it. */
  lines?: string;
  dip?: number;
  dipDir?: number;
}
export interface EventSetup {
  /** Rock column. */
  ref: string;
  /** Youngest first; the last one is the oldest rock. */
  list: EventRow[];
  /** Codes that say nothing, such as core loss. */
  out: string[];
  /** Metres from holes and lines that the model reaches. */
  reach: number;
  res: 'draft' | 'standard' | 'fine';
  /** Own block size; not set = from `res`. */
  size?: [number, number, number];
  /** Dataset of holes, or 'all'. */
  team: string;
  /** Model made from it, which building again replaces. */
  model?: string;
}
export const KINDS: { value: EventKind; label: string; what: string }[] = [
  { value: 'layer', label: 'Layer', what: 'Lies on what is older, without cutting it.' },
  { value: 'erosion', label: 'Erosion, then this rock', what: 'Cuts away what is older, then fills the ground above.' },
  { value: 'intrusion', label: 'Intrusion', what: 'A body that replaces everything older inside it.' },
  { value: 'vein', label: 'Vein', what: 'A sheet between two walls, through everything older.' },
];

const isKind = (k: unknown): k is EventKind => ['layer', 'erosion', 'intrusion', 'vein', 'fault', 'base'].includes(k as string);
const text = (v: unknown): v is string => typeof v === 'string', num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Reads a stored setup; anything that is not one gives null, because files can hold anything. */
export function readSetup(v: unknown): EventSetup | null {
  let o = v as Partial<EventSetup> | null;
  if (text(v)) { try { o = JSON.parse(v) as Partial<EventSetup>; } catch { return null; } }
  if (!o || typeof o !== 'object' || !text(o.ref) || !Array.isArray(o.list)) return null;
  const list = o.list.filter((e) => e && typeof e === 'object' && isKind(e.kind) && text(e.code)).map((e): EventRow => ({ kind: e.kind, code: e.code, ...(Array.isArray(e.also) && e.also.some(text) ? { also: e.also.filter(text) } : {}), ...(text(e.name) ? { name: e.name } : {}), ...(text(e.lines) ? { lines: e.lines } : {}), ...(num(e.dip) ? { dip: e.dip } : {}), ...(num(e.dipDir) ? { dipDir: e.dipDir } : {}) }));
  const size = Array.isArray(o.size) && o.size.length === 3 && o.size.every((q) => num(q) && q > 0) ? o.size as [number, number, number] : undefined;
  return { ref: o.ref, list, out: Array.isArray(o.out) ? o.out.filter(text) : [], reach: num(o.reach) && o.reach > 0 ? o.reach : 50, res: o.res === 'draft' || o.res === 'fine' ? o.res : 'standard', team: text(o.team) ? o.team : 'all', ...(size ? { size } : {}), ...(text(o.model) ? { model: o.model } : {}) };
}

export interface Logged { code: string; from: number; to: number }
/** A first order: rocks that mostly lie above others are younger; rocks with the same rock on both sides cut through it. */
export function guessOrder(holes: Logged[][]): EventRow[] {
  const codes = [...new Set(holes.flat().map((r) => r.code))], depth = new Map<string, number>(), total = new Map<string, number>(), wins = new Map<string, number>();
  /** How often one rock lies straight on another, and how long each closed stretch is. */
  const on = new Map<string, number>(), share = new Map<string, number[]>(codes.map((c) => [c, []])), key = (a: string, b: string) => `${a}\n${b}`, count = (a: string, b: string) => on.get(key(a, b)) ?? 0;
  const deep = holes.reduce((m, h) => Math.max(m, ...h.map((r) => r.to)), 1);
  for (const h of holes) {
    const runs: Logged[] = [];
    for (const r of [...h].sort((a, b) => a.from - b.from)) { const l = runs[runs.length - 1]; if (l && l.code === r.code) l.to = r.to; else runs.push({ ...r }); }
    const mid = new Map<string, [number, number]>();
    runs.forEach((r, i) => {
      const len = r.to - r.from, m = mid.get(r.code) ?? [0, 0], b = runs[i + 1]?.code;
      mid.set(r.code, [m[0] + ((r.from + r.to) / 2) * len, m[1] + len]);
      depth.set(r.code, (depth.get(r.code) ?? 0) + ((r.from + r.to) / 2) * len); total.set(r.code, (total.get(r.code) ?? 0) + len);
      if (b !== undefined) { on.set(key(r.code, b), count(r.code, b) + 1); if (i) share.get(r.code)!.push(len); }
    });
    const seen = [...mid].map(([c, [s, l]]) => ({ c, d: s / l }));
    for (const x of seen) for (const y of seen) if (x.d < y.d) { wins.set(`${x.c}|${y.c}`, (wins.get(`${x.c}|${y.c}`) ?? 0) + 1); }
  }
  const above = (a: string, b: string) => Math.sign((wins.get(`${a}|${b}`) ?? 0) - (wins.get(`${b}|${a}`) ?? 0)), score = new Map(codes.map((a) => [a, codes.reduce((s, b) => s + above(a, b), 0)])), mean = (c: string) => depth.get(c)! / (total.get(c) || 1);
  const order = [...codes].sort((a, b) => score.get(b)! - score.get(a)! || mean(a) - mean(b));
  // A layer is always on the same side of its neighbour. A rock met above and below the same neighbour cuts through it, if there is less of it.
  const cutting = codes.filter((c) => codes.some((o) => { const up = count(c, o), down = count(o, c); return o !== c && total.get(o)! > total.get(c)! && up + down >= 6 && Math.min(up, down) >= 0.4 * Math.max(up, down); })).sort((a, b) => total.get(b)! - total.get(a)!);
  const list: EventRow[] = order.filter((c) => !cutting.includes(c)).map((code) => ({ code, kind: 'layer' }));
  // Straight above the youngest rock it cuts, or it would be covered by it. The smaller bodies cut the larger ones.
  // A sheet is thin, or about as thick wherever it is met.
  const sheet = (q: number[]) => { const at = (f: number) => q[Math.floor(f * (q.length - 1))]; return q.length > 0 && (at(0.5) < 0.05 * deep || (q.length > 5 && at(0.75) - at(0.25) < 0.6 * at(0.5))); };
  for (const c of cutting) { const i = list.findIndex((e) => Math.min(count(c, e.code), count(e.code, c)) >= 2); list.splice(Math.max(0, i), 0, { code: c, kind: sheet(share.get(c)!.sort((a, b) => a - b)) ? 'vein' : 'intrusion' }); }
  if (list.length) list[list.length - 1].kind = 'base';
  return list;
}

/** The last rock is always the oldest one, and a fault is never last. */
export function settle(list: EventRow[]): EventRow[] {
  const out = list.map((e) => (e.kind === 'base' ? { ...e, kind: 'layer' as const } : e));
  let i = out.length - 1;
  while (i >= 0 && out[i].kind === 'fault') i--;
  if (i < 0) return out;
  const rest = out.splice(i + 1);
  out.splice(i, 0, ...rest);
  out[out.length - 1] = { ...out[out.length - 1], kind: 'base' };
  return out;
}
/** Moves event i one place up (-1, younger) or down (1, older). */
export function shift(list: EventRow[], i: number, by: 1 | -1): EventRow[] { const out = [...list], j = i + by; if (j < 0 || j >= out.length) return list; [out[i], out[j]] = [out[j], out[i]]; return settle(out); }
/** Counts one event's rock as part of another. */
export function merge(list: EventRow[], i: number, into: string): EventRow[] {
  const e = list[i];
  return settle(list.filter((_, k) => k !== i).map((q) => (q.code === into && q.kind !== 'fault' ? { ...q, also: [...(q.also ?? []), e.code, ...(e.also ?? [])] } : q)));
}
export const nameOf = (e: EventRow): string => (e.kind === 'fault' ? e.name || 'Fault' : e.code);
