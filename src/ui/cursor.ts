// Where the pointer is, in project coordinates. Views write it, the bottom bar shows it, and views side by side mark it for each other.
import { h } from './dom';
type P = { x: number; y: number; z: number | null; /** Elevation the blocks are read at, where that is not z itself. */ at?: number } | null;
export type ViewKey = 'map' | '3d' | 'section';
let fn: (p: P) => void = () => {};
const twins: { of: ViewKey; mark: HTMLElement; place: (p: NonNullable<P>) => [number, number] | null }[] = [];
export const cursor = {
  /** Views are side by side, so each marks the place under the pointer of another. */
  linked: false,
  set(p: P, from?: ViewKey) {
    fn(p);
    for (const t of twins) {
      const at = this.linked && p && from && from !== t.of ? t.place(p) : null, box = t.mark.parentElement;
      t.mark.classList.toggle('hidden', !at || at[0] < 0 || at[1] < 0 || at[0] > (box?.clientWidth ?? 0) || at[1] > (box?.clientHeight ?? 0));
      if (at) t.mark.style.transform = `translate(${at[0]}px, ${at[1]}px)`;
    }
  },
  listen: (f: (p: P) => void) => { fn = f; },
  /** A mark for this view; `place` gives the pixels of a point in it, or null. */
  twin(of: ViewKey, place: (p: NonNullable<P>) => [number, number] | null): HTMLElement { const mark = h('div', { class: 'twin hidden', 'aria-hidden': 'true' }); twins.push({ of, mark, place }); return mark; },
};
