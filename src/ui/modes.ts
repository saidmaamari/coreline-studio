// What is switched on right now, each with its own way out. Sits beside the view tabs.
import { h } from './dom';
import { icon } from './icons';

export interface Mode { label: string; /** What leaving it does, for the tooltip. */ out: string; /** Shown instead of the cross, for things that are hidden. */ action?: string; leave: () => void }

export function showModes(host: HTMLElement, list: Mode[], reset: () => void) {
  host.classList.toggle('hidden', !list.length);
  host.replaceChildren(...list.map((m) => h('button', { class: 'mode-chip', title: m.out, 'aria-label': m.out, onclick: m.leave }, h('span', null, m.label), m.action ? h('b', null, m.action) : icon('close', 12))),
    h('button', { class: 'mode-reset', title: 'Leave every mode: all levels, no cut, block models off, holes and layers shown', onclick: reset }, 'Reset view'));
}
