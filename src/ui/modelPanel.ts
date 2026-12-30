import { cssVar } from './theme';
import { defaultCategoryColor, rampColor, rgbToHex } from '../core/color';
import { compositeCategorical, compositeNumeric } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { autoAnisotropy, type Aniso, type GridDef, type ModelRequest, type ModelResult } from '../model/engine';
import { runModelAsync } from '../model/client';
import { removeTarget } from './remove';
import { state, type FieldInfo, type ModelEntry } from '../state';
import { columnOf, useAttr, type ModelAttr } from '../models';
import { newId } from '../store/db';
import { download, field, fmt, h, numInput, select, toast } from './dom';
import { blockCentre, fromGrid, toGrid } from '../core/grid';
import { blockModelCsv, meshesObj } from '../io/export';
import { classEditor } from './classEditor';
import { tickList } from './menu';
import { int, r2 } from '../measure';
import { classSolids, codeSolids } from '../views/shells';

type Res = 'draft' | 'standard' | 'fine';
const TARGET: Record<Res, number> = { draft: 100000, standard: 400000, fine: 1400000 };
type Kind = 'grade' | 'geology';

/** How one column is estimated. */
interface Settings {
  method: 'ok' | 'idw';
  composite: number;
  neighbours: number;
  /** Most samples from one hole. */
  perHole?: number;
  maxDist: number;
  power: number;
  aniso: Aniso;
  anisoSet: boolean;
  topCut: boolean;
  smooth: number;
  /** Geology: smooth implicit surfaces (default) or the classic indicator model. */
  geoMethod?: 'implicit' | 'indicator';
  /** Geology implicit: 1 tight .. 5 very smooth. */
  contactSmooth?: number;
  composites: number; // filled after a build
  /** Raised when the defaults change, so older settings can follow. */
  v?: number;
  /** What the last build used, to skip a column that has not changed. */
  made?: string;
}

/** A whole model: which columns it holds and the blocks they share. */
interface Plan {
  fields: string[];
  res: Res;
  /** 'auto' = size from Resolution; 'match' = exactly the blocks of the imported model; 'size' = blockSize metres. */
  blocks: 'auto' | 'match' | 'size';
  blockSize: number;
  /** Model whose blocks are copied when blocks is 'match'. */
  like?: string;
  /** Dataset of holes that is used, or 'all'. */
  team: string;
  /** Only use holes whose name starts with this (empty = all). */
  holePrefix: string;
  per: Record<string, Settings>;
}

const CONTACT_SMOOTH = [0.01, 0.03, 0.06, 0.12, 0.25];

/** Fewer samples than this cannot carry a model. */
const LEAST = 5;
/** Way of estimating. Models built with an older one say so. */
const METHOD = 'v4';

/** One number that changes when any of the values, their places or their order do. */
function fingerprint(...lists: ArrayLike<number>[]): number {
  let k = 7;
  for (const l of lists) for (let i = 0; i < l.length; i++) k = (k * 31 + Math.round((l[i] || 0) * 1e4)) % 4294967291;
  return k;
}

export class ModelPanel {
  readonly el: HTMLElement;
  /** A model being set up; it joins the project when it is built. */
  private draft: ModelEntry | null = null;
  private open: string | null = null;
  /** Column whose settings and results are shown. */
  private cur: string | null = null;
  private advOpen = false;
  private running: { id: string; cancel: () => void } | null = null;
  private progress: { id: string; pct: number; msg: string } | null = null;

  constructor() {
    this.el = h('div', { class: 'model-panel' });
    state.on('project', () => { this.draft = null; this.open = null; this.cur = null; this.cancelRun(); this.render(); });
    state.on('model', () => {
      const on = state.activeModel(), id = on?.visible && !on.imported ? on.id : null;
      if (id && id !== this.last) { this.open = id; this.cur = on!.meta?.field ?? null; } // follow the model put on screen in the layer list
      else if (id && on!.meta) this.cur = on!.meta.field;
      this.last = id;
      this.render();
    });
  }
  private last: string | null = null;

  /** Open a model here, with some columns ticked as well. */
  edit(id: string | null, also: string[] = []) {
    this.open = id;
    const m = state.models.find((x) => x.id === id);
    if (m) { const p = this.plan(m); for (const f of also) if (!p.fields.includes(f)) p.fields.push(f); if (also.length) this.cur = also[0]; }
    this.render();
  }

