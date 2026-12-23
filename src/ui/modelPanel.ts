import { cssVar } from './theme';
import { defaultCategoryColor, hexToRgb, rampColor, rampCss, rgbToHex } from '../core/color';
import type { NumericStyle, RampName } from '../core/types';
import { compositeCategorical, compositeNumeric, numericStats } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { autoAnisotropy, type Aniso, type GridDef, type ModelRequest, type ModelResult } from '../model/engine';
import { runModelAsync } from '../model/client';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';
import { blockModelCsv, meshesObj } from '../io/export';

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
}

const CONTACT_SMOOTH = [0.01, 0.03, 0.06, 0.12, 0.25];

const KIND_INFO: Record<Kind, { title: string; icon: string; what: string; uses: string }> = {
  grade: { title: 'Grade shells', icon: '◉', what: 'Where is the metal? 3D shells around everything above your cut-off grades.', uses: 'Uses assay numbers, e.g. Cu %, Au g/t.' },
  geology: { title: 'Geology model', icon: '▦', what: 'Which rock is where? One 3D solid for each rock unit.', uses: 'Uses logging codes, e.g. Lith, Alteration.' },
};

export class ModelPanel {
  readonly el: HTMLElement;
  private choosing = false;
  private running: { id: string; cancel: () => void } | null = null;
  private progress: { id: string; pct: number; msg: string } | null = null;

  constructor() {
    this.el = h('div', { class: 'model-panel' });
    state.on('project', () => { this.choosing = false; this.cancelRun(); this.render(); });
    state.on('model', () => this.render());
  }

  /** Optional extra controls (drill holes / secondary data) supplied by the app shell. */
  holesControls: (() => HTMLElement) | null = null;

  /** The field's colour style, switched to user cut-offs (one shell per cut-off). */
  private classStyle(ref: string): NumericStyle {
    const p = state.project!;
    const st = (p.style.numericRanges[ref] ??= { min: 0, max: 1, log: false, ramp: 'geo' });
    if (st.mode !== 'classes' || !st.breaks?.length || !st.colors || st.colors.length !== st.breaks.length + 1) {
      const breaks = this.suggestCutoffs(ref);
      const n = breaks.length + 1;
      Object.assign(st, { mode: 'classes', breaks, colors: Array.from({ length: n }, (_, i) => rgbToHex(rampColor(st.ramp, n === 1 ? 0.5 : i / (n - 1)))) });
      state.touch();
    }
    return st;
  }

  private changed() { state.touch(); state.emit('style'); }

