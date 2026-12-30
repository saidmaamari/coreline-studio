// Guided lessons: short walks through the app on the demo project. A card says what to do, a gold ring shows where, and the step ticks itself.
import { state } from '../state';
import { h, modal } from './dom';
import { icon } from './icons';

export interface Step {
  text: string;
  /** Ribbon tab that must be open to see the button. */
  tab?: string;
  /** What to point at. */
  at?: string;
  /** True once the user has done it. Without one, Next goes on. */
  done?: () => boolean;
}
export interface Lesson { id: string; title: string; about: string; minutes: number; steps: Step[] }

const view = (k: string) => () => !!document.querySelector(`.tab.active[data-key="${k}"]`);
const page = (name: string) => () => view('data')() && [...document.querySelectorAll('.data-sections .active')].some((b) => b.textContent === name);
const tool = (id: string) => `[data-tool="${id}"]`;
const VIEW = (k: string) => `.tab[data-key="${k}"]`;

export const LESSONS: Lesson[] = [
  { id: 'look', title: 'Look around a deposit', about: 'Holes and a block model on the map, in 3D and on a section.', minutes: 3, steps: [
    { text: 'This is a made-up copper deposit. Each dot is a drill hole, seen from above, and its colour is the copper grade. Open the 3D view.', at: VIEW('3d'), done: view('3d') },
    { text: 'Drag to turn the view, scroll to come closer. Click a hole to see its name and what was measured there.', at: '.three-view', done: () => !!state.selectedHole },
    { text: 'Now tick Reserve model in the list on the left. It is the estimate of grade between the holes, in blocks.', at: '.tree-row[data-key="model:demo-reserve"]', done: () => state.models.some((m) => m.id === 'demo-reserve' && m.visible) },
    { text: 'To look inside, cut the ground. Choose Draw section, then press on the map, drag across the holes and let go.', tab: 'view', at: tool('draw'), done: () => !!state.section },
    { text: 'Your line is on the map. Now open the section.', at: VIEW('section'), done: view('section') },
    { text: 'The section shows the holes near your line, with the model behind them. Colours mean the same in every view: the legend is in the corner. That is the whole idea: one set of data, seen from every side.', at: '.section-view' },
  ] },
  { id: 'results', title: 'Read drill results', about: 'The log of a hole, intercepts, true width and statistics.', minutes: 4, steps: [
    { text: 'Open the hole log. It draws everything known about one hole, down its length.', at: VIEW('log'), done: view('log') },
    { text: 'Choose a hole here, for example MZD035.', at: '.log-view select', done: () => !!state.selectedHole },
    { text: 'Save or print makes a page like this for one hole, or for all of them. Close the window to go on.', at: '.log-view .view-toolbar' },
    { text: 'Open Intercepts. An intercept is a run of samples above a cut-off, such as 48 m at 2.6 % copper.', tab: 'geology', at: tool('data-intercepts'), done: page('Intercepts') },
    { text: 'A hole that cuts a body at an angle makes it look thicker than it is. Choose "The best intercept of each hole" under Take it from. The app finds how the body lies, and shows the true width.', at: '[aria-label="Take the direction from"]', done: () => !!state.orePlane },
    { text: 'Open Statistics. It shows which rock carries the grade, and how the values are spread.', tab: 'geology', at: tool('data-analysis'), done: page('Statistics') },
    { text: 'Scroll down to the probability plot and click a point. It takes you to that sample in 3D.', at: '.chart-grid', done: view('3d') },
  ] },
  { id: 'model', title: 'Build a block model', about: 'From drill holes to blocks, and how to check them.', minutes: 5, steps: [
    { text: 'Open Build model. It estimates grade and rock between the holes.', tab: 'geology', at: tool('build'), done: () => state.tool === 'model' },
    { text: 'Tick Cu_pct under Data to model, and choose Exploration holes under Holes used. Leave the rest as it is.', at: '.model-panel' },
    { text: 'Press Build model. It runs on your computer and takes a few seconds.', at: '.model-panel .btn.primary', done: () => state.models.some((m) => !!m.result && !m.imported && !m.id.startsWith('demo-')) },
    { text: 'Before you trust a model, compare it with its samples. Open Check model.', tab: 'geology', at: tool('data-check'), done: page('Model check') },
    { text: 'The two lines should run close together. Where they part, the model says something its samples do not.', at: '.data-body' },
    { text: 'Open Methods. It writes down every setting behind the model on one page, so that anyone can see how it was made and do it again.', tab: 'geology', at: tool('data-methods'), done: page('Methods') },
  ] },
  { id: 'sheet', title: 'Make a map to print', about: 'A page with a map, a legend and a scale.', minutes: 2, steps: [
    { text: 'Choose New layout, then the first choice in the menu.', tab: 'layout', at: tool('lay-new'), done: () => !!document.querySelector('.layout-view:not(.hidden)') && !!state.project?.layouts?.length },
    { text: 'Click a thing on the page to change it: its scale, its words, what it shows. Drag to move it.', at: '.layout-view' },
    { text: 'Save the page as a PDF. It comes out at true size, so a ruler can be used on it.', tab: 'layout', at: tool('pdf') },
  ] },
  { id: 'data', title: 'Bring in your own data', about: 'What each file needs, and what you will see.', minutes: 2, steps: [
    { text: 'Open Add data.', tab: 'project', at: tool('table'), done: () => !!document.querySelector('.import-guide') },
    { text: 'The table says what each kind of file needs. For drill holes, one file with a hole name, Easting and Northing is enough to start. Your columns can have other names.', at: '.import-guide' },
    { text: 'Choose a file, or download the example files at the bottom of that table and try with those. Before anything is added, the window says what you will see and what is missing. Files are read on this computer and are not sent anywhere.', at: '.dropzone' },
  ] },
];

