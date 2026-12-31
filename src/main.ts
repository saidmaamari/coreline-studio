import { lessonHost, openLessons } from './ui/lessons';
import { look as look3d } from './ui/look';
import './styles.css';
import { initTheme, setThemePref, themePref, onThemeChange, type ThemePref } from './ui/theme';

initTheme();
import { buildDemo, DEMO_VERSION } from './demo/load';
import { deleteProject, deserialiseProject, listProjects, loadProject, serialiseProject, type ProjectSummary } from './store/db';
import { lost } from './store/parts';
import { state, type ModelEntry } from './state';
import { ask, clear, download, dropQuestions, h, keepFocus, modal, pickFiles, toast } from './ui/dom';
import { mapKey, modelKey, setKey } from './core/arrange';
import { bindDeleteKeys, removeTargets } from './ui/remove';
import { canRedo, canUndo, redoLast, undoLast } from './ui/undo';
import * as edit from './ui/edit';
import { groundOf } from './ground';
import { MOVE_KEY } from './ui/move';
import { askAbout, cannotAsk, followTarget, queryPanel } from './ui/queryPanel';
import { fromModel, fromOutline, linkOutlines, noCad, noModel, noSolids, saveDxf, solidLayers, toBlocks, type SolidHost } from './ui/solidTools';
import { fitAll, openFiles, openImport } from './ui/importer';
import { openGisExport } from './ui/gisExport';
import { GIS_ACCEPT } from './io/gis';
import { pickLayerFiles, pickSolids } from './ui/layersPanel';
import { filtersText } from './models';
import { modelLegend, renderLegend } from './ui/legend';
import { ModelPanel } from './ui/modelPanel';
import { DataView, pageName, type Section as DataPage } from './views/data';
import { reportOn } from './views/modelReport';
import { LogView } from './views/log';
import { PlanView } from './views/plan';
import { SectionView } from './views/section';
import { ThreeView } from './views/three3d';
import { fieldRef, type Project, type ToolKey } from './core/types';
import { openBlockImport } from './ui/blockImport';
import { openCalcField } from './ui/calcField';
import { cursor, type ViewKey } from './ui/cursor';
import { openFinder } from './ui/finder';
import { icon, type IconName } from './ui/icons';
import { backgroundMenu } from './ui/background';
import { averagesPanel, noAverages } from './ui/averages';
import { LayerTree } from './ui/layerTree';
import { noPit, pitPanel, type PitHost } from './ui/pitPanel';
import { schedulePanel } from './ui/schedulePanel';
import { LevelBar } from './ui/levelBar';
import { menu } from './ui/menu';
import { showModes, type Mode } from './ui/modes';
import { Ribbon } from './ui/ribbon';
import { askView, openView, savedViews, setViewHost } from './ui/savedViews';
import { askSeries, openSection, savedSections, sectionForPage } from './ui/sections';
import { checkHooks, checksPanel, type CheckHost } from './ui/checks';
import { drawPanel, type DrawHost } from './ui/drawPanel';
import { eventsPanel, openSetup, rockColumns, type EventsHost } from './ui/eventsPanel';
import { pen } from './ui/pen';
import { forecastPanel } from './ui/forecastPanel';
import { surveysPanel } from './ui/surveysPanel';
import { surfaces, type ShapeHost } from './ui/shapes';
import { digPanel } from './ui/digPanel';
import { contoursPanel, cutSurfacePanel, joinPanel, surfacePanel } from './ui/surfaceTools';
import { pitDesignPanel, type DesignHost } from './ui/pitDesignPanel';
import { blastPanel } from './ui/blastPanel';
import { handles } from './ui/handles';
import { looks, openSettings } from './ui/settings';
import { tip } from './ui/tip';
import { exportPlanned, fillArea, placeHole, planDefaults, planPanel, type ToolHost } from './ui/toolPanels';
import { openViewMenu } from './ui/viewMenu';
import { propertiesPanel } from './ui/propertiesPanel';
import type { FeatureHost } from './ui/featureMenu';
import { LayoutView } from './layout/view';

const plan = new PlanView();
const three = new ThreeView();
const section = new SectionView();
const log = new LogView();
const data = new DataView();
const modelPanel = new ModelPanel();
const layout = new LayoutView();
const levelBar = new LevelBar();

const VIEWS: { key: string; label: string; icon: IconName; el: HTMLElement; activate: () => void }[] = [
  { key: 'map', label: 'Map', icon: 'map', el: plan.el, activate: () => plan.invalidate() },
  { key: '3d', label: '3D', icon: 'cube', el: three.el, activate: () => three.activate() },
  { key: 'section', label: 'Section', icon: 'crosscut', el: section.el, activate: () => section.activate() },
  { key: 'log', label: 'Hole log', icon: 'log', el: log.el, activate: () => log.activate() },
  { key: 'data', label: 'Data', icon: 'table', el: data.el, activate: () => data.activate() },
];
const TOOL_NAMES: Record<ToolKey, string> = { plan: 'Place holes', model: 'Build a model', query: 'Query', averages: 'Bench averages', checks: 'Check data', forecast: 'Forecast', surveys: 'Between two surveys', draw: 'Draw lines', events: 'Geology model', dig: 'Dig blocks', surface: 'Make a surface', contours: 'Contours', cutsurface: 'Cut a surface', cut: 'Join and cut solids', pitdesign: 'Pit design', blast: 'Blast pattern', pit: 'Best pit limit', schedule: 'Schedule' };

/** Data and Hole log use the full width, so the tool panel steps aside there. */
const wide = (key: string) => key === 'data' || key === 'log';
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