  /** Cut-offs and their colours: the same colours are used for shells, holes and legends. */
  private gradeColours(ref: string): HTMLElement {
    const st = this.classStyle(ref);
    const breaks = st.breaks!, colors = st.colors!;
    const unit = state.field(ref)?.unit ? ` ${state.field(ref)!.unit}` : '';
    const box = h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, 'Cut-off grades & colours (one shell each)'));
    const resort = () => {
      const pairs = breaks.map((b, i) => ({ b, c: colors[i + 1] })).sort((x, y) => x.b - y.b);
      st.breaks = pairs.map((x) => x.b);
      st.colors = [colors[0], ...pairs.map((x) => x.c)];
    };
    const list = h('div', { class: 'class-list' });
    for (let i = breaks.length - 1; i >= 0; i--) {
      const col = h('input', { type: 'color', value: colors[i + 1], title: `Colour for ≥ ${breaks[i]}` });
      col.addEventListener('input', () => { colors[i + 1] = col.value; this.changed(); });
      const val = numInput(breaks[i], (v) => { breaks[i] = v; resort(); this.changed(); this.render(); }, { 'aria-label': 'Cut-off', style: 'width:100%' });
      list.append(h('div', { class: 'class-row' }, col, h('span', { class: 'hint' }, '≥'), val, h('span', { class: 'hint' }, unit), h('button', { class: 'icon-btn', title: 'Remove cut-off', disabled: breaks.length <= 1, onclick: () => { breaks.splice(i, 1); colors.splice(i + 1, 1); this.changed(); this.render(); } }, '✕')));
    }
    const below = h('input', { type: 'color', value: colors[0], title: 'Colour below the lowest cut-off (rest of the model)' });
    below.addEventListener('input', () => { colors[0] = below.value; this.changed(); });
    list.append(h('div', { class: 'class-row' }, below, h('span', { class: 'hint' }, '<'), h('span', { class: 'below-label' }, `${breaks[0]}${unit} (rest of model)`), h('span'), h('span')));
    const add = h('button', { class: 'btn small', onclick: () => {
      const top = breaks[breaks.length - 1];
      breaks.push(top > 0 ? +(top * 2).toPrecision(3) : 1);
      const [r, g, b] = hexToRgb(colors[colors.length - 1]);
      colors.push(rgbToHex([r * 0.6, g * 0.6, b * 0.6]));
      this.changed(); this.render();
      (this.el.querySelector('.colour-box .class-row input[type=number]') as HTMLInputElement | null)?.select();
    } }, '+ Add cut-off');
    const presets = h('div', { class: 'preset-row' }, h('span', { class: 'hint' }, 'Colour sets:'),
      ...PRESETS.map((pr) => h('button', { class: 'preset', title: pr.label, 'aria-label': pr.label, style: `background:${rampCss(pr.ramp)}`, onclick: () => {
        const n = colors.length;
        for (let i = 0; i < n; i++) colors[i] = rgbToHex(rampColor(pr.ramp, n === 1 ? 0.5 : i / (n - 1)));
        st.ramp = pr.ramp;
        this.changed(); this.render();
      } })),
      h('button', { class: 'btn link', title: 'Back to the suggested cut-offs and colours', onclick: () => {
        const breaks2 = this.suggestCutoffs(ref, true);
        const n = breaks2.length + 1;
        st.breaks = breaks2;
        st.colors = Array.from({ length: n }, (_, i) => rgbToHex(rampColor('geo', n === 1 ? 0.5 : i / (n - 1))));
        st.ramp = 'geo';
        this.changed(); this.render();
      } }, 'Reset'),
    );
    box.append(list, h('div', { class: 'btn-row' }, add), presets, h('div', { class: 'hint explain' }, 'Pick any colour by clicking a swatch. Holes, shells, sections and legends all use these colours. Change cut-offs, then Rebuild to update the shells.'));
    return box;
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

  private defaults(kind: Kind): Settings | null {
    const fields = this.fieldsFor(kind);
    const f = kind === 'grade'
      ? fields.find((x) => x.ref === state.displayField) ?? fields[0]
      : fields.find((x) => x.table.role === 'lithology') ?? fields[0];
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
      cutoffs: kind === 'grade' ? this.suggestCutoffs(f.ref) : [],
      sg: 2.7,
      smooth: 2,
      geoMethod: 'implicit',
      contactSmooth: 2,
      composites: 0,
    };
  }

  private suggestCutoffs(ref: string, fresh = false): number[] {
    const st = state.numericStyle(ref);
    if (!fresh && st.mode === 'classes' && st.breaks?.length) return st.breaks.filter((b) => b > 0).slice();
    const sorted = state.numericValues(ref).sort((a, b) => a - b);
    if (!sorted.length) return [];
    const nice = (v: number) => { const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9)))); const f = v / p; return +((f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p).toPrecision(3); };
    const q = (pp: number) => sorted[Math.floor(pp * (sorted.length - 1))];
    return [...new Set([nice(q(0.7)), nice(q(0.88)), nice(q(0.97))])].filter((v) => v > 0).sort((a, b) => a - b);
  }

  private modelName(kind: Kind, ref: string, exceptId?: string): string {
    const f = state.field(ref);
    const base = `${f?.column ?? 'Model'} ${kind === 'grade' ? 'shells' : 'geology'}`;
    let name = base, n = 2;
    while (state.models.some((m) => m.name === name && m.id !== exceptId)) name = `${base} (${n++})`;
    return name;
  }

  private create(kind: Kind) {
    const s = this.defaults(kind);
    if (!s) { toast(kind === 'grade' ? 'No numeric assay fields to model' : 'No logging (text) fields to model', 'error'); return; }
    const m: ModelEntry = { id: newId(), kind, name: this.modelName(kind, s.field), visible: true, result: null, meta: null, settings: s, summary: '' };
    state.models.push(m);
    this.choosing = false;
    state.setActiveModel(m.id);
  }

  // ---------- Rendering ----------
  render() {
    const el = this.el;
    el.replaceChildren();
    if (!state.project) return;
    const hasNum = this.fieldsFor('grade').length > 0, hasCat = this.fieldsFor('geology').length > 0;
    if (!hasNum && !hasCat) { el.append(h('div', { class: 'hint' }, 'Import assay or lithology intervals to build a model.')); return; }

    // Tabs
    if (state.models.length) {
      el.append(h('div', { class: 'model-tabs', role: 'tablist' },
        ...state.models.map((m) => this.tab(m)),
        h('button', { class: `model-tab add ${this.choosing ? 'active' : ''}`, title: 'Start a new model in its own tab', onclick: () => { this.choosing = true; this.render(); } }, '+ New'),
      ));
    }
    const active = state.activeModel();
    if (this.choosing || !state.models.length || !active) {
      el.append(this.chooser(hasNum, hasCat));
      return;
    }
    el.append(this.form(active));
  }

  private tab(m: ModelEntry): HTMLElement {
    const isActive = m.id === state.activeModelId && !this.choosing;
    const eye = h('button', {
      class: 'tab-icon', title: m.visible ? 'Hide this model (show plain holes)' : 'Show this model', 'aria-label': m.visible ? 'Hide model' : 'Show model',
      onclick: (e: Event) => { e.stopPropagation(); m.visible = !m.visible; this.choosing = false; state.setActiveModel(m.id); },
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
      onclick: () => { this.choosing = false; state.setActiveModel(m.id); },
    }, h('span', { class: `kind-dot ${m.kind}` }, KIND_INFO[m.kind].icon), h('span', { class: 'tab-name' }, m.name), eye, close);
  }

  private chooser(hasNum: boolean, hasCat: boolean): HTMLElement {
    const card = (kind: Kind, enabled: boolean) => h('button', { class: `model-choice ${kind}`, disabled: !enabled, onclick: () => this.create(kind) },
      h('div', { class: 'choice-title' }, h('span', { class: `kind-dot ${kind}` }, KIND_INFO[kind].icon), KIND_INFO[kind].title),
      h('div', { class: 'choice-what' }, KIND_INFO[kind].what),
      h('div', { class: 'hint' }, enabled ? KIND_INFO[kind].uses : 'No suitable data in this project yet.'),
    );
    return h('div', { class: 'chooser' },
      h('div', { class: 'chooser-head' }, state.models.length ? 'What do you want to model?' : 'Turn your drill data into 3D shapes. Pick one to start:'),
      card('grade', hasNum),
      card('geology', hasCat),
      h('div', { class: 'hint' }, 'Each model gets its own tab. Only the selected tab is shown in the views.'),
      state.models.length ? h('button', { class: 'btn link', onclick: () => { this.choosing = false; this.render(); } }, 'Cancel') : null,
    );
  }

  private form(m: ModelEntry): HTMLElement {
    const s = this.settings(m);
    const kind = m.kind;
    const wrap = h('div', { class: 'model-form' });
    const rerender = () => this.render();
    wrap.append(h('div', { class: 'model-explain' }, h('b', null, KIND_INFO[kind].title + ': '), KIND_INFO[kind].what));
    const fields = this.fieldsFor(kind);
    wrap.append(field(kind === 'grade' ? 'Grade to model' : 'Rock / logging field', select(fields.map((f) => ({ value: f.ref, label: `${f.table.name} · ${kind === 'grade' ? f.label : f.column}` })), s.field, (v) => {
      s.field = v;
      s.anisoSet = false;
      if (!m.result) m.name = this.modelName(kind, v, m.id);
      rerender();
    })));

    if (kind === 'grade') wrap.append(this.gradeColours(s.field));
    else wrap.append(this.unitColours(s.field));
    if (m.result && this.holesControls) wrap.append(this.holesControls());

    // Advanced
    const adv = h('details', { class: 'advanced' }, h('summary', null, 'Advanced settings'));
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
      adv.append(h('div', { class: 'row2' }, h('label', { class: 'inline' }, tc, 'Top-cut at P99.5'), field('Density (t/m³)', numInput(s.sg, (v) => { s.sg = v; }))));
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
  private samples(ref: string, comp: number, kind: 'numeric' | 'categorical') {
    const f = state.field(ref)!;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [];
    let holeNo = 0;
    const cats = kind === 'categorical' ? state.categories(ref) : [];
    const ci = new Map(cats.map((c, i) => [c, i]));
    for (const c of state.project!.collars) {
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
    const smp = this.samples(s.field, s.composite, m.kind === 'grade' ? 'numeric' : 'categorical');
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
    const levels = m.kind === 'grade' ? [...new Set((this.classStyle(s.field).breaks ?? []).filter((v) => Number.isFinite(v) && v > 0))].sort((a, b) => a - b) : [];
    if (m.kind === 'grade' && !levels.length) { toast('Add at least one cut-off grade', 'error'); return; }
    if (!s.anisoSet) this.autoFit(m, true);
    const smp = this.samples(s.field, s.composite, m.kind === 'grade' ? 'numeric' : 'categorical');
    if (smp.vals.length < 5) { toast('Not enough samples for this field', 'error'); return; }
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
    const vol = (maxX - minX) * (maxY - minY) * (maxZ - minZ);
    const bs = Math.max(0.5, Math.cbrt(vol / TARGET[s.res]));
    const nx = Math.max(2, Math.ceil((maxX - minX) / bs)), ny = Math.max(2, Math.ceil((maxY - minY) / bs)), nz = Math.max(2, Math.ceil((maxZ - minZ) / bs));
    const grid: GridDef = { ox: minX + bs / 2, oy: minY + bs / 2, oz: minZ + bs / 2, nx, ny, nz, dx: bs, dy: bs, dz: bs };
    const surface = new Float32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) surface[iy * nx + ix] = state.topoAt(grid.ox + ix * bs, grid.oy + iy * bs);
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
    this.progress = { id: m.id, pct: 0, msg: `Preparing ${smp.vals.length} composites · ${(nx * ny * nz).toLocaleString()} blocks of ${fmt(bs, 1)} m` };
    const job = runModelAsync(req, (pct, msg) => { if (this.progress?.id === m.id) { this.progress.pct = pct; this.progress.msg = msg; this.updateProgress(); } });
    this.running = { id: m.id, cancel: job.cancel };
    this.render();
    job.promise.then((res) => {
      if (this.running?.id !== m.id) return;
      this.running = null;
      this.progress = null;
      if (!state.models.includes(m)) return; // deleted meanwhile
      m.result = res;
      m.meta = { field: s.field, label: f.label, unit: f.unit, sg: s.sg, method: m.kind === 'grade' ? (s.method === 'ok' ? 'Ordinary kriging' : 'Inverse distance') : (s.geoMethod ?? 'implicit') === 'implicit' ? 'Implicit surfaces (signed distance RBF)' : 'Indicator (probability) model' };
      m.name = this.modelName(m.kind, s.field, m.id);
      m.visible = true;
      state.setActiveModel(m.id);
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
        return h('tr', null, h('td', { class: 'num' }, `≥ ${c}`), h('td', { class: 'num' }, fmtT(n * bv * meta.sg)), h('td', { class: 'num' }, n ? fmt(sum / n, 3) : '–'));
      });
      el.append(
        h('div', { class: 'gt-title' }, 'Indicative grade–tonnage'),
        h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, `Cut-off (${meta.unit})`), h('th', null, 'Tonnes'), h('th', null, 'Mean grade'))), h('tbody', null, ...rows)),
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

