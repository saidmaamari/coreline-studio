import { orientAll, type OrientedStructure } from './core/structures';
import { demSample, projectDem } from './core/layers';
import { desurveyAll, positionAt } from './core/desurvey';
import { defaultCategoryColor, hexToRgb, normalise, rampColor, rgbToHex, type RGB } from './core/color';
import { groupByHole, numericStats, toNumber } from './core/intervals';
import { fieldRef, parseFieldRef, type CellValue, type FieldRef, type HolePath, type IntervalRow, type IntervalTable, type Project, type NumericStyle, type HolesWithModel, type MapLayer, type StructureData } from './core/types';
import type { ModelResult } from './model/engine';
import { saveProject } from './store/db';

export type AppEvent = 'project' | 'style' | 'selection' | 'model' | 'section' | 'view' | 'save' | 'focus' | 'layers' | 'structures';

export interface SectionDef {
  cx: number;
  cy: number;
  azimuth: number; // direction of the section line (deg)
  halfLength: number;
  halfWidth: number; // corridor half-width
}

export interface LevelDef {
  rl: number;
  thickness: number;
}

export interface ModelEntry {
  id: string;
  kind: 'grade' | 'geology';
  name: string;
  visible: boolean;
  result: ModelResult | null;
  meta: ModelMeta | null;
  settings: unknown; // owned by the model panel
  summary: string;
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

class AppState {
  project: Project | null = null;
  paths = new Map<string, HolePath>();
  byHole = new Map<string, Map<string, IntervalRow[]>>(); // tableId -> hole -> rows
  /** Field chosen under Display (used when no model is shown). */
  displayField: FieldRef | null = null;
  /** Optional second strip beside holes on sections (off by default). */
  secondary: FieldRef | null = null;
  models: ModelEntry[] = [];
  activeModelId: string | null = null;
  level: LevelDef = { rl: 0, thickness: 10 };
  /** What drill holes show while a model is on screen (default: hidden). */
  holesWithModel: HolesWithModel = 'off';
  /** Sidebar mode: plain data exploration, or model building (models are only shown in 'models'). */
  mode: 'explore' | 'models' = 'explore';
  selectedHole: string | null = null;
  showLabels = true;
  section: SectionDef | null = null;
  activeView = 'map';
  intercept: { field: FieldRef | null; cutoff: number; minLength: number; maxDilution: number; includeCutoff: number | null } = { field: null, cutoff: 0.3, minLength: 4, maxDilution: 4, includeCutoff: null };
  private listeners = new Map<AppEvent, Set<() => void>>();
  private saveTimer = 0;
  saveStatus: 'saved' | 'saving' | 'error' = 'saved';
  private catIndex = new Map<string, Map<string, number>>();

  on(evt: AppEvent, fn: () => void): () => void {
    let s = this.listeners.get(evt);
    if (!s) this.listeners.set(evt, (s = new Set()));
    s.add(fn);
    return () => s!.delete(fn);
  }

