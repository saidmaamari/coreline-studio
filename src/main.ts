import './styles.css';
import { initTheme, setThemePref, themePref, onThemeChange, type ThemePref } from './ui/theme';

initTheme();
import { buildDemo, DEMO_VERSION } from './demo/load';
import { deleteProject, deserialiseProject, listProjects, loadProject, newId, serialiseProject, type ProjectSummary } from './store/db';
import { state, type ModelEntry } from './state';
import { ask, clear, download, dropQuestions, h, modal, pickFiles, toast } from './ui/dom';
import { bindDeleteKeys } from './ui/remove';
import { areaKey } from './core/arrange';
import { ANY_FILE, openFiles, openImport, pickTables } from './ui/importer';
import { pickLayerFiles, pickSolids } from './ui/layersPanel';
import { renderLegend } from './ui/legend';
import { ModelPanel } from './ui/modelPanel';
import { DataView, type Section as DataPage } from './views/data';
import { reportOn } from './views/modelReport';
import { LogView } from './views/log';
import { PlanView } from './views/plan';
import { SectionView } from './views/section';
import { ThreeView } from './views/three3d';
import type { Project, ToolKey } from './core/types';
import { openBlockImport } from './ui/blockImport';
import { openCalcField } from './ui/calcField';
import { cursor } from './ui/cursor';
import { icon, type IconName } from './ui/icons';
import { askArea } from './ui/areaDepth';
import { LayerTree } from './ui/layerTree';
import { LevelBar } from './ui/levelBar';
import { menu } from './ui/menu';
import { showModes, type Mode } from './ui/modes';
import { Ribbon } from './ui/ribbon';
import { looks, openSettings } from './ui/settings';
import { tip } from './ui/tip';
import { comparePanel, exportPlanned, fillArea, placeHole, planDefaults, planPanel, saveDigPlan, type ToolHost } from './ui/toolPanels';
import { CompareView } from './views/compareView';
import { LayoutView } from './layout/view';

const plan = new PlanView();
const three = new ThreeView();
const section = new SectionView();
const log = new LogView();
const data = new DataView();
const modelPanel = new ModelPanel();
const compareView = new CompareView();
const layout = new LayoutView();
const levelBar = new LevelBar();

/** `tool`: a screen that belongs to one tool, so its tab only shows while that tool is open. */
const VIEWS: { key: string; label: string; icon: IconName; el: HTMLElement; activate: () => void; tool?: ToolKey }[] = [
  { key: 'map', label: 'Map', icon: 'map', el: plan.el, activate: () => plan.invalidate() },
  { key: '3d', label: '3D', icon: 'cube', el: three.el, activate: () => three.activate() },
  { key: 'section', label: 'Section', icon: 'crosscut', el: section.el, activate: () => section.activate() },
  { key: 'log', label: 'Hole log', icon: 'log', el: log.el, activate: () => log.activate() },
  { key: 'data', label: 'Data', icon: 'table', el: data.el, activate: () => data.activate() },
  { key: 'compare', label: 'Comparison', icon: 'compare', el: compareView.el, activate: () => compareView.activate(), tool: 'compare' },
];
const TOOL_NAMES: Record<ToolKey, string> = { plan: 'Place holes', model: 'Build a model', compare: 'Compare' };

const app = document.getElementById('app')!;
const tabBar = h('nav', { class: 'tabs', role: 'tablist' });
const viewHost = h('div', { class: 'views' });
const welcome = h('div', { class: 'welcome' });
const projectTitle = h('span', { class: 'pt-name' }, '');
const projectBtn = h('button', { class: 'project-btn project-only', title: 'Switch, open or save a project', onclick: () => menu(projectBtn, [
  { label: 'Projects on this computer', icon: 'folder', run: () => void showProjects() },
  { label: 'Open a project file', icon: 'importData', run: () => void openProjectFile() },
  { label: 'Save to a file', hint: 'Everything, to open on any computer', icon: 'save', run: () => exportProject() },
  { label: 'Project settings', icon: 'settings', run: () => settings() },
]) }, projectTitle, icon('down', 12));

const GITHUB_URL = 'https://github.com/saidmaamari/coreline-studio';

