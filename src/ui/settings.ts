// Project settings: everything general lives here, away from the working screens.
import { crsOptions } from '../core/crs';
import { state } from '../state';
import { storageMode } from '../store/db';
import { r2 } from '../compare';
import { field, h, modal, numInput, select, toast } from './dom';
import { setThemePref, themePref, type ThemePref } from './theme';

export const looks = {
  get names(): boolean { try { return localStorage.getItem('cs.iconNames') !== 'off'; } catch { return true; } },
  set names(v: boolean) { try { localStorage.setItem('cs.iconNames', v ? 'on' : 'off'); } catch { /* storage may be blocked */ } document.body.classList.toggle('icons-only', !v); },
};

type Page = 'project' | 'levels' | 'defaults' | 'look';
export function openSettings(done: () => void, start: Page = 'project') {
  const p = state.project;
  if (!p) return;
  const s = { ...(p.settings ?? {}) }, b = { ...state.benching };
  const text = (v: string | undefined, set: (v: string) => void, ph = '') => { const i = h('input', { type: 'text', value: v ?? '', placeholder: ph }); i.addEventListener('input', () => set(i.value)); return i; };
  let name = p.name, crs = p.crs ?? '';
  const theme0 = themePref(), names0 = looks.names;
  const metres = p.collars.reduce((n, c) => n + (c.depth || 0), 0);
  const note = h('div', { class: 'level-preview' });
  const preview = () => {
    const ok = b.height > 0 && b.flitches >= 1 && b.flitches <= 20, f = b.height / b.flitches, base = b.base + Math.floor((state.level.rl - b.base) / (b.height || 1)) * b.height;
    if (b.flitches !== 2) b.naming = 'rl';
    naming.disabled = b.flitches !== 2;
    naming.value = b.naming ?? 'rl';
    note.replaceChildren(...(ok ? [1, 0].map((k) => h('div', { class: 'lp-bench' }, h('b', null, `Bench ${r2(base + k * b.height)}`), h('div', null, ...Array.from({ length: b.flitches }, (_, i) => { const lo = base + k * b.height + (b.flitches - 1 - i) * f; return h('span', null, b.naming === 'ul' ? `${r2(base + k * b.height)}-${i ? 'L' : 'U'}` : r2(lo)); })))) : [h('div', { class: 'warn-text' }, 'Bench height must be above 0, with 1 to 20 flitches.')]));
  };
  const naming = select([{ value: 'rl', label: 'By floor elevation (485, 480)' }, { value: 'ul', label: 'Upper and lower (480-U, 480-L)' }], b.naming ?? 'rl', (v) => { b.naming = v as 'rl' | 'ul'; preview(); });
  const pages: Record<Page, { label: string; el: HTMLElement }> = {
    project: { label: 'Project', el: h('div', null,
      field('Project name', text(name, (v) => { name = v; })),
      field('Company or mine', text(s.company, (v) => { s.company = v; }, 'Shown on map sheets')),
      field('Coordinate system (UTM zone)', select(crsOptions(), crs, (v) => { crs = v; }), 'Used for online backgrounds and to line up drone files. Your coordinates are never changed.'),
      h('div', { class: 'stats-line' }, `${p.collars.length} holes, ${metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`} drilled, ${p.tables.length} data tables, ${state.models.length} models`),
      storageMode() === 'memory' ? h('div', { class: 'warn' }, 'This browser blocks storage. Use Save to file to keep your work.') : null) },
    levels: { label: 'Benches and flitches', el: h('div', null,
      h('div', { class: 'row2' }, field('Bench height, m', numInput(b.height, (v) => { b.height = v; preview(); })), field('Flitches in each bench', numInput(b.flitches, (v) => { b.flitches = Math.round(v); preview(); }, { min: '1', step: '1' }))),
      field('Floor of any one bench, m', numInput(b.base, (v) => { b.base = v; preview(); }), 'From your mine design, e.g. 480. All other benches follow from it.'),
      field('Flitch names', naming), note) },
    defaults: { label: 'Holes and sheets', el: h('div', null,
      h('div', { class: 'row2' }, field('Planned holes start with', text(s.holePrefix ?? 'GC-', (v) => { s.holePrefix = v; })), field('Usual depth, m', numInput(s.holeDepth ?? 10, (v) => { if (v > 0) s.holeDepth = v; }))),
      field('Usual hole type', select(['RC', 'Blast hole', 'Diamond'].map((t) => ({ value: t, label: t })), s.holeType ?? 'RC', (v) => { s.holeType = v; })),
      field('Dig block numbers start with', text(s.digPrefix, (v) => { s.digPrefix = v; }, 'For example RAK'), 'Gives numbers like RAK-480-01'),
      field('Prepared by', text(s.preparedBy, (v) => { s.preparedBy = v; }, 'Shown on map sheets'))) },
    look: { label: 'Appearance', el: h('div', null,
      field('Theme', select([{ value: 'system', label: 'Same as this computer' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }], theme0, (v) => setThemePref(v as ThemePref))),
      (() => { const c = h('input', { type: 'checkbox', checked: names0 }); c.addEventListener('change', () => { looks.names = c.checked; }); return h('label', { class: 'inline' }, c, 'Show names under the tool icons'); })(),
      h('div', { class: 'hint', style: 'margin-top:8px' }, 'These two are for this browser, not for the project.')) },
  };
  const nav = h('div', { class: 'set-nav', role: 'tablist' }), host = h('div', { class: 'set-page' });
  const tabs = (Object.keys(pages) as Page[]).map((q) => ({ q, b: h('button', { role: 'tab', onclick: () => go(q) }, pages[q].label) }));
  nav.append(...tabs.map((t) => t.b));
  const go = (k: Page) => { for (const { q, b } of tabs) { b.classList.toggle('active', q === k); b.setAttribute('aria-selected', String(q === k)); } host.replaceChildren(pages[k].el); };
  preview(); go(start);
  const putBack = () => { setThemePref(theme0); looks.names = names0; };
  modal('Project settings', h('div', { class: 'set-body' }, nav, host), [
    { label: 'Cancel', onClick: () => putBack() },
    { label: 'Save', primary: true, onClick: () => {
      if (!(b.height > 0) || !(b.flitches >= 1) || b.flitches > 20) { go('levels'); toast('Bench height must be above 0, with 1 to 20 flitches', 'error'); return false; }
      p.name = name.trim() || p.name;
      p.settings = s;
      const moved = (crs || null) !== p.crs, old = state.benching;
      p.crs = crs || null;
      if (b.height !== old.height || b.flitches !== old.flitches || b.base !== old.base) state.setBenching(b);
      else if ((b.naming ?? 'rl') !== (old.naming ?? 'rl')) { p.benching = b; state.emit('level'); }
      state.touch();
      if (moved) state.emit('project');
      state.emit('mine');
      done();
      return true;
    } },
  ], false, putBack);
}