const PRESETS: { label: string; ramp: RampName }[] = [
  { label: 'Spectrum (blue → red → magenta)', ramp: 'geo' },
  { label: 'Turbo', ramp: 'turbo' },
  { label: 'Viridis', ramp: 'viridis' },
  { label: 'Yellow → red', ramp: 'heat' },
  { label: 'Greys', ramp: 'grey' },
];

const BRIGHT = ['#e6194b', '#3cb44b', '#ffe119', '#4363d8', '#f58231', '#911eb4', '#46f0f0', '#f032e6', '#bcf60c', '#fabebe', '#008080', '#9a6324'];
const PASTEL = ['#8dd3c7', '#ffffb3', '#bebada', '#fb8072', '#80b1d3', '#fdb462', '#b3de69', '#fccde5', '#d9d9d9', '#bc80bd', '#ccebc5', '#ffed6f'];
const CAT_PRESETS: { label: string; colors: (c: string, i: number, n: number) => string }[] = [
  { label: 'Geology', colors: (c, i) => defaultCategoryColor(c, i) },
  { label: 'Bright', colors: (_c, i) => BRIGHT[i % BRIGHT.length] },
  { label: 'Pastel', colors: (_c, i) => PASTEL[i % PASTEL.length] },
  { label: 'Greys', colors: (_c, i, n) => rgbToHex(rampColor('grey', n <= 1 ? 0.5 : 0.15 + (0.7 * i) / (n - 1))) },
];

function swatch(ref: string, v: number): string {
  const c = state.colorOf(ref, v);
  return c ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : '#999';
}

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

function fmtT(t: number): string {
  if (t >= 1e9) return `${(t / 1e9).toFixed(2)} Gt`;
  if (t >= 1e6) return `${(t / 1e6).toFixed(1)} Mt`;
  if (t >= 1e3) return `${(t / 1e3).toFixed(0)} kt`;
  return `${t.toFixed(0)} t`;
}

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