/** Ko-fi-style Support button. A plain link to our own /support page: no third-party script runs in the app. */
function supportButton(): HTMLElement {
  const a = h('a', { class: 'support-btn', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener', title: 'Coreline Studio is free. If it helps you, you can support it (opens a new tab).' });
  a.innerHTML = '<svg class="cup" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 7.5h13.5v6.2A5.3 5.3 0 0 1 11.2 19H8.3A5.3 5.3 0 0 1 3 13.7Z" fill="#fff" stroke="#1f2a37" stroke-width="1.6" stroke-linejoin="round"/><path d="M16.5 9.2h1.6a2.7 2.7 0 0 1 0 5.4h-1.8" fill="none" stroke="#1f2a37" stroke-width="1.6"/><path d="M9.75 16.2s-3.1-1.9-3.1-3.9a1.6 1.6 0 0 1 3.1-.6 1.6 1.6 0 0 1 3.1.6c0 2-3.1 3.9-3.1 3.9Z" fill="#ff5e5b"/></svg><span>Support</span>';
  return a;
}

function saveBadge(): HTMLElement {
  const el = h('span', { class: 'save-badge project-only', role: 'status', 'aria-live': 'polite' });
  let warned = false; // once per run of failures, not on every edit
  const sync = () => {
    const st = state.saveStatus;
    el.className = `save-badge project-only ${st}`;
    el.textContent = st === 'saving' ? 'Saving…' : st === 'error' ? '⚠ Not saved' : '✓ Saved';
    el.title = st === 'error' ? `${state.saveProblem ?? 'Could not save to this browser.'} Use Save to file to keep a copy` : 'Your data, colours and models are saved automatically in this browser';
  };
  state.on('save', () => {
    sync();
    if (state.saveStatus === 'saved') warned = false;
    if (state.saveStatus !== 'error' || warned) return;
    warned = true;
    toast(`Not saved. ${state.saveProblem} Your latest work will be lost when you close this tab, so save it to a file.`, 'error', 20000, { label: 'Save to file', run: exportProject });
  });
  sync();
  return el;
}

function exportProject() {
  const p = state.project;
  if (!p) return;
  state.snapshotInto(p);
  download(`${p.name.replace(/[^\w\- ]+/g, '').trim() || 'project'}.coreline.json`, serialiseProject(p));
  toast('Project saved to a file. Open it later from the project name, top left', 'ok');
}

function themeButton(): HTMLButtonElement {
  const order: ThemePref[] = ['system', 'light', 'dark'];
  const text: Record<ThemePref, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };
  const paths: Record<ThemePref, string> = {
    system: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
    light: '<circle cx="12" cy="12" r="4.5" fill="currentColor"/><g stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8"/></g>',
    dark: '<path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" fill="currentColor"/>',
  };
  const b = h('button', { class: 'icon-btn theme-btn' });
  const sync = () => {
    const p = themePref();
    b.innerHTML = `<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true">${paths[p]}</svg>`;
    b.title = `Theme: ${text[p]}. Click to change`;
    b.setAttribute('aria-label', `Theme: ${text[p]}`);
  };
  b.addEventListener('click', () => { setThemePref(order[(order.indexOf(themePref()) + 1) % order.length]); sync(); });
  onThemeChange(sync);
  sync();
  return b;
}
const settings = (page?: 'project' | 'levels' | 'defaults' | 'look') => openSettings(() => { projectTitle.textContent = state.project?.name ?? ''; planDefaults(); renderTool(); }, page);

// ---------- Ribbon ----------
const view = () => state.activeView;
const needHoles = () => (state.project?.collars.length ? null : 'Import some drill holes first.');
/** Slices work on anything with a place in the ground. */
const needData = () => (state.extent() ? null : 'Add some data first.');
const needPage = () => (layout.shown ? null : 'Open a layout first: the tabs are at the bottom, next to Model.');
const onPage = (id: Parameters<typeof layout.insert>[0], label: string, what: string, ico: IconName) => ({ id: `put-${id}`, label, what, icon: ico, run: () => layout.insert(id), on: () => layout.placing?.type === id, off: needPage });
const showData = (p: DataPage) => { setView('data'); data.open(p); ribbon.sync(); };
const dataTool = (id: DataPage, label: string, what: string, ico: IconName) => ({ id: `data-${id}`, label, what, icon: ico, run: () => showData(id), on: () => view() === 'data' && data.page_ === id, off: needHoles });
const toggleTool = (t: ToolKey) => () => setTool(state.tool === t && toolOnScreen() ? null : t);
const toolLit = (t: ToolKey) => () => state.tool === t && toolOnScreen();
const look = (id: Parameters<typeof three.viewPreset>[0], label: string, what: string, ico: IconName) => ({ id: `cam-${id}`, label, what, icon: ico, run: () => { setView('3d'); requestAnimationFrame(() => three.viewPreset(id)); } });
const compareTool = { id: 'compare', label: 'Compare', what: 'Any two models side by side, with exact volumes for one area and level. You choose which is which.', icon: 'compare' as const, run: toggleTool('compare'), on: toolLit('compare') };
const digTool = { id: 'dxf', label: 'Dig plan DXF', what: 'Dig blocks for the surveyors and shovels, in mine coordinates, with volume and grade on each.', icon: 'digplan' as const, run: saveDigPlan, off: () => (!state.areas.length ? 'Draw an area first.' : !state.picked ? 'Pick a bench or flitch in the bar below first.' : null) };

const ribbon = new Ribbon([
  { id: 'project', label: 'Project', groups: [
    { label: 'Import', tools: [
      { id: 'table', label: 'CSV, Excel', what: 'Open .csv, .txt, .tsv or .xlsx files, then choose what each one is and which columns to use.', icon: 'fileCsv', run: () => void pickTables() },
      { id: 'dxf-in', label: 'DXF', what: 'Open lines, polylines and faces from .dxf files.', icon: 'fileDxf', run: () => void pickLayerFiles('.dxf') },
      { id: 'tif', label: 'GeoTIFF', what: 'Open an elevation grid or an image from .tif files.', icon: 'fileTif', run: () => void pickLayerFiles('.tif,.tiff') },
    ] },
    { label: 'File', tools: [
      { id: 'save', label: 'Save to file', what: 'Everything in one file you can open on any computer. Your work is also saved in this browser as you go.', icon: 'save', run: () => exportProject() },
      { id: 'projects', label: 'Projects', what: 'Open another project, or start again.', icon: 'folder', run: () => void showProjects() },
    ] },
    { label: 'Set up', tools: [{ id: 'settings', label: 'Settings', what: 'Coordinate system, benches and flitches, hole and dig block names, theme.', icon: 'settings', run: () => settings() }] },
  ] },
  { id: 'explore', label: 'Explore', groups: [
    { label: 'Slice', tools: [
      { id: 'draw', label: 'Draw section', what: 'Drag a line across the map to cut a cross-section.', icon: 'section', run: () => { setView('map'); setTimeout(() => { plan.startDraw(); ribbon.sync(); }, 60); }, on: () => plan.drawing, off: needData },
      { id: 'level', label: 'Level plan', what: 'A flat slice through the holes and blocks at the level picked below.', icon: 'level', run: () => { setView('section'); section.show('level'); ribbon.sync(); }, on: () => view() === 'section' && section.shown === 'level', off: needData },
      { id: 'log', label: 'Hole log', what: 'Every column of one hole, drawn down its length.', icon: 'log', run: () => setView('log'), on: () => view() === 'log', off: needHoles },
    ] },
    { label: 'Understand', tools: [
      dataTool('data', 'Tables', 'See, check and edit the imported data.', 'table'),
      dataTool('intercepts', 'Intercepts', 'Runs above a cut-off, such as 12 m at 1.2 %.', 'intercept'),
      dataTool('analysis', 'Statistics', 'Which rocks carry the grade, and how values are spread.', 'chart'),
      dataTool('structures', 'Structures', 'Oriented core to true dip, with a stereonet.', 'stereonet'),
      dataTool('qaqc', 'QA/QC', 'Standards, blanks and duplicates: can the lab be trusted?', 'qaqc'),
    ] },
    { label: 'Calculate', tools: [{ id: 'calc', label: 'New column', what: 'Make a column from a formula, a metal equivalent or a grouping.', icon: 'formula', run: () => openCalcField(), off: () => needHoles() ?? (state.project?.tables.length ? null : 'Import assays or logging first.') }] },
  ] },
  { id: 'model', label: 'Model', groups: [
    { label: 'Import', tools: [
      { id: 'blocks', label: 'Block model', what: 'Open a block model saved as .csv, with all its data. Leapfrog, Datamine, Surpac and Vulcan can all save one.', icon: 'reserve', run: () => { state.into = null; void openBlockImport(); } },
      { id: 'solids', label: 'Solids', what: 'Open closed solids from .dxf or .obj and measure them as a block model, with exact volumes.', icon: 'fileDxf', run: () => { state.into = null; void pickSolids(); } },
    ] },
    { label: 'From your holes', tools: [
      { id: 'build', label: 'Build model', what: 'Estimate grades and rock types from drill holes, on one set of blocks.', icon: 'model', run: toggleTool('model'), on: toolLit('model'), off: needHoles },
    ] },
    { label: 'Check', tools: [{ ...dataTool('models', 'Volumes', 'Volume and grade of every material in one model, bench by bench.', 'table'), off: () => (state.builtModels().length ? null : 'Import or build a block model first.') }, compareTool] },
  ] },
  { id: 'mine', label: 'Mine', groups: [ // in the order the work is done
    { label: 'Plan', tools: [
      { id: 'plan', label: 'Place holes', what: 'Click the map to plan new holes, and drag them to move.', icon: 'drill', run: toggleTool('plan'), on: toolLit('plan') },
      { id: 'fill', label: 'Fill area', what: 'Draw an outline and fill it with an evenly spaced pattern.', icon: 'pattern', run: () => { setTool('plan'); host.setPlacing(false); void fillArea(host); } },
      { id: 'csv', label: 'Holes CSV', what: 'Collar and survey files of the planned holes, for the rig or your database.', icon: 'csv', run: exportPlanned, off: () => (state.planned.length ? null : 'Place some holes first.') },
    ] },
    { label: 'Drill', tools: [
      { id: 'results', label: 'Import holes', what: 'Bring in drilled holes: collars, surveys, logging and lab results from .csv or .xlsx. New lab columns are added beside the old ones.', icon: 'importData', run: () => void pickTables() },
    ] },
    { label: 'Model', tools: [{ id: 'build-gc', label: 'Build model', what: 'Estimate grades and rock types from drill holes.', icon: 'model', run: toggleTool('model'), on: toolLit('model'), off: needHoles }, { ...compareTool, label: 'Compare' }] },
    { label: 'Dig', tools: [
      { id: 'area', label: 'Draw area', what: 'Outline a dig block and give it a top and a bottom. Volumes and grades are worked out inside it.', icon: 'area', run: () => void host.drawArea() },
      digTool,
    ] },
  ] },
  { id: 'layout', label: 'Layout', groups: [
    { label: 'Page', tools: [
      { id: 'lay-new', label: 'New layout', more: true, what: 'A new page: two models with a table, one map, or blank.', icon: 'sheet', run: (b) => layout.startMenu(b) },
      { id: 'lay-fit', label: 'Fit page', what: 'Show the whole page.', icon: 'fit', run: () => layout.fit(), off: needPage },
    ] },
    { label: 'Add to the page', tools: [
      onPage('map', 'Map', 'A map frame. Choose its model, scale and what it shows.', 'map'),
      onPage('text', 'Text', 'A title or note. It can fill in the level, scale or date by itself.', 'text'),
      onPage('legend', 'Legend', 'Colours and names of the materials. You can write your own names.', 'legend'),
      onPage('scale', 'Scale', 'A scale bar, the scale in numbers, or both.', 'ruler'),
      onPage('north', 'North arrow', 'In three styles.', 'compass'),
      onPage('table', 'Table', 'Volumes and grades of one model, or both compared.', 'table'),
      { id: 'put-picture', label: 'Picture', more: true, what: 'The 3D view, the section, or a logo from a file.', icon: 'image', run: (b) => layout.insertPicture(b), off: needPage },
      onPage('frame', 'Frame', 'A box to group things on the page.', 'frame'),
    ] },
    { label: 'Save', tools: [
      { id: 'pdf', label: 'PDF', what: 'Save this page as a PDF at true size.', icon: 'pdf', run: () => void layout.save('pdf'), off: needPage },
      { id: 'png', label: 'Image', what: 'Save this page as a picture.', icon: 'photo', run: () => void layout.save('png'), off: needPage },
    ] },
    { label: 'Field and screen', tools: [digTool, { id: 'shot', label: 'Save view', what: 'Save what you see in the 3D or Section view as a picture.', icon: 'camera', run: () => (view() === 'section' ? section.exportPng() : three.screenshot()), off: () => (!layout.shown && (view() === '3d' || view() === 'section') ? null : 'Open the 3D or Section view first.') }] },
  ] },
  { id: 'view', label: 'View', groups: [
    { label: 'Look from', tools: [
      look('iso', 'Angle', 'From a corner, to see depth.', 'iso'), look('top', 'Top', 'Straight down, like a plan.', 'top'),
      look('south', 'North', 'Standing in the south, facing north.', 'north'), look('west', 'East', 'Standing in the west, facing east.', 'east'),
      { ...look('section', 'Along section', 'Straight at your drawn section.', 'along'), off: () => (state.section ? null : 'Draw a section first.') },
    ] },
    { label: 'Show', tools: [
      { id: 'fit', label: 'Fit', what: 'Bring everything back into view.', icon: 'fit', run: () => { if (view() === '3d') three.fit(); else if (view() === 'section') section.fit(); else { setView('map'); setTimeout(() => plan.fit(), 60); } } },
      { id: 'corridor', label: 'Section only', what: 'In 3D, hide everything outside the section corridor.', icon: 'corridor', run: () => { setView('3d'); three.setCorridor(!three.corridor); ribbon.sync(); syncModes(); }, on: () => three.corridor, off: () => (state.section ? null : 'Draw a section first.') },
      { id: 'names', label: 'Hole names', what: 'Show or hide the name at each collar.', icon: 'label', run: () => { state.showLabels = !state.showLabels; state.emit('style'); }, on: () => state.showLabels },
    ] },
    { label: 'Background', tools: [
      { id: 'basemap', label: 'Map', more: true, what: 'Satellite or street map behind your data. Off until you switch it on. The pictures come from Esri or OpenStreetMap, who can see which area you are looking at, but not your holes or grades.', icon: 'basemap', on: () => plan.basemap !== 'none',
        run: (b) => { if (!plan.canBasemap) { toast('Set the coordinate system first', 'info'); settings('project'); return; } menu(b, ([['none', 'None'], ['imagery', 'Satellite'], ['osm', 'Street map']] as const).map(([k, label]) => ({ label, on: plan.basemap === k, run: () => { setView('map'); plan.setBasemap(k); ribbon.sync(); } }))); } },
      { id: 'exag', label: 'Stretch', more: true, what: 'Stretch 3D heights so flat ground is easier to read.', icon: 'stretch', on: () => three.getExag() !== 1,
        run: (b) => menu(b, [1, 1.5, 2, 3, 5].map((v) => ({ label: v === 1 ? 'True scale' : `${v} times`, on: three.getExag() === v, run: () => { setView('3d'); three.setExag(v); ribbon.sync(); } }))) },
    ] },
  ] },
]);
ribbon.tabs.classList.add('project-only');
ribbon.strip.classList.add('project-only');
const header = h('header', { class: 'topbar' },
  h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, logoSvg()), h('span', { class: 'brand-name' }, 'Coreline Studio')),
  projectBtn,
  saveBadge(),
  ribbon.tabs,
  h('span', { class: 'spacer' }),
  h('span', { class: 'privacy', title: 'All files are read and processed in this browser. Nothing is uploaded. If you switch on a map background, its provider can see the area you look at. Projects are saved in this browser\'s local storage on this computer.' }, 'Stays on this computer'),
  supportButton(),
  themeButton(),
  tip(h('button', { class: 'icon-btn gear project-only', onclick: () => settings() }, icon('settings', 22)), 'Settings', 'Coordinate system, benches and flitches, names and defaults, theme.'),
);

