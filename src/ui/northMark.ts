// North symbol at the top left of the 3D view. The arrow always points to grid north on the screen.
import { h } from './dom';

/**
 * Degrees to turn the arrow clockwise from straight up. e: elements of the camera's world-to-view matrix (column-major).
 * It follows the camera's sideways axis, so it stays readable when looking along the ground; seen from below, north and south change ends.
 */
export function northAngle(e: ArrayLike<number>): number {
  return (Math.atan2(e[4], e[10] < 0 ? -e[0] : e[0]) * 180) / Math.PI;
}

export function northMark(): { el: HTMLElement; turn: (e: ArrayLike<number>) => void } {
  const dial = h('div', { class: 'north-dial' });
  dial.innerHTML = '<svg viewBox="0 0 56 56" width="56" height="56" aria-hidden="true"><path class="nm-a" d="M28 17v25l-8 5z"/><path class="nm-b" d="M28 17v25l8 5z"/></svg>';
  const letter = h('b', null, 'N');
  dial.append(letter);
  const el = h('div', { class: 'north-mark', role: 'img', 'aria-label': 'North arrow' }, dial);
  return {
    el,
    turn: (e) => {
      const a = northAngle(e);
      dial.style.transform = `rotate(${a}deg)`;
      letter.style.transform = `rotate(${-a}deg)`; // the letter stays upright
    },
  };
}
