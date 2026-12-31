import { orientAll, type OrientedStructure } from './core/structures';
import { arrange, layerWith, putIn, setIdOf, type DataKey } from './core/arrange';
import { gridBox } from './core/grid';
import { demSample, layerBounds, projectDem } from './core/layers';
import { desurveyAll, positionAt } from './core/desurvey';
import { trueWidth, type Plane } from './core/trueWidth';
import { defaultCategoryColor, hexToRgb, normalise, rampColor, rgbToHex, type RGB } from './core/color';
import { groupByHole, numericStats, toNumber } from './core/intervals';
import type { SectionDef } from './core/types';
import { fieldRef, parseFieldRef, type CellValue, type FieldRef, type HolePath, type IntervalRow, type IntervalTable, type Project, type NumericStyle, type HolesWithModel, type MapLayer, type StructureData, type Area, type AveragesView, type Benching, type Collar, type PlannedHole, type HoleSet, type Layer, type ToolKey, type LinesLayer, type RampName, type PointsLayer, type SurfaceSample } from './core/types';
import { sampleTable } from './core/samples';
import { DEFAULT_BENCHING, flitchFloor, flitchHeight } from './core/mine';
import { copy, same } from './core/history';
import type { BlockFilter } from './core/blockFilter';
import type { ModelResult } from './model/engine';
import { emptyProject, newId, saveProject, storageMode } from './store/db';
import { activeFilters, reopen, attrOf, columnOf, isModelOnly, onClasses, packed, ZONES, useAttr, type ModelAttr } from './models';
import { plainName, unitFactor, unitIn } from './io/blockModel';
import { closedIn } from './io/solids';
import type { Piece } from './io/parts';
import { scopeOf, type Scope } from './core/inside';
import { holeValues, shortNames, type HoleValue } from './core/values';

export type AppEvent = 'project' | 'style' | 'selection' | 'model' | 'section' | 'view' | 'save' | 'focus' | 'layers' | 'structures' | 'level' | 'mine' | 'tool' | 'target' | 'scope' | 'arrange' | 'undo' | 'photos' | 'plane';

export interface Extent { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }


export type { SectionDef };
export interface LevelDef {
  rl: number;
  thickness: number;
}

export interface ModelEntry {
  id: string;
  /** Every column of data this model holds, on the same blocks. */
  attrs: ModelAttr[];
  /** Column on screen; only written when saving. */
  shown?: string;
  /** kind, result and meta are those of the column on screen (see models.ts). */
  kind: 'grade' | 'geology';
  name: string;
  visible: boolean;
  result: ModelResult | null;
  meta: ModelMeta | null;
  settings: unknown; // owned by the model panel
  summary: string;
  /** Only in the demo and in older projects, which kept their models in two groups. */
  role?: 'reserve' | 'gc';
  /** Read from a file instead of built here. */
  imported?: boolean;
  /** Density per block, when the file has it. */
  density?: Float32Array | null;
  /** One line about where it came from. */
  note?: string;
  /** Only blocks that meet all of these are drawn. */
  filters?: BlockFilter[];
}

export interface ModelMeta {
  field: FieldRef;
  label: string;
  unit: string;
  sg: number;
  method: string;
}

export interface FieldInfo {
  ref: FieldRef;
  table: IntervalTable;
  column: string;
  kind: 'numeric' | 'categorical';
  unit: string;
  label: string;
}

/** The last thing clicked: what the Delete key removes. */
export type Target = { kind: 'section' | 'structures' | 'allPlanned' } | { kind: 'hole' | 'set' | 'area' | 'planned' | 'layer' | 'model'; id: string };

/** Cut-offs people commonly start from. Only a start: every project sets its own. */
const USUAL_CUTS: Record<string, { unit: string; cuts: number[] }> = {
  cu: { unit: '%', cuts: [0.3, 0.6, 1] }, au: { unit: 'g/t', cuts: [0.3, 0.6, 1] }, ag: { unit: 'g/t', cuts: [30, 60, 120] },
  zn: { unit: '%', cuts: [2, 4, 8] }, pb: { unit: '%', cuts: [1, 3, 6] }, ni: { unit: '%', cuts: [0.4, 0.8, 1.2] }, fe: { unit: '%', cuts: [30, 45, 55] },
};
const NO_ROWS: IntervalTable = { id: 'model', name: 'Block model', role: 'other', columns: [], rows: [] };

const BLANK_NAME = 'Untitled project';

class AppState {
  /** Everything selected; the last one leads. */
  targets: Target[] = [];
  /** Which parts of the selected files and models were clicked: one solid, one polygon, one sample, one block. None: all of it. */
  parts: Piece[] = [];
  private pickedHoles = new Set<string>();
  get target(): Target | null { return this.targets[this.targets.length - 1] ?? null; }
  project: Project | null = null;
  paths = new Map<string, HolePath>();
  byHole = new Map<string, Map<string, IntervalRow[]>>(); // tableId -> hole -> rows
  /** Field chosen under Display (used when no model is shown). */
  displayField: FieldRef | null = null;
  /** Optional second strip beside holes on sections (off by default). */
  secondary: FieldRef | null = null;
  /** Write the imported data beside each interval, in 3D and on sections. */
  showValues = false;
  /** Columns written; null = the one that colours the holes. */
  valueRefs: FieldRef[] | null = null;
  /** Write the depths of each interval as well. */
  valueDepths = true;
  private written: { key: string; holes: Map<string, HoleValue[]> } = { key: '', holes: new Map() };
  models: ModelEntry[] = [];
  activeModelId: string | null = null;
  level: LevelDef = { rl: 0, thickness: 10 };
  /** What drill holes show while a model is on screen (default: hidden). */
  holesWithModel: HolesWithModel = 'off';
  /** Datasets of drill holes that are switched off. */
  hiddenSets = new Set<string>();
  /** Dataset of each hole, by hole name. */
  private sets = new Map<string, string>();
  /** Datasets drilled so close together that names and collars need less room. */
  private close = new Set<string>();
  /** Layer that files opened now go into, unless the user picks another. */
  into: string | null = null;
  showPlanned = true;
  /** Lines of the saved sections on the map. */
  sectionLines = true;
  /** Open tool on the right, or none. */
  tool: ToolKey | null = null;
  /** Bench, flitch or slab the user picked; null = all levels. */
  picked: { lo: number; hi: number } | null = null;
  /** The working plane: the elevation that drawing and placing go in at when nothing else gives a height. null = off. It never changes what is shown. */
  workZ: number | null = null;
  /** 3D shows only the picked level, plus this much ground above and below it. */
  cut = { on: false, above: 0, below: 0 };
  /** Material classes and rock units switched off: `${field}|${class index or rock code}`. */
  hiddenClasses = new Set<string>();
  /** Choices for the averages by level. */
  averages: AveragesView = {};
  /** Volumes of a block model are shown in tonnes. */
  tonnes = false;
  /** Hole log and Data show only what is inside this area; null = everything. */
  inArea: string | null = null;
  /** Hole log and Data show only one dataset of holes; null = all. */
  inSet: string | null = null;
  private scoped: { key: string; scope: Scope } | null = null;
  selectedPlanned: string | null = null;
  selectedHole: string | null = null;
  showLabels = true;
  section: SectionDef | null = null;
  activeView = 'map';
  intercept: { field: FieldRef | null; cutoff: number; minLength: number; maxDilution: number; includeCutoff: number | null } = { field: null, cutoff: 0.3, minLength: 4, maxDilution: 4, includeCutoff: null };
  private listeners = new Map<AppEvent, Set<() => void>>();
  private saveTimer = 0;
  saveStatus: 'saved' | 'saving' | 'error' = 'saved';
  /** Why the last save failed, in words for the user. */
  saveProblem: string | null = null;
  private catIndex = new Map<string, Map<string, number>>();

