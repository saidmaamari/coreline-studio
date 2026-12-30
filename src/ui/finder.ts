// One search box for every tool, hole and layer. Opened with Ctrl or Cmd and K.
import { find } from '../core/find';
import { h, refocusing } from './dom';
import { icon, type IconName } from './icons';

export interface Entry {
  name: string;
  /** Written after the name: where it is, or what it belongs to. */
  where?: string;
  /** Other words people may type for it. */
  also?: string;
  icon: IconName;
  run: () => void;
  /** The reason when it cannot be used now. */
  off?: () => string | null;
}
export interface Kind { label: string; list: () => Entry[]; /** Shown before anything is typed. */ first?: boolean }

const MOST = 7;

export function openFinder(kinds: Kind[]) {
  if (document.querySelector('.modal-wrap')) return;
  document.querySelectorAll('.menu').forEach((m) => m.remove());
  const before = document.activeElement as HTMLElement | null;
  const all = kinds.map((k) => ({ ...k, entries: k.list() }));
  const input = h('input', { type: 'text', class: 'finder-input', placeholder: 'Search tools, holes and layers', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'finder-list', 'aria-label': 'Search tools, holes and layers', autocomplete: 'off', spellcheck: 'false' });
  const list = h('div', { class: 'finder-list', id: 'finder-list', role: 'listbox' });
  const box = h('div', { class: 'finder', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Search' }, h('div', { class: 'finder-top' }, icon('search', 18), input), list);
  const wrap = h('div', { class: 'modal-wrap finder-wrap', onmousedown: (e: Event) => { if (e.target === wrap) close(true); } }, box);
  let rows: { el: HTMLElement; e: Entry }[] = [], at = 0;

  const close = (back: boolean) => { wrap.remove(); document.removeEventListener('keydown', key, true); if (back && before?.isConnected) { refocusing.on = true; before.focus({ preventScroll: true }); refocusing.on = false; } };
  const mark = (i: number, scroll = true) => {
    rows[at]?.el.setAttribute('aria-selected', 'false');
    at = rows.length ? (i + rows.length) % rows.length : 0;
    const el = rows[at]?.el;
    el?.setAttribute('aria-selected', 'true');
    if (el) input.setAttribute('aria-activedescendant', el.id); else input.removeAttribute('aria-activedescendant');
    if (scroll) el?.scrollIntoView({ block: 'nearest' });
  };
  const go = (e: Entry) => { if (e.off?.()) return; close(false); e.run(); };
  const draw = () => {
    const typed = input.value.trim();
    rows = [];
    // The kind with the best match comes first.
    const found = all.filter((k) => typed || k.first).map((k) => ({ label: k.label, ...(typed ? find(typed, k.entries, MOST) : { best: k.entries, more: 0, score: 0 }) })).filter((k) => k.best.length).sort((a, b) => a.score - b.score);
    list.replaceChildren(...found.flatMap((k): HTMLElement[] => [h('div', { class: 'finder-kind' }, k.label), ...k.best.map((e) => {
      const why = e.off?.() ?? null, i = rows.length;
      const el = h('div', { class: `finder-row ${why ? 'off' : ''}`, role: 'option', id: `finder-${i}`, 'aria-selected': 'false', 'aria-disabled': why ? 'true' : null, onclick: () => go(e), onpointermove: () => { if (at !== i) mark(i, false); } },
        icon(e.icon, 22), h('b', null, e.name), h('span', null, why ?? e.where ?? ''));
      rows.push({ el, e });
      return el;
    }), ...(k.more ? [h('div', { class: 'finder-more' }, `${k.more.toLocaleString('en-US')} more. Type more letters.`)] : [])]));
    if (!rows.length) list.append(h('div', { class: 'finder-more' }, `Nothing is called “${typed}”.`));
    list.scrollTop = 0;
    mark(0);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k')) { e.preventDefault(); e.stopPropagation(); close(true); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); mark(at + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); }
    else if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); e.stopPropagation(); if (rows[at]) go(rows[at].e); }
    else if (e.key === 'Tab') { e.preventDefault(); input.focus(); }
  };
  input.addEventListener('input', draw);
  document.addEventListener('keydown', key, true);
  document.body.append(wrap);
  draw();
  input.focus();
}