const tree = new LayerTree({
  addFiles: (layer) => void pickFiles(ANY_FILE, true).then((f) => { if (f.length) return openFiles(f, showFromFile, layer); }).catch(failed),
  drawArea: (layer) => void drawArea(layer), buildModel: (id) => { modelPanel.edit(id); setTool('model'); }, report: (id) => { reportOn(id); showData('models'); },
  modelLook: (p) => three.modelLook(p),
  topo: (v) => { if (v !== undefined) three.setTopo(v); return three.topoShown; },
});
const toolBody = h('div', { class: 'tool-scroll' });
const toolTitle = h('b');
const toolPanel = h('aside', { class: 'tool-panel', 'aria-label': 'Tool settings' },
  h('div', { class: 'tool-bar' }, toolTitle, h('button', { class: 'icon-btn', title: 'Close', 'aria-label': 'Close this tool', onclick: () => setTool(null) }, icon('close', 16))), toolBody);
const main = h('main', { class: 'main' }, tabBar, h('div', { class: 'stage' }, viewHost, toolPanel));
app.append(header, ribbon.strip, // The left panel owns its full height; the tabs and the bottom bar sit beside it, under the views.
  h('div', { class: 'body' }, tree.el, h('div', { class: 'work' }, main, layout.el, layout.tabs, levelBar.el), welcome));