/** "Buy me a coffee" button. A plain link to our own /support page: no third-party script runs in the app. */
function supportButton(): HTMLElement {
  const a = h('a', { class: 'support-btn', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener', 'aria-label': 'Buy me a coffee', title: 'Coreline Studio is free. If it helps you, you can buy its developer a coffee (opens a new tab).' });
  a.innerHTML = '<svg class="cup" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M3 7.5h13.5v6.2A5.3 5.3 0 0 1 11.2 19H8.3A5.3 5.3 0 0 1 3 13.7Z" fill="#fff" stroke="#1f2a37" stroke-width="1.6" stroke-linejoin="round"/><path d="M16.5 9.2h1.6a2.7 2.7 0 0 1 0 5.4h-1.8" fill="none" stroke="#1f2a37" stroke-width="1.6"/><path d="M9.75 16.2s-3.1-1.9-3.1-3.9a1.6 1.6 0 0 1 3.1-.6 1.6 1.6 0 0 1 3.1.6c0 2-3.1 3.9-3.1 3.9Z" fill="#ff5e5b"/></svg><span>Buy me a coffee</span>';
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
const dataTool = (id: DataPage, what: string, ico: IconName) => ({ id: `data-${id}`, label: pageName(id), what, icon: ico, run: () => showData(id), on: () => view() === 'data' && data.page_ === id, off: needHoles });
const toggleTool = (t: ToolKey) => () => setTool(state.tool === t && toolOnScreen() ? null : t);
const toolLit = (t: ToolKey) => () => state.tool === t && toolOnScreen();
look3d.at = (...a) => { setView('3d'); requestAnimationFrame(() => three.showPlace(...a)); };
const lookFrom = (id: Parameters<typeof three.viewPreset>[0]) => { setView('3d'); requestAnimationFrame(() => three.viewPreset(id)); };
const look = (id: Parameters<typeof three.viewPreset>[0], label: string, what: string, ico: IconName) => ({ id: `cam-${id}`, label, what, icon: ico, run: () => lookFrom(id) });
const KEY = MOVE_KEY === 'Cmd' ? '⌘' : 'Ctrl+';

/** Distance works in the view that is open; from any other one it goes to the map. */
const measure = () => {
  if (plan.measuring) { void plan.measure(); return; }
  const r = layout.shown ? null : view() === '3d' ? three.ruler : view() === 'section' && section.measurable ? section.ruler : null;
  if (r) { if (r.on) r.stop(); else r.start(); return; }
  setView('map'); setTimeout(() => void plan.measure(), 60);
};
three.ruler.onChange = section.ruler.onChange = () => ribbon.sync();
const queryTool = { id: 'query', label: 'Query', what: 'Volume, tonnes and grade of a solid or a whole model, from its blocks and your density.', icon: 'query' as const, also: 'volume tonnes grade solid measure', run: () => {
  const l = solidLayers();
  if (!toolLit('query')() && l.length && !state.targets.length && !state.shownModels.length) askAbout(`solid:${l[l.length - 1].id}`); // only solids to look at: start with the newest
  followTarget(); toggleTool('query')(); }, on: toolLit('query'), off: cannotAsk };
/** The model window is where these work, not a layout page. */
const inModel = (why: () => string | null) => () => (layout.shown ? 'Go back to Model first: the tabs are at the bottom.' : why());
const small = true;
const noSurface = () => (surfaces().length ? null : 'Make a surface first, or open an elevation file or a surface.');
const solidHost: SolidHost = { drawOutline: (under) => host.drawOutline(under), here: () => tree.here, show: () => { setView('3d'); requestAnimationFrame(() => three.fit(groundOf(state.targets, true))); } };
const fitTo = (only: ReturnType<typeof groundOf>) => { if (view() === '3d') three.fit(only); else if (view() === 'section' && !only) section.fit(); else { setView('map'); setTimeout(() => plan.fit(only ?? undefined), 60); } };
const modelLook = (p: Parameters<typeof three.modelLook>[0]) => { three.modelLook(p); setView('3d'); tree.render(); };

/** The window for adding data; `layer` is the user's layer it goes into. */
const addData = (layer: string | null = null) => { state.into = layer; openImport(undefined, false, !!layer); };
// Each tab is one step of the work, in the order it is done, and each tool and page has one home.
const modelNeeded = () => (state.builtModels().length ? null : 'Open or build a block model first.');
const ribbon = new Ribbon([
  { id: 'data', label: 'Data', groups: [
    { label: 'Add', tools: [
      { id: 'table', label: 'Add data', also: 'import results lab assays collars drilled holes csv excel', what: 'Drill holes, new results, block models or any other file. Shows what each kind needs, and what you will see before it is added.', icon: 'importData', run: () => addData() },
      { id: 'blocks', label: 'Open model', what: 'Open a block model saved as .csv, with all its data. Leapfrog, Datamine, Surpac and Vulcan can all save one.', icon: 'reserve', run: () => { state.into = null; void openBlockImport(); } },
      { id: 'dxf-in', label: 'DUF, DXF, OBJ', what: 'Open lines, polylines, surfaces and solids from Deswik (.duf), .dxf or .obj files.', icon: 'fileDxf', run: () => void pickLayerFiles('.dxf,.obj,.duf,.dmx,.dm') },
      { id: 'solids', label: 'Open solids', what: 'Bring in solids from .dxf or .obj files made in other software.', icon: 'fileObj', run: () => { state.into = null; void pickSolids('solids'); } },
      { id: 'tif', label: 'GeoTIFF', what: 'Open an elevation grid or an image from .tif files.', icon: 'fileTif', run: () => void pickLayerFiles('.tif,.tiff') },
      { id: 'gis-in', label: 'QGIS, Google Earth', also: 'shapefile shp geopackage gpkg kml kmz arcgis gis', what: 'Open points, lines and areas from shapefiles, GeoPackage (.gpkg) or KML. For a shapefile, choose its .shp, .dbf and .prj together, or a .zip.', icon: 'fileShp', run: () => void pickLayerFiles(GIS_ACCEPT) },
    ] },
    { label: 'Look and check', tools: [
      dataTool('data', 'See and edit the imported data.', 'table'),
      { id: 'checks', label: 'Check data', also: 'validation errors problems gaps bends overlaps feet units', what: 'One list of what looks wrong: gaps and overlaps, sudden bends, collars off the ground, drawings in feet. Click a line to go to it.', icon: 'checks', run: toggleTool('checks'), on: toolLit('checks'), off: needData },
      { id: 'calc', label: 'New column', what: 'Make a column from a formula, a metal equivalent or a grouping.', icon: 'formula', run: () => openCalcField(), off: () => needHoles() ?? (state.project?.tables.length ? null : 'Import assays or logging first.') },
    ] },
    { label: 'Save', tools: [
      { id: 'save', label: 'Save to file', what: 'Everything in one file you can open on any computer. Your work is also saved in this browser as you go.', icon: 'save', run: () => exportProject() },
      { id: 'gis-out', small, label: 'Save for GIS', also: 'export shapefile shp geopackage gpkg kml google earth qgis arcgis', what: 'Holes, samples, lines and areas as a file for Google Earth, QGIS or ArcGIS.', icon: 'fileKml', run: () => openGisExport(), off: needData },
      { id: 'solid-dxf', small, label: 'Save as DXF', what: 'The selected solids, surfaces and lines, or all of them, for other mining and CAD software.', icon: 'fileDxf', run: () => saveDxf(), off: noCad },
    ] },
    { label: 'Project', tools: [
      { id: 'projects', small, label: 'Projects', what: 'Open another project, or start again.', icon: 'folder', run: () => void showProjects() },
      { id: 'settings', small, label: 'Settings', what: 'Coordinate system, benches and flitches, hole names, theme.', icon: 'settings', run: () => settings() },
      { id: 'lessons', small, label: 'Lessons', also: 'help tutorial guide learn how to start', what: 'Short guided walks through the app, on a made-up deposit.', icon: 'lessons', run: openLessons },
    ] },
  ] },
  { id: 'general', label: 'General', groups: [
    { label: 'Clipboard', tools: [
      { id: 'duplicate', label: 'Duplicate', what: `A second one of what is selected, in the same place. Shortcut: ${KEY}D.`, icon: 'duplicate', run: () => edit.duplicate(), off: inModel(edit.cannotCopy) },
      { id: 'paste', small, label: 'Paste', what: `Put a copy where the first one was, in the layer you have selected. Shortcut: ${KEY}V.`, icon: 'paste', run: () => edit.paste(tree.here), off: inModel(edit.cannotPaste) },
      { id: 'copy', small, label: 'Copy', what: `Planned holes, solids, CAD files and block models. Shortcut: ${KEY}C.`, icon: 'copy', run: () => edit.copy(), off: inModel(edit.cannotCopy) },
      { id: 'cut', small, label: 'Cut', what: `Take it away and keep it ready to paste, for example into another layer. Shortcut: ${KEY}X.`, icon: 'cut', run: () => edit.cut(), off: inModel(edit.cannotCopy) },
    ] },
    { label: 'Edit', tools: [
      { id: 'erase', label: 'Erase', what: 'Delete what is selected. Drill holes ask first. Shortcut: Delete.', icon: 'erase', run: () => removeTargets(state.targets), off: inModel(edit.nothingChosen) },
      { id: 'move', label: 'Move', what: 'Move what is selected by metres or between two points on the map, or turn it.', icon: 'move', run: () => void edit.openMove(), off: inModel(edit.cannotMove) },
      { id: 'undo', small, label: 'Undo', what: `Take back the last change, whatever it was: placed holes, table edits, colours, models. Shortcut: ${KEY}Z.`, icon: 'undoBig', run: () => undoLast(), off: inModel(() => (canUndo() ? null : 'Nothing to undo.')) },
      { id: 'redo', small, label: 'Redo', what: `Do again what you just took back. Shortcut: ${KEY === '⌘' ? '⇧⌘Z' : 'Ctrl+Y'}.`, icon: 'redoBig', run: () => redoLast(), off: inModel(() => (canRedo() ? null : 'Nothing to redo.')) },
    ] },
    { label: 'Select', tools: [
      { id: 'all', small, label: 'Select all', what: `Everything that is shown. To select a few, drag a box, or hold Shift and click. Shortcut: ${KEY}A.`, icon: 'selectAll', run: () => edit.selectAll(), off: inModel(needData) },
      { id: 'none', small, label: 'Deselect', what: 'Let go of everything. Shortcut: Esc.', icon: 'deselect', run: () => state.setTargets([]), off: inModel(() => (state.targets.length ? null : 'Nothing is selected.')) },
    ] },
    { label: 'Measure', tools: [
      { id: 'measure', label: 'Distance', also: 'measure ruler length slope angle', what: 'Click points in the view you are in: map, 3D or section. Gives the length, height difference, slope and angles.', icon: 'measure', run: () => measure(), on: () => plan.measuring || three.ruler.on || section.ruler.on },
      queryTool,
      { id: 'properties', label: 'Properties', also: 'attributes information volume level elevation size length area select', what: 'The volume, highest and lowest level, size and data of whatever you click, on the right.', icon: 'properties', run: () => showProps(!propsOnScreen()), on: () => propsOnScreen(), off: inModel(() => (wide(view()) ? 'Open the map, 3D or a section first.' : null)) },
    ] },
  ] },
  { id: 'view', label: 'View', groups: [
    { label: 'Views', tools: [
      { id: 'saved-views', label: 'Saved views', more: true, also: 'bookmark camera scene remember', what: 'Keep what you see under a name: where you look from, the level, the colours and what is switched on. Come back to it with one click.', icon: 'views', run: (b) => menu(b, [{ label: 'Save this view', icon: 'plus', run: askView }, ...savedViews().map((q) => ({ label: q.name, icon: VIEWS.find((v) => v.key === q.view)!.icon, run: () => openView(q.id) }))]) },
      { id: 'split', label: 'Side by side', also: 'split screen link views windows', what: 'Map, 3D and section on one screen. A hole you click in one shows in all, and the pointer is marked in the others.', icon: 'sideBySide', run: () => setSplit(!split), on: () => split && !narrow(), off: () => (narrow() ? 'This screen is too small for three views.' : null) }] },
    { label: 'Look from', tools: [
      look('iso', 'Angle', 'From a corner, to see depth.', 'iso'), look('top', 'Top', 'Straight down, like a plan.', 'top'),
      { id: 'sides', label: 'Side', more: true, what: 'From the south, north, west, east or below, or straight at your section.', icon: 'sides', run: (b) => menu(b, [
        ...([['south', 'From the south', 'north'], ['north', 'From the north', 'north'], ['west', 'From the west', 'east'], ['east', 'From the east', 'east'], ['bottom', 'From below', 'top']] as const).map(([k, label, ico]) => ({ label, icon: ico, run: () => lookFrom(k) })),
        ...(state.section ? [{ label: 'Straight at the section', icon: 'along' as const, run: () => lookFrom('section') }] : []),
      ]) },
    ] },
    { label: 'Zoom', tools: [
      { id: 'fit', label: 'Fit all', what: 'Bring everything back into view.', icon: 'fit', run: () => fitTo(null) },
      { id: 'fit-sel', label: 'Selection', what: 'Fill the view with what is selected.', icon: 'fitSel', run: () => fitTo(groundOf(state.targets, true)), off: edit.nothingChosen },
    ] },
    { label: 'Cut through', tools: [
      { id: 'draw', label: 'Draw section', what: 'Drag a line across the map to cut a cross-section.', icon: 'section', run: () => { setView('map'); setTimeout(() => { plan.startDraw(); ribbon.sync(); }, 60); }, on: () => plan.drawing, off: needData },
      { id: 'series', small, label: 'Section series', also: 'fence parallel spacing', what: 'Sections side by side at a fixed spacing, each with its own name.', icon: 'benches', run: () => askSeries(() => { setView('section'); section.show('section'); }), off: needData },
      { id: 'corridor', small, label: 'Section only', what: 'In 3D, hide everything outside the section corridor.', icon: 'corridor', run: () => { setView('3d'); three.setCorridor(!three.corridor); ribbon.sync(); syncModes(); }, on: () => three.corridor, off: () => (state.section ? null : 'Draw a section first.') },
      { id: 'level', small, label: 'Level plan', what: 'A flat slice through the holes and blocks at the level picked below.', icon: 'level', run: () => { setView('section'); section.show('level'); ribbon.sync(); }, on: () => view() === 'section' && section.shown === 'level', off: needData },
      { id: 'cut3d', small, label: '3D level cut', what: 'In 3D, show only the bench or flitch picked below.', icon: 'slice', run: () => { if (layout.shown) layout.show(null); levelBar.setCut(!(state.cut.on && state.picked)); }, on: () => state.cut.on && !!state.picked, off: needData },
    ] },
    { label: 'Show and hide', tools: [
      { id: 'isolate', label: 'Isolate', what: 'Show only what is selected. A drill hole stands for its whole dataset.', icon: 'isolate', run: () => edit.isolate(), off: edit.nothingChosen },
      { id: 'hide', small, label: 'Hide', what: 'Switch off what is selected. A drill hole stands for its whole dataset.', icon: 'hide', run: () => edit.hide(), off: edit.nothingChosen },
      { id: 'show-all', small, label: 'Show all', what: 'Every hole, solid and CAD file back on. Block models stay as they are.', icon: 'showAll', run: () => edit.showAll(), off: () => (edit.anyHidden() ? null : 'Nothing is hidden.') },
      { id: 'names', small, label: 'Hole names', what: 'Show or hide the name at each collar.', icon: 'label', run: () => { state.showLabels = !state.showLabels; state.emit('style'); }, on: () => state.showLabels },
      { id: 'values', small, label: 'Hole values', what: 'Write the imported data of each interval, such as Cu, Au or rock type, beside the holes in 3D and on sections. Choose the columns in the layer panel.', icon: 'values', on: () => state.showValues, off: () => needHoles() ?? (state.fields().length ? null : 'Import assays or logging first.'),
        run: () => { const on = !state.showValues; if (on) { tree.showSettings('values'); if (!narrow()) showLayers(true); if (layout.shown || (view() !== '3d' && !(view() === 'section' && section.shown === 'section' && state.section))) setView('3d'); } state.setValues({ on }); } },
      { id: 'box', small, label: '3D box', what: 'Show or hide the box around your data in 3D, with its floor grid and coordinates.', icon: 'box3d', run: () => { setView('3d'); three.setBox(!three.boxShown); ribbon.sync(); }, on: () => three.boxShown },
    ] },
    { label: 'Appearance', tools: [
      { id: 'ghost', small, label: 'See through', more: true, what: 'How solid the block model looks in 3D. With several on screen: the one you clicked last.', icon: 'ghost', off: noModel, run: (b) => menu(b, ([[1, 'Solid'], [0.75, 'A little'], [0.5, 'Half'], [0.25, 'Mostly']] as const).map(([v, label]) => ({ label, on: Math.abs(three.modelLook().opacity - v) < 0.01, run: () => modelLook({ opacity: v }) }))) },
      { id: 'as-blocks', small, label: 'As blocks', what: 'Draw the model as its own blocks in 3D, instead of smooth solids. With several on screen: the one you clicked last.', icon: 'blocks', off: noModel, on: () => three.modelLook().blocks, run: () => { modelLook({ blocks: !three.modelLook().blocks }); ribbon.sync(); } },
      { id: 'exag', small, label: 'Stretch', more: true, what: 'Stretch 3D heights so flat ground is easier to read.', icon: 'stretch', on: () => three.getExag() !== 1,
        run: (b) => menu(b, [1, 1.5, 2, 3, 5].map((v) => ({ label: v === 1 ? 'True scale' : `${v} times`, on: three.getExag() === v, run: () => { setView('3d'); three.setExag(v); ribbon.sync(); } }))) },
      { id: 'basemap', label: 'Background', more: true, what: 'Satellite or street map behind your data. Off until you switch it on. The pictures come from Esri or OpenStreetMap, who can see which area you are looking at, but not your holes or grades.', icon: 'basemap', on: () => plan.basemap !== 'none',
        run: (b) => backgroundMenu(b, { ready: () => plan.canBasemap, now: () => plan.basemap, show: (k) => { setView('map'); plan.setBasemap(k); ribbon.sync(); }, mineGrid: () => settings('project') }) },
      { id: 'shot', label: 'Save picture', what: 'Save what you see in the 3D or Section view as a picture.', icon: 'camera', run: () => (view() === 'section' ? section.exportPng() : three.screenshot()), off: () => (!layout.shown && (view() === '3d' || view() === 'section') ? null : 'Open the 3D or Section view first.') },
    ] },
  ] },
  { id: 'holes', label: 'Drill holes', groups: [
    { label: 'Results', tools: [
      { id: 'log', label: 'Hole log', what: 'Every column of one hole, drawn down its length.', icon: 'log', run: () => setView('log'), on: () => view() === 'log', off: needHoles },
      dataTool('intercepts', 'Runs above a cut-off, such as 12 m at 1.2 %.', 'intercept'),
      dataTool('analysis', 'Which rocks carry the grade, and how values are spread.', 'chart'),
      dataTool('structures', 'Oriented core to true dip, with a stereonet.', 'stereonet'),
      dataTool('qaqc', 'Standards, blanks and duplicates: can the lab be trusted?', 'qaqc'),
    ] },
    { label: 'Plan drilling', tools: [
      { id: 'plan', label: 'Place holes', what: 'Click the map to plan new holes, and drag them to move.', icon: 'drill', run: toggleTool('plan'), on: toolLit('plan') },
      { id: 'fill', label: 'Fill area', what: 'Draw an outline and fill it with an evenly spaced pattern.', icon: 'pattern', run: () => { setTool('plan'); host.setPlacing(false); void fillArea(host); } },
      { id: 'forecast', label: 'Forecast', also: 'expected planned holes target depth grade rock', what: 'The rock, grade and depth of the target that each planned hole should meet, read from a block model.', icon: 'forecast', run: toggleTool('forecast'), on: toolLit('forecast'), off: () => (!state.planned.length ? 'Place some holes first.' : state.builtModels().length ? null : 'Open or build a block model first.') },
      { id: 'csv', label: 'Export holes', also: 'deswik dxf csv collar survey azimuth dip depth planned', what: 'Planned holes with depth, azimuth and dip for Deswik: in 3D, as a 2D plan, or as collar and survey tables.', icon: 'csv', run: exportPlanned, off: () => (state.drillPlan.length ? null : 'Place some holes first.') },
    ] },
  ] },
  { id: 'modelling', label: 'Modelling', groups: [
    { label: 'Interpret', tools: [
      { id: 'draw-lines', label: 'Draw lines', also: 'digitise polyline contact fault outline string interpretation', what: 'Draw contacts, faults and outlines on a section or in 3D. Points hold on to the logged contacts.', icon: 'drawLines', run: toggleTool('draw'), on: toolLit('draw'), off: needData },
      { id: 'events', label: 'Geology model', also: 'implicit stratigraphy layers erosion intrusion vein fault timeline', what: 'Put rocks in the order they formed: layers, erosion, intrusions, veins and faults. The model plays it back between your holes.', icon: 'events', run: toggleTool('events'), on: toolLit('events'), off: () => needHoles() ?? (rockColumns().length ? null : 'Import logging with a rock code first.') },
    ] },
    { label: 'Block models', tools: [
      { id: 'build', label: 'Build model', what: 'Estimate grades and rock types from drill holes, on one set of blocks.', icon: 'model', run: toggleTool('model'), on: toolLit('model'), off: needHoles },
      { ...dataTool('models', 'Volume and grade of every material and rock type in one model, for a bench or for all of them.', 'table'), small, off: modelNeeded },
      { ...dataTool('check', 'Compare a model with its samples: averages along each direction, and every hole predicted from the others.', 'agree'), small, off: modelNeeded },
      { ...dataTool('methods', 'Every setting behind your models on one page, to save or print.', 'methods'), small, also: 'report settings variogram parameters table 1 audit' },
    ] },
    { label: 'Surfaces', tools: [
      { id: 'surface', label: 'Make surface', also: 'triangulate tin dtm wireframe points survey xyz topography', what: 'A surface from survey points, contour lines or drill hole contacts.', icon: 'surface', run: toggleTool('surface'), on: toolLit('surface') },
      { id: 'contours', small, label: 'Contours', also: 'isolines level lines topography', what: 'Lines of equal height on a surface, with the height written on them.', icon: 'contours', run: toggleTool('contours'), on: toolLit('contours'), off: noSurface },
      { id: 'cutsurface', small, label: 'Cut surface', also: 'trim clip intersect topography above below solid between', what: 'Keep the part of a surface above or below another one, or make a solid of the ground between them.', icon: 'trim', run: toggleTool('cutsurface'), on: toolLit('cutsurface'), off: noSurface },
    ] },
    { label: 'Solids', tools: [
      { id: 'raise', label: 'From outline', what: 'Raise an outline between two levels. Click its corners on the map, then give it a top and a bottom.', icon: 'raise', run: () => void fromOutline(solidHost) },
      { id: 'link', label: 'Link outlines', what: 'Draw outlines at different levels and join them into one solid, such as the ore on each bench.', icon: 'link', run: () => linkOutlines(solidHost) },
      { id: 'shell', label: 'From model', more: true, what: 'A solid around the blocks above a cut-off, or of one rock type.', icon: 'shell', run: (b) => fromModel(solidHost, b), off: noModel },
      { id: 'join', label: 'Join and cut', also: 'boolean union intersect subtract minus plus inside combine merge ore in pit', what: 'One solid minus, plus or inside another, such as the ore that lies inside the pit.', icon: 'join', run: toggleTool('cut'), on: toolLit('cut'), off: () => (solidLayers().length ? null : 'Make or open two solids first.') },
      { id: 'to-blocks', label: 'Fill with blocks', what: 'Turn a solid into a block model, or into a column of one you have.', icon: 'blocks', run: (b) => toBlocks(b), off: noSolids },
    ] },
  ] },
  { id: 'grade', label: 'Grade control', groups: [
    { label: 'By level', tools: [
      { id: 'averages', label: 'Bench averages', what: 'The weighted average of every grade, and the main material, on each flitch or bench. From drill holes or a block model.', icon: 'benches', run: toggleTool('averages'), on: toolLit('averages'), off: noAverages },
    ] },
    { label: 'Dig', tools: [
      { id: 'dig', label: 'Dig blocks', also: 'grade control ore waste polygon outline dilution ore loss flitch mark out field', what: 'Outline ore and waste on a flitch. Gives the tonnes, grade and dilution of each block, and files for the field.', icon: 'dig', run: toggleTool('dig'), on: toolLit('dig'), off: needData },
    ] },
    { label: 'What was mined', tools: [
      { id: 'surveys', label: 'Mined volume', also: 'cut fill difference two surveys surfaces dem topography excavated', what: 'What was mined and filled between two surveys of the ground: volume, tonnes and grade on each bench.', icon: 'between', run: toggleTool('surveys'), on: toolLit('surveys'), off: () => (surfaces().length > 1 ? null : 'Add two surveys of the ground first: elevation grids (.tif), or surfaces with faces (.dxf, .obj, .duf).') },
      { ...dataTool('months', 'Month by month: the ore the reserve model promised, the ore grade control sent, and what the plant received.', 'months'), also: 'monthly reserve grade control mill plant actual planned compare factor', off: () => null },
    ] },
  ] },
  { id: 'design', label: 'Mine design', groups: [
    { label: 'Pit', tools: [
      { id: 'pit', label: 'Best pit limit', also: 'optimisation optimization ultimate shell whittle lerchs grossmann pseudoflow price cost slope strip ratio', what: 'The pit that earns the most for your prices, costs and wall angles, worked out from a block model, with smaller and larger pits for other prices.', icon: 'pit', run: toggleTool('pit'), on: toolLit('pit'), off: noPit },
      { id: 'pitdesign', label: 'Pit design', also: 'bench berm ramp haul road face angle crest toe strip ratio open pit', what: 'Draw the bottom of a pit and give it benches, berms and a ramp. Tonnes and grade update as you change it.', icon: 'pitDesign', run: toggleTool('pitdesign'), on: toolLit('pitdesign') },
      { id: 'schedule', label: 'Schedule', also: 'plan production month year period bench tonnes chart npv', what: 'Which benches are mined in which month or year, with a chart of ore, waste and grade.', icon: 'schedule', run: toggleTool('schedule'), on: toolLit('schedule'), off: noPit },
    ] },
    { label: 'Blast', tools: [
      { id: 'blast', label: 'Blast pattern', also: 'burden spacing stemming explosive powder factor anfo emulsion subdrill holes', what: 'Rows of blast holes on a bench, with the explosive in each hole and for each tonne of rock.', icon: 'blast', run: toggleTool('blast'), on: toolLit('blast') },
    ] },
  ] },
  { id: 'layout', label: 'Layout', groups: [
    { label: 'Page', tools: [
      { id: 'lay-new', label: 'New layout', more: true, what: 'A new page: one map with its legend and table, or blank.', icon: 'sheet', run: (b) => layout.startMenu(b) },
      { id: 'lay-fit', label: 'Fit page', what: 'Show the whole page.', icon: 'fit', run: () => layout.fit(), off: needPage },
    ] },
    { label: 'Add to the page', tools: [
      onPage('map', 'Map', 'A map frame. Choose its model, scale and what it shows.', 'map'),
      { ...onPage('section', 'Section', 'A section at a true scale, with its coordinates. Choose which one, its model and what it shows.', 'crosscut'), off: () => needPage() ?? (state.section || savedSections().length ? null : 'Draw a section first, or make a series: View tab.'),
        run: () => { sectionForPage(); layout.insert('section'); } },
      onPage('text', 'Text', 'A title or note. It can fill in the level, scale or date by itself.', 'text'),
      onPage('legend', 'Legend', 'Colours and names of the materials. You can write your own names.', 'legend'),
      onPage('scale', 'Scale', 'A scale bar, the scale in numbers, or both.', 'ruler'),
      onPage('north', 'North arrow', 'In three styles.', 'compass'),
      onPage('table', 'Table', 'Volumes and grades of one model.', 'table'),
      { id: 'put-picture', label: 'Picture', more: true, what: 'The 3D view, the section, or a logo from a file.', icon: 'image', run: (b) => layout.insertPicture(b), off: needPage },
      onPage('frame', 'Frame', 'A box to group things on the page.', 'frame'),
    ] },
    { label: 'Save', tools: [
      { id: 'pdf', label: 'PDF', what: 'Save this page as a PDF at true size.', icon: 'pdf', run: () => void layout.save('pdf'), off: needPage },
      { id: 'png', label: 'Image', what: 'Save this page as a picture.', icon: 'photo', run: () => void layout.save('png'), off: needPage },
    ] },
  ] },
]);
ribbon.tabs.classList.add('project-only');
ribbon.strip.classList.add('project-only');
/** Everything the search box knows. The lists are made when it opens. */
const search = () => {
  if (!state.project) return;
  const there = () => { if (layout.shown || wide(view())) setView('map'); };
  const zoom = () => { there(); requestAnimationFrame(() => fitTo(groundOf(state.targets, true))); };
  openFinder([
    { label: 'Tools', first: true, list: () => ribbon.all.map(({ tab, tool }) => ({ name: tool.label, where: `${tab.label} tab`, also: `${tool.what} ${tool.also ?? ''}`, icon: tool.icon, off: tool.off, run: () => ribbon.use(tab, tool) })) },
    { label: 'Views', list: () => VIEWS.filter((v) => !wide(v.key)).map((v) => ({ name: v.label, where: 'View', icon: v.icon, run: () => setView(v.key) })) },
    { label: 'Drill holes', list: () => { const sets = new Map(state.holeSets.map((q) => [q.id, q.name])), seen = new Set<string>(); return (state.project?.collars ?? []).filter((c) => !seen.has(c.holeId) && !!seen.add(c.holeId)).map((c) => { const set = state.setOf(c.holeId) ?? ''; return { name: c.holeId, where: sets.get(set), icon: 'holes' as const, run: () => { if (state.hiddenSets.has(set)) state.setHolesShown(true, set); if (view() === 'log' && !layout.shown) { state.select(c.holeId, true); return; } setView(view() === '3d' ? '3d' : 'map'); setTimeout(() => state.select(c.holeId, true), 60); } }; }); } },
    { label: 'Planned holes', list: () => state.planned.map((q) => ({ name: q.name, where: 'Planned hole', icon: 'drill' as const, run: () => { state.setTarget({ kind: 'planned', id: q.id }); zoom(); } })) },
    { label: 'Layers', list: () => [
      ...state.layers.map((l) => ({ name: l.name, where: 'Layer', icon: 'folder' as const, run: () => revealRow(l.id) })),
      ...state.holeSets.filter((q) => state.setCount(q.id)).map((q) => ({ name: q.name, where: 'Drill holes', icon: 'holes' as const, run: () => { revealRow(setKey(q.id)); state.setHolesShown(true, q.id); } })),
      ...state.builtModels().map((m) => ({ name: m.name, where: 'Block model', also: m.attrs.map((a) => a.meta.label).join(' '), icon: 'blocks' as const, run: () => { revealRow(modelKey(m.id)); state.setModelsShown([m.id], true); } })),
      ...state.mapLayers.map((l) => ({ name: l.name, where: 'File', icon: 'lines' as const, run: () => { if (!l.visible) state.updateMapLayer(l.id, { visible: true }); revealRow(mapKey(l.id)); state.setTarget({ kind: 'layer', id: l.id }); zoom(); } })),
    ] },
    { label: 'Saved views', list: () => savedViews().map((q) => ({ name: q.name, where: 'Saved view', also: 'view', icon: 'views' as const, run: () => openView(q.id) })) },
    { label: 'Sections', list: () => savedSections().map((q) => ({ name: q.name, where: 'Saved section', also: 'section', icon: 'section' as const, run: () => { openSection(q.id); setView('section'); section.show('section'); } })) },
    { label: 'Layouts', list: () => (state.project?.layouts ?? []).map((l) => ({ name: l.name, where: 'Page', icon: 'sheet' as const, run: () => layout.show(l.id) })) },
  ]);
};
document.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && state.project) { e.preventDefault(); search(); } });
const header = h('header', { class: 'topbar' },
  h('div', { class: 'brand' }, h('span', { class: 'logo', 'aria-hidden': 'true' }, logoSvg()), h('span', { class: 'brand-name' }, 'Coreline Studio')),
  projectBtn,
  saveBadge(),
  ribbon.tabs,
  h('span', { class: 'spacer' }),
  h('button', { class: 'search-btn project-only', title: 'Search tools, holes and layers', 'aria-label': 'Search', onclick: () => search() }, icon('search', 16), h('span', { class: 'words' }, 'Search'), h('kbd', null, `${KEY === '⌘' ? '⌘ ' : 'Ctrl '}K`)),
  h('span', { class: 'privacy', title: 'All files are read and processed in this browser. Nothing is uploaded. If you switch on a map background, its provider can see the area you look at. Projects are saved in this browser\'s local storage on this computer.' }, 'Stays on this computer'),
  supportButton(),
  themeButton(),
  tip(h('button', { class: 'icon-btn gear project-only', onclick: () => settings() }, icon('settings', 22)), 'Settings', 'Coordinate system, benches and flitches, names and defaults, theme.'),
);

