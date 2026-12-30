/** A hole on screen. With `shy` its name also stays off the dots of other holes. */
export interface LabelSpot { x: number; y: number; text: string; shy?: boolean }

const CHAR = 7, LINE = 15, DOT = 5;

/**
 * Which names can be written without running into each other, in the order given: put the ones that matter most first.
 * Only distances count, so sliding the map never swaps one name for another.
 */
export function freeLabels(spots: LabelSpot[]): boolean[] {
  const names = new Map<number, [number, number, number][]>(), dots = new Map<number, [number, number][]>();
  const put = <T>(m: Map<number, T[]>, y: number, v: T) => { const r = Math.floor(y / LINE), own = m.get(r); if (own) own.push(v); else m.set(r, [v]); };
  const near = <T>(m: Map<number, T[]>, y: number, hit: (v: T) => boolean) => [-1, 0, 1].some((d) => m.get(Math.floor(y / LINE) + d)?.some(hit));
  if (spots.some((s) => s.shy)) for (const { x, y } of spots) put(dots, y, [x, y]);
  return spots.map(({ x, y, text, shy }) => {
    const end = x + text.length * CHAR + 6;
    if (near(names, y, ([a, b, at]) => x < b && end > a && Math.abs(at - y) < LINE)) return false;
    if (shy && near(dots, y, ([dx, dy]) => (dx !== x || dy !== y) && dx > x - DOT && dx < end + DOT && Math.abs(dy - y) < LINE / 2 + DOT / 2)) return false;
    put(names, y, [x, end, y]);
    return true;
  });
}

/** Room taken by text: its left end, its middle line and its width. */
export interface Room { x: number; y: number; w: number }
/** A label that belongs to the point x, y. The lowest rank chooses its place first. */
export interface Tag { x: number; y: number; w: number; rank: number }
export interface Tagged { x: number; y: number; /** True when it had to move so far that a line to its point helps. */ moved: boolean }

const HIGH = 14, AWAY = 12;
/** Places to try, nearest first: beside the point on either side, then a line up or down at a time. */
const TRIES = [0, -1, 1, -2, 2, -3, 3].flatMap((d) => [1, -1].map((side) => ({ side, dy: d * HIGH })));

/**
 * A free place for each label, beside its point or a few lines away; null when there is none until the user zooms in.
 * `taken` is what is written already. Labels stay between 0 and `width`.
 */
export function placeTags(tags: Tag[], taken: Room[], width = Infinity): (Tagged | null)[] {
  const rows = new Map<number, Room[]>(), put = (r: Room) => { const k = Math.floor(r.y / HIGH), l = rows.get(k); if (l) l.push(r); else rows.set(k, [r]); };
  taken.forEach(put);
  const free = (x: number, y: number, w: number) => { const k = Math.floor(y / HIGH); return ![k - 1, k, k + 1].some((i) => rows.get(i)?.some((r) => Math.abs(r.y - y) < HIGH && x < r.x + r.w + 3 && r.x < x + w + 3)); };
  const out: (Tagged | null)[] = tags.map(() => null);
  for (const i of tags.map((_, n) => n).sort((a, b) => tags[a].rank - tags[b].rank)) {
    const t = tags[i];
    for (const q of TRIES) {
      const x = q.side > 0 ? t.x + AWAY : t.x - AWAY - t.w, y = t.y + q.dy;
      if (x < 0 || x + t.w > width || !free(x, y, t.w)) continue;
      put({ x, y, w: t.w });
      out[i] = { x, y, moved: q.dy !== 0 };
      break;
    }
  }
  return out;
}
