// The pointer selects. Holding the mouse wheel, or Command (Ctrl on Windows), turns it into the move tool.
import { toast } from './dom';

const mac = /Mac|iPhone|iPad/.test(navigator.platform);
export const MOVE_KEY = mac ? 'Cmd' : 'Ctrl';
export const moveKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (mac ? e.metaKey : e.ctrlKey);
/** True when this press should move the view. Fingers always move it. */
export const isMove = (e: MouseEvent & { pointerType?: string }) => e.pointerType === 'touch' || e.button === 1 || (e.button === 0 && moveKey(e));

let told = false;
/** Shown once, to someone who drags with the plain pointer and expects the view to move. */
function explain() {
  if (told) return;
  told = true;
  toast(`To move the view, hold the mouse wheel or ${MOVE_KEY} and drag`, 'info', 6000);
}

/** Cursor and hint for one view. `free` says a plain drag has no other meaning there now. */
export function selectCursor(el: HTMLElement, free: () => boolean = () => true) {
  el.classList.add('pick-area');
  let from: { x: number; y: number } | null = null;
  const up = () => { from = null; el.classList.remove('moving'); };
  el.addEventListener('mousedown', (e) => { if (e.button === 1) e.preventDefault(); }, true); // no browser auto-scroll
  el.addEventListener('pointerdown', (e) => {
    if (isMove(e)) el.classList.add('moving');
    else if (e.button === 0 && free() && !(e.target as HTMLElement).closest('.leaflet-marker-draggable, button')) from = { x: e.clientX, y: e.clientY };
  }, true);
  el.addEventListener('pointermove', (e) => { if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 25) { from = null; explain(); } }, true);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

const sync = (e: KeyboardEvent) => document.body.classList.toggle('move-key', moveKey(e));
document.addEventListener('keydown', sync);
document.addEventListener('keyup', sync);
window.addEventListener('blur', () => document.body.classList.remove('move-key'));
