// The ribbon: general headings on top, each opening a strip of grouped tools drawn as icons.
import { h } from './dom';
import { icon, type IconName } from './icons';
import { tip } from './tip';

export interface Tool {
  id: string; label: string; what: string; icon: IconName;
  run: (btn: HTMLElement) => void;
  /** Lit up while its panel, view or switch is on. */
  on?: () => boolean;
  /** Returns the reason when the tool cannot be used now. */
  off?: () => string | null;
  /** Opens a list. */
  more?: boolean;
  /** Drawn as one line with its name beside it; up to three of these share a column. */
  small?: boolean;
  /** Other words people may type to find it. */
  also?: string;
}
export interface Tab { id: string; label: string; groups: { label: string; tools: Tool[] }[] }

export class Ribbon {
  readonly tabs = h('nav', { class: 'ribbon-tabs', role: 'tablist', 'aria-label': 'Tool headings' });
  readonly strip = h('div', { class: 'ribbon', role: 'toolbar', 'aria-label': 'Tools' });
  private cur: string;
  private live: { t: Tool; b: HTMLButtonElement & { why?: string } }[] = [];

  constructor(private list: Tab[]) {
    this.cur = list[0].id; // opening files is the first thing a new user needs
    try { const v = localStorage.getItem('cs.ribbon'); if (list.some((t) => t.id === v)) this.cur = v!; } catch { /* storage may be blocked */ }
    this.open(this.cur, false); // what the tools ask about is not there yet; the shell syncs when a project opens
  }

  get current(): string { return this.cur; }

  /** Every tool once, with the tab it is in. */
  get all(): { tab: Tab; tool: Tool }[] { return this.list.flatMap((tab) => tab.groups.flatMap((g) => g.tools.map((tool) => ({ tab, tool })))); }
  /** Open the tab a tool is in and press its button, so the user also sees where it lives. */
  use(tab: Tab, tool: Tool) {
    this.open(tab.id);
    const b = this.live.find((q) => q.t.id === tool.id)?.b;
    if (b) { b.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }); tool.run(b); }
  }

  open(id: string, sync = true) {
    this.cur = id;
    try { localStorage.setItem('cs.ribbon', id); } catch { /* storage may be blocked */ }
    this.tabs.replaceChildren(...this.list.map((t) => h('button', { class: `ribbon-tab ${t.id === id ? 'active' : ''}`, role: 'tab', 'aria-selected': String(t.id === id), 'data-key': t.id, onclick: () => { this.open(t.id); (this.tabs.querySelector('.active') as HTMLElement)?.focus({ preventScroll: true }); } }, t.label)));
    this.live = [];
    this.strip.replaceChildren(...this.list.find((t) => t.id === id)!.groups.map((g) => h('div', { class: 'rib-group', role: 'group', 'aria-label': g.label },
      h('div', { class: 'rib-tools' }, ...columns(g.tools.map((t) => {
        const b = tip(h('button', { class: `rib-btn ${t.small ? 'small' : ''}`, 'data-tool': t.id, onclick: () => { if (b.getAttribute('aria-disabled') !== 'true') t.run(b); } }, icon(t.icon, t.small ? 18 : 32), h('span', { class: 'rib-label' }, t.label, t.more ? ' ▾' : '')), t.label, t.what) as HTMLButtonElement & { why?: string };
        this.live.push({ t, b });
        return b;
      }))),
      h('div', { class: 'rib-name' }, g.label))));
    if (sync) this.sync();
  }

  /** Refresh which tools are lit or unavailable. */
  sync() {
    for (const { t, b } of this.live) {
      const why = t.off?.() ?? null, on = !!t.on?.();
      b.classList.toggle('on', on);
      if (t.on) b.setAttribute('aria-pressed', String(on));
      b.setAttribute('aria-disabled', String(!!why));
      b.why = why ?? undefined;
    }
  }
}

/** Small buttons next to each other are stacked in columns of three. */
function columns(list: HTMLElement[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  let stack: HTMLElement | null = null;
  for (const b of list) {
    if (!b.classList.contains('small')) { stack = null; out.push(b); continue; }
    if (!stack || stack.childElementCount === 3) out.push((stack = h('div', { class: 'rib-stack' })));
    stack.append(b);
  }
  return out;
}