const tree = new LayerTree({
  addFiles: (layer) => addData(layer),
  buildModel: (id) => { const m = state.models.find((q) => q.id === id); if (m && openSetup(m)) { setTool('events'); return; } modelPanel.edit(id); setTool('model'); }, report: (id) => { reportOn(id); showData('models'); },
  modelLook: (p, id) => three.modelLook(p, id),
  dig: () => setTool('dig'),
  feature: () => featureHost,
  section: (id) => { openSection(id); setView(view() === 'map' && !layout.shown ? 'map' : 'section'); if (view() === 'section') section.show('section'); },
  topo: (v) => { if (v !== undefined) three.setTopo(v); return three.topoShown; },
});
const toolBody = h('div', { class: 'tool-scroll' });
const toolTitle = h('b');
const toolPanel = h('aside', { class: 'tool-panel', 'aria-label': 'Tool settings' },
  h('div', { class: 'tool-bar' }, toolTitle, h('button', { class: 'icon-btn', title: 'Close', 'aria-label': 'Close this tool', onclick: () => setTool(null) }, icon('close', 16))), toolBody);
const propsBody = h('div', { class: 'tool-scroll' });
const propsPanel = h('aside', { class: 'tool-panel hidden', 'aria-label': 'Properties' },
  h('div', { class: 'tool-bar' }, h('b', null, 'Properties'), h('button', { class: 'icon-btn', title: 'Close', 'aria-label': 'Close properties', onclick: () => showProps(false) }, icon('close', 16))), propsBody);
