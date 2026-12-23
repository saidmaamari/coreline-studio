import { cssVar } from './theme';
import { defaultCategoryColor, rampColor, rgbToHex } from '../core/color';
import { compositeCategorical, compositeNumeric, numericStats } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { autoAnisotropy, type Aniso, type GridDef, type ModelRequest, type ModelResult } from '../model/engine';
import { runModelAsync } from '../model/client';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';
import { blockModelCsv, meshesObj } from '../io/export';
import { classEditor } from './classEditor';
import { int } from '../compare';

type Res = 'draft' | 'standard' | 'fine';
const TARGET: Record<Res, number> = { draft: 60000, standard: 220000, fine: 700000 };
type Kind = 'grade' | 'geology';

interface Settings {
  field: string;
  method: 'ok' | 'idw';
  res: Res;
  composite: number;
  neighbours: number;
  maxDist: number;
  power: number;
  aniso: Aniso;
  anisoSet: boolean;
  topCut: boolean;
  cutoffs: number[];
  sg: number;
  smooth: number;
  /** Geology: smooth implicit surfaces (default) or the classic indicator model. */
  geoMethod?: 'implicit' | 'indicator';
  /** Geology implicit: 1 tight .. 5 very smooth. */
  contactSmooth?: number;
  composites: number; // filled after a build
  /** 'auto' = size from Resolution; 'match' = exactly the blocks of the imported model; 'size' = blockSize metres. */
  blocks?: 'auto' | 'match' | 'size';
  blockSize?: number;
  /** Only use holes whose name starts with this (empty = all). */
  holePrefix?: string;
}

const CONTACT_SMOOTH = [0.01, 0.03, 0.06, 0.12, 0.25];

const KIND_INFO: Record<Kind, { title: string; icon: string; what: string; uses: string }> = {
  grade: { title: 'Grade model', icon: '◉', what: 'Grade in every block, with a 3D shell around each class.', uses: 'numbers' },
  geology: { title: 'Geology model', icon: '▦', what: 'One 3D solid for each rock unit.', uses: 'rock codes' },
};

export class ModelPanel {
  readonly el: HTMLElement;
  private choosing = false;
  private advOpen = false;
  private running: { id: string; cancel: () => void } | null = null;
  private progress: { id: string; pct: number; msg: string } | null = null;

  constructor() {
    this.el = h('div', { class: 'model-panel' });
    state.on('project', () => { this.choosing = false; this.cancelRun(); this.render(); });
    state.on('model', () => this.render());
  }

  /** Optional extra controls (drill holes / secondary data) supplied by the app shell. */
  holesControls: (() => HTMLElement) | null = null;

  private changed() { state.touch(); state.emit('style'); }