layout.tabs.classList.add('project-only');
levelBar.el.classList.add('project-only');
levelBar.onSettings = () => settings('project');
levelBar.onCut = () => { if (!layout.shown && state.activeView !== '3d') setView('3d'); };
plan.onStopPlacing = () => host.setPlacing(false);
plan.onDrawing = () => ribbon.sync();
section.onDraw = () => { setView('map'); setTimeout(() => plan.startDraw(), 60); };
looks.names = looks.names;

// The layer panel can be put away for more room; on a small screen it starts that way.
const small = () => innerWidth <= 900;
const layersBtn = tip(h('button', { class: 'icon-btn panel-toggle', onclick: () => showLayers(document.body.classList.contains('layers-off')) }, icon('panel', 20)), 'Layers', 'Show or hide the layer panel.');
function showLayers(on: boolean, keep = true) {
  if (on && small() && state.project && toolOnScreen()) setTool(null); // one panel at a time on a small screen
  document.body.classList.toggle('layers-off', !on);
  layersBtn.setAttribute('aria-pressed', String(on));
  if (keep) { try { localStorage.setItem('cs.layers', on ? '1' : '0'); } catch { /* storage may be blocked */ } }
  if (state.project && !layout.shown) requestAnimationFrame(() => VIEWS.find((v) => v.key === state.activeView)?.activate());
}
tabBar.append(layersBtn);
{ let kept: string | null = null; try { kept = localStorage.getItem('cs.layers'); } catch { /* storage may be blocked */ } showLayers(kept ? kept === '1' : !small(), false); }