  on(evt: AppEvent, fn: () => void): () => void {
    let s = this.listeners.get(evt);
    if (!s) this.listeners.set(evt, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  emit(evt: AppEvent) {
    if ((evt === 'model' || evt === 'view' || evt === 'layers' || evt === 'structures' || evt === 'mine' || evt === 'arrange') && this.project) this.touch();
    this.listeners.get(evt)?.forEach((fn) => {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    });
  }

  /** The model tab currently selected (may be hidden). */
  activeModel(): ModelEntry | null {
    return this.models.find((m) => m.id === this.activeModelId) ?? null;
  }

  /** Every model drawn in the views. The one that was picked last comes last, so it lies on top. */
  get shownModels(): ModelEntry[] {
    const on = this.models.filter((m) => m.visible && m.result && m.meta), lead = on.find((m) => m.id === this.activeModelId);
    return lead ? [...on.filter((m) => m !== lead), lead] : on;
  }

  /** The leading model of those drawn: it colours the holes and is what the tools start from. Null when none is drawn. */
  get model(): ModelResult | null {
    const m = this.activeModel();
    return m && m.visible && m.result ? m.result : null;
  }

  get modelMeta(): ModelMeta | null {
    const m = this.activeModel();
    return m && m.visible && m.result ? m.meta : null;
  }

  /** Field used to colour holes everywhere: the shown model's field, otherwise the Display choice. */
  get colorBy(): FieldRef | null {
    return this.modelMeta?.field ?? this.displayField;
  }

  set colorBy(v: FieldRef | null) {
    this.displayField = v;
  }

  /** True when a model is shown and the holes show other data (the secondary field) instead of the model's field. */
  get holesShowOther(): boolean {
    return !!this.model && this.holesWithModel === 'other' && !!this.field(this.secondary);
  }

  /** Field that colours the drill holes themselves. */
  get holeField(): FieldRef | null {
    return this.holesShowOther ? this.secondary : this.colorBy;
  }

  /** Field drawn as the thinner strip beside each hole (none when the holes already show the other data). */
  get stripField(): FieldRef | null {
    if (this.holesShowOther) return null;
    return this.secondary && this.secondary !== this.colorBy ? this.secondary : null;
  }

  /** Columns written along the holes, in the order of the tables. */
  valueFields(): FieldInfo[] {
    const all = this.fields(), chosen = this.valueRefs;
    if (chosen) return all.filter((f) => chosen.includes(f.ref));
    const f = all.find((q) => q.ref === this.holeField) ?? all.find((q) => q.ref === this.displayField) ?? all.find((q) => q.kind === 'numeric') ?? all[0];
    return f ? [f] : [];
  }

  /** What is written along one hole. */
  valuesOf(holeId: string, fields = this.valueFields()): HoleValue[] {
    const key = JSON.stringify([fields.map((f) => f.ref), this.valueDepths]);
    if (this.written.key !== key) this.written = { key, holes: new Map() };
    let v = this.written.holes.get(holeId);
    if (!v) {
      const names = shortNames(fields);
      this.written.holes.set(holeId, (v = holeValues(fields.map((f, i) => ({ table: f.table.id, column: f.column, name: names[i], numeric: f.kind === 'numeric', rows: this.rowsFor(f.ref, holeId) })), this.valueDepths)));
    }
    return v;
  }

  setValues(p: { on?: boolean; fields?: FieldRef[] | null; depths?: boolean }) {
    if (p.on !== undefined) this.showValues = p.on;
    if (p.fields !== undefined) this.valueRefs = p.fields;
    if (p.depths !== undefined) this.valueDepths = p.depths;
    this.emit('view');
  }

  /** Holes and models are separate layers: showing one never hides the other. */
  holesVisible(): boolean { return this.holeSets.some((q) => !this.hiddenSets.has(q.id) && this.setCount(q.id) > 0); }
  get holeSets(): HoleSet[] { return this.project?.holeSets ?? []; }
  setOf(holeId: string): string { return this.sets.get(holeId) ?? ''; }
  holeShown(holeId: string): boolean { return !this.hiddenSets.has(this.setOf(holeId)); }
  setCount(id: string): number { let n = 0; for (const x of this.sets.values()) if (x === id) n++; return n; }
  /** Hole in a dataset with only a few metres between holes. */
  isClose(c: Collar): boolean { return this.close.has(setIdOf(c)); }
  get closeSets(): string[] { return [...this.close]; }
  /** Collars drawn in the views. */
  shownCollars(): Collar[] { return (this.project?.collars ?? []).filter((c) => !this.hiddenSets.has(setIdOf(c))); }

  setHolesShown(on: boolean, set?: string) {
    if (set) { if (on) this.hiddenSets.delete(set); else this.hiddenSets.add(set); } else this.hiddenSets = new Set(on ? [] : this.holeSets.map((q) => q.id));
    this.emit('view'); this.emit('style');
  }

  // ---------- The user's own layers ----------
  get layers(): Layer[] { return this.project?.layers ?? []; }
  layerOf(key: DataKey): Layer | null { return layerWith(this.layers, key); }
  /** Name for a new layer that no other has. */
  freeLayerName(base = 'New layer'): string { let name = base, n = 2; while (this.layers.some((l) => l.name === name)) name = `${base} ${n++}`; return name; }
  addLayer(name: string): Layer | null {
    if (!this.project) return null;
    const l: Layer = { id: newId(), name, items: [] };
    (this.project.layers ??= []).push(l);
    this.emit('arrange');
    return l;
  }
  /** Put datasets in a layer, or in none. */
  putIn(keys: DataKey[], layerId: string | null) {
    if (!this.project) return;
    putIn((this.project.layers ??= []), keys, layerId);
    this.emit('arrange');
  }

  /** A project with nothing in it. It is only stored once there is something to keep. */
  startEmpty() { this.setProject(emptyProject(BLANK_NAME), true); }
  private blank = false;
  /** Still as it was opened: nothing added, nothing named. */
  get untouched(): boolean {
    const p = this.project;
    if (!this.blank || !p) return false;
    return this.blank = p.name === BLANK_NAME && !p.crs && !p.settings && !p.benching && !p.structures && !p.qc && !p.pit && !p.schedule && !this.models.length && [p.collars, p.surveys, p.tables, p.layers, p.holeSets, p.mapLayers, p.areas, p.planned, p.layouts, p.sections, p.views, p.blasts, p.photos, p.months?.list].every((l) => !l?.length);
  }

  /** Choose what drill holes show while a model is on screen. 'other' needs a field that differs from the model's. */
  setHolesWithModel(v: HolesWithModel) {
    this.holesWithModel = v;
    if (v === 'other') {
      const mf = this.activeModel()?.meta?.field ?? null;
      if (!this.field(this.secondary) || this.secondary === mf) {
        const fs = this.fields();
        const cand = fs.find((f) => f.kind === 'numeric' && f.ref !== mf) ?? fs.find((f) => f.ref !== mf);
        this.secondary = cand?.ref ?? null;
      }
    }
    this.emit('view');
    this.emit('style');
  }

  /** Show only this model in every view, or none. */
  showModel(id: string | null) {
    for (const m of this.models) m.visible = m.id === id;
    if (id) this.activeModelId = id;
    this.emit('model');
    this.emit('style');
  }

  /** Switch models on or off beside the others. The leading one is always one that is shown. */
  setModelsShown(ids: string[], on: boolean) {
    for (const m of this.models) if (ids.includes(m.id)) m.visible = on;
    const last = ids[ids.length - 1];
    if (on && last) this.activeModelId = last;
    else if (!this.model) this.activeModelId = this.shownModels.at(-1)?.id ?? this.activeModelId;
    this.emit('model');
    this.emit('style');
  }

  /** Let a model that is drawn lead the others. */
  leadModel(id: string) {
    if (this.activeModelId === id || !this.models.some((m) => m.id === id && m.visible)) return;
    this.activeModelId = id;
    this.emit('model');
    this.emit('style');
  }

  /** Draw only the blocks that meet all conditions. */
  setFilters(id: string, filters: BlockFilter[]) {
    const m = this.models.find((x) => x.id === id);
    if (!m) return;
    const was = JSON.stringify(activeFilters(m));
    m.filters = filters.length ? filters : undefined;
    this.emit(JSON.stringify(activeFilters(m)) === was ? 'arrange' : 'model'); // an empty condition changes nothing on screen
  }

  /** Show another column of a model: gold instead of copper, or its rock types. */
  setAttr(id: string, field: string) {
    const m = this.models.find((x) => x.id === id);
    if (!m || m.meta?.field === field) return;
    useAttr(m, field);
    this.emit('model');
    this.emit('style');
  }

  /** Give the rock codes of a model their colours. */
  colourAttrs(m: ModelEntry) {
    for (const a of m.attrs) if (a.kind === 'geology') { const was = copy(this.project!.style.categoryColors[a.meta.field]), of = a.meta.field.startsWith(ZONES) ? this.materials(a.meta.field.slice(ZONES.length)) : null, map = (this.project!.style.categoryColors[a.meta.field] ??= {}); if (of) of.names.forEach((c, i) => { map[c] = of.colors[i]; }); a.result.categories.forEach((c, i) => { map[c] ??= defaultCategoryColor(c, i); }); if (!same(was, map)) this.onAuto('categoryColors', a.meta.field, was, map); }
  }

  get benching(): Benching { return this.project?.benching ?? DEFAULT_BENCHING; }
  get areas(): Area[] { return this.project?.areas ?? []; }
  get shownAreas(): Area[] { return this.areas.filter((a) => !a.hidden); }
  setAreasShown(on: boolean, id?: string) { for (const a of this.areas) if (!id || a.id === id) a.hidden = !on; this.emit('mine'); }

  /** What is inside the area chosen in Hole log and Data, or null when nothing is chosen. */
  scope(): Scope | null {
    const a = this.areas.find((x) => x.id === this.inArea);
    if (!a) return null;
    const key = JSON.stringify([a.id, a.outline, a.lo, a.hi]);
    if (this.scoped?.key !== key) this.scoped = { key, scope: scopeOf(a, this.paths) };
    return this.scoped.scope;
  }
  setInSet(id: string | null) { this.inSet = id; this.emit('scope'); }
  /** Left in by the choice of holes in Hole log and Data. */
  inShownSet(holeId: string): boolean { return !this.inSet || this.setOf(holeId) === this.inSet; }
  setInArea(id: string | null) { this.inArea = id; this.touch(); this.emit('scope'); }

  get planned(): PlannedHole[] { return this.project?.planned ?? []; }
  /** Planned holes that are not part of a blast pattern. Patterns have their own tool and files. */
  get drillPlan(): PlannedHole[] { return this.planned.filter((q) => !q.blast); }

  setBenching(b: Benching) {
    if (!this.project) return;
    this.project.benching = b;
    this.clearSlice(); // old levels may not exist in the new layout
  }

  /** The ground being looked at: the picked level, or everything from the lowest to the highest block. */
  get slice(): { lo: number; hi: number } { return this.picked ?? this.fullRange(); }

  fullRange(): { lo: number; hi: number } {
    let lo = Infinity, hi = -Infinity;
    for (const m of this.models) if (m.result) { const g = m.result.grid; lo = Math.min(lo, g.oz - g.dz / 2); hi = Math.max(hi, g.oz + (g.nz - 0.5) * g.dz); }
    if (hi > lo) return { lo, hi };
    const e = this.extent();
    return !e ? { lo: 0, hi: 1 } : e.maxZ > e.minZ ? { lo: e.minZ, hi: e.maxZ } : { lo: e.minZ - 1, hi: e.minZ + 1 };
  }

  /** Elevation maps are cut at, or null to look down on the top of the model. */
  get mapRl(): number | null { return this.picked ? this.level.rl : null; }
  /** The same for any level: half-way up its top flitch. */
  rlOf(l: { lo: number; hi: number } | null): number | null { return l ? l.hi - Math.min(l.hi - l.lo, flitchHeight(this.benching)) / 2 : null; }

  /** Short name of a level: 480, or 480-U / 480-L when flitches are called upper and lower. */
  levelName(lo: number, hi: number): string {
    const b = this.benching, r = (v: number) => String(Math.round(v * 100) / 100);
    if (b.naming === 'ul' && b.flitches === 2 && Math.abs(hi - lo - b.height / 2) < 1e-6) {
      const bench = Math.floor((lo - b.base) / b.height + 1e-9) * b.height + b.base;
      if (Math.abs(lo - bench) < 1e-6) return `${r(bench)}-L`;
      if (Math.abs(lo - bench - b.height / 2) < 1e-6) return `${r(bench)}-U`;
    }
    return r(lo);
  }

  /** Dig block number of an area at the current level, e.g. RAK-480-U-03. */
  digName(index: number, level: { lo: number; hi: number } | null = this.picked): string {
    const pre = this.project?.settings?.digPrefix?.trim();
    return [pre || null, level ? this.levelName(level.lo, level.hi) : null, String(index + 1).padStart(2, '0')].filter(Boolean).join('-');
  }

  clearSlice() {
    this.picked = null;
    this.touch();
    this.emit('level');
  }

  setWorkZ(z: number | null) {
    this.workZ = z === null || !Number.isFinite(z) ? null : Math.round(z * 1000) / 1000;
    this.touch();
    this.emit('plane');
  }
  /** Where the working plane starts when it is switched on: the floor of the level being looked at. */
  firstWorkZ(): number { return this.picked?.lo ?? flitchFloor(this.benching, this.level.rl); }

  /** Back to the plain picture: every level, no block model, all holes and layers shown. */
  resetView() {
    this.cut.on = false;
    this.hiddenClasses.clear();
    this.showPlanned = true; this.hiddenSets.clear();
    for (const a of this.areas) a.hidden = false;
    for (const l of this.mapLayers) { l.visible = true; if (l.kind === 'lines') l.hiddenGroups = []; }
    this.setTargets([]);
    this.clearSlice();
    this.setWorkZ(null);
    this.showModel(null);
    for (const e of ['view', 'layers', 'mine', 'style'] as const) this.emit(e);
  }

  classShown(ref: FieldRef, key: number | string): boolean { return !this.hiddenClasses.has(`${ref}|${key}`); }
  setClassShown(ref: FieldRef, key: number | string, on: boolean) {
    if (on) this.hiddenClasses.delete(`${ref}|${key}`); else this.hiddenClasses.add(`${ref}|${key}`);
    this.touch();
    this.emit('style');
  }

  /** Pick a flitch, a bench or any slab. Maps show the blocks half-way up its top flitch. */
  setSlice(lo: number, hi: number) {
    this.picked = { lo, hi };
    this.level = { rl: Math.round((hi - Math.min(hi - lo, flitchHeight(this.benching)) / 2) * 1000) / 1000, thickness: hi - lo };
    this.touch();
    this.emit('level');
  }

  /** Models with something in their blocks. */
  builtModels(): ModelEntry[] { return this.models.filter((m) => m.attrs.length > 0); }

  /** Classes (waste first) of a numeric field, set up with sensible names and cut-offs the first time. */
  materials(ref: FieldRef): { breaks: number[]; colors: string[]; names: string[] } {
    const all = this.project!.style.numericRanges, was = copy(all[ref]), st = (all[ref] ??= { min: 0, max: 1, log: false, ramp: 'geo' });
    if (st.mode !== 'classes' && st.breaks?.length && st.colors?.length === st.breaks.length + 1) {
      st.mode = 'classes'; // cut-offs set earlier are kept
      this.touch();
      queueMicrotask(() => this.emit('style'));
    } else if (!st.breaks?.length || st.colors?.length !== st.breaks.length + 1) {
      st.mode = 'classes';
      st.breaks = this.startCuts(ref);
      st.colors = ['#8d97a3', '#4a90d0', '#f2b83c', '#d9503f'].slice(0, st.breaks.length + 1);
      st.names = undefined;
      this.touch();
      queueMicrotask(() => this.emit('style')); // holes and legends follow the new classes
    }
    const n = st.breaks!.length + 1;
    if (st.names?.length !== n) st.names = defaultMaterialNames(n);
    if (!same(was, st)) this.onAuto('numericRanges', ref, was, st);
    return { breaks: st.breaks!, colors: st.colors!, names: st.names };
  }

  /** First cut-offs for a column: usual ones for the metal when the data reaches them, else the richer part of the samples. */
  private startCuts(ref: FieldRef): number[] {
    const f = this.field(ref), v = this.numericValues(ref).sort((x, y) => x - y), usual = f ? USUAL_CUTS[plainName(f.column)] : undefined;
    const by = usual ? unitFactor(usual.unit, f!.unit || unitIn(f!.column)) : null;
    const above = (c: number) => { let lo = 0, hi = v.length; while (lo < hi) { const m = (lo + hi) >> 1; if (v[m] >= c) hi = m; else lo = m + 1; } return v.length - lo; };
    if (usual && by) { const cuts = usual.cuts.map((c) => +(c * by).toPrecision(3)); if (above(cuts[0]) >= Math.max(5, v.length * 0.01)) return cuts; }
    const nice = (n: number) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(n, 1e-9)))); return +(Math.round((n / p) * 2) / 2 * p).toPrecision(3); };
    const q = (pp: number) => nice(v[Math.floor(pp * (v.length - 1))] ?? pp), out = [...new Set([q(0.8), q(0.9), q(0.97)])].filter((c) => c > 0);
    return out.length ? out : [1];
  }

  setActiveModel(id: string | null) {
    this.activeModelId = id;
    this.emit('model');
    this.emit('style');
  }

  removeModel(id: string) {
    this.models = this.models.filter((m) => m.id !== id);
    if (this.activeModelId === id) this.activeModelId = (this.shownModels.at(-1) ?? this.models.at(-1))?.id ?? null;
    this.emit('model');
    this.emit('style');
  }

  setProject(p: Project | null, blank = false) {
    this.blank = blank;
    const again = !!p && p === this.project;
    this.project = p;
    this.models = [];
    this.activeModelId = null;
    this.selectedHole = null;
    this.targets = []; this.parts = []; this.pickedHoles.clear();
    if (!again) this.section = null; // no section until the user draws one
    this.rebuild();
    const fields = this.fields();
    const prefer = fields.find((f) => f.kind === 'numeric') ?? fields[0];
    this.displayField = prefer?.ref ?? null;
    this.secondary = null;
    const v = p?.ui?.values;
    this.showValues = v?.on === true;
    this.valueRefs = Array.isArray(v?.fields) ? v.fields.filter((f) => typeof f === 'string') : null;
    this.valueDepths = v?.depths !== false;
    this.hiddenSets = new Set();
    this.showStructures = false;
    this.sectionLines = p?.ui?.sectionLines !== false;
    this.hiddenStructureTypes.clear();
    this.selectedPlanned = null;
    if (!again || this.tool !== 'averages') this.tool = null; // data added while the averages are open: they stay
    this.picked = null;
    this.cut = { on: false, above: 0, below: 0 };
    this.hiddenClasses = new Set(p?.ui?.hiddenClasses ?? []);
    this.tonnes = p?.ui?.tonnes ?? p?.ui?.compare?.tonnes ?? false;
    this.averages = { ...(p?.ui?.averages ?? {}) };
    this.inArea = p?.ui?.inArea ?? null;
    this.inSet = null;
    this.into = null;
    if (p) this.ensureStyles();
    if (p) {
      // Restore saved models and view settings
      const fieldOk = (r: string | null | undefined) => (r && this.field(r) ? r : null);
      const known = new Set(this.fields().map((f) => f.ref));
      this.models = ((p.models ?? []) as ModelEntry[]).filter(Boolean).map((m) => { reopen(m); m.attrs = m.attrs.filter((a) => isModelOnly(a.meta.field) || known.has(a.meta.field)); useAttr(m, m.shown); return m; }).filter((m) => m.attrs.length);
      for (const m of this.models) this.colourAttrs(m);
      const ui = p.ui ?? {};
      this.activeModelId = this.models.some((m) => m.id === ui.activeModelId) ? ui.activeModelId ?? null : this.models[0]?.id ?? null;
      this.displayField = fieldOk(ui.displayField) ?? this.displayField;
      this.secondary = fieldOk(ui.secondary);
      this.holesWithModel = ui.holesWithModel === 'model' || ui.holesWithModel === 'other' ? ui.holesWithModel : ui.showHolesWithModel ? 'model' : 'off';
      if (!this.model) this.activeModelId = this.shownModels.at(-1)?.id ?? this.activeModelId;
      if (ui.mode === 'explore') for (const m of this.models) m.visible = false; // projects saved before the one-window layout
      if (ui.tool) this.tool = ['plan', 'model', 'query'].includes(ui.tool as string) ? ui.tool : null; // earlier versions had other tools
      // Layout tables that put two models side by side now count one: the first of the two, or the one the table was about.
      const was = (k: 'a' | 'b') => (this.models.find((m) => m.id === ui.compare?.[k]) ?? this.models.find((m) => m.role === (k === 'a' ? 'reserve' : 'gc')))?.id;
      for (const i of (p.layouts ?? []).flatMap((l) => l.items)) if (i.type === 'table') { i.model ??= was((i.models as string) === 'b' ? 'b' : 'a'); i.models = 'a'; } else if (i.type === 'text' && i.text === 'Model comparison, {level}') i.text = 'Level plan, {level}'; // the title such a page was given
      this.hiddenSets = new Set(ui.hiddenSets ?? [...(ui.showHoles === false ? ['exp'] : []), ...(ui.showGcHoles === false ? ['gc'] : [])]);
      this.showStructures = ui.showStructures ?? false;
      this.hiddenStructureTypes = new Set(ui.hiddenStructures ?? []);
    }
    this.picked = p?.ui?.slice && Number.isFinite(p.ui.slice.lo) ? p.ui.slice : null;
    this.workZ = typeof p?.ui?.workZ === 'number' && Number.isFinite(p.ui.workZ) ? p.ui.workZ : null;
    this.startLevel();
    this.initIntercept();
    this.emit('project');
    this.emit('model');
    this.emit('section');
  }

  /** The level that flat views open at: the picked one, else one in the middle of the data. */
  startLevel() {
    const e = this.extent(), g0 = this.models[0]?.result?.grid;
    const mid = g0 ? g0.oz + (g0.nz * g0.dz) / 2 : e ? e.maxZ * 0.6 + e.minZ * 0.4 : 0;
    const fl = flitchHeight(this.benching), lo = flitchFloor(this.benching, mid), sl = this.picked ?? { lo, hi: lo + fl };
    this.level = { rl: sl.hi - Math.min(sl.hi - sl.lo, fl) / 2, thickness: sl.hi - sl.lo };
  }

  rebuild() {
    const p = this.project;
    if (p) arrange(p);
    this.sets = new Map((p?.collars ?? []).map((c) => [c.holeId, setIdOf(c)]));
    this.close = new Set(this.holeSets.filter((q) => this.setCount(q.id) > 1 && this.holeSpacing(q.id) < 20).map((q) => q.id));
    this.paths = p ? desurveyAll(p.collars, p.surveys, p.settings?.magnetic) : new Map();
    this.oriented = null;
    this.scoped = null;
    this.byHole = new Map();
    this.written = { key: '', holes: new Map() };
    this.catIndex = new Map();
    if (p) for (const t of p.tables) this.byHole.set(t.id, groupByHole(t.rows));
  }

  /** Call after the project's data rows were edited: recompute holes, styles, views; keep models. */
  /** Goes up whenever the drill data changes. */
  dataVersion = 0;
  dataChanged() {
    this.dataVersion++;
    this.rebuild();
    this.ensureStyles();
    if (this.selectedHole && !this.paths.has(this.selectedHole)) this.selectedHole = null;
    this.emit('project');
    this.touch();
  }

  /** Set by undo.ts: something may have changed, and the app itself set the colours of a column. */
  onTouch: () => void = () => {};
  onAuto: (kind: 'numericRanges' | 'categoryColors', ref: string, was: unknown, now: unknown) => void = () => {};

  /** Autosave (debounced): data, styles, models and view settings go to this browser's storage. */
  touch() {
    this.onTouch();
    if (!this.project || this.untouched) return;
    clearTimeout(this.saveTimer);
    const p = this.project;
    if (this.saveStatus !== 'saving') { this.saveStatus = 'saving'; this.emit('save'); }
    this.saveTimer = window.setTimeout(() => {
      this.snapshotInto(p);
      void this.save(p);
    }, 600);
  }

  /** Forget a save that is still waiting, so a project being deleted is not written back. */
  cancelSave() { clearTimeout(this.saveTimer); }

  /** Store a project now. Never throws: a failure shows in saveStatus, and the project can still be worked on. */
  async save(p: Project): Promise<boolean> {
    try {
      await saveProject(p);
      this.saveProblem = storageMode() === 'memory' ? 'This browser blocks storage.' : null;
    } catch (e) {
      console.error(e);
      this.saveProblem = e instanceof DOMException && e.name === 'QuotaExceededError' ? 'Storage for this browser is full.' : 'This browser could not store your project. Its storage may be full.';
    }
    this.saveStatus = this.saveProblem ? 'error' : 'saved';
    this.emit('save');
    return !this.saveProblem;
  }

  /** Copy models + view settings onto the project object before saving/exporting. */
  snapshotInto(p: Project) {
    if (p !== this.project) return;
    p.models = this.models.filter((m) => m.result).map(packed);
    p.ui = { activeModelId: this.activeModelId, displayField: this.displayField, secondary: this.secondary, holesWithModel: this.holesWithModel, tool: this.tool === 'plan' || this.tool === 'model' ? this.tool : null /* earlier versions do not know the others */, averages: { ...this.averages, open: false } /* so earlier versions do not open it by themselves */, slice: this.picked, ...(this.workZ === null ? {} : { workZ: this.workZ }), hiddenClasses: [...this.hiddenClasses], tonnes: this.tonnes, inArea: this.inArea, hiddenSets: [...this.hiddenSets], values: { on: this.showValues, fields: this.valueRefs, depths: this.valueDepths }, showHoles: !this.hiddenSets.has('exp'), showGcHoles: !this.hiddenSets.has('gc'), showStructures: this.showStructures, hiddenStructures: [...this.hiddenStructureTypes], ...(this.sectionLines ? {} : { sectionLines: false }) };
  }

  fields(): FieldInfo[] {
    const p = this.project;
    if (!p) return [];
    return p.tables.flatMap(fieldsOf);
  }

  field(ref: FieldRef | null): FieldInfo | null {
    if (!ref) return null;
    return this.fields().find((f) => f.ref === ref) ?? this.sampleFields().find((f) => f.ref === ref) ?? this.modelField(ref);
  }

  private sampled = new WeakMap<object, { l: number; id: string; name: string; fields: FieldInfo[] }>();
  /** Columns of the surface samples. They are not among fields(): nothing is modelled from them. */
  sampleFields(only?: PointsLayer): FieldInfo[] {
    return this.mapLayers.flatMap((l) => {
      if (l.kind !== 'points' || (only && l !== only)) return [];
      let q = this.sampled.get(l.rows);
      if (!q || q.l !== l.columns.length || q.id !== l.id || q.name !== l.name) this.sampled.set(l.rows, (q = { l: l.columns.length, id: l.id, name: l.name, fields: fieldsOf(sampleTable(l)) }));
      return q.fields;
    });
  }
  /** Colour of one sample, or null without a value. */
  sampleColour(l: PointsLayer): (r: SurfaceSample) => string | null {
    const ref = l.field ? fieldRef(l.id, l.field) : null;
    return (r) => { const c = ref ? this.colorOf(ref, r.values[l.field!]) : null; return c && rgbToHex(c); };
  }

  /** A column that only block models have, such as RQD: it has no drill hole rows. */
  private modelField(ref: FieldRef): FieldInfo | null {
    if (!isModelOnly(ref)) return null;
    const a = this.models.map((m) => attrOf(m, ref)).find(Boolean);
    return a ? { ref, table: NO_ROWS, column: columnOf(ref), kind: a.kind === 'grade' ? 'numeric' : 'categorical', unit: a.meta.unit, label: a.meta.label } : null;
  }

  rowsFor(ref: FieldRef, holeId: string): IntervalRow[] {
    const r = parseFieldRef(ref);
    if (!r) return [];
    return this.byHole.get(r.tableId)?.get(holeId) ?? [];
  }

  categories(ref: FieldRef): string[] {
    const f = this.field(ref);
    if (!f) return [];
    const counts = new Map<string, number>();
    for (const r of f.table.rows) {
      const v = r.values[f.column];
      if (v === null || v === undefined || v === '') continue;
      const k = String(v);
      counts.set(k, (counts.get(k) ?? 0) + (r.to - r.from));
    }
    const logged = [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
    return [...new Set([...logged, ...this.models.flatMap((m) => attrOf(m, ref)?.result.categories ?? [])])]; // a model can hold codes the holes never met
  }

  numericValues(ref: FieldRef): number[] {
    const f = this.field(ref);
    if (!f) return [];
    const out: number[] = [];
    for (const r of f.table.rows) {
      const v = toNumber(r.values[f.column]);
      if (v !== null) out.push(v);
    }
    if (!out.length && isModelOnly(ref)) for (const m of this.models) { const v = attrOf(m, ref)?.result.values; if (v) for (let i = 0, step = Math.max(1, Math.floor(v.length / 50000)); i < v.length; i += step) if (!Number.isNaN(v[i])) out.push(v[i]); }
    return out;
  }

  ensureStyles() {
    const p = this.project;
    if (!p) return;
    for (const f of [...this.fields(), ...this.sampleFields()]) {
      if (f.kind === 'categorical') {
        const map = (p.style.categoryColors[f.ref] ??= {});
        this.categories(f.ref).forEach((c, i) => {
          if (!Object.hasOwn(map, c)) map[c] = defaultCategoryColor(c, i); // a code such as "constructor" is not a colour
        });
      } else if (!p.style.numericRanges[f.ref]) {
        const s = numericStats(this.numericValues(f.ref));
        const skewed = s.min >= 0 && s.mean > 1.5 * s.p50 && s.p97 > 5 * Math.max(s.p50, 1e-9);
        const lo = skewed ? Math.max(s.p50 * 0.3, s.min, 1e-4) : s.min;
        p.style.numericRanges[f.ref] = { min: round3(lo), max: round3(s.p97 || s.max), log: skewed, ramp: 'geo' };
      }
    }
  }

  initIntercept() {
    const f = this.fields().find((x) => x.ref === this.colorBy && x.kind === 'numeric') ?? this.fields().find((x) => x.kind === 'numeric');
    if (!f) { this.intercept.field = null; return; }
    const s = numericStats(this.numericValues(f.ref));
    const nice = (v: number) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9)))); return +(Math.round(v / p) * p).toPrecision(3); };
    const sorted = this.numericValues(f.ref).sort((a, b) => a - b);
    const q = (pp: number) => sorted[Math.floor(pp * (sorted.length - 1))] ?? 0;
    this.intercept = { field: f.ref, cutoff: nice(q(0.8) || s.mean), minLength: 4, maxDilution: 4, includeCutoff: nice(q(0.96) || s.max) };
  }

  numericStyle(ref: FieldRef): NumericStyle {
    return this.project?.style.numericRanges[ref] ?? { min: 0, max: 1, log: false, ramp: 'geo' };
  }

  colorOf(ref: FieldRef | null, value: CellValue | undefined): RGB | null {
    if (!ref || value === null || value === undefined || value === '') return null;
    const f = this.field(ref);
    if (!f || !this.project) return null;
    if (f.kind === 'categorical') {
      const hex = this.project.style.categoryColors[ref]?.[String(value)];
      return typeof hex === 'string' ? hexToRgb(hex) : [150, 150, 150];
    }
    const v = toNumber(value);
    if (v === null) return null;
    return numericColor(this.numericStyle(ref), v);
  }

  categoryIndex(ref: FieldRef): Map<string, number> {
    let m = this.catIndex.get(ref);
    if (!m) {
      m = new Map(this.categories(ref).map((c, i) => [c, i]));
      this.catIndex.set(ref, m);
    }
    return m;
  }

  /** Ground the project covers: its drill holes, block models, solids and planned holes, or without any, everything else in it. */
  extent(): Extent | null { return this.ground(false); }
  /** Ground of what is switched on, for "Fit all". Falls back to everything. */
  shownExtent(): Extent | null { return this.ground(true) ?? this.ground(false); }

  private ground(shown: boolean): Extent | null {
    const models = this.models.filter((m) => m.result && (!shown || m.visible)).map((m): Extent => { const g = m.result!.grid, b = gridBox(g); return { minX: b[0], minY: b[1], maxX: b[2], maxY: b[3], minZ: g.oz - g.dz / 2, maxZ: g.oz + (g.nz - 0.5) * g.dz }; });
    const solids = this.mapLayers.filter((l) => l.kind === 'lines' && !l.draped && (!shown || l.visible) && closedIn(l).length).map((l): Extent => { const b = (l as LinesLayer).bbox; return { minX: b[0], minY: b[1], minZ: b[2], maxX: b[3], maxY: b[4], maxZ: b[5] }; });
    const planned = shown && !this.showPlanned ? [] : this.planned.map((q): Extent => ({ minX: q.x, maxX: q.x, minY: q.y, maxY: q.y, minZ: q.z - q.depth, maxZ: q.z }));
    let all = this.holesExtent(shown);
    for (const b of [...models, ...solids, ...planned]) if (Object.values(b).every(Number.isFinite) && (!all || near(all, b))) all = all ? around(all, b) : b;
    return models.length || solids.length || this.paths.size ? all : this.otherExtent();
  }

  /** Ground of the drill holes alone. */
  holesExtent(shown = false): Extent | null {
    if (!this.paths.size) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of this.paths.values()) {
      if (shown && !this.holeShown(p.holeId)) continue;
      for (let i = 0; i < p.md.length; i++) {
        const x = p.x[i], y = p.y[i], z = p.z[i];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    return maxX >= minX ? { minX, maxX, minY, maxY, minZ, maxZ } : null;
  }

  private otherExtent(): Extent | null {
    const x: number[] = [], y: number[] = [], z: number[] = [];
    const box = (b: [number, number, number, number]) => { x.push(b[0], b[2]); y.push(b[1], b[3]); };
    for (const m of this.models) { const g = m.result?.grid; if (g) { box(gridBox(g)); z.push(g.oz - g.dz / 2, g.oz + (g.nz - 0.5) * g.dz); } }
    for (const l of this.mapLayers) { box(layerBounds(l)); if (l.kind === 'dem') z.push(l.zmin, l.zmax); else if (l.kind === 'points') for (const r of l.rows) { if (r.z !== null) z.push(r.z); } else if (l.kind === 'lines' && !l.draped) z.push(l.bbox[2], l.bbox[5]); }
    for (const a of this.areas) { for (const q of a.outline) { x.push(q[0]); y.push(q[1]); } for (const v of [a.lo, a.hi]) if (v !== undefined) z.push(v); }
    for (const q of this.planned) { x.push(q.x); y.push(q.y); z.push(q.z, q.z - q.depth); }
    const ok = (l: number[]) => l.filter(Number.isFinite), X = ok(x), Y = ok(y), Z = ok(z);
    if (!X.length || !Y.length) return null;
    if (!Z.length) Z.push(0);
    const least = (l: number[]) => l.reduce((a, b) => Math.min(a, b)), most = (l: number[]) => l.reduce((a, b) => Math.max(a, b));
    return { minX: least(X), maxX: most(X), minY: least(Y), maxY: most(Y), minZ: least(Z), maxZ: most(Z) };
  }

  /** A sensible starting section (used when drawing / "section through hole"); never applied automatically. */
  defaultSection(): SectionDef | null {
    const e = this.extent();
    if (!e) return null;
    const cx = (e.minX + e.maxX) / 2, cy = (e.minY + e.maxY) / 2;
    const ex = e.maxX - e.minX, ey = e.maxY - e.minY;
    const az = ex >= ey ? 90 : 0;
    // Wide enough for the holes on screen: a dense dataset that is switched off does not count.
    const on = this.holeSets.filter((q) => !this.hiddenSets.has(q.id) && this.setCount(q.id) > 1), spacing = on.length ? Math.max(...on.map((q) => this.holeSpacing(q.id))) : this.holeSpacing();
    return {
      cx, cy, azimuth: az,
      halfLength: Math.max(ex, ey) * 0.6 + 20,
      halfWidth: Math.max(2, Math.round(spacing * 0.5)),
    };
  }

  /** Median nearest-neighbour collar spacing. */
  holeSpacing(set?: string): number {
    const c = (this.project?.collars ?? []).filter((q) => !set || setIdOf(q) === set);
    if (c.length < 2) return 50;
    const d: number[] = [];
    const sample = c.length > 400 ? c.filter((_, i) => i % Math.ceil(c.length / 400) === 0) : c;
    for (const a of sample) {
      let best = Infinity;
      for (const b of c) {
        if (a === b) continue;
        const dd = Math.hypot(a.x - b.x, a.y - b.y);
        if (dd > 0.5 && dd < best) best = dd;
      }
      if (Number.isFinite(best)) d.push(best);
    }
    d.sort((x, y) => x - y);
    return d[Math.floor(d.length / 2)] ?? 50;
  }

  /** Show structure discs / ticks on the holes (3D, sections). */
  showStructures = false;
  /** Structure types the user switched off. */
  hiddenStructureTypes = new Set<string>();
  private oriented: { items: OrientedStructure[]; skipped: number } | null = null;

  /** Structural measurements converted to true dip / dip direction (cached). */
  orientedStructures(): { items: OrientedStructure[]; skipped: number } {
    const d = this.project?.structures;
    if (!d) return { items: [], skipped: 0 };
    if (!this.oriented) this.oriented = orientAll(d, this.paths);
    return this.oriented;
  }

  /** How the orebody lies, when someone said so. True widths need it. */
  get orePlane(): Plane | null {
    const s = this.project?.settings;
    return s?.oreDip !== undefined && s.oreDipDir !== undefined ? { dip: s.oreDip, dipDir: s.oreDipDir } : null;
  }
  setOrePlane(p: Plane | null) {
    if (!this.project) return;
    const { oreDip: _a, oreDipDir: _b, ...rest } = this.project.settings ?? {};
    this.project.settings = p ? { ...rest, oreDip: Math.min(90, Math.max(0, Math.round(p.dip * 10) / 10)), oreDipDir: ((Math.round(p.dipDir * 10) / 10) % 360 + 360) % 360 } : rest;
    this.touch();
    this.emit('section');
    this.emit('style');
  }
  trueWidth(i: { holeId: string; from: number; to: number }): number | null {
    const p = this.orePlane, path = this.paths.get(i.holeId);
    return p && path ? trueWidth(path, i.from, i.to, p) : null;
  }

  setStructures(d: StructureData | undefined) {
    if (!this.project) return;
    this.project.structures = d;
    this.oriented = null;
    this.hiddenStructureTypes.clear();
    this.emit('structures');
  }

  structureTypes(): string[] {
    return [...new Set((this.project?.structures?.rows ?? []).map((r) => r.type))].sort();
  }

  /** Map layers of the open project (DEM, orthophoto, DXF). */
  get mapLayers(): MapLayer[] {
    return this.project?.mapLayers ?? [];
  }

  addMapLayer(l: MapLayer) {
    if (!this.project) return;
    (this.project.mapLayers ??= []).push(l); // several elevation grids can be kept; projectDem picks the ground
    if (l.kind === 'points') this.ensureStyles();
    this.emit('layers');
  }

  removeMapLayer(id: string) {
    if (!this.project?.mapLayers) return;
    this.project.mapLayers = this.project.mapLayers.filter((l) => l.id !== id);
    this.emit('layers');
  }

  updateMapLayer(id: string, patch: { visible?: boolean; opacity?: number; name?: string; hiddenGroups?: number[]; groupColors?: string[]; plain?: boolean; color?: string; ramp?: RampName } & Partial<Pick<PointsLayer, 'rows' | 'columns' | 'field' | 'size' | 'names'>> & Partial<Pick<LinesLayer, 'xyz' | 'starts' | 'kinds' | 'group' | 'bbox' | 'pit' | 'groupNames'>>) {
    const l = this.mapLayers.find((x) => x.id === id);
    if (!l) return;
    Object.assign(l, patch);
    this.emit('layers');
  }

  /** Topography: the DEM where there is one, otherwise inverse-distance of collar elevations. */
  topoAt(x: number, y: number): number {
    const dem = projectDem(this.project?.mapLayers);
    if (dem) {
      const z = demSample(dem, x, y);
      if (Number.isFinite(z)) return z;
    }
    const c: { x: number; y: number; z: number }[] = this.project?.collars.length ? this.project.collars : this.heights();
    if (!c.length) return 0;
    let ws = 0, vs = 0;
    const best: { d: number; z: number }[] = [];
    for (const k of c) {
      const d = (k.x - x) ** 2 + (k.y - y) ** 2;
      if (d < 1e-6) return k.z;
      if (best.length < 8) { best.push({ d, z: k.z }); best.sort((a, b) => a.d - b.d); }
      else if (d < best[7].d) { best[7] = { d, z: k.z }; best.sort((a, b) => a.d - b.d); }
    }
    for (const b of best) { const w = 1 / b.d; ws += w; vs += w * b.z; }
    return vs / ws;
  }

  private spot: { rows: unknown; list: { x: number; y: number; z: number }[] } = { rows: null, list: [] };
  /** Without collars, surface samples with a height say where the ground is. */
  private heights() {
    const l = this.mapLayers.find((q): q is PointsLayer => q.kind === 'points' && q.rows.some((r) => r.z !== null));
    if (this.spot.rows !== (l?.rows ?? null)) { const all = (l?.rows ?? []).filter((r): r is SurfaceSample & { z: number } => r.z !== null), step = Math.ceil(all.length / 2000) || 1; this.spot = { rows: l?.rows ?? null, list: all.filter((_, i) => i % step === 0) }; }
    return this.spot.list;
  }

  positionAt(holeId: string, depth: number) {
    const p = this.paths.get(holeId);
    return p ? positionAt(p, depth) : null;
  }

  /** Select a hole; with focus=true the map and 3D view also move to it. */
  setTarget(t: Target | null) { this.targets = t ? [t] : []; this.parts = []; this.pickedHoles = new Set(t?.kind === 'hole' ? [t.id] : []); this.emit('target'); }
  isTarget(kind: Target['kind'], id?: string): boolean { return this.targets.some((t) => t.kind === kind && (id === undefined || ('id' in t && t.id === id))); }
  /** Drawn as selected: picked alone or with others. */
  holeSel(id: string): boolean { return this.selectedHole === id || this.pickedHoles.has(id); }

  /** Select several things at once, on the map, in 3D or on a section. */
  setTargets(list: Target[], parts: Piece[] = []) {
    const holes = list.flatMap((t) => (t.kind === 'hole' ? [t.id] : [])), planned = list.flatMap((t) => (t.kind === 'planned' ? [t.id] : []));
    this.targets = list;
    this.parts = parts.filter((p) => list.some((t) => (t.kind === 'layer' || t.kind === 'model') && t.id === p.id)).map((p) => ({ ...p, of: this.dataOf(p.id) }));
    this.pickedHoles = new Set(holes);
    this.selectedHole = holes.length === 1 ? holes[0] : null;
    const was = this.selectedPlanned;
    this.selectedPlanned = planned.length === 1 ? planned[0] : null;
    this.emit('selection');
    this.emit('target');
    if (was !== this.selectedPlanned) this.emit('mine');
  }

  /** What pieces of a dataset point into. Edits make new arrays, so a piece can tell when it is out of date. */
  private dataOf(id: string): unknown {
    const l = this.mapLayers.find((q) => q.id === id);
    return l?.kind === 'lines' ? l.xyz : l?.kind === 'points' ? l.rows : this.models.find((m) => m.id === id)?.attrs[0]?.result.grid ?? null;
  }
  /** Parts of one dataset that are selected. Empty when it is selected as a whole, or not at all. */
  partsOf(id: string): Piece[] { const l = this.parts.filter((p) => p.id === id); return l.length && l[0].of === this.dataOf(id) ? l : []; }

  /** A click on one item. With Shift it joins or leaves the selection. `piece`: the part of a file that was clicked. */
  pick(t: Target | null, add = false, piece?: Piece) {
    if (!add) { this.setTargets(t ? [t] : [], piece ? [piece] : []); return; }
    if (!t) return;
    const same = (q: Target) => q.kind === t.kind && ('id' in q ? q.id : '') === ('id' in t ? t.id : ''), is = (p: Piece, q: Piece) => p.id === q.id && p.group === q.group && p.item === q.item && p.row === q.row;
    const others = this.parts.filter((p) => !piece || p.id !== piece.id), mine = piece ? this.partsOf(piece.id) : [];
    if (!this.targets.some(same)) { this.setTargets([...this.targets, t], [...others, ...(piece ? [piece] : [])]); return; }
    if (piece && mine.length) {
      const left = mine.some((p) => is(p, piece)) ? mine.filter((p) => !is(p, piece)) : [...mine, piece];
      if (left.length) { this.setTargets([...this.targets.filter((q) => !same(q)), t], [...others, ...left]); return; }
    }
    this.setTargets(this.targets.filter((q) => !same(q)), this.parts.filter((p) => !('id' in t) || p.id !== t.id));
  }

  select(holeId: string | null, focus = false) {
    this.setTarget(holeId ? { kind: 'hole', id: holeId } : null);
    this.selectedHole = holeId;
    this.emit('selection');
    if (focus && holeId) this.emit('focus');
  }
}