  /** Material classes: the same names, cut-offs and colours are used for shells, holes, Compare and Layout. */
  private gradeColours(ref: string): HTMLElement {
    return h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, 'Material classes, one shell each'), classEditor(ref));
  }

  /** Rock-unit colours for geology models (also used for holes and legends). */
  private unitColours(ref: string): HTMLElement {
    const p = state.project!;
    const map = (p.style.categoryColors[ref] ??= {});
    const cats = state.categories(ref);
    const box = h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, 'Rock unit colours'));
    box.append(h('div', { class: 'style-cats' }, ...cats.slice(0, 40).map((c) => {
      const inp = h('input', { type: 'color', value: map[c] ?? '#999999' });
      inp.addEventListener('input', () => { map[c] = inp.value; this.changed(); });
      return h('label', { class: 'cat-row' }, inp, h('span', null, c));
    })));
    box.append(h('div', { class: 'preset-row' }, h('span', { class: 'hint' }, 'Colour sets:'),
      ...CAT_PRESETS.map((pr) => h('button', { class: 'btn small', onclick: () => {
        cats.forEach((c, i) => { map[c] = pr.colors(c, i, cats.length); });
        this.changed(); this.render();
      } }, pr.label)),
    ));
    return box;
  }

  private settings(m: ModelEntry): Settings {
    return m.settings as Settings;
  }

  private fieldsFor(kind: Kind) {
    return state.fields().filter((f) => f.kind === (kind === 'grade' ? 'numeric' : 'categorical'));
  }

  private defaults(kind: Kind, ref: string): Settings | null {
    const f = state.field(ref);
    if (!f) return null;
    const lens: number[] = [];
    for (const r of f.table.rows.slice(0, 5000)) lens.push(r.to - r.from);
    lens.sort((a, b) => a - b);
    const med = lens[Math.floor(lens.length / 2)] ?? 2;
    return {
      field: f.ref,
      method: 'ok',
      res: 'standard',
      composite: Math.max(1, Math.round(med)),
      neighbours: 16,
      maxDist: Math.round(Math.max(20, state.holeSpacing() * 1.6)),
      power: 2,
      aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 0.6 },
      anisoSet: false,
      topCut: true,
      cutoffs: [],
      blocks: this.importedModel() ? 'match' : 'auto',
      blockSize: 5,
      holePrefix: '',
      sg: 2.7,
      smooth: 2,
      geoMethod: 'implicit',
      contactSmooth: 2,
      composites: 0,
    };
  }

  private importedModel(): ModelEntry | null {
    const all = state.models.filter((m) => m.imported && m.result);
    return all.find((m) => m.id === state.compare.a) ?? all[0] ?? null;
  }

  private modelName(kind: Kind, ref: string, exceptId?: string): string {
    const f = state.field(ref);
    const base = `${f?.column ?? 'Model'} ${kind === 'grade' ? 'model' : 'geology'}`;
    let name = base, n = 2;
    while (state.models.some((m) => m.name === name && m.id !== exceptId)) name = `${base} (${n++})`;
    return name;
  }

  private create(kind: Kind, ref: string) {
    const s = this.defaults(kind, ref);
    if (!s) return;
    const m: ModelEntry = { id: newId(), kind, name: this.modelName(kind, s.field), visible: true, result: null, meta: null, settings: s, summary: '' };
    state.models.push(m);
    this.choosing = false;
    state.showModel(m.id);
  }

  // ---------- Rendering ----------
  render() {
    const el = this.el;
    el.replaceChildren();
    if (!state.project) return;
    const hasNum = this.fieldsFor('grade').length > 0, hasCat = this.fieldsFor('geology').length > 0;
    if (!hasNum && !hasCat) { el.append(h('div', { class: 'hint' }, 'Import assay or lithology intervals to build a model.')); return; }

    // Tabs
    const built = state.models.filter((m) => !m.imported);
    if (built.length) {
      el.append(h('div', { class: 'model-tabs', role: 'tablist' },
        ...built.map((m) => this.tab(m)),
        h('button', { class: `model-tab add ${this.choosing ? 'active' : ''}`, title: 'Start a new model', onclick: () => { this.choosing = true; this.render(); } }, '+ New'),
      ));
    }
    const active = state.activeModel();
    const own = active && !active.imported ? active : null;
    if (this.choosing || !own) {
      el.append(this.chooser());
      return;
    }
    el.append(this.form(own));
  }

  private tab(m: ModelEntry): HTMLElement {
    const isActive = m.id === state.activeModelId && !this.choosing;
    const eye = h('button', {
      class: 'tab-icon', title: m.visible ? 'Hide this model (show plain holes)' : 'Show this model', 'aria-label': m.visible ? 'Hide model' : 'Show model',
      onclick: (e: Event) => { e.stopPropagation(); this.choosing = false; state.showModel(m.visible ? null : m.id); },
    }, m.visible ? eyeOpen() : eyeClosed());
    const close = h('button', {
      class: 'tab-icon', title: 'Delete this model', 'aria-label': 'Delete model',
      onclick: (e: Event) => {
        e.stopPropagation();
        if (m.result && !confirm(`Delete the model "${m.name}"?`)) return;
        if (this.running?.id === m.id) this.cancelRun();
        state.removeModel(m.id);
      },
    }, '✕');
    return h('div', {
      class: `model-tab ${isActive ? 'active' : ''} ${m.visible ? '' : 'off'}`, role: 'tab', tabindex: 0, title: m.name,
      onclick: () => { this.choosing = false; state.showModel(m.id); },
    }, h('span', { class: `kind-dot ${m.kind}` }, KIND_INFO[m.kind].icon), h('span', { class: 'tab-name' }, m.name), eye, close);
  }

  /** One list of columns: numbers give a grade model, rock codes a geology model. */
  private chooser(): HTMLElement {
    const row = (f: ReturnType<typeof state.fields>[number]) => {
      const kind: Kind = f.kind === 'numeric' ? 'grade' : 'geology';
      return h('button', { class: `pick-row ${kind}`, onclick: () => this.create(kind, f.ref) }, h('span', { class: `kind-dot ${kind}` }, KIND_INFO[kind].icon), h('b', null, f.column), h('span', { class: 'hint' }, `${f.table.name} · ${KIND_INFO[kind].uses}`));
    };
    return h('div', { class: 'chooser' },
      h('div', { class: 'card-title' }, 'Model this column'),
      ...state.fields().map(row),
      h('div', { class: 'hint' }, 'Numbers give a grade model. Rock codes give a geology model.'),
      this.choosing && state.models.some((m) => !m.imported) ? h('button', { class: 'btn link', onclick: () => { this.choosing = false; this.render(); } }, 'Cancel') : null,
    );
  }

  private form(m: ModelEntry): HTMLElement {
    const s = this.settings(m);
    const kind = m.kind;
    const wrap = h('div', { class: 'model-form' });
    const rerender = () => this.render();
    const fields = this.fieldsFor(kind);
    wrap.append(field(kind === 'grade' ? 'Grade' : 'Rock column', select(fields.map((f) => ({ value: f.ref, label: `${f.table.name} · ${kind === 'grade' ? f.label : f.column}` })), s.field, (v) => {
      s.field = v;
      s.anisoSet = false;
      if (!m.result) m.name = this.modelName(kind, v, m.id);
      rerender();
    })));

    if (kind === 'grade') wrap.append(this.gradeColours(s.field));
    else wrap.append(this.unitColours(s.field));
    const imp = this.importedModel(), g0 = imp?.result?.grid;
    const how = s.blocks ?? 'auto';
    wrap.append(field('Blocks', select([
      ...(imp && g0 ? [{ value: 'match', label: `Same as ${imp.name} (${fmt(g0.dx, 1)} × ${fmt(g0.dy, 1)} × ${fmt(g0.dz, 1)} m)` }] : []),
      { value: 'auto', label: 'Automatic size' }, { value: 'size', label: 'My own size' },
    ], how === 'match' && !imp ? 'auto' : how, (v) => { s.blocks = v as 'auto' | 'match' | 'size'; rerender(); })));
    if (how === 'size') wrap.append(field('Block size, m', numInput(s.blockSize ?? 5, (v) => { if (v > 0) s.blockSize = v; })));
    const pre = h('input', { type: 'text', value: s.holePrefix ?? '', placeholder: 'All holes' });
    pre.addEventListener('change', () => { s.holePrefix = pre.value.trim(); s.anisoSet = false; });
    wrap.append(field('Only holes whose name starts with', pre, 'For example GC- to leave exploration holes out'));
    if (m.result && this.holesControls) wrap.append(this.holesControls());

    // Advanced
    const adv = h('details', { class: 'advanced', open: this.advOpen }, h('summary', null, 'Advanced settings'));
    adv.addEventListener('toggle', () => { this.advOpen = adv.open; });
    if (kind === 'geology') {
      adv.append(field('Contacts', select([
        { value: 'implicit', label: 'Smooth surfaces (implicit, recommended)' },
        { value: 'indicator', label: 'Classic (indicator probabilities)' },
      ], s.geoMethod ?? 'implicit', (v) => { s.geoMethod = v as 'implicit' | 'indicator'; this.render(); }), 'Implicit fits a smooth surface through every logged contact, like Leapfrog. Classic votes on the nearest samples.'));
      if ((s.geoMethod ?? 'implicit') === 'implicit') {
        const sm = h('input', { type: 'range', min: '1', max: '5', step: '1', value: String(s.contactSmooth ?? 2) }) as HTMLInputElement;
        sm.addEventListener('change', () => { s.contactSmooth = parseInt(sm.value, 10); });
        adv.append(h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Contact smoothness'), h('div', { class: 'range-row' }, h('span', { class: 'hint' }, 'tight'), sm, h('span', { class: 'hint' }, 'smooth')), h('span', { class: 'hint' }, 'Tight follows every logged contact; smooth lets surfaces relax over noisy logging.')));
      }
    }
    if (kind === 'grade') adv.append(field('Estimator', select([{ value: 'ok', label: 'Ordinary kriging (auto-variogram)' }, { value: 'idw', label: 'Inverse distance (IDW)' }], s.method, (v) => { s.method = v as 'ok' | 'idw'; })));
    adv.append(
      h('div', { class: 'row2' },
        field('Resolution', select([{ value: 'draft', label: 'Draft (fast)' }, { value: 'standard', label: 'Standard' }, { value: 'fine', label: 'Fine (slower)' }], s.res, (v) => { s.res = v as Res; })),
        field('Composite (m)', numInput(s.composite, (v) => { s.composite = Math.max(0.1, v); })),
      ),
      h('div', { class: 'row2' },
        field('Neighbours', numInput(s.neighbours, (v) => { s.neighbours = Math.round(Math.max(1, Math.min(48, v))); })),
        field('Max reach (m)', numInput(s.maxDist, (v) => { s.maxDist = Math.max(1, v); }), 'how far from holes to model'),
      ),
    );
    const an = s.aniso;
    adv.append(
      h('div', { class: 'field-label', style: 'margin-top:8px' }, s.anisoSet ? `Orientation: azimuth ${an.azimuth}°, plunge ${an.plunge}°, shape ${an.ratioSemi} : ${an.ratioMinor}` : 'Orientation: fitted automatically from your data when you build'),
      h('div', { class: 'row3' },
        field('Azimuth', numInput(an.azimuth, (v) => { an.azimuth = v; s.anisoSet = true; })),
        field('Plunge', numInput(an.plunge, (v) => { an.plunge = v; s.anisoSet = true; })),
        field('Tilt', numInput(an.tilt, (v) => { an.tilt = v; s.anisoSet = true; })),
      ),
      h('div', { class: 'row2' },
        field('Semi / major', numInput(an.ratioSemi, (v) => { an.ratioSemi = Math.max(0.05, Math.min(1, v)); s.anisoSet = true; })),
        field('Minor / major', numInput(an.ratioMinor, (v) => { an.ratioMinor = Math.max(0.02, Math.min(1, v)); s.anisoSet = true; })),
      ),
      h('button', { class: 'btn ai', title: 'Learns the main trend and shape from your samples (PCA of declustered high values)', onclick: () => { this.autoFit(m, false); } }, '✦ Re-fit orientation from data'),
    );
    if (kind === 'grade') {
      const tc = h('input', { type: 'checkbox', checked: s.topCut });
      tc.addEventListener('change', () => { s.topCut = tc.checked; });
      adv.append(h('label', { class: 'inline' }, tc, 'Top-cut at P99.5'));
    }
    wrap.append(adv);

    const isRunning = this.running?.id === m.id;
    wrap.append(h('div', { class: 'run-row' },
      h('button', { class: 'btn primary', disabled: isRunning, onclick: () => this.run(m) }, m.result ? '↻ Rebuild model' : '▶ Build model'),
      isRunning ? h('button', { class: 'btn small', onclick: () => this.cancelRun() }, 'Cancel') : null,
    ));
    if (this.progress && this.progress.id === m.id) {
      wrap.append(h('div', { class: 'progress' }, h('div', { class: 'bar', style: `width:${this.progress.pct}%` }), h('span', { class: 'msg' }, this.progress.msg)));
    }
    if (m.result && m.meta) wrap.append(this.result(m));
    else if (!isRunning) wrap.append(h('div', { class: 'hint', style: 'margin-top:8px' }, 'Not built yet. Press Build, the defaults are a good start.'));
    return wrap;
  }

  private updateProgress() {
    const p = this.progress;
    if (!p) return;
    const bar = this.el.querySelector('.progress .bar') as HTMLElement | null;
    const msg = this.el.querySelector('.progress .msg') as HTMLElement | null;
    if (bar) bar.style.width = `${p.pct}%`;
    if (msg) msg.textContent = p.msg;
  }

  private cancelRun() {
    if (!this.running) return;
    this.running.cancel();
    this.running = null;
    this.progress = null;
    this.render();
  }

  // ---------- Modelling ----------
  private samples(ref: string, comp: number, kind: 'numeric' | 'categorical', prefix = '') {
    const f = state.field(ref)!;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [];
    let holeNo = 0;
    const cats = kind === 'categorical' ? state.categories(ref) : [];
    const ci = new Map(cats.map((c, i) => [c, i]));
    for (const c of state.project!.collars) {
      if (prefix && !c.holeId.startsWith(prefix)) continue;
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const rows = state.rowsFor(ref, c.holeId);
      if (!rows.length) continue;
      const comps = kind === 'numeric' ? compositeNumeric(rows, f.column, comp) : compositeCategorical(rows, f.column, comp);
      holeNo++;
      for (const cp of comps) {
        const p = positionAt(path, (cp.from + cp.to) / 2);
        const v = kind === 'numeric' ? (cp.value as number) : ci.get(cp.value as string);
        if (v === undefined || !Number.isFinite(v)) continue;
        xs.push(p.x); ys.push(p.y); zs.push(p.z); vs.push(v); hs.push(holeNo);
      }
    }
    return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), vals: Float32Array.from(vs), cats, hole: Int32Array.from(hs) };
  }

  private autoFit(m: ModelEntry, silent: boolean) {
    const s = this.settings(m);
    const smp = this.samples(s.field, s.composite, m.kind === 'grade' ? 'numeric' : 'categorical', s.holePrefix);
    // Geology: all non-dominant units are the "signal"
    const w = m.kind === 'geology' ? Float32Array.from(smp.vals, (v) => (v === 0 ? 0 : 1)) : smp.vals;
    const a = autoAnisotropy(smp.xs, smp.ys, smp.zs, w, Math.max(5, state.holeSpacing() * 0.5));
    s.aniso = a;
    s.anisoSet = true;
    if (silent) return;
    toast(`Orientation fitted: azimuth ${a.azimuth}°, plunge ${a.plunge}°`, 'ok');
    this.render();
    (this.el.querySelector('details.advanced') as HTMLDetailsElement | null)?.setAttribute('open', '');
  }

  private run(m: ModelEntry) {
    const s = this.settings(m);
    if (!state.project) return;
    if (this.running) this.cancelRun();
    const f = state.field(s.field);
    if (!f) { toast('Choose a field', 'error'); return; }
    const levels = m.kind === 'grade' ? [...new Set(state.materials(s.field).breaks.filter((v) => Number.isFinite(v) && v > 0))].sort((a, b) => a - b) : [];
    if (m.kind === 'grade' && !levels.length) { toast('Add at least one cut-off grade', 'error'); return; }
    if (!s.anisoSet) this.autoFit(m, true);
    const smp = this.samples(s.field, s.composite, m.kind === 'grade' ? 'numeric' : 'categorical', s.holePrefix);
    if (smp.vals.length < 5) { toast(s.holePrefix ? `Not enough samples in holes that start with "${s.holePrefix}"` : 'Not enough samples for this field', 'error'); return; }
    const e = state.extent()!;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity;
    for (let i = 0; i < smp.xs.length; i++) {
      minX = Math.min(minX, smp.xs[i]); maxX = Math.max(maxX, smp.xs[i]);
      minY = Math.min(minY, smp.ys[i]); maxY = Math.max(maxY, smp.ys[i]);
      minZ = Math.min(minZ, smp.zs[i]);
    }
    const pad = s.maxDist * 0.5;
    minX -= pad; maxX += pad; minY -= pad; maxY += pad; minZ -= pad * 0.5;
    const maxZ = e.maxZ + 2;
    const imp = s.blocks === 'match' ? this.importedModel() : null;
    const ref = imp?.result?.grid;
    let grid: GridDef;
    if (ref) {
      // Exactly the reserve model's blocks, cropped to the ground these holes can inform.
      const span = (lo: number, hi: number, o: number, d: number, n: number): [number, number] => { const i0 = Math.max(0, Math.floor((lo - (o - d / 2)) / d)); return [o + i0 * d, Math.min(n, Math.ceil((hi - (o - d / 2)) / d)) - i0]; };
      const [ox, nx0] = span(minX, maxX, ref.ox, ref.dx, ref.nx), [oy, ny0] = span(minY, maxY, ref.oy, ref.dy, ref.ny), [oz, nz0] = span(minZ, maxZ, ref.oz, ref.dz, ref.nz);
      if (nx0 < 1 || ny0 < 1 || nz0 < 1) { toast(`These holes are outside ${imp!.name}. Choose another block size.`, 'error', 6000); return; }
      grid = { ox, oy, oz, nx: nx0, ny: ny0, nz: nz0, dx: ref.dx, dy: ref.dy, dz: ref.dz };
    } else {
      const own = s.blocks === 'size' ? Math.max(0.25, s.blockSize ?? 5) : 0;
      const size = own || Math.max(0.5, Math.cbrt(((maxX - minX) * (maxY - minY) * (maxZ - minZ)) / TARGET[s.res]));
      // A size the user typed starts on whole multiples, so benches and blocks line up.
      const snap = (v: number) => (own ? Math.floor(v / own) * own : v);
      const x0 = snap(minX), y0 = snap(minY), z0 = snap(minZ);
      grid = { ox: x0 + size / 2, oy: y0 + size / 2, oz: z0 + size / 2, nx: Math.max(2, Math.ceil((maxX - x0) / size)), ny: Math.max(2, Math.ceil((maxY - y0) / size)), nz: Math.max(2, Math.ceil((maxZ - z0) / size)), dx: size, dy: size, dz: size };
    }
    const { nx, ny, nz } = grid;
    if (nx * ny * nz > 3_000_000) { toast(`${(nx * ny * nz / 1e6).toFixed(1)} million blocks is too many here. Use a larger block size.`, 'error', 7000); return; }
    const surface = new Float32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) surface[iy * nx + ix] = state.topoAt(grid.ox + ix * grid.dx, grid.oy + iy * grid.dy);
    const sorted = Array.from(smp.vals).sort((a, b) => a - b);
    const req: ModelRequest = {
      kind: m.kind,
      method: s.method,
      xs: smp.xs, ys: smp.ys, zs: smp.zs, values: smp.vals,
      categories: smp.cats,
      grid,
      aniso: { ...s.aniso },
      neighbours: s.neighbours,
      power: s.power,
      maxDist: s.maxDist,
      topCut: m.kind === 'grade' && s.topCut ? sorted[Math.floor(sorted.length * 0.995)] : null,
      surface,
      isoLevels: m.kind === 'grade' ? levels : [],
      smooth: s.smooth,
      geoMethod: m.kind === 'geology' ? s.geoMethod ?? 'implicit' : undefined,
      hole: m.kind === 'geology' ? smp.hole : undefined,
      contactSmoothing: CONTACT_SMOOTH[(s.contactSmooth ?? 2) - 1],
    };
    s.composites = smp.vals.length;
    this.progress = { id: m.id, pct: 0, msg: `Preparing ${smp.vals.length} composites · ${(nx * ny * nz).toLocaleString()} blocks of ${fmt(grid.dx, 1)} m` };
    const job = runModelAsync(req, (pct, msg) => { if (this.progress?.id === m.id) { this.progress.pct = pct; this.progress.msg = msg; this.updateProgress(); } });
    this.running = { id: m.id, cancel: job.cancel };
    this.render();
    job.promise.then((res) => {
      if (this.running?.id !== m.id) return;
      this.running = null;
      this.progress = null;
      if (!state.models.includes(m)) return; // deleted meanwhile
      m.result = res;
      m.meta = { field: s.field, label: f.label, unit: f.unit, sg: 0, method: m.kind === 'grade' ? (s.method === 'ok' ? 'Ordinary kriging' : 'Inverse distance') : (s.geoMethod ?? 'implicit') === 'implicit' ? 'Implicit surfaces (signed distance RBF)' : 'Indicator (probability) model' };
      m.name = this.modelName(m.kind, s.field, m.id);
      state.showModel(m.id);
      toast(`${m.name} built in ${(res.elapsedMs / 1000).toFixed(1)} s`, 'ok');
    }).catch((err: unknown) => {
      if (this.running?.id !== m.id) return;
      this.running = null;
      this.progress = null;
      this.render();
      toast(`Model failed: ${err instanceof Error ? err.message : String(err)}`, 'error', 6000);
    });
  }

  private result(m: ModelEntry): HTMLElement {
    const r = m.result!, meta = m.meta!, s = this.settings(m);
    const el = h('div', { class: 'model-result' });
    const g = r.grid;
    el.append(h('div', { class: 'hint' }, `${meta.method} · ${(g.nx * g.ny * g.nz).toLocaleString()} blocks (${fmt(g.dx, 1)} m) · ${s.composites} composites · ${(r.elapsedMs / 1000).toFixed(1)} s`));
    if (r.kind === 'grade') {
      const bv = g.dx * g.dy * g.dz;
      const cuts = r.meshes.map((x) => parseFloat(x.label));
      const rows = cuts.map((c) => {
        let n = 0, sum = 0;
        for (let i = 0; i < r.values.length; i++) { const v = r.values[i]; if (v >= c) { n++; sum += v; } }
        return h('tr', null, h('td', { class: 'num' }, `≥ ${c}`), h('td', { class: 'num' }, int(n * bv)), h('td', { class: 'num' }, n ? fmt(sum / n, 3) : '–'));
      });
      el.append(
        h('div', { class: 'gt-title' }, 'Volume above each cut-off'),
        h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, `Cut-off (${meta.unit})`), h('th', null, 'Volume, m³'), h('th', null, 'Mean grade'))), h('tbody', null, ...rows)),
      );
      if (r.variogram) el.append(variogramChart(r));
    } else {
      el.append(h('div', { class: 'gt-title' }, 'Modelled volume by unit'), ...r.categories.map((c, i) => {
        const col = state.project?.style.categoryColors[meta.field]?.[c] ?? '#999';
        return h('div', { class: 'bar-row' }, h('span', { class: 'swatch', style: `background:${col}` }), h('span', { class: 'bar-label' }, c), h('span', { class: 'bar', style: `width:${r.proportions[i] * 100}%;background:${col}` }), h('span', { class: 'hint' }, `${(r.proportions[i] * 100).toFixed(1)}%`));
      }));
    }
    const safe = m.name.replace(/[^\w\-]+/g, '_');
    el.append(
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', onclick: () => download(`block_model_${safe}.csv`, blockModelCsv(r, meta.label)) }, '⇩ Block model CSV'),
        h('button', { class: 'btn small', onclick: () => download(`${safe}.obj`, meshesObj(r), 'text/plain') }, '⇩ Solids OBJ'),
      ),
      h('div', { class: 'disclaimer' }, 'Visual model for interpretation only, not a Mineral Resource estimate.'),
    );
    return el;
  }
}

