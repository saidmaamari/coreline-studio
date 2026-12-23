// Orientation cube: turns with the 3D camera; click a face to look from that side.
import { h } from './dom';
import { tip } from './tip';

export type CubeView = 'top' | 'bottom' | 'north' | 'south' | 'east' | 'west' | 'iso';
const FACES: { v: CubeView; t: string; css: string; name: string }[] = [
  { v: 'top', t: 'TOP', css: '', name: 'Look down from the top' },
  { v: 'bottom', t: 'BASE', css: 'rotateX(180deg)', name: 'Look up from below' },
  { v: 'south', t: 'S', css: 'rotateX(-90deg)', name: 'Look north, from the south side' },
  { v: 'north', t: 'N', css: 'rotateZ(180deg) rotateX(-90deg)', name: 'Look south, from the north side' },
  { v: 'east', t: 'E', css: 'rotateZ(-90deg) rotateX(-90deg)', name: 'Look west, from the east side' },
  { v: 'west', t: 'W', css: 'rotateZ(90deg) rotateX(-90deg)', name: 'Look east, from the west side' },
];

export function viewCube(go: (v: CubeView) => void, spin: (dx: number, dy: number) => void): { el: HTMLElement; turn: (e: ArrayLike<number>) => void } {
  const R = 27;
  const body = h('div', { class: 'cube-body' },
    h('div', { class: 'cube-ring', style: `transform: translateZ(${-R}px)`, 'aria-hidden': 'true' }, ...(['N', 'E', 'S', 'W'] as const).map((d, i) => h('span', { class: `d${i}` }, d))),
    ...FACES.map((f) => tip(h('button', { class: `cube-face ${f.v}`, style: `transform: ${f.css} translateZ(${R}px)`, onclick: () => go(f.v) }, f.t), f.name, 'Hold and drag the cube to turn the model.', 'left')));
  const el = h('div', { class: 'view-cube' }, body);
  // Hold and drag turns the model; a plain click still goes to that side.
  let last: { x: number; y: number } | null = null, moved = false;
  el.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; last = { x: e.clientX, y: e.clientY }; moved = false; });
  el.addEventListener('pointermove', (e) => {
    if (!last) return;
    if (!(e.buttons & 1)) { last = null; el.classList.remove('turning'); return; }
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    if (!moved) { if (Math.hypot(dx, dy) < 4) return; moved = true; el.setPointerCapture(e.pointerId); el.classList.add('turning'); }
    last = { x: e.clientX, y: e.clientY };
    spin(dx, dy);
  });
  const end = () => { last = null; el.classList.remove('turning'); };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('click', (e) => { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }, true);
  return {
    el,
    /** e: elements of the camera's world-to-view matrix (column-major). CSS has y pointing down, so rows and columns of y flip sign. */
    turn: (e) => { body.style.transform = `matrix3d(${e[0]},${-e[1]},${e[2]},0,${-e[4]},${e[5]},${-e[6]},0,${e[8]},${-e[9]},${e[10]},0,0,0,0,1)`; },
  };
}
