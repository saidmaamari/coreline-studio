// Small pop-up list under a button.
import { h } from './dom';
import { icon, type IconName } from './icons';

export interface MenuItem { label: string; hint?: string; icon?: IconName; on?: boolean; run: () => void }
export function menu(anchor: HTMLElement, items: MenuItem[]): void {
  document.querySelector('.menu')?.remove();
  const close = () => { el.remove(); document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', key, true); };
  const el = h('div', { class: 'menu', role: 'menu' }, ...items.map((m) =>
    h('button', { class: `menu-item ${m.on ? 'on' : ''}`, role: 'menuitem', onclick: () => { close(); m.run(); } }, m.icon ? icon(m.icon, 18) : h('span', { class: 'menu-tick' }, m.on ? '✓' : ''), h('span', null, h('b', null, m.label), m.hint ? h('small', null, m.hint) : null))));
  const out = (e: Event) => { if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) close(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); anchor.focus(); }
    const b = [...el.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); b[(i - 1 + b.length) % b.length].focus(); }
  };
  document.body.append(el);
  const r = anchor.getBoundingClientRect(), t = el.getBoundingClientRect();
  el.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left))}px`;
  el.style.top = `${r.bottom + 6 + t.height > innerHeight ? Math.max(8, r.top - t.height - 6) : r.bottom + 6}px`;
  document.addEventListener('pointerdown', out, true);
  document.addEventListener('keydown', key, true);
  (el.querySelector('button.on') as HTMLElement ?? el.querySelector('button'))?.focus({ preventScroll: true });
}