const main = h('main', { class: 'main' }, tabBar, h('div', { class: 'stage' }, viewHost, toolPanel, propsPanel));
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
const narrow = () => innerWidth <= 900;
const layersBtn = tip(h('button', { class: 'icon-btn panel-toggle', onclick: () => showLayers(document.body.classList.contains('layers-off')) }, icon('panel', 20)), 'Layers', 'Show or hide the layer panel.');
function showLayers(on: boolean, keep = true) {
  if (on && narrow() && state.project && toolOnScreen()) setTool(null); // one panel at a time on a small screen
  document.body.classList.toggle('layers-off', !on);
  layersBtn.setAttribute('aria-pressed', String(on));
  if (keep) { try { localStorage.setItem('cs.layers', on ? '1' : '0'); } catch { /* storage may be blocked */ } }
  if (state.project && !layout.shown) requestAnimationFrame(activate);
}
tabBar.append(layersBtn);
{ let kept: string | null = null; try { kept = localStorage.getItem('cs.layers'); } catch { /* storage may be blocked */ } showLayers(kept ? kept === '1' : !narrow(), false); }

for (const v of VIEWS) {
  viewHost.append(v.el);
  if (!wide(v.key)) tabBar.append(h('button', { class: 'tab', role: 'tab', 'data-key': v.key, onclick: () => setView(v.key) }, icon(v.icon, 20), v.label));
}
/** Hole log and the data pages are opened by their tool and by nothing else. The one that is open has a tab beside the views, to come back to it or close it. */
let pageOpen: string | null = null, lastSpace = 'map';
const pageBtn = h('button', { class: 'tab', role: 'tab', onclick: () => { if (pageOpen) setView(pageOpen); } });
const pageTab = h('span', { class: 'page-tab hidden', role: 'presentation' }, pageBtn, h('button', { class: 'icon-btn', title: 'Close this page', 'aria-label': 'Close this page', onclick: () => { pageOpen = null; if (wide(state.activeView)) setView(lastSpace); else syncPage(); } }, icon('close', 13)));
function syncPage() {
  pageTab.classList.toggle('hidden', !pageOpen);
  if (!pageOpen) return;
  const name = pageOpen === 'log' ? 'Hole log' : pageName(data.page_), tool = ribbon.all.find((q) => q.tool.id === (pageOpen === 'log' ? 'log' : `data-${data.page_}`))?.tool;
  pageBtn.dataset.key = pageOpen;
  if (pageBtn.textContent !== name) pageBtn.replaceChildren(icon(tool?.icon ?? 'table', 20), name);
}

