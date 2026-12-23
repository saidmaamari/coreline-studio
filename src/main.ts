import './styles.css';
import { initTheme, setThemePref, themePref, onThemeChange, type ThemePref } from './ui/theme';

initTheme();
import { crsOptions } from './core/crs';
import { RAMP_NAMES, rampCss } from './core/color';
import { buildDemoProject } from './demo/synth';
import { deleteProject, deserialiseProject, listProjects, loadProject, saveProject, serialiseProject, storageMode } from './store/db';
import { state } from './state';
import { clear, download, field, h, modal, numInput, pickFiles, select, toast } from './ui/dom';
import { openImport } from './ui/importer';
import { importLayerFiles, isLayerFile, layersPanel } from './ui/layersPanel';
import { renderLegend } from './ui/legend';
import { ModelPanel } from './ui/modelPanel';
import { DataView } from './views/data';
import { LogView } from './views/log';
import { PlanView } from './views/plan';
import { SectionView } from './views/section';
import { ThreeView } from './views/three3d';
import type { HolesWithModel, RampName, ToolKey } from './core/types';
import { openBlockImport } from './ui/blockImport';
import { classEditor } from './ui/classEditor';
import { Ladder } from './ui/ladder';
import { comparePanel, layoutPanel, placeHole, planPanel, type ToolHost } from './ui/toolPanels';
import { CompareView } from './views/compareView';
import { structureColor } from './views/structures';
import { SheetView } from './views/sheetView';
import { newId } from './store/db';

const plan = new PlanView();
const three = new ThreeView();
const section = new SectionView();
const log = new LogView();
const data = new DataView();
const modelPanel = new ModelPanel();
const compareView = new CompareView();
const sheetView = new SheetView();
const ladder = new Ladder();

/** `tool`: a screen that belongs to one tool, so its tab only shows while that tool is open. */
const VIEWS: { key: string; label: string; el: HTMLElement; activate: () => void; tool?: ToolKey }[] = [
  { key: 'map', label: 'Map', el: plan.el, activate: () => plan.invalidate() },
  { key: '3d', label: '3D', el: three.el, activate: () => three.activate() },
  { key: 'section', label: 'Section', el: section.el, activate: () => section.activate() },
  { key: 'log', label: 'Hole log', el: log.el, activate: () => log.activate() },
  { key: 'data', label: 'Data', el: data.el, activate: () => data.activate() },
  { key: 'compare', label: 'Comparison', el: compareView.el, activate: () => compareView.activate(), tool: 'compare' },
  { key: 'sheet', label: 'Map sheet', el: sheetView.el, activate: () => sheetView.activate(), tool: 'layout' },
];
const TOOLS: { key: ToolKey; label: string; tip: string }[] = [
  { key: 'plan', label: 'Plan', tip: 'Plan holes on the map' },
  { key: 'model', label: 'Model', tip: 'Build a grade or geology model' },
  { key: 'compare', label: 'Compare', tip: 'Compare two models by area and level' },
  { key: 'layout', label: 'Layout', tip: 'Map sheets and dig plans to share' },
];

const app = document.getElementById('app')!;
const tabBar = h('nav', { class: 'tabs', role: 'tablist' });
const viewHost = h('div', { class: 'views' });
const sidebar = h('aside', { class: 'sidebar' });
const welcome = h('div', { class: 'welcome' });
const projectTitle = h('span', { class: 'pt-name' }, '');
const projectBtn = h('button', { class: 'project-btn project-only', title: 'Project settings: name, coordinate system, add data', onclick: () => openProjectSettings() }, projectTitle, h('span', { class: 'pt-caret', 'aria-hidden': 'true' }, '▾'));
const header = h('header', { class: 'topbar' },
  h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, logoSvg()), h('span', null, 'Coreline Studio')),
  projectBtn,
  saveBadge(),
  h('span', { class: 'spacer' }),
  h('span', { class: 'privacy', title: 'All files are read and processed in this browser. Nothing is uploaded. Projects are saved in this browser\'s local storage on this computer.' }, '🔒 Local-only · no upload · no login'),
  h('button', { class: 'btn small', onclick: () => openImport() }, '⇪ Import data'),
  h('button', { class: 'btn small project-only', title: 'Save everything (data, colours, models) to one file you can open on any computer', onclick: () => exportProject() }, '⇩ Export project'),
  h('button', { class: 'btn small', onclick: () => showProjects() }, 'Projects'),
  supportButton(),
  themeButton(),
);

const GITHUB_URL = 'https://github.com/saidmaamari/coreline-studio';

