// One set of mouse rules for every view:
//   left   = select: click an item, or drag a box around several (Shift adds to the selection)
//   right  = slide the view; a click without moving opens a short menu
//   wheel  = held down, moves the view (turns it in 3D); scrolled, zooms
//   Cmd (Ctrl on Windows) + left = same as the wheel, for a trackpad
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOVE_KEY = mac ? 'Cmd' : 'Ctrl';
export const moveKey = (e: { metaKey: boolean; ctrlKey: boolean }) => (mac ? e.metaKey : e.ctrlKey);

export interface Box { x0: number; y0: number; x1: number; y1: number; /** Drawn right to left: takes everything it touches, not only what is fully inside. */ touch: boolean; add: boolean }
export interface PointerRules {
  move(dx: number, dy: number, kind: 'slide' | 'turn', e: PointerEvent): void;
  /** Box in pixels from the top left of the view. */
  box?(b: Box): void;
  /** The left button means something else now (drawing, placing). */
  busy?(): boolean;
  end?(): void;
  /** A right-click that did not move. */
  menu?(e: PointerEvent): void;
}

const RIGHT = 2, WHEEL = 4;
/** On a Mac, Ctrl and a click is a right-click. */
const ctrlClick = (e: { ctrlKey: boolean; buttons: number }) => mac && e.ctrlKey && !!(e.buttons & 1);

export function bindPointer(el: HTMLElement, r: PointerRules) {
  el.classList.add('pick-area');
  let mode: 'slide' | 'turn' | null = null, last = { x: 0, y: 0 }, moved = false, id = -1, right = false;
  let from: { x: number; y: number } | null = null, rect: HTMLElement | null = null;

  const kindOf = (e: PointerEvent): 'slide' | 'turn' | null => {
    if (e.pointerType === 'touch') return null; // fingers keep each view's own gestures
    if (e.buttons & RIGHT || ctrlClick(e)) return 'slide';
    if (e.buttons & WHEEL || e.buttons > 4 || (e.buttons & 1 && moveKey(e))) return e.shiftKey ? 'slide' : 'turn';
    return null;
  };
  const start = (e: PointerEvent, k: 'slide' | 'turn') => {
    mode = k; last = { x: e.clientX, y: e.clientY }; moved = false; id = e.pointerId; right = !!(e.buttons & RIGHT) && !(e.buttons & 5) || ctrlClick(e);
    from = null; rect?.remove(); rect = null;
    try { el.setPointerCapture(id); } catch { /* the pointer may already be gone */ }
    el.classList.add('moving');
  };
  /** The click that follows a drag must not select or clear anything. */
  const swallowClick = () => {
    const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
    window.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', stop, true), 60);
  };

  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('auxclick', (e) => e.preventDefault());
  // Stop the browser's own wheel-press scrolling, and keep map libraries from starting their own drag.
  el.addEventListener('mousedown', (e) => { if (e.button !== 0 || moveKey(e) || ctrlClick({ ctrlKey: e.ctrlKey, buttons: 1 })) { e.preventDefault(); e.stopPropagation(); } }, true);
  el.addEventListener('pointerdown', (e) => {
    const k = kindOf(e);
    if (k) { e.stopPropagation(); start(e, k); return; }
    if (e.button === 0 && e.pointerType !== 'touch' && r.box && !r.busy?.() && !(e.target as HTMLElement).closest('.leaflet-marker-draggable, button')) from = { x: e.clientX, y: e.clientY };
  }, true);
  window.addEventListener('pointermove', (e) => {
    if (mode) {
      if (e.pointerId !== id) return;
      if (!(e.buttons & 7) && e.buttons < 8) { finish(); return; }
      const dx = e.clientX - last.x, dy = e.clientY - last.y;
      if (!dx && !dy) return;
      if (!moved && Math.hypot(dx, dy) < (right ? 5 : 2)) return; // a hand is never quite still
      moved = true; last = { x: e.clientX, y: e.clientY };
      e.stopPropagation();
      r.move(dx, dy, mode, e);
      return;
    }
    // Some mice report the wheel or right button only while moving, or pressed together with another button.
    if (e.buttons & (RIGHT | WHEEL) && el.contains(e.target as Node)) { const k = kindOf(e); if (k) { start(e, k); return; } }
    if (!from) return;
    if (!(e.buttons & 1) || r.busy?.()) { from = null; rect?.remove(); rect = null; return; }
    if (!rect && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 5) return;
    if (!rect) { rect = document.createElement('div'); document.body.append(rect); }
    const a = el.getBoundingClientRect(), cx = Math.max(a.left, Math.min(a.right, e.clientX)), cy = Math.max(a.top, Math.min(a.bottom, e.clientY));
    rect.className = `pick-box ${cx < from.x ? 'touch' : ''}`;
    rect.style.cssText = `left:${Math.min(cx, from.x)}px;top:${Math.min(cy, from.y)}px;width:${Math.abs(cx - from.x)}px;height:${Math.abs(cy - from.y)}px`;
  }, true);
  const finish = () => { if (mode && moved) swallowClick(); if (mode) r.end?.(); mode = null; el.classList.remove('moving'); };
  const up = (e: PointerEvent) => {
    if (mode) { const still = right && !moved && e.pointerId === id; if (still) swallowClick(); finish(); if (still && !r.busy?.()) r.menu?.(e); return; }
    if (rect && from) {
      const a = el.getBoundingClientRect(), cx = Math.max(a.left, Math.min(a.right, e.clientX)), cy = Math.max(a.top, Math.min(a.bottom, e.clientY));
      swallowClick();
      r.box!({ x0: Math.min(cx, from.x) - a.left, y0: Math.min(cy, from.y) - a.top, x1: Math.max(cx, from.x) - a.left, y1: Math.max(cy, from.y) - a.top, touch: cx < from.x, add: e.shiftKey });
    }
    from = null; rect?.remove(); rect = null;
  };
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', () => { from = null; rect?.remove(); rect = null; finish(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && rect) { from = null; rect.remove(); rect = null; } });
}

/** Is a line (or a single point) picked by the box? Points are in the box's own pixels. */
export function boxTakes(b: Box, pts: [number, number][]): boolean {
  const inside = ([x, y]: [number, number]) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1;
  if (!pts.length) return false;
  if (!b.touch) return pts.every(inside);
  if (pts.some(inside)) return true;
  // Clip each piece of the line to the box (Liang-Barsky).
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i - 1], dx = pts[i][0] - x, dy = pts[i][1] - y;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, x - b.x0], [dx, b.x1 - x], [-dy, y - b.y0], [dy, b.y1 - y]]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      if (t0 > t1) { ok = false; break; }
    }
    if (ok) return true;
  }
  return false;
}

const sync = (e: KeyboardEvent) => document.body.classList.toggle('move-key', moveKey(e));
if (typeof document !== 'undefined') {
  document.addEventListener('keydown', sync);
  document.addEventListener('keyup', sync);
  window.addEventListener('blur', () => document.body.classList.remove('move-key'));
}