// ---------- Views side by side ----------
const TOGETHER: ViewKey[] = ['map', '3d', 'section'], REVEAL = { map: plan, '3d': three, section };
let split = false;
try { split = localStorage.getItem('cs.split') === '1'; } catch { /* storage may be blocked */ }
const splitOn = () => split && !narrow() && TOGETHER.includes(state.activeView as ViewKey);
const onScreen = (key: string) => key === state.activeView || (splitOn() && TOGETHER.includes(key as ViewKey));
function activate() { for (const v of VIEWS) if (onScreen(v.key)) v.activate(); }
function setSplit(on: boolean) {
  split = on;
  try { localStorage.setItem('cs.split', on ? '1' : '0'); } catch { /* storage may be blocked */ }
  if (on && !state.section && state.project?.collars.length) { const s = state.defaultSection(); if (s) { state.section = s; state.emit('section'); } }
  setView(on && !TOGETHER.includes(state.activeView as ViewKey) ? 'map' : state.activeView);
}
/** The view that was clicked last is the one the tools work in. */
for (const v of VIEWS) v.el.addEventListener('pointerdown', () => { if (splitOn() && v.key !== state.activeView) { state.activeView = v.key; showFront(); syncShell(); syncModes(); } }, true);
state.on('selection', () => { const id = state.selectedHole; if (id && splitOn()) for (const k of TOGETHER) if (k !== state.activeView) REVEAL[k].reveal(id); });
let wasNarrow = narrow();
addEventListener('resize', () => { if (narrow() !== wasNarrow) { wasNarrow = narrow(); if (split && state.project && !layout.shown) setView(state.activeView); } });
const splitBtn = tip(h('button', { class: 'tab split-btn', 'aria-pressed': 'false', onclick: () => setSplit(!split) }, icon('sideBySide', 20), 'Side by side'), 'Side by side', 'Map, 3D and section on one screen. A click in one shows in all.');
tabBar.append(splitBtn, pageTab);
function showFront() {
  const all = splitOn();
  syncPage();
  cursor.linked = all;
  viewHost.classList.toggle('split', all);
  splitBtn.classList.toggle('on', split); splitBtn.setAttribute('aria-pressed', String(split));
  for (const x of VIEWS) { x.el.classList.toggle('active', onScreen(x.key)); x.el.classList.toggle('front', all && x.key === state.activeView); }
  tabBar.querySelectorAll<HTMLElement>('.tab[data-key]').forEach((b) => {
    b.classList.toggle('active', b.dataset.key === state.activeView);
    b.setAttribute('aria-selected', String(b.dataset.key === state.activeView));
  });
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
    for (const q of [...state.shownModels].reverse()) {
      out.push({ label: `${q.name}, ${q.meta?.label ?? ''}`, out: 'Hide this block model', leave: () => state.setModelsShown([q.id], false) });
      const only = filtersText(q);
      if (only) out.push({ label: `Only ${only}`, out: `Show every block of ${q.name}`, leave: () => state.setFilters(q.id, []) });
    }
    if (s) out.push({ label: `Level ${s.lo} to ${s.hi} m`, out: 'Show all levels', leave: () => state.clearSlice() });
    if (s && state.cut.on) out.push({ label: '3D cut', out: 'Stop cutting the 3D view', leave: () => { state.cut.on = false; state.emit('level'); } });
    if (state.workZ !== null) out.push({ label: `Working plane ${state.workZ} m`, out: 'Switch the working plane off', leave: () => state.setWorkZ(null) });
    if (three.corridor) out.push({ label: 'Section only', out: 'Show everything in 3D again', leave: () => { three.setCorridor(false); ribbon.sync(); syncModes(); } });
    for (const q of state.holeSets) if (state.hiddenSets.has(q.id) && state.setCount(q.id)) out.push({ label: `${q.name} hidden`, action: 'Show', out: `Show ${q.name}`, leave: () => state.setHolesShown(true, q.id) });
    const gone = state.areas.filter((a) => a.hidden);
    if (gone.length) out.push({ label: gone.length === 1 ? `${gone[0].name} hidden` : `${gone.length} ${gone.every((a) => a.dig) ? 'dig blocks' : 'areas'} hidden`, action: 'Show', out: 'Show them again', leave: () => state.setAreasShown(true) });
    const off = state.mapLayers.filter((l) => !l.visible);
    if (off.length) out.push({ label: off.length === 1 ? `${off[0].name} hidden` : `${off.length} layers hidden`, action: 'Show', out: 'Show these layers', leave: () => off.forEach((l) => state.updateMapLayer(l.id, { visible: true })) });
    const cut = state.mapLayers.filter((l) => l.visible && l.kind === 'lines' && !!l.hiddenGroups?.length);
    if (cut.length) out.push({ label: cut.length === 1 ? `Part of ${cut[0].name} hidden` : `Parts of ${cut.length} files hidden`, action: 'Show', out: 'Show every CAD layer', leave: () => cut.forEach((l) => state.updateMapLayer(l.id, { hiddenGroups: [] })) });
    if (m?.visible && state.shownModels.some((q) => [...state.hiddenClasses].some((k) => k.startsWith(`${q.meta?.field}|`)))) out.push({ label: 'Some materials hidden', action: 'Show', out: 'Show every material', leave: () => { state.hiddenClasses.clear(); state.touch(); state.emit('style'); } });
    showModes(modes, out, () => { setTool(null); three.setCorridor(false); state.resetView(); if (state.activeView === '3d') three.viewPreset('iso'); else if (state.activeView === 'map') plan.fit(); });
  });
}
for (const e of ['project', 'model', 'level', 'plane', 'view', 'style', 'layers', 'tool', 'section', 'mine', 'arrange'] as const) state.on(e, syncModes);