const fieldsOf = (t: IntervalTable): FieldInfo[] => t.columns.map((c) => ({ ref: fieldRef(t.id, c.name), table: t, column: c.name, kind: c.kind, unit: c.unit ?? '', label: `${c.name}${c.unit && !c.name.toLowerCase().includes(c.unit.toLowerCase()) ? ` (${c.unit})` : ''}` }));

/** Colour for a value under a numeric style (smooth ramp or user cut-off classes). */
export function numericColor(st: NumericStyle, v: number): RGB {
  if (st.mode === 'classes' && st.breaks && st.colors && st.colors.length === st.breaks.length + 1) {
    let i = 0;
    while (i < st.breaks.length && v >= st.breaks[i]) i++;
    return hexToRgb(st.colors[i]);
  }
  return rampColor(st.ramp, normalise(v, st.min, st.max, st.log));
}

/** Suggested cut-offs + colours when the user switches to classes. */
export function defaultClasses(values: number[], st: NumericStyle): { breaks: number[]; colors: string[] } {
  const sorted = values.slice().sort((a, b) => a - b);
  const nice = (v: number) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(Math.abs(v), 1e-9)))); const f = v / p; return +((f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p).toPrecision(3); };
  const q = (pp: number) => sorted[Math.floor(pp * (sorted.length - 1))] ?? 0;
  let breaks = [...new Set([0.5, 0.75, 0.9, 0.97].map((pp) => nice(q(pp))))].filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (!breaks.length) breaks = [st.min, st.max];
  const n = breaks.length + 1;
  const colors = Array.from({ length: n }, (_, i) => rgbToHex(rampColor(st.ramp, n === 1 ? 0.5 : i / (n - 1))));
  return { breaks, colors };
}

function round3(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const m = Math.pow(10, 3 - Math.ceil(Math.log10(Math.abs(n) || 1)));
  return Math.round(n * m) / m;
}

export function defaultMaterialNames(n: number): string[] {
  if (n === 2) return ['Waste', 'Ore'];
  if (n === 3) return ['Waste', 'Low grade', 'High grade'];
  if (n === 4) return ['Waste', 'Low grade', 'Medium grade', 'High grade'];
  return Array.from({ length: n }, (_, i) => (i === 0 ? 'Waste' : `Class ${i}`));
}

/** Is this near enough to belong to the same place? Data in another coordinate system must not push everything else out of sight. */
function near(a: Extent, b: Extent): boolean {
  const reach = 5 * Math.max(a.maxX - a.minX, a.maxY - a.minY, b.maxX - b.minX, b.maxY - b.minY, 100);
  return b.minX - a.maxX < reach && a.minX - b.maxX < reach && b.minY - a.maxY < reach && a.minY - b.maxY < reach;
}
const around = (a: Extent, b: Extent): Extent => ({ minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY), minZ: Math.min(a.minZ, b.minZ), maxZ: Math.max(a.maxZ, b.maxZ) });

export const state = new AppState();
onClasses((ref) => state.materials(ref));