for (const v of VIEWS) {
  viewHost.append(v.el);
  tabBar.append(h('button', { class: 'tab', role: 'tab', 'data-key': v.key, onclick: () => setView(v.key) }, icon(v.icon, 20), v.label));
}

const modes = h('div', { class: 'modes', role: 'group', 'aria-label': 'Switched on now' });
tabBar.append(modes);
let modesDue = 0;
/** Everything that changes the picture, each with a way out. */
function syncModes() {
  cancelAnimationFrame(modesDue);
  modesDue = requestAnimationFrame(() => {
    const out: Mode[] = [], m = state.activeModel(), s = state.picked;
    if (state.tool && !wide(state.activeView)) out.push({ label: TOOL_NAMES[state.tool], out: 'Close this tool', leave: () => setTool(null) });
    if (m?.visible && m.result) out.push({ label: `${m.name}, ${m.meta?.label ?? ''}`, out: 'Hide this block model', leave: () => state.showModel(null) });
    if (s) out.push({ label: `Level ${s.lo} to ${s.hi} m`, out: 'Show all levels', leave: () => state.clearSlice() });
    if (s && state.cut.on) out.push({ label: '3D cut', out: 'Stop cutting the 3D view', leave: () => { state.cut.on = false; state.emit('level'); } });
    if (three.corridor) out.push({ label: 'Section only', out: 'Show everything in 3D again', leave: () => { three.setCorridor(false); ribbon.sync(); syncModes(); } });
    for (const q of state.holeSets) if (state.hiddenSets.has(q.id) && state.setCount(q.id)) out.push({ label: `${q.name} hidden`, action: 'Show', out: `Show ${q.name}`, leave: () => state.setHolesShown(true, q.id) });
    const gone = state.areas.filter((a) => a.hidden);
    if (gone.length) out.push({ label: gone.length === 1 ? `${gone[0].name} hidden` : `${gone.length} areas hidden`, action: 'Show', out: 'Show these areas', leave: () => state.setAreasShown(true) });
    const off = state.mapLayers.filter((l) => !l.visible);
    if (off.length) out.push({ label: off.length === 1 ? `${off[0].name} hidden` : `${off.length} layers hidden`, action: 'Show', out: 'Show these layers', leave: () => off.forEach((l) => state.updateMapLayer(l.id, { visible: true })) });
    if (m?.visible && [...state.hiddenClasses].some((k) => k.startsWith(`${m.meta?.field}|`))) out.push({ label: 'Some materials hidden', action: 'Show', out: 'Show every material', leave: () => { state.hiddenClasses.clear(); state.touch(); state.emit('style'); } });
    showModes(modes, out, () => { setTool(null); three.setCorridor(false); state.resetView(); if (state.activeView === '3d') three.viewPreset('iso'); else if (state.activeView === 'map') plan.fit(); });
  });
}
for (const e of ['project', 'model', 'level', 'view', 'style', 'layers', 'tool', 'section', 'mine', 'arrange'] as const) state.on(e, syncModes);

/** Data and Hole log use the full width, so the tool panel steps aside there. */
const wide = (key: string) => key === 'data' || key === 'log';
const toolOnScreen = () => state.tool !== null && !wide(state.activeView);

function setView(key: string) {
  const v = VIEWS.find((x) => x.key === key && (!x.tool || x.tool === state.tool)) ?? VIEWS[0];
  if (layout.shown) layout.show(null);
  state.activeView = v.key;
  cursor.set(null);
  for (const x of VIEWS) x.el.classList.toggle('active', x === v);
  tabBar.querySelectorAll<HTMLElement>('.tab').forEach((b) => {
    const x = VIEWS.find((q) => q.key === b.dataset.key)!;
    b.classList.toggle('active', x === v);
    b.setAttribute('aria-selected', String(x === v));
    b.classList.toggle('hidden', !!x.tool && x.tool !== state.tool);
  });
  syncShell(); syncModes();
  requestAnimationFrame(() => { v.activate(); ribbon.sync(); });
  try { localStorage.setItem('dhs.view', v.key); } catch { /* storage may be blocked */ }
}

