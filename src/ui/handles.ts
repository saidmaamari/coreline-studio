// Corners of an outline that can be dragged on the map while a tool is open. The tool says what they are; the map draws them.
import type { Pt } from '../core/mine';

export interface Handles {
  /** What they belong to: a new id draws them anew. */
  id: string;
  outline: Pt[];
  /** Where a ramp starts, when there is one. */
  start: Pt | null;
  /** `done` is false while the pointer is still down. */
  change(outline: Pt[], start: Pt | null, done: boolean): void;
}
export const handles = {
  now: null as Handles | null,
  /** Set by the map. */
  draw: () => {},
  set(h: Handles | null) { if (!h && !this.now) return; this.now = h; this.draw(); },
};