  emit(evt: AppEvent) {
    if ((evt === 'model' || evt === 'view' || evt === 'layers' || evt === 'structures') && this.project) this.touch();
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

  /** The one model drawn in the views (active, built and visible), or null. */
  get model(): ModelResult | null {
    if (this.mode !== 'models') return null;
    const m = this.activeModel();
    return m && m.visible && m.result ? m.result : null;
  }

  get modelMeta(): ModelMeta | null {
    if (this.mode !== 'models') return null;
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

  /** Holes are drawn when no model is shown, or when the user asked to see them with it. */
  holesVisible(): boolean {
    return !this.model || this.holesWithModel === 'model' || this.holesShowOther;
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

  setMode(mode: 'explore' | 'models') {
    if (this.mode === mode) return;
    this.mode = mode;
    this.emit('model');
    this.emit('style');
  }

  setActiveModel(id: string | null) {
    this.activeModelId = id;
    this.emit('model');
    this.emit('style');
  }

  removeModel(id: string) {
    this.models = this.models.filter((m) => m.id !== id);
    if (this.activeModelId === id) this.activeModelId = this.models.length ? this.models[this.models.length - 1].id : null;
    this.emit('model');
    this.emit('style');
  }

  setProject(p: Project | null) {
    this.project = p;
    this.models = [];
    this.activeModelId = null;
    this.selectedHole = null;
    this.section = null; // no section until the user draws one
    this.rebuild();
    const fields = this.fields();
    const prefer = fields.find((f) => f.kind === 'numeric') ?? fields[0];
    this.displayField = prefer?.ref ?? null;
    this.secondary = null;
    this.mode = 'explore';
    if (p) this.ensureStyles();
    if (p) {
      // Restore saved models and view settings
      const fieldOk = (r: string | null | undefined) => (r && this.field(r) ? r : null);
      this.models = ((p.models ?? []) as ModelEntry[]).filter((m) => m && m.result && m.meta && this.field(m.meta.field));
      const ui = p.ui ?? {};
      this.activeModelId = this.models.some((m) => m.id === ui.activeModelId) ? ui.activeModelId ?? null : this.models[0]?.id ?? null;
      this.displayField = fieldOk(ui.displayField) ?? this.displayField;
      this.secondary = fieldOk(ui.secondary);
      this.holesWithModel = ui.holesWithModel === 'model' || ui.holesWithModel === 'other' ? ui.holesWithModel : ui.showHolesWithModel ? 'model' : 'off';
      this.mode = ui.mode === 'models' ? 'models' : 'explore';
    }
    const e = this.extent();
    this.level = { rl: e ? Math.round((e.maxZ * 0.6 + e.minZ * 0.4) / 5) * 5 : 0, thickness: 10 };
    this.initIntercept();
    this.emit('project');
    this.emit('model');
    this.emit('section');
  }

  rebuild() {
    const p = this.project;
    this.paths = p ? desurveyAll(p.collars, p.surveys) : new Map();
    this.oriented = null;
    this.byHole = new Map();
    this.catIndex = new Map();
    if (p) for (const t of p.tables) this.byHole.set(t.id, groupByHole(t.rows));
  }

  /** Call after the project's data rows were edited: recompute holes, styles, views; keep models. */
  dataChanged() {
    this.rebuild();
    this.ensureStyles();
    if (this.selectedHole && !this.paths.has(this.selectedHole)) this.selectedHole = null;
    this.emit('project');
    this.touch();
  }

  /** Autosave (debounced): data, styles, models and view settings go to this browser's storage. */
  touch() {
    if (!this.project) return;
    clearTimeout(this.saveTimer);
    const p = this.project;
    if (this.saveStatus !== 'saving') { this.saveStatus = 'saving'; this.emit('save'); }
    this.saveTimer = window.setTimeout(() => {
      this.snapshotInto(p);
      saveProject(p)
        .then(() => { this.saveStatus = 'saved'; })
        .catch((e: unknown) => { console.error(e); this.saveStatus = 'error'; })
        .finally(() => this.emit('save'));
    }, 600);
  }

  /** Copy models + view settings onto the project object before saving/exporting. */
  snapshotInto(p: Project) {
    if (p !== this.project) return;
    p.models = this.models.filter((m) => m.result);
    p.ui = { mode: this.mode, activeModelId: this.activeModelId, displayField: this.displayField, secondary: this.secondary, holesWithModel: this.holesWithModel };
  }

  fields(): FieldInfo[] {
    const p = this.project;
    if (!p) return [];
    const out: FieldInfo[] = [];
    for (const t of p.tables)
      for (const c of t.columns)
        out.push({ ref: fieldRef(t.id, c.name), table: t, column: c.name, kind: c.kind, unit: c.unit ?? '', label: `${c.name}${c.unit && !c.name.toLowerCase().includes(c.unit.toLowerCase()) ? ` (${c.unit})` : ''}` });
    return out;
  }

  field(ref: FieldRef | null): FieldInfo | null {
    if (!ref) return null;
    return this.fields().find((f) => f.ref === ref) ?? null;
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
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map((e) => e[0]);
  }

  numericValues(ref: FieldRef): number[] {
    const f = this.field(ref);
    if (!f) return [];
    const out: number[] = [];
    for (const r of f.table.rows) {
      const v = toNumber(r.values[f.column]);
      if (v !== null) out.push(v);
    }
    return out;
  }

  ensureStyles() {
    const p = this.project;
    if (!p) return;
    for (const f of this.fields()) {
      if (f.kind === 'categorical') {
        const map = (p.style.categoryColors[f.ref] ??= {});
        this.categories(f.ref).forEach((c, i) => {
          map[c] ??= defaultCategoryColor(c, i);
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
      return hex ? hexToRgb(hex) : [150, 150, 150];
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

  extent(): { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number } | null {
    if (this.paths.size === 0) return null;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of this.paths.values()) {
      for (let i = 0; i < p.md.length; i++) {
        const x = p.x[i], y = p.y[i], z = p.z[i];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
  }

  /** A sensible starting section (used when drawing / "section through hole"); never applied automatically. */
  defaultSection(): SectionDef | null {
    const e = this.extent();
    if (!e) return null;
    const cx = (e.minX + e.maxX) / 2, cy = (e.minY + e.maxY) / 2;
    const ex = e.maxX - e.minX, ey = e.maxY - e.minY;
    const az = ex >= ey ? 90 : 0;
    const spacing = this.holeSpacing();
    return {
      cx, cy, azimuth: az,
      halfLength: Math.max(ex, ey) * 0.6 + 20,
      halfWidth: Math.max(2, Math.round(spacing * 0.5)),
    };
  }

  /** Median nearest-neighbour collar spacing. */
  holeSpacing(): number {
    const c = this.project?.collars ?? [];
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
  showStructures = true;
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
    const list = (this.project.mapLayers ??= []);
    // One DEM drives the topography: a new DEM replaces the old one.
    if (l.kind === 'dem') this.project.mapLayers = list.filter((x) => x.kind !== 'dem');
    this.project.mapLayers.push(l);
    this.emit('layers');
  }

  removeMapLayer(id: string) {
    if (!this.project?.mapLayers) return;
    this.project.mapLayers = this.project.mapLayers.filter((l) => l.id !== id);
    this.emit('layers');
  }

  updateMapLayer(id: string, patch: { visible?: boolean; opacity?: number }) {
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
    const c = this.project?.collars ?? [];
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

  positionAt(holeId: string, depth: number) {
    const p = this.paths.get(holeId);
    return p ? positionAt(p, depth) : null;
  }

  /** Select a hole; with focus=true the map and 3D view also move to it. */
  select(holeId: string | null, focus = false) {
    this.selectedHole = holeId;
    this.emit('selection');
    if (focus && holeId) this.emit('focus');
  }
}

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

export const state = new AppState();
