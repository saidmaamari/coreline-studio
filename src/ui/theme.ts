// Light / dark / follow-system theme. Choice is remembered in this browser.
export type ThemePref = 'system' | 'light' | 'dark';

const KEY = 'dhs.theme';
const media = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;
const listeners = new Set<() => void>();
let pref: ThemePref = 'system';

function read(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'light' || v === 'dark' || v === 'system') return v;
  } catch { /* storage may be blocked */ }
  return 'system';
}

function apply() {
  const light = pref === 'light' || (pref === 'system' && !!media?.matches);
  document.documentElement.dataset.theme = light ? 'light' : 'dark';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', light ? '#ffffff' : '#161b21');
  listeners.forEach((fn) => fn());
}

export function initTheme() {
  pref = read();
  apply();
  media?.addEventListener('change', () => { if (pref === 'system') apply(); });
}

export function themePref(): ThemePref { return pref; }

export function setThemePref(p: ThemePref) {
  pref = p;
  try { localStorage.setItem(KEY, p); } catch { /* ignore */ }
  apply();
}

export function onThemeChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isLight(): boolean {
  return document.documentElement.dataset.theme === 'light';
}

/** Read a CSS custom property (e.g. '--c-text') for canvas / WebGL drawing. */
export function cssVar(name: string, fallback = '#888888'): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

/** CSS hex colour → number for Three.js. */
export function cssHex(name: string, fallback = 0x888888): number {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(cssVar(name, '')); // the build shortens #ffffff to #fff
  return m ? parseInt(m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1], 16) : fallback;
}
