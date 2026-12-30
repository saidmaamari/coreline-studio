import { icon } from './icons';

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | null | undefined | EventListener>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs | null = null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'class') el.className = String(v);
      else if (k === 'style') el.setAttribute('style', String(v));
      else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  const add = (c: Child | Child[]) => {
    if (Array.isArray(c)) c.forEach(add);
    else if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  };
  children.forEach(add);
  return el;
}

export function clear(el: Element) {
  while (el.firstChild) el.removeChild(el.firstChild);
}

export function select(options: { value: string; label: string }[], value: string | null, onChange: (v: string) => void, attrs: Attrs = {}): HTMLSelectElement {
  const s = h('select', attrs, ...options.map((o) => h('option', { value: o.value, selected: o.value === value }, o.label)));
  s.addEventListener('change', () => onChange(s.value));
  return s;
}

export function numInput(value: number, onChange: (v: number) => void, attrs: Attrs = {}): HTMLInputElement {
  const i = h('input', { type: 'number', value: String(value), step: 'any', ...attrs });
  i.addEventListener('change', () => {
    const v = parseFloat(i.value);
    if (Number.isFinite(v)) onChange(v);
  });
  return i;
}

export function field(label: string, control: Node, hint?: string): HTMLElement {
  return h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, hint ? h('span', { class: 'hint' }, hint) : null);
}

export function toast(msg: string, kind: 'info' | 'error' | 'ok' = 'info', ms = 3500, action?: { label: string; run: () => void }) {
  let host = document.getElementById('toasts');
  if (!host) {
    host = h('div', { id: 'toasts' });
    document.body.append(host);
  }
  const t: HTMLElement = h('div', { class: `toast ${kind}`, role: kind === 'error' ? 'alert' : 'status' }, h('span', null, msg), action ? h('button', { class: 'toast-act', onclick: () => { t.remove(); action.run(); } }, action.label) : null, h('button', { class: 'icon-btn', 'aria-label': 'Dismiss', onclick: () => t.remove() }, icon('close', 12)));
  host.append(t);
  setTimeout(() => t.classList.add('show'), 10);
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

/** True while the focus is being put back by the app and not moved by the user. */
export const refocusing = { on: false };

let leaving: Element | null = null;
if (typeof document !== 'undefined') document.addEventListener('change', (e) => { leaving = e.target as Element; setTimeout(() => { leaving = null; }); }, true);

/** Redraw part of the page and leave the keyboard where it was: on the same control, by its place among the others. */
export function keepFocus(host: HTMLElement, draw: () => void) {
  const all = () => [...host.querySelectorAll<HTMLElement>('button, input, select, textarea')];
  const now = document.activeElement === document.body ? leaving : document.activeElement; // while Tab leaves a changed field, nothing has the focus
  const i = all().indexOf(now as HTMLElement);
  draw();
  if (i < 0) return;
  const back = () => { if (document.activeElement && document.activeElement !== document.body) return; const el = all()[i]; refocusing.on = true; el?.focus({ preventScroll: true }); refocusing.on = false; };
  back();
  setTimeout(back); // Tab may still be on its way to a control that has just been replaced
}

/** A drawing made for the width it gets, so that its text keeps its size. */
/** `tall`: height it will have, when it is known, so that the page does not jump. */
export function fluid(draw: (width: number) => SVGElement, tall?: number): HTMLElement {
  const host = h('div', { class: 'fluid', style: tall ? `min-height:${Math.round(tall)}px` : null });
  let w = 0;
  new ResizeObserver(() => { const n = host.clientWidth; if (n && Math.abs(n - w) > 1) { w = n; host.replaceChildren(draw(n)); } }).observe(host);
  return host;
}

/** `dismissed` runs when the window is left by the cross, Esc or a click outside, and not by one of its buttons. */
export function modal(title: string, body: Node, actions: { label: string; primary?: boolean; danger?: boolean; onClick: () => boolean | void | Promise<boolean | void> }[], wide = false, dismissed?: () => void): () => void {
  const back = document.activeElement as HTMLElement | null, onTop = () => [...document.querySelectorAll<HTMLElement>('.modal-wrap')].pop();
  const close = () => {
    if (!wrap.isConnected) return;
    wrap.remove();
    document.removeEventListener('keydown', key);
    document.removeEventListener('focusin', stay);
    const top = onTop();
    refocusing.on = true; // a tooltip should not pop up just because the focus came back
    if (back?.isConnected && back !== document.body && (!top || top.contains(back))) back.focus({ preventScroll: true });
    else top?.querySelector<HTMLElement>('.modal')?.focus({ preventScroll: true });
    refocusing.on = false;
  };
  const leave = () => { close(); dismissed?.(); };
  const footer = h('div', { class: 'modal-actions' }, ...actions.map((a) => h('button', {
    class: `btn ${a.primary ? 'primary' : ''} ${a.danger ? 'danger' : ''}`,
    onclick: async () => { if ((await a.onClick()) !== false) close(); },
  }, a.label)));
  const box = h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: -1 },
    h('div', { class: 'modal-head' }, h('h2', null, title), h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: leave }, icon('close', 16))),
    h('div', { class: 'modal-body' }, body),
    footer);
  const wrap = h('div', { class: 'modal-wrap', onmousedown: (e: Event) => { if (e.target === wrap) leave(); } }, box);
  const key = (e: KeyboardEvent) => {
    if (onTop() !== wrap) return; // only the window on top answers
    if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; } // a held key must not answer the next question
    if (e.key === 'Enter' && e.target instanceof HTMLInputElement && box.contains(e.target) && !e.defaultPrevented) {
      const typed = box.querySelectorAll('.modal-body :is(input:not([type=checkbox], [type=color], [type=range]), select, textarea)');
      if (typed.length === 1 && typed[0] === e.target) { e.preventDefault(); footer.querySelector<HTMLElement>('.primary')?.click(); return; }
    }
    if (e.key === 'Escape') { leave(); return; }
    if (e.key !== 'Tab' || document.querySelector('.menu')) return;
    const all = [...box.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], summary')].filter((x) => !(x as HTMLButtonElement).disabled && x.getClientRects().length);
    const first = all[0], last = all[all.length - 1], now = document.activeElement;
    if (e.shiftKey ? now === first || now === box : now === last) { e.preventDefault(); (e.shiftKey ? last : first)?.focus(); }
  };
  // Whatever moves the focus out of the window on top, it comes back.
  const stay = (e: FocusEvent) => { const t = e.target as HTMLElement; if (onTop() === wrap && !box.contains(t) && !t.closest('.menu')) box.focus({ preventScroll: true }); };
  document.addEventListener('focusin', stay);
  document.addEventListener('keydown', key);
  document.body.append(wrap);
  box.focus({ preventScroll: true });
  return close;
}

