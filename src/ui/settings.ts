// Project settings: everything general lives here, away from the working screens.
import { mineKey, mineOf, tieOf, trueNorth, type KnownPoint } from '../core/crs';
import { crsPicker } from './crsPicker';
import { state } from '../state';
import { r2 } from '../measure';
import { field, h, modal, numInput, select, toast } from './dom';
import { icon } from './icons';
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
  let name = p.name;
  // A mine grid is tied to a map system by points known in both.
  const was = mineOf(p.crs), pts: KnownPoint[] = (p.grid?.points ?? []).map((q) => ({ ...q })), blank = (): KnownPoint => ({ name: '', x: NaN, y: NaN, e: NaN, n: NaN });
  let mine = !!was;
  while (pts.length < 2) pts.push(blank());
  /** The system the coordinates of the project are in; null when the mine grid cannot be worked out yet. */
  const chosen = (): string | null => { if (!mine) return pick.value; const t = pick.value ? tieOf(pts) : null; return t ? mineKey(pick.value, t.tie) : null; };
  const ties = h('div', { class: 'tie-points' }), fits = h('div', { class: 'hint', role: 'status' }), north = h('span', { class: 'hint' });
  const pick = crsPicker(was?.base ?? p.crs ?? '', () => says());
  const says = () => {
    const t = tieOf(pts), full = pts.filter((q) => [q.x, q.y, q.e, q.n].every(Number.isFinite)), worst = t ? Math.max(...t.off) : 0, odd = !!t && (Math.abs(t.scale - 1) > 0.005 || worst > 1);
    fits.classList.toggle('warn-text', odd || (mine && !pick.value));
    fits.textContent = !pick.value ? 'Choose the map system above first, the one the points are also known in.' : !t ? 'Fill in at least two points that are far apart. A third one shows how well they agree.' : `Mine north is ${Math.abs(t.turn).toFixed(3)}° ${t.turn < 0 ? 'anticlockwise' : 'clockwise'} from map north, scale ${t.scale.toFixed(6)}.${full.length > 2 ? ` The points agree within ${worst < 0.01 ? '1 cm' : `${worst.toFixed(2)} m`}${worst > 1 ? `, the worst is ${full[t.off.indexOf(worst)].name || `point ${t.off.indexOf(worst) + 1}`}` : ''}.` : ''}${Math.abs(t.scale - 1) > 0.005 ? ' The scale should be close to 1, so check the numbers.' : ''}`;
    const k = chosen(), e = state.extent(), d = k && e ? trueNorth(k, (e.minX + e.maxX) / 2, (e.minY + e.maxY) / 2) : null;
    north.textContent = `Added to every azimuth of your drill holes; the tables keep what you imported. East is plus, 0 for no correction.${d === null ? '' : ` For compass readings, use the magnetic declination of the place ${d < 0 ? 'minus' : 'plus'} ${Math.abs(d).toFixed(2)}: that is the angle between true north and the north of your grid here.`}`;
  };
  const drawTies = () => {
    const num = (q: KnownPoint, k: 'x' | 'y' | 'e' | 'n', label: string) => { const i = h('input', { type: 'number', step: 'any', value: Number.isFinite(q[k]) ? String(q[k]) : '', 'aria-label': label }); i.addEventListener('input', () => { q[k] = i.value === '' ? NaN : Number(i.value); says(); }); return i; };
    ties.replaceChildren(h('div', { class: 'tie-row head' }, ...['Point', 'Mine east', 'Mine north', 'Map east', 'Map north', ''].map((t) => h('span', null, t))),
      ...pts.map((q, i) => h('div', { class: 'tie-row' }, text(q.name, (v) => { q.name = v; }, `Point ${i + 1}`), num(q, 'x', 'Mine east'), num(q, 'y', 'Mine north'), num(q, 'e', 'Map east'), num(q, 'n', 'Map north'),
        h('button', { class: 'icon-btn', title: 'Remove this point', 'aria-label': 'Remove this point', disabled: pts.length <= 2, onclick: () => { pts.splice(i, 1); drawTies(); says(); } }, icon('close', 14)))),
      h('button', { class: 'btn small', onclick: () => { pts.push(blank()); drawTies(); (ties.querySelectorAll('.tie-row:last-of-type input')[0] as HTMLElement | undefined)?.focus(); } }, 'Add a point'));
  };
  const tieBox = h('div', { class: `form-card ${mine ? '' : 'hidden'}` }, ties, fits);
  const mineTick = h('input', { type: 'checkbox', checked: mine });
  mineTick.addEventListener('change', () => { mine = mineTick.checked; tieBox.classList.toggle('hidden', !mine); says(); });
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
      field('Coordinate system', pick.el, 'Used for map backgrounds, and to line up files that are in another system. Your coordinates are never changed.'),
      h('label', { class: 'inline' }, mineTick, 'My coordinates are in a mine grid, and I know some points in both'), tieBox,
      field('Magnetic correction, degrees', numInput(s.magnetic ?? 0, (v) => { s.magnetic = v || undefined; })), north,
      h('div', { class: 'stats-line' }, `${p.collars.length} holes, ${metres >= 1000 ? `${(metres / 1000).toFixed(1)} km` : `${Math.round(metres)} m`} drilled, ${p.tables.length} data tables, ${state.models.length} models`),
      state.saveProblem ? h('div', { class: 'warn' }, `${state.saveProblem} Use Save to file to keep your work.`) : null) },
    levels: { label: 'Benches and flitches', el: h('div', null,
      h('div', { class: 'row2' }, field('Bench height, m', numInput(b.height, (v) => { b.height = v; preview(); })), field('Flitches in each bench', numInput(b.flitches, (v) => { b.flitches = Math.round(v); preview(); }, { min: '1', step: '1' }))),
      field('Floor of any one bench, m', numInput(b.base, (v) => { b.base = v; preview(); }), 'From your mine design, e.g. 480. All other benches follow from it.'),
      field('Flitch names', naming), note) },
    defaults: { label: 'Holes and sheets', el: h('div', null,
      h('div', { class: 'row2' }, field('Planned holes start with', text(s.holePrefix ?? 'PH-', (v) => { s.holePrefix = v; })), field('Usual depth, m', numInput(s.holeDepth ?? 10, (v) => { if (v > 0) s.holeDepth = v; }))),
      field('Usual hole type', select(['RC', 'Blast hole', 'Diamond'].map((t) => ({ value: t, label: t })), s.holeType ?? 'RC', (v) => { s.holeType = v; })),
      state.areas.length ? field('Dig block numbers start with', text(s.digPrefix, (v) => { s.digPrefix = v; }, 'For example RAK'), 'Gives numbers like RAK-480-01') : null,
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
  drawTies(); says(); preview(); go(start);
  const putBack = () => { setThemePref(theme0); looks.names = names0; };
  modal('Project settings', h('div', { class: 'set-body' }, nav, host), [
    { label: 'Cancel', onClick: () => putBack() },
    { label: 'Save', primary: true, onClick: () => {
      if (!(b.height > 0) || !(b.flitches >= 1) || b.flitches > 20) { go('levels'); toast('Bench height must be above 0, with 1 to 20 flitches', 'error'); return false; }
      const crs = chosen();
      if (crs === null) { go('project'); toast(pick.value ? 'The mine grid needs two different points with all four numbers' : 'Choose the map system of the mine grid', 'error', 5000); return false; }
      p.name = name.trim() || p.name;
      const turned = (s.magnetic ?? 0) !== (p.settings?.magnetic ?? 0), base = pick.value;
      if (turned && Math.abs(s.magnetic ?? 0) > 90) { go('project'); toast('A magnetic correction is a few degrees, 90 at most', 'error', 5000); return false; }
      if (s.magnetic === undefined) delete s.magnetic;
      if (mine) p.grid = { base, points: pts.filter((q) => [q.x, q.y, q.e, q.n].every(Number.isFinite)) }; else delete p.grid;
      p.settings = s;
      const moved = (crs || null) !== p.crs, old = state.benching;
      p.crs = crs || null;
      if (b.height !== old.height || b.flitches !== old.flitches || b.base !== old.base) state.setBenching(b);
      else if ((b.naming ?? 'rl') !== (old.naming ?? 'rl')) { p.benching = b; state.emit('level'); }
      state.touch();
      if (turned) { state.dataChanged(); if (state.models.some((m) => m.result && !m.imported)) toast('The holes have turned. Rebuild your models to follow them.', 'info', 6000); }
      else if (moved) state.emit('project');
      state.emit('mine');
      done();
      return true;
    } },
  ], false, putBack);
}