const BRIGHT = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#9a6324'];
const PASTEL = ['#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462', '#b3de69', '#fccde5', '#d9d9d9', '#bc80bd', '#ccebc5', '#ffed6f'];
const CAT_PRESETS: { label: string; colors: (c: string, i: number, n: number) => string }[] = [
  { label: 'Geology', colors: (c, i) => defaultCategoryColor(c, i) },
  { label: 'Bright', colors: (_c, i) => BRIGHT[i % BRIGHT.length] },
  { label: 'Pastel', colors: (_c, i) => PASTEL[i % PASTEL.length] },
  { label: 'Greys', colors: (_c, i, n) => rgbToHex(rampColor('grey', n <= 1 ? 0.5 : 0.15 + (0.7 * i) / (n - 1))) },
];

function svgIcon(path: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = path;
  return svg;
}
const eyeOpen = () => svgIcon('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="currentColor"/>');
const eyeClosed = () => svgIcon('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2" opacity=".5"/><path d="M4 20L20 4" stroke="currentColor" stroke-width="2"/>');

function variogramChart(r: ModelResult): HTMLElement {
  const v = r.variogram!;
  const W = 260, H = 130, pad = 26;
  const cv = h('canvas', { width: W * 2, height: H * 2, style: `width:${W}px;height:${H}px` });
  const ctx = cv.getContext('2d')!;
  ctx.scale(2, 2);
  const maxH = Math.max(...v.lags, v.range) * 1.1;
  const maxG = Math.max(...v.gamma, v.nugget + v.sill) * 1.15;
  const X = (x: number) => pad + (x / maxH) * (W - pad - 6);
  const Y = (y: number) => H - pad + 4 - (y / maxG) * (H - pad - 4);
  ctx.strokeStyle = cssVar('--c-grid-2'); ctx.beginPath(); ctx.moveTo(pad, 4); ctx.lineTo(pad, H - pad + 4); ctx.lineTo(W - 4, H - pad + 4); ctx.stroke();
  ctx.fillStyle = cssVar('--c-text-2'); ctx.font = '9px system-ui';
  ctx.fillText('γ(h)', 2, 10); ctx.fillText(`h (m) → ${maxH.toFixed(0)}`, W - 70, H - 4);
  ctx.strokeStyle = cssVar('--c-section'); ctx.lineWidth = 1.5; ctx.beginPath();
  for (let i = 0; i <= 60; i++) {
    const hh = (i / 60) * maxH;
    const r1 = Math.min(1, hh / v.range);
    const g = hh === 0 ? 0 : v.nugget + v.sill * (hh >= v.range ? 1 : 1.5 * r1 - 0.5 * r1 ** 3);
    if (i === 0) ctx.moveTo(X(hh), Y(g)); else ctx.lineTo(X(hh), Y(g));
  }
  ctx.stroke();
  ctx.fillStyle = cssVar('--accent-2');
  v.lags.forEach((l, i) => { ctx.beginPath(); ctx.arc(X(l), Y(v.gamma[i]), 2.5, 0, Math.PI * 2); ctx.fill(); });
  return h('div', { class: 'vario' }, h('div', { class: 'gt-title' }, `Variogram · nugget ${v.nugget.toPrecision(2)}, sill ${(v.nugget + v.sill).toPrecision(2)}, range ${v.range.toFixed(0)} m`), cv);
}