function syncShell() {
  toolPanel.classList.toggle('hidden', !toolOnScreen());
  levelBar.setLevels(!wide(state.activeView) || (state.activeView === 'data' && data.page_ === 'models'));
  ribbon.sync();
}

function setTool(t: ToolKey | null) {
  const was = state.tool;
  state.tool = t;
  if (t && small()) showLayers(false, false);
  if (t === 'plan') {
    placing = true;
    // Show what the holes are being planned against.
    if (!state.model) { const m = state.models.find((x) => x.imported); if (m) { state.showModel(m.id); lent = m.id; } }
  } else if (lent) { const id = lent; lent = null; if (state.activeModelId === id) state.showModel(null); } // put the picture back as it was
  plan.onPlace = t === 'plan' && placing ? placeHole : null;
  plan.syncCursor();
  if (t !== was) state.touch();
  state.emit('tool');
  renderTool();
  const here = VIEWS.find((v) => v.key === state.activeView);
  if (t === 'compare') setView('compare');
  else if (t === 'plan') setView('map');
  else if ((t && wide(state.activeView)) || here?.tool) setView('map');
  else setView(state.activeView);
}

let placing = false;
/** Model that Place holes switched on by itself. */
let lent: string | null = null;
/** Draw an outline on the map, and put it in one of the user's layers or in none. */
async function drawArea(layer: string | null) {
  const back = state.activeView;
  const o = await host.drawOutline();
  if (o && state.project) {
    const list = (state.project.areas ??= []);
    let n = list.length + 1;
    while (list.some((a) => a.name === `Area ${n}`)) n++;
    const z = await askArea(`Area ${n}`, o);
    if (z) {
      const a = { id: newId(), outline: o, ...z };
      list.push(a);
      if (layer) state.putIn([areaKey(a.id)], layer);
      state.compare.area = a.id;
      state.setTarget({ kind: 'area', id: a.id });
      state.emit('mine');
      if (wide(back)) state.setInArea(a.id); // drawn from Data or Hole log: show what is inside it
    }
  }
  if (wide(back) || VIEWS.find((v) => v.key === back)?.tool) setView(back);
  }
const host: ToolHost = {
  drawOutline: async () => {
    setView('map');
    await new Promise((ok) => setTimeout(ok, 60)); // let the map take its size first
    return plan.drawOutline();
  },
  drawArea: () => drawArea(null),
  placing: () => placing,
  setPlacing: (on) => { placing = on; plan.onPlace = on ? placeHole : null; if (on) setView('map'); plan.syncCursor(); renderTool(); },
  go: (t) => setTool(t),
  importModel: () => void openBlockImport(),
  openLayout: () => { const l = state.project?.layouts; if (l?.length) layout.show(l[l.length - 1].id); else layout.add('compare'); },
};
compareView.actions = { importModel: () => void openBlockImport(), buildModel: () => setTool('model') };
layout.capture = (what) => (what === 'compare' ? compareView.picture() : what === '3d' ? three.picture(true) : section.ready ? section.picture() : null);
layout.modelWindow = () => plan.window();
layout.onPlacing = () => ribbon.sync();
let ribbonBefore = 'explore';
layout.onSpace = (on) => {
  if (!state.project) return;
  cursor.set(null);
  if (on) { if (ribbon.current !== 'layout') ribbonBefore = ribbon.current; ribbon.open('layout'); levelBar.setLevels(true); return; }
  if (ribbon.current === 'layout') ribbon.open(ribbonBefore);
  syncShell();
  requestAnimationFrame(() => VIEWS.find((v) => v.key === state.activeView)?.activate());
};

function renderTool() {
  const t = state.tool;
  if (!state.project || !t) { toolBody.replaceChildren(); return; }
  toolTitle.textContent = TOOL_NAMES[t];
  if (t === 'model') { toolBody.replaceChildren(h('div', { class: 'tool-body' }, modelPanel.el)); modelPanel.render(); return; }
  const top = toolBody.scrollTop;
  toolBody.replaceChildren(t === 'plan' ? planPanel(host) : comparePanel(host));
  toolBody.scrollTop = top;
}

function renderLegendAll() {
  const a = document.getElementById('plan-legend');
  const b = document.getElementById('three-legend');
  const b2 = document.getElementById('three-legend2');
  const meta = state.modelMeta, title = meta ? `${state.activeModel()!.name}, ${meta.label}` : undefined;
  for (const el of [a, b]) if (el) renderLegend(el, meta ? meta.field : state.colorBy, title);
  if (b2) {
    if (state.holesShowOther) renderLegend(b2, state.holeField, `Drill holes · ${state.field(state.holeField)?.label ?? ''}`);
    else { const sf = state.holesVisible() ? state.stripField : null; renderLegend(b2, sf, sf ? `Secondary · ${state.field(sf)?.label ?? ''}` : undefined); }
  }
}

