// Writes the data of each interval beside the holes, in 3D and on sections.
import { state } from '../state';
import { cssVar } from '../ui/theme';

/** Text with its left end at x and its middle at y, `w` wide. The lowest rank is written first. */
export interface ValueSpot { x: number; y: number; w: number; text: string; rank: number; alpha?: number; sel?: boolean }
export interface Taken { x: number; y: number; w: number }

export const VALUE_FONT = '600 11px system-ui';
const LINE = 13, GAP = 5;
/** An interval shorter than this on screen has no room for its text. */
export const MIN_LENGTH = 7;

/** Which texts can be written without covering each other or what is there already. */
export function placeValues<T extends ValueSpot>(spots: T[], taken: Taken[]): { shown: T[]; waiting: number } {
  const lines = new Map<number, Taken[]>(), put = (q: Taken) => { const k = Math.floor(q.y / LINE), l = lines.get(k); if (l) l.push(q); else lines.set(k, [q]); };
  taken.forEach(put);
  const shown = [...spots].sort((a, b) => a.rank - b.rank).filter((s) => {
    const k = Math.floor(s.y / LINE);
    for (let i = k - 1; i <= k + 1; i++) if (lines.get(i)?.some((q) => Math.abs(q.y - s.y) < LINE && s.x < q.x + q.w + GAP && q.x < s.x + s.w + GAP)) return false;
    put(s);
    return true;
  });
  return { shown, waiting: spots.length - shown.length };
}

/** Room taken by legends, buttons and other boxes that lie over the view. */
export function covered(view: HTMLElement, boxes: string): Taken[] {
  const o = view.getBoundingClientRect();
  return [...view.querySelectorAll<HTMLElement>(boxes)].flatMap((el) => {
    const r = el.getBoundingClientRect();
    return Array.from({ length: Math.ceil(r.height / LINE) }, (_, i) => ({ x: r.left - o.left, y: r.top - o.top + (i + 0.5) * LINE, w: r.width }));
  });
}

export function writeValues(ctx: CanvasRenderingContext2D, spots: ValueSpot[]) {
  ctx.save();
  ctx.font = VALUE_FONT; ctx.textBaseline = 'middle'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.strokeStyle = cssVar('--bg-3d');
  const text = cssVar('--c-text'), sel = cssVar('--c-hl');
  for (const s of spots) {
    ctx.globalAlpha = s.alpha ?? 1;
    ctx.strokeText(s.text, s.x, s.y);
    ctx.fillStyle = s.sel ? sel : text;
    ctx.fillText(s.text, s.x, s.y);
  }
  ctx.restore();
}

const widths = new Map<string, number>();
export function textWidth(ctx: CanvasRenderingContext2D, text: string): number {
  let w = widths.get(text);
  if (w === undefined) { if (widths.size > 50000) widths.clear(); ctx.font = VALUE_FONT; widths.set(text, (w = ctx.measureText(text).width)); }
  return w;
}

/** The line that says which columns are written, and that there are more to see. */
export function valuesNote(el: HTMLElement, waiting: number) {
  const f = state.showValues && state.holesVisible() ? state.valueFields() : [];
  el.classList.toggle('hidden', !f.length);
  const text = `${f.slice(0, 4).map((q) => q.label).join(', ')}${f.length > 4 ? ` and ${f.length - 4} more` : ''} along the holes${waiting ? '. Zoom in to see every value.' : ''}`;
  if (el.textContent !== text) el.textContent = text;
}
