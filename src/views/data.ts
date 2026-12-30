import { numericStats, calcIntercepts, fmtIntercept, toNumber } from '../core/intervals';
import { groupStats, histogram, joinSamples, logCorrelation, type GroupStats, type JoinedSample } from '../core/analysis';
import type { CellValue, Intercept } from '../core/types';
import { toCsv } from '../io/parse';
import { desurveyedCsv } from '../io/export';
import { r2 } from '../measure';
import { hasDepth } from '../core/mine';
import { areaFilter } from '../ui/areaFilter';
import { state } from '../state';
import { ask, download, fluid, fmt, h, keepFocus, modal, numInput, select, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import { renderQaqc } from './qaqc';
import { renderMethods } from './methods';
import { renderStructures } from './structures';
import { renderCharts, type StatsChoice } from './stats';
import { bestMiddles, fitPlane } from '../core/trueWidth';
import { meanPlane } from '../core/structures';
import { onThemeChange } from '../ui/theme';
import { renderModelReport } from './modelReport';
import { renderModelCheck } from './modelCheck';
import { renderMonths } from './months';
import { openCalcField } from '../ui/calcField';
import { recomputeFormulas } from '../core/formula';
import { detach } from '../core/history';
import { keepUndo, undoLast } from '../ui/undo';

export type Section = 'data' | 'models' | 'analysis' | 'intercepts' | 'structures' | 'qaqc' | 'check' | 'months' | 'methods';

interface Grid {
  headers: string[];
  numeric: boolean[];
  rows: { idx: number; cells: CellValue[] }[];
  apply: (idx: number, col: number, v: CellValue) => void;
  remove: (indices: Set<number>) => void;
}

/** The data pages. Each is opened by its tool, which has the same name. */
const SECTIONS: { key: Section; label: string; sub: string }[] = [
  { key: 'data', label: 'Tables', sub: 'Your data as imported: collars, surveys, assays and logging. Read-only unless you switch on editing.' },
  { key: 'intercepts', label: 'Intercepts', sub: 'Continuous runs down each hole above a cut-off grade, the "12 m @ 1.2 % Cu from 40 m" results companies report.' },
  { key: 'analysis', label: 'Statistics', sub: 'Explore your numbers: which rock types carry the grade, how values are distributed, and automatic findings.' },
  { key: 'structures', label: 'Structures', sub: 'Oriented core: alpha/beta to true dip and dip direction, a stereonet, and discs on your holes.' },
  { key: 'qaqc', label: 'QA/QC', sub: 'Check the lab: certified reference materials (CRMs), blanks and duplicates.' },
  { key: 'models', label: 'Volumes', sub: 'Volume and grade of every material in one model, at any bench or for all of it.' },
  { key: 'check', label: 'Check model', sub: 'Does a model agree with the samples it was built from?' },
  { key: 'methods', label: 'Methods', sub: 'Every setting behind your models on one page, so that anyone can see how they were made.' },
  { key: 'months', label: 'Reconciliation', sub: 'Month by month: what the reserve model promised, what grade control sent, and what the plant received.' },
];

export const pageName = (s: Section): string => SECTIONS.find((q) => q.key === s)!.label;

const FRESH = (): StatsChoice & { grade: string; group: string } => ({ grade: '', group: '__auto', cut: NaN, log: true, focus: null, x: '', y: '', even: false, cell: 0 });

export class DataView {
  readonly el: HTMLElement;
  private top: HTMLElement;
  private tabs: HTMLElement;
  private body: HTMLElement;
  private section: Section = 'data';
  private active = 'collars';
  private filter = '';
  private page = 0;
  // editing
  private editing = false;
  private pending = new Map<string, CellValue>(); // `${table}:${idx}:${col}`
  private deletes = new Set<string>(); // `${table}:${idx}`
  // analysis
  private an = FRESH();

  constructor() {
    this.top = h('div', { class: 'data-sections' });
    this.tabs = h('div', { class: 'subtabs' });
    this.body = h('div', { class: 'data-body' });
    this.el = h('div', { class: 'view data-view' }, this.top, this.tabs, this.body);
    state.on('project', () => {
      const p = state.project;
      if (!p || !(this.active === 'collars' || this.active === 'surveys' || p.tables.some((t) => t.id === this.active))) { this.active = 'collars'; this.page = 0; } this.an = FRESH(); this.render(); });
    for (const e of ['scope', 'mine'] as const) state.on(e, () => { if (e === 'mine' && (!state.inArea || this.section === 'models')) return; if (e === 'scope') this.an.cut = NaN; this.page = 0; if (this.el.offsetParent && !this.editing) this.render(); });
    onThemeChange(() => { if (this.section === 'analysis' && this.el.offsetParent) this.render(); });
    state.on('style', () => { if ((this.section === 'analysis' || this.section === 'models') && this.el.offsetParent) this.render(); });
    for (const e of ['level', 'model', 'mine'] as const) state.on(e, () => { if ((this.section === 'models' || (e === 'model' && (this.section === 'check' || this.section === 'methods')) || (e === 'mine' && this.section === 'months')) && this.el.offsetParent) this.render(); });
  }

  /** Set by the shell. */
  onPage: () => void = () => {};
  openLog: () => void = () => {};
  models = { importModel: () => {}, buildModel: () => {} };

  activate() { this.render(); }

  /** Rows of an interval table inside the chosen area. */
  private inside<T extends { rows: { holeId: string; from: number; to: number }[] }>(t: T): T { const s = state.scope(); return s || state.inSet ? { ...t, rows: t.rows.filter((r) => state.inShownSet(r.holeId) && (s?.has(r.holeId, r.from, r.to) ?? true)) } : t; }

  /** Open one of the data pages. */
  open(s: Section) { const go = () => { this.section = s; this.render(); this.onPage(); }; if (this.editing && s !== 'data') void this.leaveEditing().then((ok) => { if (ok) go(); }); else go(); }
  /** The rows of one hole in the collars, the surveys or a table by its name. */
  showRows(table: string, hole: string) {
    if (this.editing && this.changeCount()) { toast('Save or discard your edits first', 'info'); return; }
    this.editing = false;
    this.active = table === 'Collars' ? 'collars' : table === 'Surveys' ? 'surveys' : state.project?.tables.find((t) => t.name === table)?.id ?? 'collars';
    this.filter = hole; this.page = 0; this.section = 'data';
  }
  get page_(): Section { return this.section; }

  render() {
    const at = this.section === 'models' || this.section === 'months' ? this.body.scrollTop : 0; // moving from bench to bench keeps the table being read in place
    if (this.section === 'models' || this.section === 'months') keepFocus(this.el, () => this.draw()); else keepFocus(this.top, () => this.draw());
    if (at) this.body.scrollTop = at;
  }

  private draw() {
    const p = state.project;
    this.top.replaceChildren();
    this.tabs.replaceChildren();
    this.body.replaceChildren();
    if (!p) return;
    const cur = SECTIONS.find((s) => s.key === this.section)!;
    this.top.append(
      h('div', { class: 'section-line' }, h('h2', { class: 'page-name' }, cur.label),
        this.section === 'data' || this.section === 'analysis' || this.section === 'intercepts' ? areaFilter('All data', this.editing) : null),
      h('div', { class: 'section-sub' }, cur.sub),
    );
    const sc = this.editing || this.section === 'structures' || this.section === 'qaqc' || this.section === 'models' || this.section === 'check' || this.section === 'months' ? null : state.scope();
    if (sc) this.top.append(h('div', { class: 'scope-note' }, h('span', null, `Showing ${sc.area.name} only${hasDepth(sc.area) ? `, RL ${r2(sc.area.lo)} to ${r2(sc.area.hi)} m` : ''}. ${this.section === 'data' ? 'Collars and surveys of the holes that pass through it, and the samples and logging inside it.' : this.section === 'analysis' ? 'Only samples inside it are counted.' : 'Runs whose middle is inside it.'}`), h('button', { class: 'btn link', onclick: () => state.setInArea(null) }, 'Show all data')));
    if (this.section === 'check') { this.body.append(renderModelCheck({ redraw: () => { if (this.section === 'check') this.render(); }, ...this.models })); return; }
    if (this.section === 'months') { this.body.append(renderMonths(() => { if (this.section === 'months') this.render(); })); return; }
    if (this.section === 'models') { this.body.append(renderModelReport({ redraw: () => this.render(), ...this.models })); return; }
    if (this.section === 'analysis') return this.renderAnalysis();
    if (this.section === 'intercepts') return this.renderIntercepts();
    if (this.section === 'qaqc') { this.body.append(renderQaqc(() => this.render())); return; }
    if (this.section === 'methods') { this.body.append(renderMethods(() => this.render())); return; }
    if (this.section === 'structures') { this.body.append(renderStructures(() => this.render())); return; }
    this.renderData();
  }

  // ======================= Original data =======================
  private grid(key: string): Grid | null {
    const p = state.project;
    if (!p) return null;
    const num = (v: CellValue): number | null => (v === null ? null : toNumber(v));
    if (key === 'collars') {
      const extra = [...new Set(p.collars.flatMap((c) => Object.keys(c.extra)))];
      return {
        headers: ['HoleID', 'Easting', 'Northing', 'RL', 'Depth', 'Azimuth', 'Dip', ...extra],
        numeric: [false, true, true, true, true, true, true, ...extra.map(() => false)],
        rows: p.collars.map((c, idx) => ({ idx, cells: [c.holeId, c.x, c.y, c.z, c.depth, c.azimuth, c.dip, ...extra.map((k) => c.extra[k] ?? null)] })),
        apply: (idx, col, v) => {
          const c = p.collars[idx];
          if (col === 0) c.holeId = String(v ?? c.holeId);
          else if (col === 1) c.x = num(v) ?? c.x;
          else if (col === 2) c.y = num(v) ?? c.y;
          else if (col === 3) c.z = num(v) ?? c.z;
          else if (col === 4) c.depth = num(v) ?? c.depth;
          else if (col === 5) c.azimuth = num(v);
          else if (col === 6) c.dip = num(v);
          else c.extra[extra[col - 7]] = v;
        },
        remove: (set) => { p.collars = p.collars.filter((_, i) => !set.has(i)); },
      };
    }
    if (key === 'surveys') return {
      headers: ['HoleID', 'Depth', 'Azimuth', 'Dip'], numeric: [false, true, true, true],
      rows: p.surveys.map((s, idx) => ({ idx, cells: [s.holeId, s.depth, s.azimuth, s.dip] })),
      apply: (idx, col, v) => {
        const s = p.surveys[idx];
        if (col === 0) s.holeId = String(v ?? s.holeId);
        else if (col === 1) s.depth = num(v) ?? s.depth;
        else if (col === 2) s.azimuth = num(v) ?? s.azimuth;
        else s.dip = num(v) ?? s.dip;
      },
      remove: (set) => { p.surveys = p.surveys.filter((_, i) => !set.has(i)); },
    };
    const t = p.tables.find((x) => x.id === key);
    if (!t) return null;
    return {
      headers: ['HoleID', 'From', 'To', ...t.columns.map((c) => c.name)],
      numeric: [false, true, true, ...t.columns.map((c) => c.kind === 'numeric')],
      rows: t.rows.map((r, idx) => ({ idx, cells: [r.holeId, r.from, r.to, ...t.columns.map((c) => r.values[c.name] ?? null)] })),
      apply: (idx, col, v) => {
        const r = t.rows[idx];
        if (col === 0) r.holeId = String(v ?? r.holeId);
        else if (col === 1) r.from = num(v) ?? r.from;
        else if (col === 2) r.to = num(v) ?? r.to;
        else { const c = t.columns[col - 3]; r.values[c.name] = c.kind === 'numeric' ? num(v) : v === null ? null : String(v); }
      },
      remove: (set) => { t.rows = t.rows.filter((_, i) => !set.has(i)); },
    };
  }

  private changeCount() { return this.pending.size + this.deletes.size; }

  private async leaveEditing(): Promise<boolean> {
    if (this.changeCount() && !(await ask('Discard your edits?', 'The changes you made in the table are not saved yet.', 'Discard edits'))) return false;
    this.editing = false;
    this.pending.clear();
    this.deletes.clear();
    return true;
  }

  private startEditing() {
    modal('Edit your original data?', h('div', null,
      h('p', null, 'Editing changes the data stored in this project (collars, surveys, assays, logging). Your imported files on disk are not touched.'),
      h('p', null, 'Changes are only applied when you press ', h('b', null, 'Save changes'), '. You can discard them at any time before that.'),
      h('p', { class: 'hint' }, 'Tip: use Save to file first if you want a backup copy.'),
    ), [
      { label: 'Cancel', onClick: () => {} },
      { label: 'Yes, turn on editing', primary: true, onClick: () => { this.editing = true; this.render(); } },
    ]);
  }

  private saveEdits() {
    const p = state.project;
    if (!p) return;
    const byTable = new Map<string, { edits: [number, number, CellValue][]; dels: Set<number> }>();
    const slot = (k: string) => { let s = byTable.get(k); if (!s) byTable.set(k, (s = { edits: [], dels: new Set() })); return s; };
    for (const [k, v] of this.pending) { const [t, i, c] = splitKey(k); slot(t).edits.push([+i, +c, v]); }
    for (const k of this.deletes) { const [t, i] = splitKey(k); slot(t).dels.add(+i); }
    detach(p); // steps before this one keep the old values
    for (const [t, s] of byTable) {
      const g = this.grid(t);
      if (!g) continue;
      for (const [i, c, v] of s.edits) g.apply(i, c, v);
      if (s.dels.size) g.remove(s.dels);
    }
    const n = this.changeCount();
    this.pending.clear();
    this.deletes.clear();
    this.editing = false;
    for (const t of p.tables) recomputeFormulas(t);
    state.dataChanged();
    keepUndo(`${n} ${n === 1 ? 'edit' : 'edits'} in the tables`);
    toast(`Saved ${n} change${n === 1 ? '' : 's'}.${state.models.length ? ' Rebuild your models to include them.' : ''}`, 'ok', 5000);
  }

  private renderData() {
    const p = state.project!;
    const sc = this.editing ? null : state.scope(), part = !this.editing && (!!sc || !!state.inSet), mine = (id: string) => state.inShownSet(id) && (sc?.holes.has(id) ?? true), of = (n: number, all: number) => (part ? `${n} of ${all}` : String(all));
    const tabs: [string, string][] = [['collars', `Collars (${of(part ? p.collars.filter((c) => mine(c.holeId)).length : 0, p.collars.length)})`], ['surveys', `Surveys (${of(part ? p.surveys.filter((c) => mine(c.holeId)).length : 0, p.surveys.length)})`], ...p.tables.map((t) => [t.id, `${t.name} (${of(part ? this.inside(t).rows.length : 0, t.rows.length)})`] as [string, string])];
    for (const [k, label] of tabs) this.tabs.append(h('button', { class: `subtab ${k === this.active ? 'active' : ''}`, onclick: () => { this.active = k; this.page = 0; this.render(); } }, label));
    // Edit bar
    const n = this.changeCount();
    const editBar = this.editing
      ? h('div', { class: 'edit-bar on' },
        h('b', null, 'Editing on'), h('span', null, n ? `${n} unsaved change${n === 1 ? '' : 's'}` : 'Click a cell to change it. The bin marks a row for deletion.'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: async () => { if (await this.leaveEditing()) this.render(); } }, n ? 'Discard changes' : 'Stop editing'),
        h('button', { class: 'btn small primary', disabled: !n, onclick: () => this.saveEdits() }, 'Save changes'),
      )
      : h('div', { class: 'edit-bar' },
        h('span', null, 'Read-only. Your original data is protected.'),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', title: 'Make a new field from a formula, e.g. copper equivalent or a ratio', onclick: () => openCalcField(this.active) }, 'Calculated field'),
        h('button', { class: 'btn small', onclick: () => this.startEditing() }, 'Edit data'),
      );
    this.body.append(editBar);
    const g = this.grid(this.active);
    if (!g) return;
    const flat = this.active === 'collars' || this.active === 'surveys', held = !part ? g.rows : g.rows.filter((r) => mine(String(r.cells[0])) && (flat || !sc || sc.has(String(r.cells[0]), Number(r.cells[1]), Number(r.cells[2]))));
    const rows = this.filter ? held.filter((r) => String(r.cells[0]).toLowerCase().includes(this.filter.toLowerCase())) : held;
    const per = 200;
    const pages = Math.max(1, Math.ceil(rows.length / per));
    this.page = Math.min(this.page, pages - 1);
    const search = h('input', { type: 'search', placeholder: 'Filter by hole ID…', 'aria-label': 'Filter by hole ID', value: this.filter });
    search.addEventListener('input', () => { this.filter = search.value; this.page = 0; this.render(); const s2 = this.body.querySelector('input[type=search]') as HTMLInputElement | null; s2?.focus(); s2?.setSelectionRange(s2.value.length, s2.value.length); });
    const name = this.active === 'collars' ? 'collars' : this.active === 'surveys' ? 'surveys' : p.tables.find((t) => t.id === this.active)?.name ?? 'table';
    const tools = h('div', { class: 'table-tools' },
      search,
      h('span', { class: 'hint' }, `${rows.length.toLocaleString()} rows`),
      h('span', { class: 'spacer' }),
      h('button', { class: 'btn small square', disabled: this.page === 0, 'aria-label': 'Previous page', onclick: () => { this.page--; this.render(); } }, icon('left', 13)),
      h('span', { class: 'hint' }, `Page ${this.page + 1} of ${pages}`),
      h('button', { class: 'btn small square', disabled: this.page >= pages - 1, 'aria-label': 'Next page', onclick: () => { this.page++; this.render(); } }, icon('right', 13)),
      h('button', { class: 'btn small', onclick: () => download(`${name}.csv`, toCsv(g.headers, rows.map((r) => r.cells))) }, icon('download', 13), 'CSV'),
    );
    const tt = p.tables.find((x) => x.id === this.active);
    if (tt) {
      tools.append(h('button', { class: 'btn small', title: 'Intervals with desurveyed X/Y/Z coordinates', onclick: () => download(`${tt.name}_xyz.csv`, desurveyedCsv(this.inside(tt))) }, icon('download', 13), 'CSV with XYZ'));
      if (this.editing) tools.append(h('button', { class: 'btn small danger', onclick: async () => {
        if (!(await ask('Remove this table?', `The whole table "${tt.name}" goes from this project. Undo brings it back until you close this page.`, 'Remove table'))) return;
        p.tables = p.tables.filter((x) => x !== tt);
        this.active = 'collars';
        state.dataChanged();
        keepUndo(tt.name);
        toast(`${tt.name} removed`, 'info', 7000, { label: 'Undo', run: undoLast });
      } }, 'Remove table'));
    }
    const slice = rows.slice(this.page * per, (this.page + 1) * per);
    const key = this.active;
    const right = g.headers.map((_, i) => g.numeric[i] || (slice.some((r) => typeof r.cells[i] === 'number') && slice.every((r) => r.cells[i] === null || typeof r.cells[i] === 'number')));
    const body = h('tbody');
    for (const r of slice) {
      const delKey = `${key}:${r.idx}`;
      const deleted = this.deletes.has(delKey);
      const tr = h('tr', { class: `${r.cells[0] === state.selectedHole ? 'sel' : ''} ${deleted ? 'deleted' : ''}` });
      if (this.editing) {
        tr.append(h('td', { class: 'row-del' }, h('button', { class: 'icon-btn', title: deleted ? 'Keep this row' : 'Delete this row', onclick: () => { if (deleted) this.deletes.delete(delKey); else this.deletes.add(delKey); this.render(); } }, icon(deleted ? 'undo' : 'trash', 14))));
        r.cells.forEach((c, ci) => {
          const pk = `${key}:${r.idx}:${ci}`;
          const val = this.pending.has(pk) ? this.pending.get(pk)! : c;
          const inp = h('input', { class: `cell-input ${this.pending.has(pk) ? 'changed' : ''} ${right[ci] ? 'num' : ''}`, value: val === null ? '' : String(val), disabled: deleted });
          inp.addEventListener('change', () => {
            const raw = inp.value.trim();
            let v: CellValue = raw === '' ? null : raw;
            if (g.numeric[ci] && raw !== '') {
              const nv = toNumber(raw);
              if (nv === null) { toast(`"${raw}" is not a number`, 'error'); inp.value = val === null ? '' : String(val); return; }
              v = nv;
            }
            if (String(v ?? '') === String(c ?? '')) this.pending.delete(pk); else this.pending.set(pk, v);
            inp.classList.toggle('changed', this.pending.has(pk));
            const cnt = this.body.querySelector('.edit-bar span:nth-child(2)');
            const n2 = this.changeCount();
            if (cnt) cnt.textContent = n2 ? `${n2} unsaved change${n2 === 1 ? '' : 's'}` : 'Click a cell to change it.';
            (this.body.querySelector('.edit-bar .btn.primary') as HTMLButtonElement | null)?.toggleAttribute('disabled', !n2);
          });
          tr.append(h('td', null, inp));
        });
      } else {
        r.cells.forEach((c) => tr.append(h('td', { class: typeof c === 'number' ? 'num' : '' }, c === null ? '' : typeof c === 'number' ? String(Math.round(c * 10000) / 10000) : c)));
        tr.addEventListener('click', () => state.select(String(r.cells[0])));
      }
      body.append(tr);
    }
    const table = h('table', { class: `grid ${this.editing ? 'editing' : ''}` },
      h('thead', null, h('tr', null, this.editing ? h('th', null, '') : null, ...g.headers.map((x, i) => h('th', { class: right[i] ? 'num' : '' }, x)))),
      body,
    );
    this.body.append(tools, h('div', { class: 'table-scroll' }, table));
  }

  // ======================= Analysis =======================
  private renderAnalysis() {
    const fields = state.fields();
    const nums = fields.filter((f) => f.kind === 'numeric');
    const cats = fields.filter((f) => f.kind === 'categorical');
    if (!nums.length) { this.body.append(h('div', { class: 'empty' }, 'Import assay (numeric) data to analyse grades.')); return; }
    const a = this.an;
    if (!nums.some((f) => f.ref === a.grade)) a.grade = (nums.find((f) => f.ref === state.displayField) ?? nums[0]).ref;
    if (a.group === '__auto') a.group = cats.length ? (cats.find((f) => f.table.role === 'lithology') ?? cats[0]).ref : '';
    if (a.group !== '' && !cats.some((f) => f.ref === a.group)) a.group = '';
    const gf = state.field(a.grade)!;
    const st = state.numericStyle(a.grade);
    if (!Number.isFinite(a.cut)) a.cut = st.mode === 'classes' && st.breaks?.length ? st.breaks[0] : state.intercept.field === a.grade ? state.intercept.cutoff : numericStats(state.numericValues(a.grade)).p50;
    const grp = a.group ? state.field(a.group) : null;
    const samples = joinSamples(this.inside(gf.table), gf.column, grp?.table ?? null, grp?.column ?? null);
    const groups = grp ? groupStats(samples, a.cut) : [];
    const unit = gf.unit ? ` ${gf.unit}` : '';
    const rerender = () => this.render();
    const logCb = h('input', { type: 'checkbox', checked: a.log });
    logCb.addEventListener('change', () => { a.log = logCb.checked; rerender(); });
    this.body.append(h('div', { class: 'table-tools wrap analysis-controls' },
      h('label', { class: 'inline' }, 'Grade', select(nums.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })), a.grade, (v) => { a.grade = v; a.cut = NaN; a.focus = null; rerender(); })),
      h('label', { class: 'inline' }, 'Split by', select([{ value: '', label: 'Nothing' }, ...cats.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.column}` }))], a.group, (v) => { a.group = v; a.focus = null; rerender(); })),
      h('label', { class: 'inline' }, 'Cut-off', numInput(a.cut, (v) => { a.cut = v; rerender(); }, { style: 'width:80px' }), gf.unit),
      h('label', { class: 'inline' }, logCb, 'Log scale'),
    ));

    // Automatic findings
    const insights = this.insights(samples, groups, gf.label, unit, a.cut, a.grade);
    if (insights.length) this.body.append(h('div', { class: 'insights' }, h('div', { class: 'insights-head' }, 'Found in your data'), h('div', { class: 'insight-grid' }, ...insights)));

    const grid = h('div', { class: 'analysis-grid' });
    // Histogram
    const focusVals = samples.filter((s) => !a.focus || (s.group ?? '(not logged)') === a.focus).map((s) => s.value);
    grid.append(h('div', { class: 'panel' },
      h('div', { class: 'panel-head' }, `Distribution of ${gf.label}${a.focus ? ` in ${a.focus}` : ''}`, a.focus ? h('button', { class: 'btn link', onclick: () => { a.focus = null; rerender(); } }, 'show all') : null),
      fluid((w) => histogramSvg(focusVals, a.log, a.cut, a.grade, w)),
      h('div', { class: 'hint' }, `${focusVals.length} samples · median ${fmt(numericStats(focusVals).p50, 3)}${unit} · dashed line = cut-off ${a.cut}${unit}`),
    ));
    // Group table
    if (grp) {
      const allVals = samples.map((s) => s.value).filter((v) => !a.log || v > 0).sort((x, y) => x - y);
      const lo = allVals[Math.floor(allVals.length * 0.01)] ?? 0, hi = allVals[Math.floor(allVals.length * 0.99)] ?? 1;
      const cols = state.project?.style.categoryColors[grp.ref] ?? {};
      const tbody = h('tbody');
      for (const g of groups) {
        const tr = h('tr', { class: a.focus === g.group ? 'sel' : '', title: 'Click to show this group in the histogram' },
          h('td', null, h('span', { class: 'swatch', style: `background:${cols[g.group] ?? '#999'}` }), ' ', g.group),
          h('td', { class: 'num' }, fmt(g.metres, 0)),
          h('td', { class: 'num' }, String(g.n)),
          h('td', { class: 'num' }, fmt(g.mean, 3)),
          h('td', { class: 'num' }, fmt(g.median, 3)),
          h('td', { class: 'num' }, fmt(g.p90, 3)),
          h('td', { class: 'num' }, fmt(g.max, 3)),
          h('td', { class: 'num' }, `${(g.aboveCut * 100).toFixed(0)}%`),
          h('td', { class: 'num' }, `${(g.metalShare * 100).toFixed(0)}%`),
          h('td', { class: 'box-cell' }, boxSvg(g, lo, hi, a.log, cols[g.group] ?? '#999')),
        );
        tr.addEventListener('click', () => { a.focus = a.focus === g.group ? null : g.group; rerender(); });
        tbody.append(tr);
      }
      grid.append(h('div', { class: 'panel wide' },
        h('div', { class: 'panel-head' }, `${gf.label} by ${grp.column}`, h('span', { class: 'spacer' }),
          h('button', { class: 'btn small', onclick: () => download(`${gf.column}_by_${grp.column}.csv`, toCsv(['Group', 'Metres', 'Samples', 'Mean', 'Median', 'P90', 'Max', `% metres >= ${a.cut}`, '% of metal'], groups.map((g) => [g.group, round(g.metres, 1), g.n, round(g.mean, 4), round(g.median, 4), round(g.p90, 4), g.max, round(g.aboveCut * 100, 1), round(g.metalShare * 100, 1)]))) }, icon('download', 13), 'CSV')),
        h('div', { class: 'table-scroll short' }, h('table', { class: 'grid' },
          h('thead', null, h('tr', null, ...['Group', 'Metres', 'Samples', `Mean${unit}`, 'Median', 'P90', 'Max', `≥ cut-off`, 'Share of metal', 'Spread'].map((x, i) => h('th', { class: i > 0 && i < 9 ? 'num' : '' }, x)))),
          tbody,
        )),
        h('div', { class: 'hint' }, '"Share of metal" = grade × metres in this group as a share of the total. Box = middle half of samples, line = median, dot = mean, whiskers = P10–P90.'),
      ));
    }
    this.body.append(grid, h('div', { class: 'chart-grid' }, ...renderCharts(a, gf, a.group, samples, groups.map((g) => g.group), nums, (t) => this.inside(t), rerender)));

    // Summary of every field
    const numRows = fields.filter((f) => f.kind === 'numeric').map((f) => {
      const s = numericStats(this.inside(f.table).rows.flatMap((r) => { const v = toNumber(r.values[f.column]); return v === null ? [] : [v]; }));
      return h('tr', null, h('td', null, f.table.name), h('td', null, f.label), h('td', { class: 'num' }, String(s.n)), h('td', { class: 'num' }, fmt(s.min, 3)), h('td', { class: 'num' }, fmt(s.p50, 3)), h('td', { class: 'num' }, fmt(s.mean, 3)), h('td', { class: 'num' }, fmt(s.p90, 3)), h('td', { class: 'num' }, fmt(s.max, 3)));
    });
    this.body.append(h('details', { class: 'panel summary-all' },
      h('summary', null, 'Summary of all numeric fields'),
      h('div', { class: 'table-scroll short' }, h('table', { class: 'grid' }, h('thead', null, h('tr', null, ...['Table', 'Field', 'N', 'Min', 'Median', 'Mean', 'P90', 'Max'].map((x, i) => h('th', { class: i > 1 ? 'num' : '' }, x)))), h('tbody', null, ...numRows))),
    ));
  }

  private insights(samples: JoinedSample[], groups: GroupStats[], label: string, unit: string, cut: number, gradeRef: string): HTMLElement[] {
    const out: HTMLElement[] = [];
    const card = (title: string, text: string, action?: { label: string; run: () => void }) =>
      h('div', { class: 'insight' }, h('div', { class: 'insight-title' }, title), h('div', null, text), action ? h('button', { class: 'btn link', onclick: action.run }, action.label) : null);
    let tm = 0, tv = 0;
    for (const s of samples) { const l = Math.max(0, s.to - s.from); tm += l; tv += l * s.value; }
    const avg = tm > 0 ? tv / tm : 0;
    const real = groups.filter((g) => g.group !== '(not logged)' && g.n >= 5);
    if (real.length >= 2) {
      const top = real[0];
      out.push(card('Richest unit', `${top.group} has the highest average ${label}: ${fmt(top.mean, 3)}${unit}${avg > 0 ? `, ${(top.mean / avg).toFixed(1)}× the project average (${fmt(avg, 3)}${unit})` : ''}.`, { label: `Focus on ${top.group}`, run: () => { this.an.focus = top.group; this.render(); } }));
      const share = real.slice().sort((a, b) => b.metalShare - a.metalShare)[0];
      const metreShare = tm > 0 ? share.metres / tm : 0;
      out.push(card('Where the metal is', `${share.group} holds ${(share.metalShare * 100).toFixed(0)}% of all ${label} (grade × metres) from ${(metreShare * 100).toFixed(0)}% of the sampled metres.`));
      const poor = real[real.length - 1];
      if (poor.mean < avg * 0.5) out.push(card('Poorest unit', `${poor.group} averages only ${fmt(poor.mean, 3)}${unit}, likely waste or dilution.`));
      let aboveTot = 0;
      for (const g of real) aboveTot += g.aboveCut * g.metres;
      if (aboveTot > 0) {
        const best = real.slice().sort((a, b) => b.aboveCut * b.metres - a.aboveCut * a.metres)[0];
        out.push(card(`Above ${cut}${unit}`, `${((best.aboveCut * best.metres / aboveTot) * 100).toFixed(0)}% of the metres above your cut-off are in ${best.group}.`));
      }
    }
    const f = state.field(gradeRef);
    if (f) {
      const ints = calcIntercepts(f.table, f.column, { cutoff: cut, minLength: 2, maxDilution: 2, includeCutoff: null }).filter((q) => state.inShownSet(q.holeId) && (state.scope()?.has(q.holeId, q.from, q.to) ?? true));
      if (ints.length) {
        const b = ints[0];
        out.push(card('Best intercept', `${b.holeId}: ${fmtIntercept(b, f.unit)}.`, { label: 'Open its log', run: () => { state.select(b.holeId); this.openLog(); } }));
      }
      let bestR: { name: string; r: number } | null = null;
      for (const c of f.table.columns) {
        if (c.kind !== 'numeric' || c.name === f.column) continue;
        const { r } = logCorrelation(this.inside(f.table), f.column, c.name);
        if (Number.isFinite(r) && (!bestR || Math.abs(r) > Math.abs(bestR.r))) bestR = { name: c.name, r };
      }
      if (bestR && Math.abs(bestR.r) >= 0.5) out.push(card('Moves together', `${f.column} and ${bestR.name} are ${bestR.r > 0 ? 'positively' : 'negatively'} correlated (r = ${bestR.r.toFixed(2)} on log values)${bestR.r > 0.7 ? ', so they likely come in with the same event' : ''}.`));
    }
    return out;
  }

  // ======================= Intercepts =======================
  private renderIntercepts() {
    const ip = state.intercept;
    const nums = state.fields().filter((f) => f.kind === 'numeric');
    if (!nums.length) { this.body.append(h('div', { class: 'empty' }, 'No numeric assay fields yet.')); return; }
    const fi = state.field(ip.field) ?? nums[0];
    const rerun = () => { state.emit('section'); this.render(); };
    this.body.append(h('div', { class: 'explain-box' },
      h('b', null, 'How it works: '),
      'walking down each hole, samples at or above the cut-off are joined into one run. Short low-grade gaps inside a run (up to "max internal dilution") are allowed. Runs shorter than "min length" are dropped. "Including" reports a higher-grade core inside each run. The same results are labelled on your sections.'));
    const form = h('div', { class: 'table-tools wrap' },
      h('label', { class: 'inline' }, 'Field', select(nums.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })), fi.ref, (v) => { ip.field = v; rerun(); })),
      h('label', { class: 'inline' }, 'Cut-off', numInput(ip.cutoff, (v) => { ip.cutoff = v; rerun(); }, { style: 'width:70px' })),
      h('label', { class: 'inline' }, 'Min length', numInput(ip.minLength, (v) => { ip.minLength = v; rerun(); }, { style: 'width:56px' }), 'm'),
      h('label', { class: 'inline' }, 'Max internal dilution', numInput(ip.maxDilution, (v) => { ip.maxDilution = v; rerun(); }, { style: 'width:56px' }), 'm'),
      h('label', { class: 'inline' }, 'Including ≥', numInput(ip.includeCutoff ?? 0, (v) => { ip.includeCutoff = v > 0 ? v : null; rerun(); }, { style: 'width:70px' })),
    );
    const ints: Intercept[] = calcIntercepts(fi.table, fi.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: ip.includeCutoff }).filter((q) => state.inShownSet(q.holeId) && (state.scope()?.has(q.holeId, q.from, q.to) ?? true));
    const unit = fi.unit, wide = ints.map((i) => state.trueWidth(i));
    const headers = ['Hole', 'From (m)', 'To (m)', 'Length (m)', 'Est. true width (m)', `Grade${unit ? ' (' + unit + ')' : ''}`, 'Grade × metres', 'Intercept'];
    const csvRows: CellValue[][] = ints.map((i, k) => [i.holeId, i.from, i.to, i.length, wide[k] === null ? null : Math.round(wide[k]! * 100) / 100, Math.round(i.grade * 1000) / 1000, Math.round(i.gramMetres * 100) / 100, fmtIntercept(i, unit, 2, wide[k])]);
    form.append(h('span', { class: 'spacer' }), h('span', { class: 'hint' }, `${ints.length} intercepts`), h('button', { class: 'btn small', onclick: () => download('intercepts.csv', toCsv(headers, csvRows)) }, icon('download', 13), 'CSV'));
    this.body.append(form, this.orebody(ints), h('div', { class: 'table-scroll' }, h('table', { class: 'grid' },
      h('thead', null, h('tr', null, ...headers.map((x, i) => h('th', { class: i > 0 && i < 7 ? 'num' : '' }, x)))),
      h('tbody', null, ...ints.slice(0, 1000).map((i, k) => {
        const tr = h('tr', { class: i.holeId === state.selectedHole ? 'sel' : '' }, h('td', null, i.holeId), h('td', { class: 'num' }, fmt(i.from, 1)), h('td', { class: 'num' }, fmt(i.to, 1)), h('td', { class: 'num' }, fmt(i.length, 1)), h('td', { class: 'num' }, wide[k] === null ? '' : fmt(wide[k]!, 1)), h('td', { class: 'num' }, fmt(i.grade, 3)), h('td', { class: 'num' }, fmt(i.gramMetres, 1)), h('td', null, fmtIntercept(i, unit, 2, wide[k])));
        tr.addEventListener('click', () => state.select(i.holeId));
        return tr;
      })),
    )));
  }

  /** How the orebody lies: typed, from measured structures, or from the intercepts themselves. */
  private orebody(ints: Intercept[]): HTMLElement {
    const p = state.orePlane, put = (dip: number, dipDir: number) => { state.setOrePlane({ dip, dipDir }); this.render(); };
    const items = state.orientedStructures().items, sets = state.structureTypes().flatMap((t) => { const m = meanPlane(items.filter((i) => i.row.type === t)); return m ? [{ t, m }] : []; });
    const box = (v: number | undefined, on: (v: number) => void, name: string, max: number) => { const i = numInput(v ?? 0, on, { style: 'width:64px', min: 0, max, 'aria-label': name, placeholder: '–' }); if (v === undefined) i.value = ''; return i; };
    return h('div', { class: 'table-tools wrap' }, h('b', null, 'True width'),
      h('label', { class: 'inline' }, 'Orebody dip', box(p?.dip, (v) => put(v, p?.dipDir ?? 0), 'Orebody dip', 90), '°'),
      h('label', { class: 'inline' }, 'Dip direction', box(p?.dipDir, (v) => put(p?.dip ?? 0, v), 'Orebody dip direction', 360), '°'),
      select([{ value: '', label: 'Take it from…' }, { value: 'fit', label: 'The best intercept of each hole' }, ...sets.map(({ t }, i) => ({ value: String(i), label: `Mean of ${t}` }))], '', (v) => {
        if (v === 'fit') {
          const f = fitPlane(bestMiddles(ints, state.paths));
          if (!f) { toast('The best intercepts do not lie on one plane yet. It needs three holes or more that are not in one line.', 'info', 7000); this.render(); return; }
          toast(`Dip ${f.dip.toFixed(0)}° towards ${f.dipDir.toFixed(0)}°. The intercepts lie ${f.off.toFixed(0)} m from this plane on average. Check it on a section.`, f.off > 25 ? 'info' : 'ok', 8000);
          put(f.dip, f.dipDir);
        } else if (v) put(sets[+v].m.dip, sets[+v].m.dipDir);
      }, { 'aria-label': 'Take the direction from' }),
      p ? h('button', { class: 'btn link', onclick: () => { state.setOrePlane(null); this.render(); } }, 'Clear') : null,
      h('span', { class: 'hint' }, p ? 'The thickness across the body, estimated as if it were a flat sheet lying this way.' : 'Say how the orebody lies, and each intercept gets its estimated true width.'));
  }
}

function splitKey(k: string): string[] {
  // table ids never contain ':' except our separator at the end
  const parts = k.split(':');
  return parts.length > 3 ? [parts.slice(0, parts.length - 2).join(':'), parts[parts.length - 2], parts[parts.length - 1]] : parts;
}

function round(n: number, d: number) { const m = Math.pow(10, d); return Math.round(n * m) / m; }

const SVGNS = 'http://www.w3.org/2000/svg';
function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function histogramSvg(values: number[], log: boolean, cut: number, ref: string, W: number): SVGSVGElement {
  const H = Math.max(120, Math.min(200, W * 0.42)), pad = 26;
  const { edges, counts } = histogram(values, 30, log);
  const max = Math.max(1, ...counts);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': 'Histogram' });
  const lo = log ? Math.log10(edges[0]) : edges[0], hi = log ? Math.log10(edges[edges.length - 1]) : edges[edges.length - 1];
  const X = (v: number) => pad + (((log ? Math.log10(Math.max(v, 1e-9)) : v) - lo) / (hi - lo || 1)) * (W - pad - 8);
  counts.forEach((c, i) => {
    const x0 = X(edges[i]), x1 = X(edges[i + 1]);
    const bh = (c / max) * (H - pad - 10);
    const mid = log ? Math.sqrt(Math.max(edges[i], 1e-9) * edges[i + 1]) : (edges[i] + edges[i + 1]) / 2;
    const rgb = state.colorOf(ref, mid) ?? [140, 150, 165];
    svg.append(svgEl('rect', { x: x0 + 0.5, y: H - pad - bh, width: Math.max(0.5, x1 - x0 - 1), height: bh, fill: `rgb(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0})` }));
  });
  svg.append(svgEl('line', { x1: pad, x2: W - 8, y1: H - pad, y2: H - pad, class: 'axis' }));
  // axis ticks: min, cut, max
  const tick = (v: number) => { const t = svgEl('text', { x: X(v), y: H - 8, 'text-anchor': 'middle', class: 'tick' }); t.textContent = fmt(v, 3); svg.append(t); };
  tick(edges[0]); tick(edges[edges.length - 1]);
  if (Number.isFinite(cut) && cut > edges[0] && cut < edges[edges.length - 1]) {
    svg.append(svgEl('line', { x1: X(cut), x2: X(cut), y1: 6, y2: H - pad, class: 'cut' }));
    tick(cut);
  }
  return svg;
}

function boxSvg(g: GroupStats, lo: number, hi: number, log: boolean, color: string): SVGSVGElement {
  const W = 130, H = 18;
  const tf = (v: number) => (log ? Math.log10(Math.max(v, 1e-9)) : v);
  const a = tf(Math.max(lo, log ? 1e-9 : lo)), b = tf(hi);
  const X = (v: number) => 4 + Math.min(1, Math.max(0, (tf(v) - a) / (b - a || 1))) * (W - 8);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'box' });
  svg.append(svgEl('line', { x1: X(g.p10), x2: X(g.p90), y1: H / 2, y2: H / 2, class: 'whisker' }));
  svg.append(svgEl('rect', { x: X(g.p25), y: 3, width: Math.max(1, X(g.p75) - X(g.p25)), height: H - 6, fill: color, class: 'iqr' }));
  svg.append(svgEl('line', { x1: X(g.median), x2: X(g.median), y1: 2, y2: H - 2, class: 'median' }));
  svg.append(svgEl('circle', { cx: X(g.mean), cy: H / 2, r: 2.5, class: 'mean' }));
  return svg;
}