setViewHost({
  view: () => (layout.shown || wide(state.activeView) ? null : (state.activeView as ViewKey)), split: splitOn,
  looks: () => ({ ...(onScreen('map') && plan.window() ? { map: plan.window()! } : {}), ...(onScreen('3d') && three.where ? { '3d': three.where } : {}), ...(onScreen('section') && section.look ? { section: section.look } : {}) }),
  stretch: () => three.getExag(), corridor: () => three.corridor, ground: () => three.topoShown, box: () => three.boxShown, modelLook: (id) => { const { opacity, blocks } = three.modelLook(undefined, id); return { opacity, blocks }; },
  open: (v) => {
    lent = null; // the models are now those of the view
    for (const m of v.models) three.modelLook({ opacity: m.opacity, blocks: m.blocks }, m.id);
    three.setExag(v.stretch); three.setCorridor(!!v.corridor); three.setTopo(v.ground); three.setBox(v.box);
    if (v.from.section) section.show(v.from.section.level ? 'level' : 'section');
    if (v.from.map) plan.aim(v.from.map);
    if (v.from['3d']) three.aim(v.from['3d']);
    if (v.from.section) section.aim(v.from.section);
    if (split !== !!v.split) { state.activeView = v.view; setSplit(!!v.split); } else setView(v.view);
  },
});
const toolOnScreen = () => state.tool !== null && !wide(state.activeView);

// ---------- Properties of what was clicked ----------
/** Opens with the first click on something, and stays until it is closed. Closing it is remembered on this device. */
let propsOn = false, propsWanted = !narrow(), propsDue = 0, propsOf: Project | null = null;
try { if (localStorage.getItem('cs.props') === 'off') propsWanted = false; } catch { /* storage may be blocked */ }
const propsOnScreen = () => propsOn && !toolOnScreen() && !wide(state.activeView);
const featureHost: FeatureHost = {
  zoom: (all) => fitTo(all ? null : groundOf(state.targets, true)),
  properties: () => { if (layout.shown) layout.show(null); if (wide(view())) setView('map'); if (toolOnScreen()) setTool(null); showProps(true); },
  reveal: (key) => revealRow(key), log: () => setView('log'),
  volume: (of) => { askAbout(of); setTool('query'); },
  planned: () => { setTool('plan'); host.setPlacing(false); },
};
function showProps(on: boolean) {
  if (on && toolOnScreen()) setTool(null);
  if (on && narrow()) showLayers(false, false);
  propsOn = on;
  propsWanted = on && !narrow();
  if (!narrow()) try { localStorage.setItem('cs.props', on ? 'on' : 'off'); } catch { /* storage may be blocked */ }
  syncProps(); ribbon.sync();
}
/** Show or hide the panel; the views take the room that is left. */
function syncProps() {
  const was = !propsPanel.classList.contains('hidden'), now = propsOnScreen();
  propsPanel.classList.toggle('hidden', !now);
  if (now) { const top = propsBody.scrollTop; keepFocus(propsBody, () => propsBody.replaceChildren(propertiesPanel(featureHost))); propsBody.scrollTop = top; }
  if (was !== now && state.project && !layout.shown) requestAnimationFrame(activate);
}
for (const e of ['target', 'layers', 'style', 'model', 'mine', 'arrange', 'structures', 'section', 'project'] as const) state.on(e, () => {
  if (state.project !== propsOf) { propsOf = state.project; propsOn = false; } // another project starts without it
  if (e === 'target' && !propsOn && propsWanted && !narrow() && state.targets.length && !toolOnScreen()) { propsOn = true; ribbon.sync(); }
  cancelAnimationFrame(propsDue);
  propsDue = requestAnimationFrame(syncProps);
});