const asked = new Set<() => void>();
/** Answer every open question with no: what it asked about is gone, for example because another project was opened. */
export function dropQuestions() { asked.forEach((no) => no()); asked.clear(); }

/** A question with several answers. Resolves to the value of the button, or null when the window is just closed. */
export function choose<T extends string>(title: string, text: string, answers: { value: T; label: string; primary?: boolean }[]): Promise<T | null> {
  return new Promise((ok) => {
    const close = modal(title, h('div', null, h('p', null, text)), [{ label: 'Cancel', onClick: () => ok(null) }, ...answers.map((a) => ({ label: a.label, primary: a.primary, onClick: () => ok(a.value) }))], false, () => ok(null));
    asked.add(() => { close(); ok(null); });
  });
}

/** A yes or no question in the app's own window. Resolves to true only when the action button is pressed. */
export function ask(title: string, text: string, action: string): Promise<boolean> {
  return new Promise((ok) => {
    const close = modal(title, h('div', null, h('p', null, text)), [
      { label: 'Cancel', onClick: () => ok(false) },
      { label: action, danger: true, onClick: () => ok(true) },
    ], false, () => ok(false));
    asked.add(() => { close(); ok(false); });
    [...document.querySelectorAll<HTMLElement>('.modal-wrap')].pop()?.querySelector<HTMLElement>('.modal-actions .btn')?.focus({ preventScroll: true }); // Cancel
  });
}

export function download(name: string, data: Blob | string, type = 'text/csv') {
  const blob = typeof data === 'string' ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function fmt(n: number | null | undefined, d = 2): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  const a = Math.abs(n);
  if (a >= 10000) return n.toFixed(0);
  if (a >= 100) return n.toFixed(Math.min(d, 1));
  return n.toFixed(d);
}

export function pickFiles(accept: string, multiple: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const i = h('input', { type: 'file', accept, multiple });
    i.addEventListener('change', () => resolve(i.files ? [...i.files] : []));
    i.addEventListener('cancel', () => resolve([]));
    i.click();
  });
}
