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
