// Rich tooltips: name, what it does, optional shortcut. Also shown on keyboard focus.
import { h, refocusing } from './dom';

let el: HTMLElement | null = null, timer = 0, warm = 0;
function hide() { clearTimeout(timer); if (el) { el.remove(); el = null; warm = Date.now(); } }

export function tip<T extends HTMLElement>(target: T, name: string, what: string, side: 'below' | 'left' | 'above' = 'below'): T {
  target.setAttribute('aria-label', name);
  const show = () => {
    hide();
    if (!target.isConnected) return;
    const why = (target as HTMLElement & { why?: string }).why;
    el = h('div', { class: 'tip', role: 'tooltip' }, h('b', null, name), h('span', null, what), target.getAttribute('aria-disabled') === 'true' && why ? h('em', null, why) : null);
    document.body.append(el);
    const r = target.getBoundingClientRect(), t = el.getBoundingClientRect(), g = 8;
    const x = side === 'left' ? r.left - t.width - g : r.left + r.width / 2 - t.width / 2;
    const y = side === 'left' ? r.top + r.height / 2 - t.height / 2 : side === 'above' ? r.top - t.height - g : r.bottom + g;
    el.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, x))}px`;
    el.style.top = `${Math.max(8, Math.min(innerHeight - t.height - 8, y))}px`;
  };
  target.addEventListener('pointerenter', (e) => { if (e.pointerType === 'touch') return; clearTimeout(timer); timer = window.setTimeout(show, Date.now() - warm < 400 ? 60 : 350); });
  target.addEventListener('pointerleave', hide);
  target.addEventListener('pointerdown', hide);
  target.addEventListener('focus', () => { if (!refocusing.on && target.matches(':focus-visible')) show(); });
  target.addEventListener('blur', hide);
  return target;
}
