// What is switched on right now, each with its own way out. Sits beside the view tabs.
import { h } from './dom';
import { icon } from './icons';
import { menu } from './menu';

export interface Mode { label: string; /** What leaving it does, for the tooltip. */ out: string; /** Shown instead of the cross, for things that are hidden. */ action?: string; leave: () => void }

const now = new WeakMap<HTMLElement, () => void>();
/** `host` sits in the row of tabs. Chips that do not fit there go in a list behind one button, so each keeps its way out. */
export function showModes(host: HTMLElement, list: Mode[], reset: () => void) {
  const draw = () => {
    host.classList.toggle('hidden', !list.length);
    const row = host.parentElement;
    for (let cut = 0; cut <= list.length; cut++) {
      const rest = list.slice(0, cut);
      const more = h('button', { class: 'mode-chip', title: 'What is switched on or hidden', onclick: () => menu(more, rest.map((m) => ({ label: m.label, hint: m.out, run: m.leave }))) }, h('span', null, cut === list.length ? `${cut} on` : `${cut} more`), icon('down', 12));
      host.replaceChildren(cut ? more : '', ...list.slice(cut).map((m) => h('button', { class: 'mode-chip', title: m.out, 'aria-label': `${m.label}. ${m.out}`, onclick: m.leave }, h('span', null, m.label), m.action ? h('b', null, m.action) : icon('close', 12))),
        h('button', { class: 'mode-reset', title: 'Leave every mode: all levels, no cut, block models off, holes and layers shown', onclick: reset }, 'Reset view'));
      if (!row || !row.clientWidth || row.scrollWidth <= row.clientWidth) break;
    }
  };
  if (!now.has(host) && host.parentElement) { let w = 0; new ResizeObserver(([e]) => { if (Math.abs(e.contentRect.width - w) > 1) { w = e.contentRect.width; now.get(host)?.(); } }).observe(host.parentElement); }
  now.set(host, draw);
  draw();
}