const KEY = 'coreline-lessons', had = (): string[] => { try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };
const keep = (id: string) => { try { localStorage.setItem(KEY, JSON.stringify([...new Set([...had(), id])])); } catch { /* private window */ } };

/** Set by the shell: makes sure the demo project is open. */
export const lessonHost = { demo: async (): Promise<void> => {} };

export function openLessons() {
  const done = had();
  const close = modal('Guided lessons', h('div', { class: 'lessons' }, h('p', null, 'Short walks through the app on a made-up deposit. Your own projects stay as they are, and you can stop at any time.'),
    ...LESSONS.map((l) => h('button', { class: 'lesson-row', onclick: () => { close(); void start(l); } }, h('span', { class: 'lesson-tick' }, done.includes(l.id) ? '✓' : ''), h('span', null, h('b', null, l.title), h('span', { class: 'hint' }, l.about)), h('span', { class: 'hint' }, `${l.minutes} min`)))),
  [{ label: 'Close', onClick: () => {} }]);
}

let stop: (() => void) | null = null;
export async function start(l: Lesson) {
  stop?.();
  await lessonHost.demo();
  let i = 0, ticked = false, timer = 0;
  const card = h('div', { class: 'lesson-card', role: 'region', 'aria-label': `Lesson: ${l.title}` }), ring = h('div', { class: 'lesson-ring hidden' });
  document.body.append(ring, card);
  const end = () => { clearInterval(timer); card.remove(); ring.remove(); stop = null; };
  stop = end;
  const target = () => { const s = l.steps[i]; return s.at ? [...document.querySelectorAll<HTMLElement>(s.at)].find((e) => e.offsetParent !== null || e.getClientRects().length) ?? null : null; };
  const go = (n: number) => {
    i = n; ticked = false;
    const s = l.steps[i], last = i === l.steps.length - 1;
    if (s.tab) document.querySelector<HTMLElement>(`.ribbon-tab[data-key="${s.tab}"]:not(.active)`)?.click();
    card.replaceChildren(h('div', { class: 'lesson-head' }, h('b', null, l.title), h('span', { class: 'hint' }, `${i + 1} of ${l.steps.length}`), h('span', { class: 'spacer' }), h('button', { class: 'icon-btn', 'aria-label': 'Stop the lesson', onclick: end }, icon('close', 14))),
      h('p', { 'aria-live': 'polite' }, s.text),
      h('div', { class: 'row-actions' }, i ? h('button', { class: 'btn small', onclick: () => go(i - 1) }, 'Back') : null, h('span', { class: 'spacer' }), h('span', { class: 'lesson-done hidden' }, '✓ Done'),
        h('button', { class: `btn small ${s.done ? '' : 'primary'}`, onclick: () => { if (!last) { go(i + 1); return; } keep(l.id); end(); openLessons(); } }, last ? 'Finish' : s.done ? 'Skip' : 'Next')));
    // Something that was so before the step began does not count as done by the user, but it need not be done again.
    look();
  };
  const look = () => {
    if (!state.project) { end(); return; }
    const s = l.steps[i], t = document.querySelector('.modal-wrap') && !s.at?.includes('import-guide') && !s.at?.includes('dropzone') ? null : target(), b = t?.getBoundingClientRect();
    ring.classList.toggle('hidden', !b || !b.width);
    // Out of the way of what it points at.
    card.classList.toggle('left', !!b && b.right > window.innerWidth - 390 && b.bottom > window.innerHeight - 280 && b.left > window.innerWidth / 3);
    if (b) {
      // A long thing in a window is ringed only where the window shows it.
      const w = t!.closest('.modal-body')?.getBoundingClientRect() ?? { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      const x = Math.max(w.left + 2, b.left - 4), y = Math.max(w.top + 2, b.top - 4);
      Object.assign(ring.style, { left: `${x}px`, top: `${y}px`, width: `${Math.max(0, Math.min(w.right - 2, b.right + 4) - x)}px`, height: `${Math.max(0, Math.min(w.bottom - 2, b.bottom + 4) - y)}px` });
    }
    if (!ticked && s.done?.()) {
      ticked = true;
      card.querySelector('.lesson-done')?.classList.remove('hidden');
      const next = card.querySelector<HTMLButtonElement>('.row-actions .btn:last-child');
      if (next) { next.classList.add('primary'); if (next.textContent === 'Skip') next.textContent = 'Next'; }
    }
  };
  timer = window.setInterval(look, 300);
  go(0);
}