  private changed() { state.touch(); state.emit('style'); }

  /** Material classes: the same names, cut-offs and colours are used for shells, holes, Query and Layout. */
  private gradeColours(ref: string): HTMLElement {
    return h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, `Material classes for ${state.field(ref)?.label ?? ''}`), classEditor(ref));
  }

  /** Rock-unit colours for geology models (also used for holes and legends). */
  private unitColours(ref: string): HTMLElement {
    const p = state.project!;
    const map = (p.style.categoryColors[ref] ??= {});
    const cats = state.categories(ref);
    const box = h('div', { class: 'field colour-box' }, h('span', { class: 'field-label' }, `Colours for ${state.field(ref)?.label ?? ''}`));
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

  /** Settings of a model. Models built when each held a single column are read into the same shape. */
  private plan(m: ModelEntry): Plan {
    const old = (m.settings ?? {}) as Partial<Plan> & Partial<Settings> & { field?: string };
    if (!old.per) {
      const f = old.field ?? m.meta?.field ?? '';
      m.settings = { fields: f ? [f] : [], res: old.res ?? 'standard', blocks: old.blocks ?? 'auto', blockSize: old.blockSize ?? 5, holePrefix: old.holePrefix ?? '', team: 'all', per: f ? { [f]: { ...this.defaults(f), ...(old as Partial<Settings>) } } : {} } satisfies Plan;
    }
    const p = m.settings as Plan;
    p.team ??= 'all'; // built before holes belonged to a team
    p.fields = p.fields.filter((f) => state.fields().some((q) => q.ref === f));
    return p;
  }
  private per(p: Plan, ref: string): Settings {
    const s = (p.per[ref] ??= this.defaults(ref, p.team));
    if ((s.v ?? 1) < 2) { // settings from before directions were tested hole against hole: keep only what the user chose
      const d = this.defaults(ref, p.team), a = s.anisoSet ? JSON.stringify(this.shape(ref, s, p)) === JSON.stringify(s.aniso) : true;
      if (a) s.anisoSet = false;
      if (s.neighbours === 16) s.neighbours = d.neighbours;
      if (s.maxDist === Math.round(Math.max(20, state.holeSpacing() * 1.6))) s.maxDist = d.maxDist;
      s.perHole ??= d.perHole;
    }
    if ((s.v ?? 1) < 3) { // rock codes used to be composited to the usual logged length, which wiped out thin units
      if (this.kindOf(ref) === 'geology' && s.composite === Math.max(1, Math.round(this.usualLength(ref, p.team)))) s.composite = this.defaults(ref, p.team).composite;
      s.v = 3;
    }
    return s;
  }
  private kindOf(ref: string): Kind { return state.field(ref)?.kind === 'categorical' ? 'geology' : 'grade'; }

  /** Median length of the intervals of a column. */
  private usualLength(ref: string, team: Plan['team']): number {
    const f = state.field(ref), lens: number[] = [];
    for (const r of f?.table.rows ?? []) { if (team !== 'all' && state.setOf(r.holeId) !== team) continue; if (lens.push(r.to - r.from) >= 5000) break; }
    lens.sort((a, b) => a - b);
    return lens[Math.floor(lens.length / 2)] ?? 2;
  }

  private defaults(ref: string, team: Plan['team'] = 'all'): Settings {
    const med = Math.max(1, Math.round(this.usualLength(ref, team)));
    return {
      method: 'ok',
      composite: this.kindOf(ref) === 'geology' ? Math.min(2, med) : med, // logged units can be long, but the thin ones between them must survive
      v: 3,
      neighbours: 12,
      perHole: 3,
      maxDist: Math.round(Math.max(15, state.holeSpacing(team === 'all' ? undefined : team) * 1.1)),
      power: 2,
      aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 0.6 },
      anisoSet: false,
      topCut: true,
      smooth: 2,
      geoMethod: 'implicit',
      contactSmooth: 2,
      composites: 0,
    };
  }

  /** Model whose blocks can be copied: the one the user picked, else the first that came from a file. */
  private blocksFrom(p: Plan): ModelEntry | null {
    const all = state.models.filter((m) => m.imported && m.result);
    return all.find((m) => m.id === p.like) ?? all[0] ?? null;
  }

  private freeName(base: string): string {
    let name = base, n = 2;
    while (state.models.some((m) => m.name === name)) name = `${base} ${n++}`;
    return name;
  }

  private newDraft(): ModelEntry {
    const p: Plan = { fields: [], res: 'standard', blocks: 'auto', blockSize: 5, holePrefix: '', team: 'all', per: {} };
    return { id: newId(), kind: 'grade', name: this.freeName('Block model'), visible: false, attrs: [], result: null, meta: null, settings: p, summary: '' };
  }

  // ---------- Rendering ----------
  render() {
    const el = this.el;
    el.replaceChildren();
    if (!state.project) return;
    if (!state.fields().length) { el.append(h('div', { class: 'hint' }, 'Import assay or lithology intervals to build a model.')); return; }
    const built = state.models.filter((m) => !m.imported), on = state.activeModel();
    // The model on screen, else the one opened last, else a new one.
    if (this.open === null && on?.visible && !on.imported) this.open = on.id;
    const m = built.find((x) => x.id === this.open) ?? (this.draft ??= this.newDraft());
    el.append(this.form(m, built));
  }

  private uses(p: Plan, holeId: string): boolean { return (p.team === 'all' || state.setOf(holeId) === p.team) && (!p.holePrefix || holeId.startsWith(p.holePrefix)); }

  /** Samples behind a column, in the holes this model uses. */
  private count(ref: string, p: Plan): number {
    const f = state.field(ref);
    let n = 0;
    for (const r of f?.table.rows ?? []) { const v = r.values[f!.column]; if (v !== null && v !== undefined && v !== '' && this.uses(p, r.holeId)) n++; }
    return n;
  }

  private form(m: ModelEntry, built: ModelEntry[]): HTMLElement {
    const p = this.plan(m), isDraft = m === this.draft;
    const wrap = h('div', { class: 'model-form' });
    const rerender = () => this.render();
    if (built.length) wrap.append(field('Model', select([...built.map((x) => ({ value: x.id, label: x.name })), { value: '', label: 'New model' }], isDraft ? '' : m.id, (v) => {
      this.open = v; this.cur = null;
      if (v) state.showModel(v); else rerender();
    })));
    const name = h('input', { type: 'text', value: m.name });
    name.addEventListener('change', () => { m.name = name.value.trim() || m.name; if (!isDraft) { state.touch(); state.emit('model'); } });
    wrap.append(field('Name', name));

    const holes = h('div');
    wrap.append(holes);

    // What goes in it
    const on = new Set(p.fields), items = (kind: 'numeric' | 'categorical') => state.fields().filter((f) => f.kind === kind).map((f) => {
      const n = this.count(f.ref, p);
      return { value: f.ref, label: f.label, hint: n < LEAST ? 'not enough data' : `${n.toLocaleString('en-US')} samples`, disabled: n < LEAST };
    });
    const names = () => [...on].map((f) => state.field(f)?.column ?? '').join(', ');
    const pick = tickList([{ label: 'Grades', items: items('numeric') }, { label: 'Rock codes', items: items('categorical') }], on, () => names() || 'Choose from your drill data', () => {
      p.fields = state.fields().map((f) => f.ref).filter((f) => on.has(f));
      if (!this.cur || !on.has(this.cur)) this.cur = p.fields[0] ?? null;
      if (!isDraft) state.touch();
      rerender();
    });
    wrap.append(h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Data to model'), pick, h('span', { class: 'hint' }, 'Tick everything this model should hold. It all shares the same blocks.')));

    const files = state.models.filter((q) => q.imported && q.result), imp = this.blocksFrom(p);
    const how = p.blocks === 'match' && !imp ? 'auto' : p.blocks;
    wrap.append(field('Blocks', select([
      { value: 'auto', label: 'Automatic size' }, { value: 'size', label: 'My own size' },
      ...files.map((q) => { const g = q.result!.grid; return { value: `=${q.id}`, label: `Same as ${q.name} (${[g.dx, g.dy, g.dz].map(r2).join(' × ')} m)` }; }),
    ], how === 'match' ? `=${imp!.id}` : how, (v) => { if (v[0] === '=') { p.blocks = 'match'; p.like = v.slice(1); } else p.blocks = v as Plan['blocks']; rerender(); })));
    if (how === 'size') wrap.append(field('Block size, m', numInput(p.blockSize, (v) => { if (v > 0) p.blockSize = v; })));
    if (how === 'auto') wrap.append(field('Detail', select([{ value: 'draft', label: 'Draft (fast)' }, { value: 'standard', label: 'Standard' }, { value: 'fine', label: 'Fine (slower)' }], p.res, (v) => { p.res = v as Res; })));
    const sets = state.holeSets.filter((q) => state.setCount(q.id));
    if (sets.length > 1) holes.append(field('Holes used', select([{ value: 'all', label: 'All holes together' }, ...sets.map((q) => ({ value: q.id, label: `${q.name} (${state.setCount(q.id)})` }))], p.team, (v) => { p.team = v as Plan['team']; p.per = {}; p.fields = p.fields.filter((f) => this.count(f, p) >= LEAST); rerender(); })));
    const pre = h('input', { type: 'text', value: p.holePrefix, placeholder: 'All of them' });
    pre.addEventListener('change', () => { p.holePrefix = pre.value.trim(); for (const s of Object.values(p.per)) s.anisoSet = false; rerender(); });
    wrap.append(field('Only holes whose name starts with', pre));

    if (this.cur === null || !p.fields.includes(this.cur)) this.cur = (m.meta && p.fields.includes(m.meta.field) ? m.meta.field : p.fields[0]) ?? null;
    const isRunning = this.running?.id === m.id, ref = this.cur;
    if (ref) wrap.append(this.columnSettings(m, p, ref));
    const what = names(), done = p.fields.length > 0 && p.fields.every((f) => m.attrs.some((a) => a.meta.field === f));
    wrap.append(h('div', { class: 'run-row' },
      h('button', { class: 'btn primary', disabled: isRunning || !p.fields.length, onclick: () => void this.run(m) }, !p.fields.length ? 'Choose the data first' : `${done ? 'Rebuild' : 'Build'} ${p.fields.length > 2 ? `${p.fields.length} columns` : what.replace(', ', ' and ')}`),
      isRunning ? h('button', { class: 'btn small', onclick: () => this.cancelRun() }, 'Cancel') : null,
    ));
    if (this.progress && this.progress.id === m.id) wrap.append(h('div', { class: 'progress' }, h('div', { class: 'bar', style: `width:${this.progress.pct}%` }), h('span', { class: 'msg' }, this.progress.msg)));
    if (m.attrs.length) wrap.append(this.contents(m, p));
    if (!isDraft) wrap.append(h('button', { class: 'btn link danger-text', onclick: () => { if (this.running?.id === m.id) this.cancelRun(); this.open = null; this.cur = null; removeTarget({ kind: 'model', id: m.id }); } }, 'Delete this model'));
    return wrap;
  }

  /** What the model holds now; a click puts that column on screen. */
  private contents(m: ModelEntry, p: Plan): HTMLElement {
    const shown = state.activeModel() === m && m.visible ? m.meta?.field : null, a = m.attrs.find((q) => q.meta.field === this.cur);
    const gone = m.attrs.filter((q) => !p.fields.includes(q.meta.field));
    return h('div', null, h('div', { class: 'gt-title' }, `In ${m.name}`),
      h('div', { class: 'has-list' }, ...m.attrs.map((q) => h('button', { class: `has-row ${q.meta.field === shown ? 'on' : ''}`, 'aria-pressed': String(q.meta.field === shown), onclick: () => { if (p.fields.includes(q.meta.field)) this.cur = q.meta.field; useAttr(m, q.meta.field); state.showModel(m.id); } }, h('b', null, q.meta.label), h('span', { class: 'hint' }, q.meta.field === shown ? 'on screen' : 'show')))),
      gone.length ? h('div', { class: 'hint' }, `${gone.map((q) => q.meta.label).join(', ')} will be left out when you build again.`) : null,
      a && !this.per(p, a.meta.field).made?.startsWith(METHOD) ? h('div', { class: 'hint warn-text' }, 'This was built with an earlier, less accurate method. Build it again to update it.') : null,
      a ? this.result(m, a, this.per(p, a.meta.field)) : null);
  }

  /** Classes, estimator and search for one column. */
  private columnSettings(m: ModelEntry, p: Plan, ref: string): HTMLElement {
    const s = this.per(p, ref), kind = this.kindOf(ref), wrap = h('div', { class: 'form-card' });
    if (p.fields.length > 1) wrap.append(field('Settings for', select(p.fields.map((f) => ({ value: f, label: state.field(f)?.label ?? '' })), ref, (v) => { this.cur = v; if (m.attrs.some((a) => a.meta.field === v) && state.activeModel() === m) state.setAttr(m.id, v); this.render(); })));
    if (kind === 'grade') wrap.append(this.gradeColours(ref));
    else wrap.append(this.unitColours(ref));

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
        field('Composite (m)', numInput(s.composite, (v) => { s.composite = Math.max(0.1, v); })),
        field('Neighbours', numInput(s.neighbours, (v) => { s.neighbours = Math.round(Math.max(1, Math.min(48, v))); })),
      ),
      field('Max reach (m)', numInput(s.maxDist, (v) => { s.maxDist = Math.max(1, v); }), 'How far from holes to model'),
    );
    if (kind === 'grade') adv.append(field('Most samples from one hole', numInput(s.perHole ?? 3, (v) => { s.perHole = Math.round(Math.max(1, Math.min(48, v))); }), 'Keeps one hole from deciding a block alone'));
    const an = s.aniso, says = an.ratioMinor === 1 && an.ratioSemi === 1 ? 'same in every direction' : `azimuth ${an.azimuth}°, plunge ${an.plunge}°, tilt ${an.tilt}°, shape 1 : ${an.ratioSemi} : ${an.ratioMinor}`;
    adv.append(
      h('div', { class: 'field-label', style: 'margin-top:8px' }, s.anisoSet ? `Direction set by you: ${says}` : s.made ? `Direction found from your holes: ${says}` : 'Direction: found from your holes when you build'),
      h('div', { class: 'row3' },
        field('Azimuth', numInput(an.azimuth, (v) => { an.azimuth = v; s.anisoSet = true; })),
        field('Plunge', numInput(an.plunge, (v) => { an.plunge = v; s.anisoSet = true; })),
        field('Tilt', numInput(an.tilt, (v) => { an.tilt = v; s.anisoSet = true; })),
      ),
      h('div', { class: 'row2' },
        field('Semi / major', numInput(an.ratioSemi, (v) => { an.ratioSemi = Math.max(0.05, Math.min(1, v)); s.anisoSet = true; })),
        field('Minor / major', numInput(an.ratioMinor, (v) => { an.ratioMinor = Math.max(0.02, Math.min(1, v)); s.anisoSet = true; })),
      ),
      s.anisoSet ? h('button', { class: 'btn small', onclick: () => { s.anisoSet = false; this.advOpen = true; this.render(); } }, 'Find the direction from the holes instead') : h('span', { class: 'hint' }, kind === 'grade' ? 'Each hole is predicted from its neighbours, and the direction that predicts best is used.' : 'Taken from the shape of the logged units.'),
    );
    if (kind === 'grade') {
      const tc = h('input', { type: 'checkbox', checked: s.topCut });
      tc.addEventListener('change', () => { s.topCut = tc.checked; });
      adv.append(h('label', { class: 'inline' }, tc, 'Top-cut at P99.5'));
    }
    wrap.append(adv);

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
  private samples(ref: string, comp: number, kind: 'numeric' | 'categorical', p: Plan) {
    const f = state.field(ref)!;
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [], ls: number[] = [];
    let holeNo = 0;
    const met = new Set(kind === 'categorical' ? f.table.rows.map((r) => String(r.values[f.column] ?? '')) : []);
    const cats = kind === 'categorical' ? state.categories(ref).filter((c) => met.has(c)) : []; // only codes that were logged
    const ci = new Map(cats.map((c, i) => [c, i]));
    for (const c of state.project!.collars) {
      if (!this.uses(p, c.holeId)) continue;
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
        xs.push(p.x); ys.push(p.y); zs.push(p.z); vs.push(v); hs.push(holeNo); ls.push(cp.to - cp.from);
      }
    }
    return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), vals: Float32Array.from(vs), cats, hole: Int32Array.from(hs), len: Float32Array.from(ls) };
  }

  /** Direction from the shape of the logged units (geology), or of the richest samples (earlier grade models). */
  private shape(ref: string, s: Settings, p: Plan): Aniso {
    const geo = this.kindOf(ref) === 'geology', smp = this.samples(ref, s.composite, geo ? 'categorical' : 'numeric', p);
    const w = geo ? Float32Array.from(smp.vals, (v) => (v === 0 ? 0 : 1)) : smp.vals; // all units but the commonest are the signal
    return autoAnisotropy(smp.xs, smp.ys, smp.zs, w, Math.max(5, state.holeSpacing(p.team === 'all' ? undefined : p.team) * 0.5));
  }

  /** The one block grid every column of the model is estimated on. */
  private gridFor(p: Plan, all: { smp: ReturnType<ModelPanel['samples']>; s: Settings }[]): GridDef | string {
    const imp = p.blocks === 'match' ? this.blocksFrom(p) : null, ref = imp?.result?.grid;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, reach = -Infinity;
    for (const { smp, s } of all) {
      const pad = s.maxDist; // room for all the ground within reach, so no side is cut flat
      for (let i = 0; i < smp.xs.length; i++) {
        const [x, y] = ref ? toGrid(ref, smp.xs[i], smp.ys[i]) : [smp.xs[i], smp.ys[i]];
        minX = Math.min(minX, x - pad); maxX = Math.max(maxX, x + pad);
        minY = Math.min(minY, y - pad); maxY = Math.max(maxY, y + pad);
        minZ = Math.min(minZ, smp.zs[i] - pad); reach = Math.max(reach, smp.zs[i] + pad);
      }
    }
    // Up to the highest ground within reach, which may be above every collar.
    let ground = -Infinity;
    for (let j = 0; j <= 60; j++) for (let i = 0; i <= 60; i++) {
      const x = minX + ((maxX - minX) * i) / 60, y = minY + ((maxY - minY) * j) / 60, z = state.topoAt(...(ref ? fromGrid(ref, x, y) : [x, y] as [number, number]));
      if (z > ground) ground = z;
    }
    const maxZ = Math.max(state.holesExtent()!.maxZ + 2, Math.min(reach, ground + 2));
    let grid: GridDef;
    if (ref) {
      // The imported model's blocks, carried on past its edge where these holes reach further.
      const side = (lo: number, hi: number, o: number, d: number): [number, number] => { const i0 = Math.floor((lo - (o - d / 2)) / d), i1 = Math.ceil((hi - (o - d / 2)) / d); return [o + i0 * d, i1 - i0]; };
      const [ox, nx] = side(minX, maxX, ref.ox, ref.dx), [oy, ny] = side(minY, maxY, ref.oy, ref.dy), [oz, nz] = side(minZ, maxZ, ref.oz, ref.dz);
      if (ox > ref.ox + ref.nx * ref.dx || oy > ref.oy + ref.ny * ref.dy || ox + nx * ref.dx < ref.ox || oy + ny * ref.dy < ref.oy) return `These holes are outside ${imp!.name}. Choose another block size.`;
      const [x, y] = fromGrid(ref, ox, oy);
      grid = { ox: x, oy: y, oz, nx, ny, nz, dx: ref.dx, dy: ref.dy, dz: ref.dz, ...(ref.rot ? { rot: ref.rot } : {}) };
    } else {
      const own = p.blocks === 'size' ? Math.max(0.25, p.blockSize) : 0;
      const size = own || Math.max(0.5, Math.ceil(2 * Math.cbrt(((maxX - minX) * (maxY - minY) * (maxZ - minZ)) / TARGET[p.res])) / 2); // to the next half metre
      // Blocks start on whole multiples of their size, so benches and blocks line up.
      const snap = (v: number) => Math.floor(v / size) * size;
      const x0 = snap(minX), y0 = snap(minY), z0 = snap(minZ);
      grid = { ox: x0 + size / 2, oy: y0 + size / 2, oz: z0 + size / 2, nx: Math.max(2, Math.ceil((maxX - x0) / size)), ny: Math.max(2, Math.ceil((maxY - y0) / size)), nz: Math.max(2, Math.ceil((maxZ - z0) / size)), dx: size, dy: size, dz: size };
    }
    const n = grid.nx * grid.ny * grid.nz;
    return n > 3_000_000 ? `${(n / 1e6).toFixed(1)} million blocks is too many here. Use a larger block size.` : grid;
  }

  private async run(m: ModelEntry): Promise<void> {
    const p = this.plan(m);
    if (!state.project || !p.fields.length) return;
    if (this.running) this.cancelRun();
    const all: { ref: string; f: FieldInfo; s: Settings; kind: Kind; smp: ReturnType<ModelPanel['samples']> }[] = [];
    for (const ref of p.fields) {
      const f = state.field(ref)!, s = this.per(p, ref), kind = this.kindOf(ref);
      const smp = this.samples(ref, s.composite, kind === 'grade' ? 'numeric' : 'categorical', p);
      if (smp.vals.length < LEAST) { toast(`Not enough ${f.label} samples${p.holePrefix ? ` in holes that start with "${p.holePrefix}"` : ''}. Untick it, or use more holes.`, 'error', 6000); return; }
      if (!s.anisoSet && kind === 'geology') s.aniso = this.shape(ref, s, p);
      all.push({ ref, f, s, kind, smp });
    }
    const grid = this.gridFor(p, all);
    if (typeof grid === 'string') { toast(grid, 'error', 7000); return; }
    const { nx, ny, nz } = grid, surface = new Float32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) surface[iy * nx + ix] = state.topoAt(...blockCentre(grid, ix, iy));
    const made: ModelAttr[] = [], t0 = performance.now();
    try {
      for (const [n, { ref, f, s, kind, smp }] of all.entries()) {
        const { composites: _c, made: _m, aniso, ...how } = s;
        const sign = METHOD + JSON.stringify([how, s.anisoSet ? aniso : null, grid, smp.cats, smp.vals.length, fingerprint(smp.vals, smp.xs, smp.ys, smp.zs, smp.hole, smp.len, surface)]), had = m.attrs.find((a) => a.meta.field === ref);
        if (had && s.made === sign && all.length > 1) { made.push(had); continue; } // nothing changed for this column
        const head = all.length > 1 ? `${f.column}, ${n + 1} of ${all.length}. ` : '', sorted = Array.from(smp.vals).sort((a, b) => a - b);
        const req: ModelRequest = {
          kind, method: s.method, xs: smp.xs, ys: smp.ys, zs: smp.zs, values: smp.vals, categories: smp.cats, grid: { ...grid }, aniso: kind === 'grade' && !s.anisoSet ? null : { ...aniso },
          neighbours: s.neighbours, perHole: kind === 'grade' ? s.perHole ?? 3 : undefined, power: s.power, maxDist: s.maxDist,
          topCut: kind === 'grade' && s.topCut ? sorted[Math.floor(sorted.length * 0.995)] : null,
          surface: surface.slice(), isoLevels: [], smooth: s.smooth,
          geoMethod: kind === 'geology' ? s.geoMethod ?? 'implicit' : undefined,
          hole: smp.hole, len: smp.len, implicitReach: 3.75,
          contactSmoothing: CONTACT_SMOOTH[(s.contactSmooth ?? 2) - 1],
        };
        const count = smp.vals.length;
        this.progress = { id: m.id, pct: 0, msg: `${head}Preparing ${count.toLocaleString('en-US')} composites, ${(nx * ny * nz).toLocaleString('en-US')} blocks of ${fmt(grid.dx, 1)} m` };
        const job = runModelAsync(req, (pct, msg) => { if (this.progress?.id === m.id) { this.progress.pct = pct; this.progress.msg = head + msg; this.updateProgress(); } });
        const mine = { id: m.id, cancel: job.cancel };
        this.running = mine;
        this.render();
        const result = await job.promise;
        if (this.running !== mine) return; // cancelled meanwhile
        s.composites = count; s.made = sign;
        if (result.aniso) s.aniso = result.aniso;
        made.push({ kind, result, meta: { field: ref, label: f.label, unit: f.unit, sg: 0, method: kind === 'grade' ? (s.method === 'ok' ? 'Ordinary kriging' : 'Inverse distance') : (s.geoMethod ?? 'implicit') === 'implicit' ? 'Implicit surfaces (signed distance RBF)' : 'Indicator (probability) model' } });
      }
    } catch (err) {
      if (this.running?.id !== m.id) return;
      this.running = null; this.progress = null;
      this.render();
      toast(`Model failed: ${err instanceof Error ? err.message : String(err)}`, 'error', 6000);
      return;
    }
    this.running = null; this.progress = null;
    if (m === this.draft) { state.models.push(m); this.draft = null; } else if (!state.models.includes(m)) return; // deleted meanwhile
    m.attrs = made;
    m.summary = `Built from ${p.team === 'all' ? 'all holes' : state.holeSets.find((q) => q.id === p.team)?.name ?? 'some holes'}${p.holePrefix ? ` starting with ${p.holePrefix}` : ''}, blocks of ${[grid.dx, grid.dy, grid.dz].map(r2).join(' × ')} m`;
    useAttr(m, this.cur);
    this.open = m.id;
    state.showModel(m.id);
    toast(`${m.name} is ready with ${made.map((a) => columnOf(a.meta.field)).join(', ')}, ${((performance.now() - t0) / 1000).toFixed(1)} s`, 'ok', 5000);
  }

  private result(m: ModelEntry, a: ModelAttr, s: Settings): HTMLElement {
    const r = a.result, meta = a.meta;
    const el = h('div', { class: 'model-result' });
    const g = r.grid;
    el.append(h('div', { class: 'hint' }, `${meta.method}, ${(g.nx * g.ny * g.nz).toLocaleString('en-US')} blocks of ${fmt(g.dx, 1)} m, ${s.composites.toLocaleString('en-US')} composites`));
    for (const t of r.notes ?? []) el.append(h('div', { class: 'hint warn-text' }, t));
    if (r.kind === 'grade') {
      const bv = g.dx * g.dy * g.dz;
      const cuts = state.materials(meta.field).breaks;
      const rows = cuts.map((c) => {
        let n = 0, sum = 0;
        for (let i = 0; i < r.values.length; i++) { const v = r.values[i]; if (v >= c) { n++; sum += v; } }
        return h('tr', null, h('td', { class: 'num' }, `≥ ${c}`), h('td', { class: 'num' }, int(n * bv)), h('td', { class: 'num' }, n ? fmt(sum / n, 3) : '–'));
      });
      el.append(
        h('div', { class: 'gt-title' }, `${meta.label}: volume above each cut-off`),
        h('table', { class: 'grid mini' }, h('thead', null, h('tr', null, h('th', null, `Cut-off (${meta.unit})`), h('th', null, 'Volume, m³'), h('th', null, 'Mean grade'))), h('tbody', null, ...rows)),
      );
      if (r.variogram) el.append(variogramChart(r));
    } else {
      el.append(h('div', { class: 'gt-title' }, `${meta.label}: share of each unit`), ...r.categories.map((c, i) => {
        const col = state.project?.style.categoryColors[meta.field]?.[c] ?? '#999';
        return h('div', { class: 'bar-row' }, h('span', { class: 'swatch', style: `background:${col}` }), h('span', { class: 'bar-label' }, c), h('span', { class: 'bar', style: `width:${r.proportions[i] * 100}%;background:${col}` }), h('span', { class: 'hint' }, `${(r.proportions[i] * 100).toFixed(1)}%`));
      }));
    }
    const safe = m.name.replace(/[^\w\-]+/g, '_');
    el.append(
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn small', onclick: () => download(`block_model_${safe}.csv`, blockModelCsv(m.attrs.map((q) => ({ name: columnOf(q.meta.field), result: q.result })))) }, 'Block model CSV'),
        h('button', { class: 'btn small', onclick: () => download(`${safe}_${columnOf(meta.field)}.obj`.replace(/[^\w.\-]+/g, '_'), meshesObj(r.kind === 'geology' ? { ...r, meshes: r.meshes.length ? r.meshes : codeSolids(r) } : { ...r, meshes: classSolids(r, state.materials(meta.field).breaks).map((q, i) => ({ ...q, label: state.materials(meta.field).names[i] })) }), 'text/plain') }, `${columnOf(meta.field)} solids OBJ`),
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
