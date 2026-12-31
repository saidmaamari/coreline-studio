// Small pop-up list under a button.
import { h } from './dom';
import { icon, type IconName } from './icons';

export interface MenuItem { label: string; hint?: string; icon?: IconName; on?: boolean; /** Starts a new group: a line is drawn above it. */ line?: boolean; run: () => void }
let shut: (() => void) | null = null;
/** Close the open list, with its listeners. */
export function closeMenu() { shut?.(); }

/** The same list at a place in the window, for a right-click. */
export function menuAt(x: number, y: number, title: string | null, items: MenuItem[]) { menu({ x, y }, items, title); }

export function menu(where: HTMLElement | { x: number; y: number }, items: MenuItem[], title: string | null = null): void {
  closeMenu();
  const anchor = where instanceof HTMLElement ? where : null, before = anchor ?? (document.activeElement as HTMLElement | null);
  const close = () => { shut = null; anchor?.setAttribute('aria-expanded', 'false'); el.remove(); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); };
  const el = h('div', { class: `menu ${anchor ? '' : 'at-point'}`, role: 'menu', ...(title ? { 'aria-label': title } : {}) }, title ? h('div', { class: 'menu-title' }, title) : null, ...items.flatMap((m, i) => [m.line && i ? h('div', { class: 'menu-line', role: 'separator' }) : null,
    h('button', { class: `menu-item ${m.on ? 'on' : ''}`, role: 'menuitem', onclick: () => { close(); m.run(); } }, m.icon ? icon(m.icon, anchor ? 26 : 20) : h('span', { class: 'menu-tick' }, m.on ? '✓' : ''), h('span', null, h('b', null, m.label), m.hint ? h('small', null, m.hint) : null))]));
  const out = (e: Event) => { if (!el.contains(e.target as Node) && !anchor?.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); before?.focus({ preventScroll: true }); }
    if (e.key === 'Tab') { close(); before?.focus({ preventScroll: true }); return; }
    const b = [...el.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); b[(i - 1 + b.length) % b.length].focus(); }
  };
  document.body.append(el);
  shut = close;
  anchor?.setAttribute('aria-haspopup', 'menu'); anchor?.setAttribute('aria-expanded', 'true');
  const r = anchor?.getBoundingClientRect() ?? { left: (where as { x: number }).x + 2, top: (where as { y: number }).y, bottom: (where as { y: number }).y }, t = el.getBoundingClientRect(), gap = anchor ? 6 : 2;
  el.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left))}px`;
  el.style.top = `${r.bottom + gap + t.height > innerHeight ? Math.max(8, r.top - t.height - gap) : r.bottom + gap}px`;
  document.addEventListener('pointerdown', out, true);
  document.addEventListener('keydown', key, true);
  (el.querySelector('button.on') as HTMLElement ?? el.querySelector('button'))?.focus({ preventScroll: true });
}

export interface Tick { value: string; label: string; hint?: string; disabled?: boolean }
/** A drop-down where several things can be ticked. It stays open until you click elsewhere or press Esc. */
export function tickList(groups: { label: string; items: Tick[] }[], on: Set<string>, words: () => string, change: () => void): HTMLElement {
  const btn = h('button', { type: 'button', class: 'drop', 'aria-haspopup': 'true', 'aria-expanded': 'false' });
  const say = () => btn.replaceChildren(h('span', null, words()), icon('down', 14));
  say();
  btn.addEventListener('click', () => {
    if (document.querySelector('.menu.ticks')) return;
    closeMenu();
    const el = h('div', { class: 'menu ticks' }, ...groups.filter((g) => g.items.length).flatMap((g) => [h('div', { class: 'menu-label' }, g.label), ...g.items.map((t) => {
      const c = h('input', { type: 'checkbox', checked: on.has(t.value), disabled: !!t.disabled });
      c.addEventListener('change', () => { if (c.checked) on.add(t.value); else on.delete(t.value); say(); });
      return h('label', { class: `menu-item ${t.disabled ? 'off' : ''}` }, c, h('span', null, h('b', null, t.label)), t.hint ? h('small', null, t.hint) : null);
    })]));
    const before = [...on].join('|');
    const close = () => { shut = null; el.remove(); btn.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); if ([...on].join('|') !== before) change(); };
    const out = (e: Event) => { if (!el.contains(e.target as Node)) { if (btn.contains(e.target as Node)) btn.addEventListener('click', (q) => q.stopImmediatePropagation(), { once: true, capture: true }); close(); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Tab') { close(); btn.focus(); return; } if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); close(); btn.focus(); } };
    document.body.append(el);
    shut = close;
    btn.setAttribute('aria-expanded', 'true');
    const r = btn.getBoundingClientRect(), t = el.getBoundingClientRect();
    el.style.width = `${Math.max(210, r.width)}px`;
    el.style.left = `${Math.max(8, Math.min(innerWidth - Math.max(210, r.width) - 8, r.left))}px`;
    el.style.top = `${r.bottom + 4 + t.height > innerHeight ? Math.max(8, r.top - t.height - 4) : r.bottom + 4}px`;
    document.addEventListener('pointerdown', out, true);
    document.addEventListener('keydown', key, true);
    el.querySelector<HTMLInputElement>('input:not(:disabled)')?.focus({ preventScroll: true });
  });
  return btn;
}