// ---------- Welcome / projects ----------
async function renderWelcome() {
  clear(welcome);
  const list = await savedProjects();
  welcome.append(
    h('div', { class: 'welcome-card' },
      h('div', { class: 'welcome-hero' },
        h('h1', null, 'Your drillholes, in\u00a03D, in\u00a0seconds.'),
        h('p', { class: 'lead' }, 'Open it and look around, or bring your own data: drill holes, block models, CAD files, elevation and maps. Name and organise everything your way.'),
        h('div', { class: 'btn-row big' },
          h('button', { class: 'btn primary', onclick: () => state.startEmpty() }, 'Open Coreline Studio'),
            h('button', { class: 'btn', onclick: () => openImport() }, 'Import my data'),
          h('button', { class: 'btn', onclick: () => void loadDemo() }, 'Explore the demo project'),
          h('button', { class: 'btn', onclick: () => void openProjectFile() }, 'Open a project file'),
        ),
        h('p', { class: 'drop-hint' }, 'Or drop your files anywhere on this page.'),
        h('ul', { class: 'promise' },
          h('li', null, h('b', null, 'No upload'), 'Files are read on this computer and never leave it.'),
          h('li', null, h('b', null, 'No login'), 'Projects are kept in this browser. Save one to a file any time.'),
          h('li', null, h('b', null, 'Works offline'), 'Once the page is open it needs no internet. Map backgrounds are optional and off by default.'),
          h('li', null, h('b', null, 'Open source'), 'The code is free to read and reuse.'),
        ),
      ),
      list.length ? h('div', { class: 'recent' }, h('h3', null, 'Recent projects on this computer'), h('div', { class: 'recent-grid' }, ...list.slice(0, 8).map((s) => projectCard(s, () => void openProject(s.id), () => void renderWelcome())))) : null,
      welcomeFooter(),
    ),
  );
}

/** One saved project: open it, or delete it after a question. */
function projectCard(s: ProjectSummary, open: () => void, gone: () => void): HTMLElement {
  return h('div', { class: 'recent-card' },
    h('button', { class: 'recent-open', onclick: open }, h('b', { title: s.name }, s.name), h('span', { class: 'hint' }, `${s.holes} holes, ${new Date(s.updated).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${s.unsaved ? ', not saved' : ''}`)),
    h('button', { class: 'icon-btn', title: 'Delete', 'aria-label': `Delete ${s.name}`, onclick: async () => {
      if (!(await ask('Delete this project?', `"${s.name}" will be removed from this browser. This cannot be undone.`, 'Delete project'))) return;
      await removeProject(s.id);
      gone();
    } }, icon('trash', 16)));
}