function setView(key: string) {
  const v = VIEWS.find((x) => x.key === key) ?? VIEWS[0];
  if (layout.shown) layout.show(null);
  state.activeView = v.key;
  if (wide(v.key)) pageOpen = v.key; else lastSpace = v.key;
  cursor.set(null);
  if (!onScreen('3d')) three.ruler.stop();
  if (!onScreen('section')) section.ruler.stop();
  if (!onScreen('3d') && !onScreen('section')) pen.stop();
  showFront();
  syncShell(); syncModes();
  requestAnimationFrame(() => { activate(); ribbon.sync(); });
  try { localStorage.setItem('dhs.view', v.key); } catch { /* storage may be blocked */ }
}

function syncShell() {
  syncPage();
  toolPanel.classList.toggle('hidden', !toolOnScreen()); syncProps();
  levelBar.setLevels(!wide(state.activeView) || (state.activeView === 'data' && data.page_ === 'models'));
  ribbon.sync();
}

/** `go`: leave Data and Hole log, where the tool panel has no room. */
function setTool(t: ToolKey | null, go = true) {
  const was = state.tool;
  state.tool = t;
  if (t !== 'draw') pen.stop();
  if (t !== 'pitdesign' && t !== 'blast') handles.set(null);
  if (t && narrow()) showLayers(false, false);
  if (t === 'plan') {
    placing = true;
    // Show what the holes are being planned against.
    if (!state.model) { const m = state.models.find((x) => x.imported); if (m) { state.showModel(m.id); lent = m.id; } }
  } else if (lent) { const id = lent; lent = null; state.setModelsShown([id], false); } // put the picture back as it was
  plan.onPlace = t === 'plan' && placing ? placeHole : null;
  plan.syncCursor();
  if (t !== was) state.touch();
  state.emit('tool');
  renderTool();
  if (t === 'plan') setView('map');
  else if (t && go && wide(state.activeView)) setView('map');
  else setView(state.activeView);
}

let placing = false;
/** Model that Place holes switched on by itself. */
let lent: string | null = null;
const host: ToolHost = {
  drawOutline: async (under, snap) => {
    setView('map');
    await new Promise((ok) => setTimeout(ok, 60)); // let the map take its size first
    return plan.drawOutline(under, snap);
  },
  placing: () => placing,
  setPlacing: (on) => { placing = on; plan.onPlace = on ? placeHole : null; if (on) setView('map'); plan.syncCursor(); renderTool(); },
};
layout.capture = (what) => (what === '3d' ? three.picture(true) : section.ready ? section.picture() : null);
layout.modelWindow = () => plan.window();
layout.onPlacing = () => ribbon.sync();
let ribbonBefore = 'data';
layout.onSpace = (on) => {
  if (!state.project) return;
  cursor.set(null);
  if (on) { if (ribbon.current !== 'layout') ribbonBefore = ribbon.current; ribbon.open('layout'); levelBar.setLevels(true); return; }
  if (ribbon.current === 'layout') ribbon.open(ribbonBefore);
  syncShell();
  requestAnimationFrame(activate);
};

const drawHost: DrawHost = {
  ready: () => {
    const v = view(), can = v === '3d' || (v === 'section' && section.measurable);
    if (!can) setView(state.section ? 'section' : '3d');
    return !!state.extent();
  },
  show: () => solidHost.show(), again: renderTool, model: () => { if (rockColumns().length) setTool('events'); else toast('A geology model needs drill holes with a rock code. Import logging first.', 'info', 6000); },
};
const shapeHost: ShapeHost = { show: () => solidHost.show(), again: renderTool, here: () => tree.here };
const pitHost: DesignHost = { ...shapeHost, drawOutline: (under) => host.drawOutline(under), map: () => setView('map'), look: (t) => { setView('3d'); requestAnimationFrame(() => three.fit(groundOf(t))); } };
const eventsHost: EventsHost = {
  again: () => { if (state.tool === 'events') renderTool(); ribbon.sync(); }, draw: () => setTool('draw'),
  grid: (p, at, maxDist) => modelPanel.gridFor(p, [{ smp: at, s: { maxDist } }]), reach: (ref, team) => Math.max(...(team === 'all' && state.holeSets.length ? state.holeSets.filter((q) => state.setCount(q.id)).map((q) => q.id) : [team]).map((q) => modelPanel.defaults(ref, q).maxDist)), // far enough for the most widely spaced holes
  show: () => { if (!onScreen('3d') && !onScreen('section')) setView('3d'); },
};
pen.onChange = () => { if (state.tool === 'draw') renderTool(); ribbon.sync(); };

const mineHost: PitHost = { again: () => renderTool(), top: () => { toolBody.scrollTop = 0; }, open: (t) => { setTool(t); toolBody.scrollTop = 0; }, show: (id) => { if (!onScreen('3d')) setView('3d'); requestAnimationFrame(() => three.fit(groundOf([{ kind: 'layer', id }]))); } };
const checkHost: CheckHost = {
  show: (g, where) => { if (layout.shown || view() !== where) setView(where); setTimeout(() => { if (where === '3d') three.fit(g); else plan.fit(g ?? undefined); }, 60); },
  rows: (t, id) => { data.showRows(t, id); showData('data'); },
};
checkHooks.open = () => { setTool('checks', false); };
function renderTool() {
  const t = state.tool;
  if (!state.project || !t) { handles.set(null); toolBody.replaceChildren(); return; }
  toolTitle.textContent = TOOL_NAMES[t];
  if (t === 'model') { toolBody.replaceChildren(h('div', { class: 'tool-body' }, modelPanel.el)); modelPanel.render(); return; }
  if (t === 'averages') { keepFocus(toolBody, () => { const top = toolBody.scrollTop; toolBody.replaceChildren(averagesPanel(renderTool, () => settings('levels'))); toolBody.scrollTop = top; }); return; }
  const top = toolBody.scrollTop;
  toolBody.replaceChildren(t === 'plan' ? planPanel(host) : t === 'query' ? queryPanel(renderTool) : t === 'checks' ? checksPanel(checkHost, renderTool) : t === 'forecast' ? forecastPanel(renderTool, () => setTool('plan')) : t === 'surveys' ? surveysPanel(renderTool) : t === 'draw' ? drawPanel(drawHost) : t === 'events' ? eventsPanel(eventsHost) : t === 'dig' ? digPanel(host, renderTool) : t === 'surface' ? surfacePanel(shapeHost) : t === 'contours' ? contoursPanel(shapeHost) : t === 'cutsurface' ? cutSurfacePanel(shapeHost) : t === 'cut' ? joinPanel(shapeHost) : t === 'pitdesign' ? pitDesignPanel(pitHost) : t === 'blast' ? blastPanel(pitHost) : t === 'pit' ? pitPanel(mineHost) : t === 'schedule' ? schedulePanel(mineHost) : h('span'));
  toolBody.scrollTop = top;
}

let sampleLegends: { ref: string; title: string }[] = [];
function renderLegendAll() {
  sampleLegends = state.mapLayers.flatMap((l) => (l.kind === 'points' && l.visible && l.field ? [{ ref: fieldRef(l.id, l.field), title: `${l.name}, ${l.field}` }] : [])).slice(0, 3);
  const a = document.getElementById('plan-legend');
  const b = document.getElementById('three-legend');
  const b2 = document.getElementById('three-legend2');
  for (const el of [a, b]) if (el) {
    if (state.model) modelLegend(el); else renderLegend(el, state.holesVisible() || !sampleLegends.length ? state.colorBy : null);
    for (const s of sampleLegends) { const q = h('div', { class: 'legend-more' }); renderLegend(q, s.ref, s.title); if (q.childElementCount) { el.classList.remove('hidden'); el.append(q); } }
  }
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
            h('button', { class: 'btn', onclick: () => openImport() }, 'Add my data'),
          h('button', { class: 'btn', onclick: () => void loadDemo() }, 'Explore the demo project'),
          h('button', { class: 'btn', onclick: openLessons }, 'Take a guided lesson'),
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
  return h('div', { class: 'welcome-foot' }, gh, h('span', { class: 'dot' }, '·'), h('a', { class: 'foot-link', href: 'https://coreline-studio.uk/support', target: '_blank', rel: 'noopener' }, 'Buy me a coffee'));
}

lessonHost.demo = async () => {
  if (state.project?.name.startsWith('Demo:') && state.models.some((m) => m.id === 'demo-reserve')) { layout.show(null); setView('map'); return; }
  const old = (await savedProjects()).find((q) => q.name.startsWith('Demo:'));
  if (old) await openProject(old.id); else await loadDemo();
};
async function loadDemo() {
  const p = await buildDemo();
  await state.save(p);
  state.setProject(p);
  toast('Demo loaded: drill holes and two block models. Tick a model in the Layers list to see it', 'ok');
}