/** Ko-fi-style Support button. A plain link to our own /support page: no third-party script runs in the app. */
function supportButton(): HTMLElement {
  const a = h('a', { class: 'support-btn', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener', title: 'Coreline Studio is free. If it helps you, you can support it (opens a new tab).' });
  a.innerHTML = '<svg class="cup" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 7.5h13.5v6.2A5.3 5.3 0 0 1 11.2 19H8.3A5.3 5.3 0 0 1 3 13.7Z" fill="#fff" stroke="#1f2a37" stroke-width="1.6" stroke-linejoin="round"/><path d="M16.5 9.2h1.6a2.7 2.7 0 0 1 0 5.4h-1.8" fill="none" stroke="#1f2a37" stroke-width="1.6"/><path d="M9.75 16.2s-3.1-1.9-3.1-3.9a1.6 1.6 0 0 1 3.1-.6 1.6 1.6 0 0 1 3.1.6c0 2-3.1 3.9-3.1 3.9Z" fill="#ff5e5b"/></svg><span>Support</span>';
  return a;
}

function saveBadge(): HTMLElement {
  const el = h('span', { class: 'save-badge project-only', role: 'status', 'aria-live': 'polite' });
  const sync = () => {
    const st = state.saveStatus;
    el.className = `save-badge project-only ${st}`;
    el.textContent = st === 'saving' ? 'Saving…' : st === 'error' ? '⚠ Not saved' : '✓ Saved';
    el.title = st === 'error' ? 'Could not save to this browser. Use Export project to keep a copy' : 'Your data, colours and models are saved automatically in this browser';
  };
  state.on('save', sync);
  sync();
  return el;
}

function exportProject() {
  const p = state.project;
  if (!p) return;
  state.snapshotInto(p);
  download(`${p.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}.coreline.json`, serialiseProject(p));
  toast('Project exported. Open it later with Projects › Open project file', 'ok');
}

function themeButton(): HTMLButtonElement {
  const order: ThemePref[] = ['system', 'light', 'dark'];
  const text: Record<ThemePref, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };
  const paths: Record<ThemePref, string> = {
    system: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    light: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g>',
    dark: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" fill="currentColor"/>',
  };
  const b = h('button', { class: 'btn small theme-btn' });
  const sync = () => {
    const p = themePref();
    b.innerHTML = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">${paths[p]}</svg><span>${text[p]}</span>`;
    b.title = `Theme: ${text[p]}. Click to change`;
    b.setAttribute('aria-label', `Theme: ${text[p]}`);
  };
  b.addEventListener('click', () => { setThemePref(order[(order.indexOf(themePref()) + 1) % order.length]); sync(); });
  onThemeChange(sync);
  sync();
  return b;
}
const toolBar = h('nav', { class: 'tool-tabs', 'aria-label': 'Tools' });
const toolPanel = h('aside', { class: 'tool-panel', 'aria-label': 'Tool settings' });
const main = h('main', { class: 'main' },
  h('div', { class: 'bar-row' }, tabBar, toolBar),
  h('div', { class: 'stage' }, viewHost, ladder.el, toolPanel));
app.append(header, h('div', { class: 'body' }, sidebar, main, welcome));

for (const v of VIEWS) {
  viewHost.append(v.el);
  tabBar.append(h('button', { class: 'tab', role: 'tab', 'data-key': v.key, onclick: () => setView(v.key) }, v.label));
}
for (const t of TOOLS) toolBar.append(h('button', { class: 'tool-tab', 'data-key': t.key, title: t.tip, onclick: () => setTool(state.tool === t.key && toolOnScreen() ? null : t.key) }, t.label));

/** Data and Hole log use the full width, so the tool panel steps aside there. */
const wide = (key: string) => key === 'data' || key === 'log';
const toolOnScreen = () => state.tool !== null && !wide(state.activeView);

function setView(key: string) {
  const v = VIEWS.find((x) => x.key === key && (!x.tool || x.tool === state.tool)) ?? VIEWS[0];
  state.activeView = v.key;
  for (const x of VIEWS) x.el.classList.toggle('active', x === v);
  tabBar.querySelectorAll<HTMLElement>('.tab').forEach((b) => {
    const x = VIEWS.find((q) => q.key === b.dataset.key)!;
    b.classList.toggle('active', x === v);
    b.setAttribute('aria-selected', String(x === v));
    b.classList.toggle('hidden', !!x.tool && x.tool !== state.tool);
  });
  syncShell();
  requestAnimationFrame(() => { v.activate(); ladder.reveal(true); });
  try { localStorage.setItem('dhs.view', v.key); } catch { /* storage may be blocked */ }
}

function syncShell() {
  const on = toolOnScreen();
  toolPanel.classList.toggle('hidden', !on);
  toolBar.querySelectorAll<HTMLElement>('.tool-tab').forEach((b) => { const cur = on && b.dataset.key === state.tool; b.classList.toggle('active', cur); b.setAttribute('aria-pressed', String(cur)); });
  // Levels matter once there are blocks or a mining tool is open; plain exploration stays uncluttered.
  const mining = state.tool === 'plan' || state.tool === 'compare' || state.tool === 'layout' || !!state.model;
  ladder.el.classList.toggle('hidden', !mining || !['map', 'section', 'compare', 'sheet'].includes(state.activeView));
}

function setTool(t: ToolKey | null) {
  const was = state.tool;
  state.tool = t;
  if (t === 'plan') {
    placing = true;
    // Show what the holes are being planned against.
    if (!state.model) { const m = state.models.find((x) => x.imported); if (m) state.showModel(m.id); }
  }
  plan.onPlace = t === 'plan' && placing ? placeHole : null;
  if (t && t !== was) state.touch();
  state.emit('tool');
  renderTool();
  if ((materialRef() ?? '') !== materialsFor) renderMaterials();
  const here = VIEWS.find((v) => v.key === state.activeView);
  if (t === 'compare') setView('compare');
  else if (t === 'layout') setView('sheet');
  else if (t === 'plan') setView('map');
  else if ((t && wide(state.activeView)) || here?.tool) setView('map');
  else setView(state.activeView);
}

let placing = false;
const host: ToolHost = {
  drawOutline: async () => {
    setView('map');
    await new Promise((ok) => setTimeout(ok, 60)); // let the map take its size first
    return plan.drawOutline();
  },
  drawArea: async () => {
    const back = state.activeView;
    const o = await host.drawOutline();
    if (o && state.project) {
      const list = (state.project.areas ??= []);
      let n = list.length + 1;
      while (list.some((a) => a.name === `Area ${n}`)) n++;
      const a = { id: newId(), name: `Area ${n}`, outline: o };
      list.push(a);
      state.showAreas = true;
      state.compare.area = a.id;
      state.emit('mine');
    }
    if (VIEWS.find((v) => v.key === back)?.tool) setView(back);
  },
  placing: () => placing,
  setPlacing: (on) => { placing = on; plan.onPlace = on ? placeHole : null; if (on) setView('map'); plan.syncCursor(); renderTool(); },
  go: (t) => setTool(t),
  importModel: () => void openBlockImport(),
  refreshSheet: () => sheetView.render(),
};
compareView.actions = { importModel: () => void openBlockImport(), buildModel: () => setTool('model') };
sheetView.actions = { compare: () => setTool('compare') };

function renderTool() {
  const t = state.tool;
  if (!state.project || !t) { toolPanel.replaceChildren(); return; }
  if (t === 'model') { toolPanel.replaceChildren(h('div', { class: 'tool-body' }, h('div', { class: 'tool-head' }, h('h2', null, 'Build a model')), modelPanel.el)); modelPanel.render(); return; }
  const top = toolPanel.scrollTop;
  toolPanel.replaceChildren(t === 'plan' ? planPanel(host) : t === 'compare' ? comparePanel(host) : layoutPanel(host));
  toolPanel.scrollTop = top;
}

// ---------- Sidebar ----------
let unsubHoles: (() => void) | null = null;
function section_(title: string, body: Node, open = true, sub?: string): HTMLElement {
  return h('details', { class: 'side-sec', open }, h('summary', null, title), h('div', { class: 'side-body' }, sub ? h('div', { class: 'sec-sub' }, sub) : null, body));
}

function renderSidebar() {
  clear(sidebar);
  const p = state.project;
  if (!p) return;
  projectTitle.textContent = p.name;
  const holeSearch = h('input', { type: 'search', placeholder: `Search ${p.collars.length} holes…`, 'aria-label': 'Search holes' });
  const holeList = h('div', { class: 'hole-list' });
  const renderHoles = () => {
    const q = holeSearch.value.toLowerCase();
    holeList.replaceChildren(...p.collars.filter((c) => c.holeId.toLowerCase().includes(q)).slice(0, 500).map((c) =>
      h('button', { class: `hole-item ${c.holeId === state.selectedHole ? 'sel' : ''}`, onclick: () => { state.select(c.holeId, true); } }, h('span', { class: 'hole-dot', 'aria-hidden': 'true' }), h('span', { class: 'hole-name' }, c.holeId), h('span', { class: 'hint' }, `${Math.round(c.depth)} m`)),
    ));
  };
  holeSearch.addEventListener('input', renderHoles);
  renderHoles();
  unsubHoles?.();
  unsubHoles = state.on('selection', renderHoles);
  const sub = (title: string, body: Node, open = false) => h('details', { class: 'side-sub', open }, h('summary', null, title), h('div', { class: 'side-sub-body' }, body));
  sidebar.append(
    section_('Holes', h('div', null, h('div', { id: 'holes-host' }), h('div', { id: 'structures-host' }), sub('Hole colours', h('div', { id: 'display-host' }), !state.gradeModels().some((m) => m.visible)), sub('Second strip', h('div', { id: 'secondary-host' })), sub('Find a hole', h('div', null, holeSearch, holeList)))),
    section_('Models', h('div', { id: 'models-host' })),
    section_('Design and surfaces', layersPanel()),
    section_('Areas', h('div', { id: 'areas-host' }), state.areas.length > 0),
    h('div', { id: 'materials-host' }),
  );
  renderDisplay();
  renderMine();
  renderStructuresPanel();
  renderMaterials();
}

let structuresOpen = false;
/** Structures measured in core: one switch for all, then a tick and a colour for each type. */
function renderStructuresPanel() {
  const el = document.getElementById('structures-host'), p = state.project;
  if (!el || !p) return;
  const types = state.structureTypes();
  if (!types.length) { el.replaceChildren(); return; }
  const rows = p.structures?.rows ?? [];
  const box = (label: string, on: boolean, fn: (v: boolean) => void, n: number) => { const c = h('input', { type: 'checkbox', checked: on }); c.addEventListener('change', () => fn(c.checked)); return h('label', { class: 'tick' }, c, h('span', { class: 'tick-name' }, label), h('span', { class: 'hint' }, String(n))); };
  const list = h('details', { class: 'type-list', open: structuresOpen }, h('summary', null, 'Types and colours'),
    ...types.map((t) => {
      const col = h('input', { type: 'color', value: structureColor(t), title: 'Colour', 'aria-label': `Colour of ${t}` });
      col.addEventListener('input', () => { (p.style.structureColors ??= {})[t] = col.value; state.emit('structures'); });
      return h('div', { class: 'item-row' }, col, box(t, !state.hiddenStructureTypes.has(t), (v) => {
        if (v) { state.hiddenStructureTypes.delete(t); state.showStructures = true; } else state.hiddenStructureTypes.add(t);
        state.emit('structures');
      }, rows.filter((r) => r.type === t).length));
    }),
    h('div', { class: 'hint' }, 'Discs in 3D and ticks on sections, tilted as measured in the core.'));
  list.addEventListener('toggle', () => { structuresOpen = list.open; });
  el.replaceChildren(box('Structures', state.showStructures, (v) => { state.showStructures = v; if (v) structuresOpen = true; state.emit('structures'); }, rows.length), list);
}

/** Tick boxes for holes, models and areas: what is ticked is what the views show. */
function renderMine() {
  const p = state.project;
  if (!p) return;
  const tick = (label: string, on: boolean, fn: (v: boolean) => void, count?: string) => { const c = h('input', { type: 'checkbox', checked: on }); c.addEventListener('change', () => fn(c.checked)); return h('label', { class: 'tick' }, c, h('span', { class: 'tick-name' }, label), count ? h('span', { class: 'hint' }, count) : null); };
  document.getElementById('holes-host')?.replaceChildren(
    tick('Drill holes', state.holesVisible(), (v) => state.setHolesShown(v), String(p.collars.length)),
    ...(state.planned.length ? [tick('Planned holes', state.showPlanned, (v) => { state.showPlanned = v; state.emit('mine'); }, String(state.planned.length))] : []),
    tick('Hole names', state.showLabels, (v) => { state.showLabels = v; state.emit('style'); }),
  );
  document.getElementById('models-host')?.replaceChildren(
    ...state.models.filter((m) => m.result).map((m) => h('div', { class: 'item-row', title: m.note ?? m.summary },
      tick(m.name, m.visible, (v) => state.showModel(v ? m.id : null)),
      h('button', { class: 'icon-btn', title: 'Rename', 'aria-label': `Rename ${m.name}`, onclick: () => rename(m.name, (n) => { m.name = n; state.emit('model'); }) }, '✎'),
      h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': `Remove ${m.name}`, onclick: () => { if (confirm(`Remove "${m.name}" from this project?`)) state.removeModel(m.id); } }, '✕'))),
    h('div', { class: 'hint' }, state.models.some((m) => m.result) ? 'One model is shown at a time.' : 'None yet. Import your reserve model, or build one with the Model tool.'),
    h('button', { class: 'btn small add-layer', onclick: () => void openBlockImport() }, '+ Import block model'),
  );
  document.getElementById('areas-host')?.replaceChildren(
    ...(state.areas.length ? [tick('Show on the map', state.showAreas, (v) => { state.showAreas = v; state.emit('mine'); })] : []),
    ...state.areas.map((a) => h('div', { class: 'item-row' },
      h('span', { class: 'tick-name' }, a.name),
      h('button', { class: 'icon-btn', title: 'Rename', 'aria-label': `Rename ${a.name}`, onclick: () => rename(a.name, (n) => { a.name = n; state.emit('mine'); }) }, '✎'),
      h('button', { class: 'icon-btn', title: 'Remove', 'aria-label': `Remove ${a.name}`, onclick: () => { p.areas = state.areas.filter((x) => x !== a); if (state.compare.area === a.id) state.compare.area = '*'; state.emit('mine'); } }, '✕'))),
    ...(state.areas.length ? [] : [h('div', { class: 'hint' }, 'Outlines you compare inside, and number as dig blocks.')]),
    h('button', { class: 'btn small add-layer', onclick: () => void host.drawArea() }, '+ Draw an area'),
  );
}

function rename(old: string, done: (n: string) => void) {
  const i = h('input', { type: 'text', value: old });
  modal('Rename', field('Name', i), [{ label: 'Cancel', onClick: () => {} }, { label: 'Save', primary: true, onClick: () => { const n = i.value.trim(); if (n) done(n); } }]);
  i.select();
}

/** Classes belong to blocks: shown once a grade model is on screen or a mining tool is open, so exploring keeps its own colours. */
const materialRef = () => (state.gradeModels().length && (state.model?.kind === 'grade' || state.tool === 'plan' || state.tool === 'compare' || state.tool === 'layout') ? state.materialField() : null);
let materialsFor = '';
function renderMaterials() {
  const el = document.getElementById('materials-host');
  if (!el) return;
  const ref = materialRef();
  materialsFor = ref ?? '';
  el.replaceChildren(...(ref ? [section_('Material classes', classEditor(ref), true, `Set by you, for ${state.field(ref)?.label ?? 'grade'}.`)] : []));
}

/** Re-renders whichever sidebar panels are on screen. */
function renderDisplay() {
  const p = state.project;
  if (!p) return;
  const fields = state.fields();
  const opts = fields.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` }));
  const disp = document.getElementById('display-host');
  if (disp) {
    disp.replaceChildren(
      field('Colour holes by', select([{ value: '', label: 'None' }, ...opts], state.displayField ?? '', (v) => { state.colorBy = v || null; renderDisplay(); state.emit('style'); })),
      state.displayField ? styleEditor(state.displayField) : h('span'),
    );
  }
  const sec = document.getElementById('secondary-host');
  if (sec) sec.replaceChildren(secondaryControls(opts));
}

// Drill-hole options shown inside a built model's tab
modelPanel.holesControls = () => {
  const all = state.fields();
  const meta = state.activeModel()?.meta ?? null;
  const modelLabel = meta ? state.field(meta.field)?.label ?? 'model' : 'model';
  const optsAll = all.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` }));
  const optsOther = all.filter((f) => !meta || f.ref !== meta.field).map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` }));
  const box = h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, 'Drill holes with this model'));
  const choices: { v: HolesWithModel; title: string; what: string; disabled?: boolean }[] = [
    { v: 'off', title: 'Hide drill holes', what: 'Only the model is shown.' },
    { v: 'model', title: `Holes with ${modelLabel}`, what: `Holes show the same data and colours as the model. You can add a secondary strip beside them.` },
    { v: 'other', title: 'Holes with other data only', what: `Keep the ${modelLabel} model, but colour the holes by a different field, e.g. Cu assays inside a rock-type model. ${modelLabel} is not drawn on the holes.`, disabled: !optsOther.length },
  ];
  const group = h('div', { class: 'radio-choices', role: 'radiogroup' });
  for (const c of choices) {
    const r = h('input', { type: 'radio', name: 'holes-with-model', value: c.v, checked: state.holesWithModel === c.v, disabled: !!c.disabled }) as HTMLInputElement;
    r.addEventListener('change', () => { if (r.checked) state.setHolesWithModel(c.v); });
    group.append(h('label', { class: 'radio-choice' + (c.disabled ? ' disabled' : '') }, r, h('span', null, h('span', { class: 'choice-title' }, c.title), h('span', { class: 'choice-what' }, c.disabled ? 'Needs a second field in your data.' : c.what))));
  }
  box.append(group);
  if (state.holesWithModel === 'model') {
    box.append(h('div', { class: 'sub-head' }, 'Secondary strip (optional)'), secondaryControls(optsAll), labelsToggle());
  } else if (state.holesWithModel === 'other' && optsOther.length) {
    const cur = state.secondary && optsOther.some((o) => o.value === state.secondary) ? state.secondary : '';
    box.append(
      field('Holes show', select(cur ? optsOther : [{ value: '', label: 'Pick a field' }, ...optsOther], cur, (v) => { state.secondary = v || null; state.emit('view'); state.emit('style'); })),
    );
    if (cur) box.append(h('div', { class: 'sub-head' }, 'Hole colours'), styleEditor(cur));
    box.append(labelsToggle());
  }
  return box;
};

function openProjectSettings() {
  const p = state.project;
  if (!p) return;
  const nameIn = h('input', { type: 'text', value: p.name });
  const crsSel = select(crsOptions(), p.crs ?? '', () => {});
  const body = h('div', { class: 'project-settings' },
    field('Project name', nameIn),
    field('Coordinate system', crsSel, 'Only used to place online basemaps on the map'),
    h('div', { class: 'stats-line' }, `${p.collars.length} holes · ${fmtM(p.collars.reduce((sum, c) => sum + (c.depth || 0), 0))} drilled · ${p.tables.length} interval tables · ${state.models.length} models`),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn small', onclick: () => { close(); openImport(); } }, '+ Add data'),
      h('button', { class: 'btn small', onclick: () => { close(); exportProject(); } }, '⇩ Export project'),
    ),
    storageMode() === 'memory' ? h('div', { class: 'warn' }, 'Browser storage is blocked. Use Export project to keep your work.') : null,
  );
  const close = modal('Project', body, [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Save', primary: true, onClick: () => {
      p.name = nameIn.value.trim() || p.name;
      projectTitle.textContent = p.name;
      const crsChanged = (crsSel.value || null) !== p.crs;
      p.crs = crsSel.value || null;
      state.touch();
      if (crsChanged) state.emit('project');
    } },
  ]);
}

function labelsToggle(): HTMLElement {
  const lab = h('input', { type: 'checkbox', checked: state.showLabels });
  lab.addEventListener('change', () => { state.showLabels = lab.checked; state.emit('style'); });
  return h('label', { class: 'inline', style: 'margin-top:8px' }, lab, 'Show hole labels');
}

function secondaryControls(opts: { value: string; label: string }[]): HTMLElement {
  const wrap = h('div');
  const on = h('input', { type: 'checkbox', checked: !!state.secondary });
  on.addEventListener('change', () => {
    if (on.checked) {
      const fields = state.fields();
      const cand = fields.find((f) => f.kind === 'numeric' && f.ref !== state.colorBy) ?? fields.find((f) => f.ref !== state.colorBy);
      state.secondary = cand?.ref ?? null;
    } else state.secondary = null;
    renderDisplay();
    if (state.tool === 'model') modelPanel.render();
    state.emit('style');
  });
  wrap.append(h('label', { class: 'inline' }, on, 'Show secondary data'));
  if (state.secondary) {
    wrap.append(
      h('div', { class: 'hint explain' }, 'Drawn as a thinner strip beside each hole in 3D and on the left of each hole on sections. It has its own colours below.'),
      field('Secondary data shows', select(opts, state.secondary, (v) => { state.secondary = v || null; renderDisplay(); if (state.tool === 'model') modelPanel.render(); state.emit('style'); })),
      styleEditor(state.secondary),
    );
  }
  return wrap;
}

/** Colour editor for one field: categorical colours, or smooth ramp / user cut-offs for numbers. */
function styleEditor(ref: string): HTMLElement {
  const host = h('div', { class: 'style-editor' });
  const render = () => {
    host.replaceChildren();
    const p = state.project;
    const f = state.field(ref);
    if (!p || !f) return;
    const upd = () => { state.touch(); state.emit('style'); renderLegendAll(); };
    if (f.kind === 'categorical') {
      const map = (p.style.categoryColors[ref] ??= {});
      host.append(h('div', { class: 'style-cats' }, ...state.categories(ref).slice(0, 40).map((c) => {
        const inp = h('input', { type: 'color', value: map[c] ?? '#999999' });
        inp.addEventListener('input', () => { map[c] = inp.value; upd(); });
        return h('label', { class: 'cat-row' }, inp, h('span', null, c));
      })));
      return;
    }
    const st = (p.style.numericRanges[ref] ??= { min: 0, max: 1, log: false, ramp: 'geo' });
    const classes = st.mode === 'classes';
    host.append(h('div', { class: 'seg small' },
      h('button', { class: classes ? '' : 'active', onclick: () => { st.mode = 'ramp'; render(); upd(); } }, 'Smooth colours'),
      h('button', { class: classes ? 'active' : '', onclick: () => { state.materials(ref); render(); upd(); } }, 'My cut-offs'),
    ));
    if (!classes) {
      const logCb = h('input', { type: 'checkbox', checked: st.log });
      logCb.addEventListener('change', () => { st.log = logCb.checked; upd(); });
      host.append(
        h('div', { class: 'ramp-picker' }, ...RAMP_NAMES.map((r) => h('button', { class: `ramp ${st.ramp === r ? 'active' : ''}`, title: r, style: `background:${rampCss(r)}`, onclick: () => { st.ramp = r as RampName; render(); upd(); } }))),
        h('div', { class: 'row2' }, field('Min', numInput(st.min, (v) => { st.min = v; upd(); })), field('Max', numInput(st.max, (v) => { st.max = v; upd(); }))),
        h('label', { class: 'inline', title: 'Spreads low and medium grades across more of the colour bar' }, logCb, 'Log scale'),
      );
      return;
    }
    host.append(classEditor(ref));
  };
  render();
  return host;
}

function renderLegendAll() {
  const a = document.getElementById('plan-legend');
  const b = document.getElementById('three-legend');
  const b2 = document.getElementById('three-legend2');
  if (a) renderLegend(a, state.colorBy);
  const meta = state.modelMeta;
  if (b) renderLegend(b, meta ? meta.field : state.colorBy, meta ? `Model · ${state.field(meta.field)?.label ?? ''}` : undefined);
  if (b2) {
    if (state.holesShowOther) renderLegend(b2, state.holeField, `Drill holes · ${state.field(state.holeField)?.label ?? ''}`);
    else { const sf = state.holesVisible() ? state.stripField : null; renderLegend(b2, sf, sf ? `Secondary · ${state.field(sf)?.label ?? ''}` : undefined); }
  }
}

// ---------- Welcome / projects ----------
async function renderWelcome() {
  clear(welcome);
  const list = await listProjects();
  welcome.append(
    h('div', { class: 'welcome-card' },
      h('div', { class: 'welcome-hero' },
        h('h1', null, 'Your drillholes, in 3D, in seconds.'),
        h('p', null, 'Drop in collars, surveys, assays and logging. See holes on the map, in 3D and on sections, calculate intercepts, and build an indicative geology or grade model, all inside your browser.'),
        h('ul', { class: 'promise' },
          h('li', null, h('b', null, 'No upload. '), 'Files are read on this computer and never leave it.'),
          h('li', null, h('b', null, 'No login. '), 'Projects are kept in this browser; export a project file any time.'),
          h('li', null, h('b', null, 'Works offline. '), 'Basemaps are optional and off by default.'),
          h('li', null, h('b', null, 'Open source. '), 'The code is free to read and reuse on ', h('a', { href: GITHUB_URL, target: '_blank', rel: 'noopener' }, 'GitHub'), '.'),
        ),
        h('div', { class: 'btn-row big' },
          h('button', { class: 'btn primary', onclick: () => openImport() }, '⇪ Import my data'),
          h('button', { class: 'btn', onclick: () => void loadDemo() }, '▶ Explore demo project'),
          h('button', { class: 'btn', onclick: () => void openProjectFile() }, 'Open project file…'),
        ),
        welcomeFooter(),
      ),
      list.length ? h('div', { class: 'recent' }, h('h3', null, 'Recent projects on this computer'), ...list.slice(0, 8).map((s) =>
        h('div', { class: 'recent-row' },
          h('button', { class: 'link', onclick: () => void openProject(s.id) }, s.name),
          h('span', { class: 'hint' }, `${s.holes} holes · ${new Date(s.updated).toLocaleDateString()}`),
          h('button', { class: 'icon-btn', title: 'Delete', onclick: async () => { if (confirm(`Delete "${s.name}" from this browser?`)) { await deleteProject(s.id); void renderWelcome(); } } }, '🗑'),
        ))) : null,
    ),
  );
}

function welcomeFooter(): HTMLElement {
  const gh = h('a', { class: 'foot-link', href: GITHUB_URL, target: '_blank', rel: 'noopener' });
  gh.innerHTML = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg><span>Open source on GitHub</span>';
  return h('div', { class: 'welcome-foot' }, gh, h('span', { class: 'dot' }, '·'), h('a', { class: 'foot-link', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener' }, '☕ Support the project'));
}

async function loadDemo() {
  const p = buildDemoProject();
  await saveProject(p);
  state.setProject(p);
  toast('Demo project loaded. Try the 3D view, or Compare on the right', 'ok');
}

async function openProject(id: string) {
  const p = await loadProject(id);
  if (!p) { toast('Project not found', 'error'); return; }
  state.setProject(p);
}

async function openProjectFile() {
  const [f] = await pickFiles('.json,.coreline.json,.dhs.json', false);
  if (!f) return;
  try {
    const p = await deserialiseProject(f);
    await saveProject(p);
    state.setProject(p);
  } catch (e) {
    toast(e instanceof Error ? e.message : 'Could not open file', 'error');
  }
}

async function showProjects() {
  const list = await listProjects();
  const body = h('div', { class: 'proj-list' },
    ...list.map((s) => h('div', { class: 'recent-row' },
      h('button', { class: 'link', onclick: () => { void openProject(s.id); close(); } }, s.name),
      h('span', { class: 'hint' }, `${s.holes} holes · ${new Date(s.updated).toLocaleString()}`),
      h('button', { class: 'icon-btn', title: 'Delete', onclick: async () => { if (confirm(`Delete "${s.name}" from this browser?`)) { await deleteProject(s.id); close(); if (state.project?.id === s.id) state.setProject(null); void showProjects(); } } }, '🗑'),
    )),
    list.length ? null : h('div', { class: 'hint' }, 'No saved projects yet.'),
  );
  const close = modal('Projects on this computer', body, [
    { label: 'Open project file…', onClick: () => void openProjectFile() },
    { label: 'Load demo', onClick: () => void loadDemo() },
    { label: 'Home screen', primary: true, onClick: () => { state.setProject(null); } },
  ]);
}

function fmtM(m: number): string {
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

function logoSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '22');
  svg.setAttribute('height', '22');
  svg.innerHTML = '<path d="M3 6l9-4 9 4-9 4z" fill="#f5c542"/><path d="M3 10l9 4 9-4" stroke="#4fa3e0" stroke-width="1.6" fill="none"/><path d="M3 14l9 4 9-4" stroke="#7d8a99" stroke-width="1.6" fill="none"/><path d="M12 10v12" stroke="#e07b53" stroke-width="2.2"/>';
  return svg;
}

// ---------- Wiring ----------
state.on('project', () => {
  const has = !!state.project;
  document.body.classList.toggle('has-project', has);
  if (!has) { projectTitle.textContent = ''; void renderWelcome(); return; }
  placing = false;
  plan.onPlace = null;
  renderSidebar();
  renderLegendAll();
  setTool(state.tool === 'plan' ? 'model' : state.tool);
});
/** Re-render a panel unless the user is typing or picking a colour in it. */
const idle = (el: Element | null) => !el || !el.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement);
state.on('style', () => {
  renderLegendAll();
  if (idle(document.getElementById('materials-host'))) renderMaterials();
  if ((state.tool === 'compare' || state.tool === 'layout') && idle(toolPanel)) renderTool();
});
state.on('model', () => {
  renderDisplay(); renderMine(); renderLegendAll(); syncShell();
  if ((materialRef() ?? '') !== materialsFor) renderMaterials();
  if (state.tool !== 'model') renderTool();
});
state.on('view', () => { renderDisplay(); renderMine(); renderLegendAll(); if (state.tool === 'model') modelPanel.render(); });
state.on('mine', () => { renderMine(); renderTool(); });
state.on('structures', () => { if (!(document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'color')) renderStructuresPanel(); });
state.on('level', () => { if (state.tool && state.tool !== 'model') renderTool(); });
state.on('selection', () => {
  if (state.selectedHole && state.activeView === 'data') data.render();
});

// Global drag & drop: drop files anywhere to import
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length || (e.target as HTMLElement).closest('.dropzone')) return;
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  const layerFiles = files.filter((f) => isLayerFile(f.name));
  if (layerFiles.length) { void importLayerFiles(layerFiles); if (layerFiles.length === files.length) return; }
  const rest = files.filter((f) => !isLayerFile(f.name));
  if (rest.length === 1 && rest[0].name.endsWith('.json')) {
    void deserialiseProject(rest[0]).then(async (p) => { await saveProject(p); state.setProject(p); }).catch((err: unknown) => toast(String(err), 'error'));
  } else openImport(rest);
});

try { const v = localStorage.getItem('dhs.view'); if (v && VIEWS.some((x) => x.key === v && !x.tool)) state.activeView = v; } catch { /* ignore */ }
document.body.classList.remove('has-project');
void renderWelcome();
// Reopen the most recent project
void listProjects().then((l) => { if (l.length && !state.project) void openProject(l[0].id); });
