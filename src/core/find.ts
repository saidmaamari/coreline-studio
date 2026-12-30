// Finding a tool, a hole or a layer from a few typed letters.
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
const words = (s: string) => plain(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A name without spaces, dashes and leading zeros, so "rc 12" finds RC-0012. */
const tight = (s: string) => words(s).join('').replace(/(\p{L})0+(?=\d)/gu, '$1');

/** How well an entry fits what was typed: 0 is best, null is not at all. Every word must be found in the name or in `also`. */
export function fit(typed: string, name: string, also = ''): number | null {
  const q = words(typed);
  if (!q.length) return 0;
  const n = plain(name), t = plain(typed).trim(), code = tight(typed), own = tight(name);
  if (n === t || own === code) return 0;
  if (n.startsWith(t)) return 1;
  if (code && own.startsWith(code)) return 1.5;
  const nw = words(name), aw = words(also);
  if (q.every((w) => nw.some((x) => x.startsWith(w)))) return 2;
  if (q.every((w) => n.includes(w)) || (code.length > 1 && own.includes(code))) return 3;
  if (q.every((w) => nw.some((x) => x.startsWith(w)) || aw.some((x) => x.startsWith(w)))) return 4 + (q.some((w) => nw.some((x) => x.startsWith(w))) ? 0 : 1);
  return null;
}

/** The best `most` of a list, best first; equal ones keep their order. `more` counts those left out. */
export function find<T extends { name: string; also?: string }>(typed: string, list: Iterable<T>, most: number): { best: T[]; more: number; score: number } {
  const hits: { v: T; s: number; i: number }[] = [];
  let i = 0;
  for (const v of list) { const s = fit(typed, v.name, v.also); if (s !== null) hits.push({ v, s, i }); i++; }
  hits.sort((a, b) => a.s - b.s || a.i - b.i);
  return { best: hits.slice(0, most).map((x) => x.v), more: Math.max(0, hits.length - most), score: hits[0]?.s ?? Infinity };
}