/** Demo projects saved before the deposit was redrawn get the new data; anything the user added stays. */
async function renewDemo(old: Project): Promise<Project> {
  const p = await buildDemo(), had = new Set(p.collars.map((c) => c.holeId)), mine = (old.collars ?? []).filter((c) => !had.has(c.holeId) && !/^MZD\d+$/.test(c.holeId)), kept = new Set(mine.map((c) => c.holeId));
  p.id = old.id; p.created = old.created;
  p.areas = old.areas; p.planned = old.planned; p.blasts = old.blasts; p.benching = old.benching; p.settings = old.settings; p.layouts = old.layouts; p.sections = old.sections; p.months = old.months; p.qc = old.qc; p.photos = old.photos; p.pit = old.pit; p.schedule = old.schedule; p.views = old.views;
  // Their names and layers stay too; what is new in the demo goes where the demo has it.
  p.names = old.names;
  p.holeSets = [...(p.holeSets ?? []).map((q) => ({ ...q, name: old.holeSets?.find((o) => o.id === q.id)?.name ?? q.name })), ...(old.holeSets ?? []).filter((o) => !p.holeSets?.some((q) => q.id === o.id))];
  if (old.layers?.length) {
    const own = old.layers, placed = new Set(own.flatMap((l) => l.items)), fresh = (p.layers ?? []).map((l) => ({ ...l, items: l.items.filter((k) => !placed.has(k)) })).filter((l) => l.items.length);
    for (const l of fresh) { const home = own.find((o) => o.id === l.id || o.name === l.name); if (home) home.items.push(...l.items); }
    p.layers = [...own, ...fresh.filter((l) => !own.some((o) => o.id === l.id || o.name === l.name))];
  }
  // Holes the user added stay, with their data.
  p.collars.push(...mine); p.surveys.push(...old.surveys.filter((r) => kept.has(r.holeId)));
  for (const t of old.tables) { const home = p.tables.find((q) => q.id === t.id), rows = t.rows.filter((r) => kept.has(r.holeId)); if (home) home.rows.push(...rows); else p.tables.push(t); }
  // Colours and cut-offs the user chose stay; the ones the app once guessed for gold do not.
  for (const [f, st] of Object.entries(old.style.numericRanges)) if (st.breaks && !(st.breaks.length === 2 && (st.names ?? []).join() === 'Waste,Low grade,High grade')) p.style.numericRanges[f] = st;
  for (const [f, c] of Object.entries(old.style.categoryColors)) p.style.categoryColors[f] = { ...p.style.categoryColors[f], ...c };
  for (const l of p.mapLayers ?? []) l.id = old.mapLayers?.find((o) => o.name === l.name)?.id ?? l.id; // saved views and layers know them by it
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
  if (lost.length) toast(`The blocks of ${lost.join(' and ')} are no longer in this browser’s storage. Add the file again.`, 'error', 12000);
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
let covered: ReturnType<typeof state.extent> = null; // ground there is something to look at
for (const e of ['model', 'layers'] as const) state.on(e, () => {
  const was = covered, now = covered = state.extent();
  if (!state.project || !now || JSON.stringify(was) === JSON.stringify(now)) return;
  if (!was) state.startLevel(); // the first data in an empty project
  // What was just added must be on screen; when ground is only taken away, the view stays.
  const w = was && Math.max(was.maxX - was.minX, was.maxY - was.minY) * 0.05, grown = !was || now.minX < was.minX - w! || now.maxX > was.maxX + w! || now.minY < was.minY - w! || now.maxY > was.maxY + w!;
  requestAnimationFrame(() => { if (grown) plan.fit(); three.reframe(grown); });
});
state.on('project', () => {
  covered = state.extent();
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
  setTool(state.tool === 'plan' ? null : state.tool, state.tool !== 'averages' && state.tool !== 'checks');
  ribbon.sync();
});
/** Re-render a panel unless the user is typing or picking a colour in it. */
/** Tools that make or measure shapes: their choices follow the layers. */
const SHAPES: ToolKey[] = ['surface', 'contours', 'cutsurface', 'cut', 'pitdesign', 'blast'];
const idle = (el: Element | null) => !el || !el.contains(document.activeElement) || !(document.activeElement instanceof HTMLInputElement);
state.on('style', () => {
  renderLegendAll(); ribbon.sync();
  if (state.tool && ['query', 'averages', 'forecast', 'surveys', 'draw', 'events', 'dig', 'pitdesign', 'blast', 'pit', 'schedule'].includes(state.tool) && idle(toolPanel)) renderTool();
});
state.on('model', () => { renderLegendAll(); ribbon.sync(); if (state.tool !== 'model') renderTool(); });
state.on('view', () => { renderLegendAll(); ribbon.sync(); });
state.on('layers', () => renderLegendAll());
fitAll.run = () => fitTo(null);
/** Open the settings of a row in the layer list. */
const revealRow = (key: string) => { if (layout.shown) layout.show(null); if (!narrow()) showLayers(true); tree.reveal(key); };
for (const [v, key] of [[plan, 'map'], [three, '3d'], [section, 'section']] as const) v.onMenu = (spot) => openViewMenu(spot, {
  ...featureHost,
  measure: (p) => { if (key === 'map') plan.measureFrom(p[0], p[1]); else { v.ruler.start(); v.ruler.add(p); } },
  across: () => key === 'section' && section.shown === 'section',
  section: () => { setView('section'); section.show('section'); },
});
state.on('arrange', () => { ribbon.sync(); renderLegendAll(); if (state.tool && idle(toolPanel)) renderTool(); });
// A click or Tab that leaves a changed box saves it first. Place holes draws its panel again after that click or Tab has arrived, or the button or box it went to would be gone.
let pressed = false, stale = false, due = 0;
const renderPlan = () => {
  if (due) return;
  due = window.setTimeout(() => {
    due = 0;
    if (state.tool !== 'plan') return;
    if (pressed) { stale = true; return; } // drawn when the button is let go
    const now = document.activeElement;
    if (!(now instanceof HTMLInputElement) || !toolBody.contains(now)) { renderTool(); return; }
    keepFocus(toolBody, renderTool);
    if (document.activeElement instanceof HTMLInputElement && document.activeElement.type !== 'color') document.activeElement.select();
  });
};
toolBody.addEventListener('pointerdown', () => { pressed = true; }, true);
for (const e of ['pointerup', 'pointercancel']) window.addEventListener(e, () => { if (pressed) setTimeout(() => { pressed = false; if (stale) { stale = false; renderPlan(); } }); }, true);
state.on('mine', () => { if (state.tool === 'plan') renderPlan(); else renderTool(); ribbon.sync(); });
data.onPage = () => syncShell();
data.openLog = () => setView('log');
data.models = { importModel: () => void openBlockImport(), buildModel: () => { setView('map'); setTool('model'); } };
state.on('section', () => ribbon.sync());
state.on('undo', () => { ribbon.sync(); if ((state.tool === 'events' || state.tool === 'draw' || SHAPES.includes(state.tool!)) && idle(toolPanel)) renderTool(); });
state.on('target', () => { if (state.tool === 'plan') renderPlan(); else if ((state.tool === 'query' && followTarget()) || ((state.tool === 'dig' || state.tool === 'pitdesign') && idle(toolPanel))) renderTool(); ribbon.sync(); });
state.on('layers', () => { if (state.tool && ['query', 'checks', 'surveys', 'draw', 'events', ...SHAPES, 'pit', 'schedule'].includes(state.tool) && idle(toolPanel)) renderTool(); ribbon.sync(); });
edit.onMap.pickMove = async () => { setView('map'); await new Promise((ok) => setTimeout(ok, 60)); return plan.pickMove(); };
for (const e of ['level', 'plane'] as const) state.on(e, () => { ribbon.sync(); if (state.tool && state.tool !== 'model') renderTool(); });
state.on('selection', () => {
  if (state.selectedHole && state.activeView === 'data') data.render();
});

// In the Section view with nothing selected, Delete means the section you are looking at.
bindDeleteKeys(() => (state.targets.length ? state.targets : state.activeView === 'section' && section.shown === 'section' && state.section ? [{ kind: 'section' }] : []), () => layout.shown || plan.drawing || plan.outlining, () => { if (state.tool) setTool(null); });
edit.bindEditKeys(() => layout.shown || plan.drawing || plan.outlining, () => tree.here);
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

try { const v = localStorage.getItem('dhs.view'); if (v && VIEWS.some((x) => x.key === v)) state.activeView = v; } catch { /* ignore */ }
document.body.classList.remove('has-project');
void renderWelcome();
// Reopen the most recent project
void savedProjects().then((l) => { if (l.length && !state.project) void openProject(l[0].id); });
