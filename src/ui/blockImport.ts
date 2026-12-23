// Import a block model from CSV, with every column of data it holds.
import { autoBlockMap, dataColumns, openBlockCsv, plainName, readBlocks, unitFactor, unitIn, type AttrColumn, type BlockCsv, type BlockMap, type ReadBlocks } from '../io/blockModel';
import { gridBox, turnText } from '../core/grid';
import { modelOnlyRef, useAttr, type ModelAttr } from '../models';
import { state, type FieldInfo, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { field, h, modal, pickFiles, select, toast } from './dom';

/** One column of the file: its kind, and the drill hole column holding the same data ('' = only in block models). */
export interface ColumnChoice extends AttrColumn { name: string; on: boolean; ref: string }

/** The drill hole column with the same name, whatever its unit or spelling. */
export function matchField(name: string, kind: 'numeric' | 'categorical', fields: FieldInfo[]): FieldInfo | null {
  const k = plainName(name);
  return fields.find((f) => f.kind === kind && plainName(f.column) === k) ?? null;
}

export function entryFromBlocks(r: ReadBlocks, name: string, cols: ColumnChoice[], file: string): ModelEntry {
  const g = r.grid;
  const attrs = r.attrs.map((a): ModelAttr => {
    const c = cols.find((q) => q.col === a.col)!, f = state.field(c.ref), kind = a.kind === 'numeric' ? 'grade' as const : 'geology' as const, unit = f?.unit ?? (kind === 'grade' ? unitIn(c.name) ?? '' : '');
    // The same rock code in other letters is the same rock.
    const logged = f && kind === 'geology' ? state.categories(f.ref) : [], categories = a.categories.map((q) => logged.find((x) => x.toLowerCase() === q.toLowerCase()) ?? q);
    const once = [...new Set(categories)];
    if (once.length < categories.length) { const to = categories.map((q) => once.indexOf(q)); for (let i = 0; i < a.values.length; i++) if (a.values[i] >= 0) a.values[i] = to[a.values[i]]; }
    const bare = f?.label ?? `${c.name}${unit && !unitIn(c.name) ? ` (${unit})` : ''}`;
    return { kind, meta: { field: f?.ref ?? modelOnlyRef(c.name), label: bare, unit, sg: 0, method: 'Imported' }, result: { kind, grid: g, values: a.values, meshes: [], variogram: null, elapsedMs: 0, categories: once, proportions: [] } };
  });
  const m: ModelEntry = { id: newId(), kind: 'grade', name, visible: false, imported: true, density: r.density, settings: null, summary: '', attrs, result: null, meta: null,
    note: `${file}, blocks of ${[g.dx, g.dy, g.dz].map((v) => Math.round(v * 100) / 100).join(' × ')} m${g.rot ? `, ${turnText(g)}` : ''}${r.density ? ', has density' : ', no density'}` };
  useAttr(m, attrs.find((a) => a.kind === 'grade')?.meta.field);
  return m;
}

/** `asTable`: what to do when the user says this file is not a block model. */
export async function openBlockImport(files?: File[], asTable?: (f: File) => void, role?: ModelEntry['role']): Promise<void> {
  if (!state.project) { toast('Open a project or import your drill holes first, then add the block model.', 'info', 6000); return; }
  const picked = files ?? (await pickFiles('.csv,.txt', true));
  if (!picked.length) return;
  toast('Reading the block model…', 'info', 2000);
  let csv: BlockCsv | null = null, side = '', file = '';
  for (const f of picked) {
    const text = await f.text(), c = openBlockCsv(text);
    if (c && c.sample.length && !csv) { csv = c; file = f.name; } else if (text.length < 200_000) side += `${text}\n`;
  }
  if (!csv) { toast('No X, Y and Z columns found. Export the block model as CSV with block centres.', 'error', 7000); return; }
  dialog(csv, side, file, asTable ? () => asTable(picked[0]) : undefined, role ?? (state.reserveModel() ? undefined : 'reserve'));
}

/** What a model that comes from a file is to the project. */
export const rolePick = (role: ModelEntry['role'], set: (r: ModelEntry['role']) => void) => field('This is', select([{ value: 'reserve', label: `The reserve model, from exploration${state.reserveModel() ? ` (replaces ${state.reserveModel()!.name} in that place)` : ''}` }, { value: 'gc', label: 'The grade control model' }, { value: '', label: 'Another block model' }], role ?? '', (v) => set((v || undefined) as ModelEntry['role'])));

function dialog(csv: BlockCsv, side: string, file: string, asTable: (() => void) | undefined, role: ModelEntry['role']) {
  const map = autoBlockMap(csv), fields = state.fields();
  const name = h('input', { type: 'text', value: role === 'reserve' ? 'Reserve model' : file.replace(/\.[^.]+$/, '') });
  const all = csv.headers.map((x, i) => ({ value: String(i), label: x })), none = { value: '-1', label: 'Not in this file' };
  let cols: ColumnChoice[] = [];
  const guess = () => { const taken = new Set<string>(); cols = map.attrs.map((a) => { const n = csv.headers[a.col], f = matchField(n, a.kind, fields), ref = f && !taken.has(f.ref) ? f.ref : ''; if (ref) taken.add(ref); return { ...a, name: n, on: true, ref }; }); };
  guess();
  const list = h('div', { class: 'import-cols' });
  const factorOf = (c: ColumnChoice): { from: string; to: string; by: number } | null => {
    const from = unitIn(c.name), to = state.field(c.ref)?.unit ?? null, by = c.kind === 'numeric' ? unitFactor(from, to) : null;
    return by && by !== 1 ? { from: from!, to: to!, by } : null;
  };
  const draw = () => list.replaceChildren(
    h('div', { class: 'import-row head' }, h('span'), h('span', null, 'Column in the file'), h('span', null, 'Holds'), h('span', null, 'Same data in your holes')),
    ...cols.map((c) => {
      const cb = h('input', { type: 'checkbox', checked: c.on, 'aria-label': `Import ${c.name}` });
      cb.addEventListener('change', () => { c.on = cb.checked; draw(); });
      const u = factorOf(c);
      return h('div', { class: `import-row ${c.on ? '' : 'off'}` }, cb, h('b', null, c.name),
        select([{ value: 'numeric', label: 'Numbers' }, { value: 'categorical', label: 'Codes' }], c.kind, (v) => { c.kind = v as AttrColumn['kind']; c.ref = matchField(c.name, c.kind, fields)?.ref ?? ''; draw(); }, { 'aria-label': `What ${c.name} holds`, disabled: !c.on }),
        select([{ value: '', label: 'None, only in this model' }, ...fields.filter((f) => f.kind === c.kind).map((f) => ({ value: f.ref, label: f.label }))], c.ref, (v) => { c.ref = v; draw(); }, { 'aria-label': `Same data as ${c.name}`, disabled: !c.on }),
        u && c.on ? h('span', { class: 'hint wide' }, `The file is in ${u.from} and your holes in ${u.to}, so values are changed to ${u.to}.`) : null);
    }),
    ...(cols.length ? [] : [h('div', { class: 'hint' }, 'No data columns found. Check the position columns below.')]));
  draw();
  const col = (k: Exclude<keyof BlockMap, 'attrs'>) => select([none, ...all], String(map[k]), (v) => { map[k] = parseInt(v, 10); map.attrs = dataColumns(csv, map); guess(); draw(); });
  const more = h('details', { class: 'advanced' }, h('summary', null, 'Block position and size columns'),
    h('div', { class: 'row3' }, field('Easting', col('x')), field('Northing', col('y')), field('Elevation', col('z'))),
    h('div', { class: 'row3' }, field('Size X', col('dx')), field('Size Y', col('dy')), field('Size Z', col('dz'))));
  if (map.x < 0 || map.y < 0 || map.z < 0) more.setAttribute('open', '');
  const use = select([{ value: 'blocks', label: 'Block model' }, { value: 'table', label: 'Drill hole table' }], 'blocks', () => { close(); asTable?.(); });
  const close = modal('Import a block model', h('div', { class: 'block-import' },
    h('div', { class: 'hint' }, `${file}, ${csv.headers.length} columns`),
    h('div', { class: 'row2' }, field('Name', name), asTable ? field('Use this file as', use) : field('Density column', col('density'))),
    rolePick(role, (r) => { role = r; }),
    asTable ? field('Density column', col('density')) : null,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Data in this model'), list, h('span', { class: 'hint' }, 'Two models can be compared on a column only when both are matched to the same data in your holes, or have the same name.')),
    more,
  ), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Import', primary: true, onClick: () => {
      try {
        const on = cols.filter((c) => c.on), twice = on.find((c, i) => c.ref && on.findIndex((q) => q.ref === c.ref) !== i);
        if (twice) throw new Error(`Two columns are matched to ${state.field(twice.ref)?.label}. Give each one its own, or untick one.`);
        const r = readBlocks(csv, { ...map, attrs: on.map((c) => ({ col: c.col, kind: c.kind, factor: factorOf(c)?.by })) }, side), m = entryFromBlocks(r, name.value.trim() || file, on, file), e = state.extent(), g = r.grid, box = gridBox(g);
        state.models.push(m);
        state.colourAttrs(m);
        if (role) state.setRole(m.id, role);
        const far = e && (box[0] > e.maxX || box[2] < e.minX || box[1] > e.maxY || box[3] < e.minY);
        const mid = g.oz + (g.nz * g.dz) / 2;
        state.showModel(m.id);
        if (state.slice.hi < g.oz || state.slice.lo > g.oz + g.nz * g.dz) { const f = state.benching.height / state.benching.flitches, lo = state.benching.base + Math.floor((mid - state.benching.base) / f) * f; state.setSlice(lo, lo + f); }
        toast(`${r.rows.toLocaleString('en-US')} blocks read with ${on.length} ${on.length === 1 ? 'column' : 'columns'} of data${g.rot ? `, ${turnText(g)}` : ''}${r.subBlocked ? ', sub-blocks split to the smallest size' : ''}${r.negatives ? `, ${r.negatives.toLocaleString('en-US')} negative values treated as empty` : ''}`, 'ok', 7000);
        if (r.otherAzimuth !== null) toast(`The file says azimuth ${r.otherAzimuth}°, but its blocks are ${turnText(g)}. The block positions were used. Check the file.`, 'error', 9000);
        if (r.overlaps) toast(`${r.overlaps.toLocaleString('en-US')} blocks overlap others; the last one in the file was used. Check the file.`, 'error', 9000);
        if (far) toast('This model is not near your drill holes. Check that both use the same coordinate system.', 'error', 9000);
        return true;
      } catch (err) { toast(err instanceof Error ? err.message : String(err), 'error', 9000); return false; }
    } },
  ], true);
}