function welcomeFooter(): HTMLElement {
  const gh = h('a', { class: 'foot-link', href: GITHUB_URL, target: '_blank', rel: 'noopener' });
  gh.innerHTML = '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg><span>Open source on GitHub</span>';
  return h('div', { class: 'welcome-foot' }, gh, h('span', { class: 'dot' }, '·'), h('a', { class: 'foot-link', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener' }, 'Support the project'));
}

async function loadDemo() {
  const p = await buildDemo();
  await state.save(p);
  state.setProject(p);
  toast('Demo loaded: drill holes and two block models. Open Compare to see the models together', 'ok');
}

/** Demo projects saved before the deposit was redrawn get the new data; anything the user added stays. */
async function renewDemo(old: Project): Promise<Project> {
  const p = await buildDemo(), had = new Set(p.collars.map((c) => c.holeId)), mine = (old.collars ?? []).filter((c) => !had.has(c.holeId) && !/^MZD\d+$/.test(c.holeId)), kept = new Set(mine.map((c) => c.holeId));
  p.id = old.id; p.created = old.created;
  p.areas = old.areas; p.planned = old.planned; p.benching = old.benching; p.settings = old.settings; p.layouts = old.layouts; p.qc = old.qc;
  // Holes the user added stay, with their data.
  p.collars.push(...mine); p.surveys.push(...old.surveys.filter((r) => kept.has(r.holeId)));
  for (const t of old.tables) { const home = p.tables.find((q) => q.id === t.id), rows = t.rows.filter((r) => kept.has(r.holeId)); if (home) home.rows.push(...rows); else p.tables.push(t); }
  // Colours and cut-offs the user chose stay; the ones the app once guessed for gold do not.
  for (const [f, st] of Object.entries(old.style.numericRanges)) if (st.breaks && !(st.breaks.length === 2 && (st.names ?? []).join() === 'Waste,Low grade,High grade')) p.style.numericRanges[f] = st;
  for (const [f, c] of Object.entries(old.style.categoryColors)) p.style.categoryColors[f] = { ...p.style.categoryColors[f], ...c };
  p.mapLayers = [...(p.mapLayers ?? []), ...(old.mapLayers ?? []).filter((l) => !l.name.endsWith('(demo)'))];
  const others = ((old.models ?? []) as ModelEntry[]).filter((m) => m.id !== 'demo-reserve' && m.id !== 'demo-gc');
  for (const m of others) { m.visible = false; m.role = undefined; if (m.name === 'Grade control model') m.name = 'My earlier model'; }
  p.models = [...(p.models ?? []), ...others];
  await state.save(p);
  return p;
}

async function savedProjects(): Promise<ProjectSummary[]> {
  try { return await listProjects(); } catch (e) { console.error(e); toast('Could not read the projects saved in this browser. Reload the page to try again.', 'error', 8000); return []; }
}

async function removeProject(id: string) {
  if (state.project?.id === id) state.cancelSave();
  try { await deleteProject(id); } catch (e) { console.error(e); if (state.project?.id === id) state.touch(); toast('Could not delete this project', 'error'); return; }
  if (state.project?.id === id) state.setProject(null);
  else if (state.saveStatus === 'error') state.touch(); // there may be room now
}

async function openProject(id: string) {
  let p: Project | null;
  try { p = await loadProject(id); } catch (e) { console.error(e); toast('Could not read this project. Reload the page to try again.', 'error', 8000); return; }
  if (!p) { toast('Project not found', 'error'); return; }
  if (p.name.startsWith('Demo: Wadi Nahas') && p.demoVersion !== DEMO_VERSION) { state.setProject(await renewDemo(p)); toast('The demo project has new data. Anything you added is still there', 'ok', 8000); return; }
  state.setProject(p);
}

/** Shown first and stored after, so a file that cannot be shown is never kept and opened again at the next start. */
async function showFromFile(f: File) {
  const p = await deserialiseProject(f);
  try { state.setProject(p); } catch (e) { console.error(e); state.setProject(null); throw new Error('This project file is damaged and could not be opened'); }
  await state.save(p);
}

const failed = (e: unknown) => toast(e instanceof Error ? e.message : 'Could not open file', 'error');

async function openProjectFile() {
  const [f] = await pickFiles('.json,.coreline.json,.dhs.json', false);
  if (!f) return;
  try {
    await showFromFile(f);
  } catch (e) { failed(e); }
}

async function showProjects() {
  const list = await savedProjects();
  const body = h('div', { class: 'proj-list' },
    ...list.map((s) => projectCard(s, () => { void openProject(s.id); close(); }, () => { close(); void showProjects(); })),
    list.length ? null : h('div', { class: 'hint' }, 'No saved projects yet.'),
  );
  const close = modal('Projects on this computer', body, [
    { label: 'Open a project file', onClick: () => void openProjectFile() },
    { label: 'Load demo', onClick: () => void loadDemo() },
    { label: 'Home screen', primary: true, onClick: () => { state.setProject(null); } },
  ]);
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
let asking: Project | null = null;
let placed = false; // there is something to look at
for (const e of ['model', 'layers'] as const) state.on(e, () => {
  const was = placed;
  placed = !!state.extent();
  if (placed && !was && state.project) { state.startLevel(); requestAnimationFrame(() => { plan.fit(); three.reframe(); }); } // the first data in an empty project
});
state.on('project', () => {
  placed = !!state.extent();
  if (state.project !== asking) { asking = state.project; dropQuestions(); }
  const has = !!state.project;
  document.body.classList.toggle('has-project', has);
  projectTitle.textContent = state.project?.name ?? '';
  tree.render();
  if (!has) { void renderWelcome(); return; }
  placing = false;
  plan.onPlace = null;
  planDefaults();
  renderLegendAll();
  setTool(state.tool === 'plan' ? null : state.tool);
  ribbon.sync();
});
/** Re-render a panel unless the user is typing or picking a colour in it. */
const idle = (el: Element | null) => !el || !el.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement);
state.on('style', () => {
  renderLegendAll(); ribbon.sync();
  if (state.tool === 'compare' && idle(toolPanel)) renderTool();
});
state.on('model', () => { renderLegendAll(); ribbon.sync(); if (state.tool !== 'model') renderTool(); });
state.on('view', () => renderLegendAll());
state.on('arrange', () => { ribbon.sync(); renderLegendAll(); if (state.tool && idle(toolPanel)) renderTool(); });
state.on('mine', () => { renderTool(); ribbon.sync(); });
data.onPage = () => syncShell();
data.models = { importModel: () => void openBlockImport(), buildModel: () => { setView('map'); setTool('model'); } };
data.onDrawArea = log.onDrawArea = () => void host.drawArea();
state.on('section', () => ribbon.sync());
state.on('level', () => { ribbon.sync(); if (state.tool && state.tool !== 'model') renderTool(); });
state.on('selection', () => {
  if (state.selectedHole && state.activeView === 'data') data.render();
});

// In the Section view with nothing selected, Delete means the section you are looking at.
bindDeleteKeys(() => (state.targets.length ? state.targets : state.activeView === 'section' && section.shown === 'section' && state.section ? [{ kind: 'section' }] : []), () => layout.shown || plan.drawing || plan.outlining, () => { if (state.tool) setTool(null); });
// Esc leaves Place holes at once, back to the normal pointer, wherever the keyboard is.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || state.tool !== 'plan' || layout.shown || document.querySelector('.modal-wrap, .menu')) return;
  (document.activeElement as HTMLElement | null)?.blur();
  setTool(null);
  state.setTargets([]);
}, true);

// Global drag & drop: drop files anywhere to import
document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  if (!e.dataTransfer?.files.length || (e.target as HTMLElement).closest('.dropzone')) return;
  e.preventDefault();
  if (document.querySelector('.modal-wrap')) return; // finish the open window first
  const layer = (e.target as HTMLElement).closest<HTMLElement>('[data-layer]')?.dataset.layer ?? null; // dropped on a layer: it goes in there
  void openFiles([...e.dataTransfer.files], showFromFile, layer).catch(failed);
});

try { const v = localStorage.getItem('dhs.view'); if (v && VIEWS.some((x) => x.key === v && !x.tool)) state.activeView = v; } catch { /* ignore */ }
document.body.classList.remove('has-project');
void renderWelcome();
// Reopen the most recent project
void savedProjects().then((l) => { if (l.length && !state.project) void openProject(l[0].id); });
