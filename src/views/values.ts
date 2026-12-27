// Writes the data of each interval beside the holes, in 3D and on sections.
import { columnColours, SPACE, type ValuePart } from '../core/values';
import { state, type FieldInfo } from '../state';
import { h } from '../ui/dom';
import { cssVar } from '../ui/theme';

/** Text with its left end at x and its middle at y, `w` wide. The lowest rank is written first. */
export interface ValueSpot { x: number; y: number; w: number; parts: ValuePart[]; rank: number; alpha?: number; sel?: boolean }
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

const COLOURS = 8;
/** The CSS colour of each column written along the holes (see --v0 and on in styles.css). */
export function valueColours(fields: FieldInfo[]): string[] { return columnColours(state.fields().map((f) => f.ref), fields.map((f) => f.ref), COLOURS).map((i) => `--v${i}`); }

/** Each column in its own colour; depths are plain, or stand out on a selected hole. */
export function writeValues(ctx: CanvasRenderingContext2D, spots: ValueSpot[], fields: FieldInfo[]) {
  ctx.save();
  ctx.font = VALUE_FONT; ctx.textBaseline = 'middle'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.strokeStyle = cssVar('--bg-3d');
  const plain = cssVar('--c-text'), sel = cssVar('--c-hl'), colours = valueColours(fields).map((c) => cssVar(c));
  for (const s of spots) {
    ctx.globalAlpha = s.alpha ?? 1;
    let x = s.x;
    const at = s.parts.map((q) => { const was = x; x += textWidth(ctx, q.text + SPACE); return was; });
    s.parts.forEach((q, i) => ctx.strokeText(q.text, at[i], s.y));
    s.parts.forEach((q, i) => { ctx.fillStyle = q.col < 0 ? (s.sel ? sel : plain) : colours[q.col]; ctx.fillText(q.text, at[i], s.y); });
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
  const colours = valueColours(f), key = JSON.stringify([f.map((q) => q.label), colours, waiting > 0]);
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.replaceChildren(...f.map((q, i) => h('b', { style: `color: var(${colours[i]})` }, q.label)), h('span', null, waiting ? 'Zoom in to see every value' : 'along the holes'));
}
