// "Calculated field" dialog: copper equivalent, ratios or any formula over a table's columns.
import { applyFormula, compileFormula, cuEqGoldFactor } from '../core/formula';
import { detach } from '../core/history';
import { toNumber } from '../core/intervals';
import { fieldRef, type IntervalTable } from '../core/types';
import { state } from '../state';
import { ask, field, h, keepFocus, modal, numInput, select, toast } from './dom';
import { icon } from './icons';
import { keepUndo } from './undo';

type Preset = 'cueq' | 'ratio' | 'custom';

function numericCols(t: IntervalTable): string[] {
  return t.columns.filter((c) => c.kind === 'numeric').map((c) => c.name);
}

function guess(cols: string[], re: RegExp): string {
  return cols.find((c) => re.test(c)) ?? cols[0] ?? '';
}

export function openCalcField(initialTable?: string): void {
  const p = state.project;
  if (!p) return;
  const tables = p.tables.filter((t) => numericCols(t).length);
  if (!tables.length) { toast('Calculated fields need a table with numbers (e.g. assays).', 'error'); return; }
  let t = tables.find((x) => x.id === initialTable) ?? tables.find((x) => x.role === 'assay') ?? tables[0];
  let preset: Preset = 'cueq';
  const cu = { col: '', price: 4.0, rec: 85 };
  const au = { col: '', price: 2000, rec: 70 };
  const ratio = { a: '', b: '' };
  let name = 'CuEq_pct', unit = '%', formula = '';
  const body = h('div', { class: 'calc-field' });

  const build = () => {
    const cols = numericCols(t);
    if (!cu.col || !cols.includes(cu.col)) cu.col = guess(cols, /^cu/i);
    if (!au.col || !cols.includes(au.col)) au.col = guess(cols, /^au/i);
    if (!ratio.a || !cols.includes(ratio.a)) ratio.a = cols[0] ?? '';
    if (!ratio.b || !cols.includes(ratio.b)) ratio.b = cols[1] ?? cols[0] ?? '';
    if (preset === 'cueq') {
      const k = cuEqGoldFactor(cu.price, au.price, cu.rec / 100, au.rec / 100);
      formula = `${ref(cu.col)} + ${k.toFixed(4)} * ${ref(au.col)}`;
    } else if (preset === 'ratio') {
      formula = `${ref(ratio.a)} / ${ref(ratio.b)}`;
    }
  };
  const ref = (c: string) => (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(c) ? c : `[${c}]`);

  const render = () => {
    build();
    const cols = numericCols(t);
    const colOpts = cols.map((c) => ({ value: c, label: c }));
    const fInput = h('input', { type: 'text', value: formula, class: 'formula-input', spellcheck: 'false' }) as HTMLInputElement;
    const preview = h('div', { class: 'hint' });
    const check = () => {
      formula = fInput.value;
      try {
        const f = compileFormula(formula, t.columns.map((c) => c.name).filter((c) => c !== name));
        const vals: number[] = [];
        let ok = 0;
        for (const r of t.rows) { const v = f((c) => toNumber(r.values[c] ?? null)); if (Number.isFinite(v)) { ok++; if (vals.length < 5) vals.push(v); } }
        preview.className = 'hint';
        preview.textContent = `${ok.toLocaleString()} of ${t.rows.length.toLocaleString()} rows get a value · first: ${vals.map((v) => +v.toPrecision(4)).join(', ') || 'none'}`;
      } catch (e) {
        preview.className = 'hint warn-text';
        preview.textContent = e instanceof Error ? e.message : String(e);
      }
    };
    fInput.addEventListener('input', () => { preset = 'custom'; segs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.p === 'custom')); check(); });
    const segs = h('div', { class: 'seg' }, ...([['cueq', 'Copper equivalent'], ['ratio', 'Ratio'], ['custom', 'Custom formula']] as [Preset, string][]).map(([k, label]) =>
      h('button', { class: preset === k ? 'active' : '', 'data-p': k, onclick: () => { preset = k; if (k === 'cueq') { name = 'CuEq_pct'; unit = '%'; } if (k === 'ratio') { name = 'Ratio'; unit = ''; } render(); } }, label)));
    const presetBody = preset === 'cueq'
      ? h('div', { class: 'calc-grid' },
        field('Copper column (%)', select(colOpts, cu.col, (v) => { cu.col = v; render(); })),
        field('Gold column (g/t)', select(colOpts, au.col, (v) => { au.col = v; render(); })),
        field('Cu price ($/lb)', numInput(cu.price, (v) => { cu.price = v; render(); })),
        field('Au price ($/oz)', numInput(au.price, (v) => { au.price = v; render(); })),
        field('Cu recovery (%)', numInput(cu.rec, (v) => { cu.rec = v; render(); })),
        field('Au recovery (%)', numInput(au.rec, (v) => { au.rec = v; render(); })),
        h('div', { class: 'hint span2' }, 'Example prices only: use your company’s price deck and metallurgical recoveries. CuEq % = Cu % + factor × Au g/t, with factor = (Au price per gram × Au recovery) / (Cu price per 1 % in a tonne × Cu recovery).'),
      )
      : preset === 'ratio'
        ? h('div', { class: 'calc-grid' },
          field('Top', select(colOpts, ratio.a, (v) => { ratio.a = v; name = `${v}_${ratio.b}`; render(); })),
          field('Bottom', select(colOpts, ratio.b, (v) => { ratio.b = v; name = `${ratio.a}_${v}`; render(); })),
          h('div', { class: 'hint span2' }, 'Useful for vectoring, e.g. Cu/Au or Cu/Mo changes across a porphyry system.'))
        : h('div', { class: 'hint' }, 'Use column names (or [names with spaces]), + − × ÷ (* /), ^, brackets, and log10, ln, sqrt, abs, min, max, round. Example: (Cu_pct * 10000 + Mo_ppm * 3) / 10000');
    const nameIn = h('input', { type: 'text', value: name }) as HTMLInputElement;
    nameIn.addEventListener('input', () => { name = nameIn.value.trim(); check(); });
    const unitIn = h('input', { type: 'text', value: unit, style: 'width:80px' }) as HTMLInputElement;
    unitIn.addEventListener('input', () => { unit = unitIn.value.trim(); });
    const existing = p.tables.flatMap((tt) => tt.columns.filter((c) => c.formula).map((c) => ({ tt, c })));
    const kids: (Node | null)[] = [
      field('Table', select(tables.map((x) => ({ value: x.id, label: x.name })), t.id, (v) => { t = tables.find((x) => x.id === v)!; render(); })),
      segs,
      presetBody,
      field('Formula', fInput),
      preview,
      h('div', { class: 'calc-grid' }, field('New field name', nameIn), field('Unit', unitIn)),
      existing.length ? h('div', { class: 'calc-existing' }, h('div', { class: 'sub-head' }, 'Your calculated fields'),
        ...existing.map(({ tt, c }) => h('div', { class: 'calc-row' }, h('b', null, c.name), h('code', null, c.formula ?? ''), h('span', { class: 'hint' }, tt.name),
          h('button', { class: 'icon-btn', title: 'Remove this calculated field', onclick: async () => {
            if (!(await ask('Remove this calculated field?', `"${c.name}" and its values go from ${tt.name}.`, 'Remove field'))) return;
            detach(p);
            tt.columns = tt.columns.filter((x) => x !== c);
            for (const r of tt.rows) delete r.values[c.name];
            state.dataChanged();
            keepUndo(`Column ${c.name}`);
            render();
          } }, icon('trash', 14))))) : null,
    ];
    keepFocus(body, () => body.replaceChildren(...kids.filter((k): k is Node => k !== null)));
    check();
  };
  render();
  modal('Calculated field', body, [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Add field', primary: true, onClick: () => {
      if (!name) { toast('Give the new field a name', 'error'); return false; }
      if (t.columns.some((c) => c.name.toLowerCase() === name.toLowerCase())) { toast(`"${name}" already exists in ${t.name}`, 'error'); return false; }
      try {
        detach(p);
        t.columns.push({ name, kind: 'numeric', unit: unit || undefined, formula });
        const n = applyFormula(t, name, formula);
        state.dataChanged();
        toast(`Added ${name}: ${n.toLocaleString()} values. Use it to colour holes, in models, intercepts and analysis.`, 'ok', 6000);
        state.colorBy = fieldRef(t.id, name);
        state.emit('view');
        state.emit('style');
        keepUndo(`Column ${name}`);
        return true;
      } catch (e) {
        t.columns = t.columns.filter((c) => c.name !== name);
        toast(e instanceof Error ? e.message : String(e), 'error', 7000);
        return false;
      }
    } },
  ], true);
}
