// Import a block model from CSV, with every column of data it holds.
import { autoBlockMap, columnsThatFit, dataColumns, isGrade, plainName, unitFactor, unitIn, type AttrColumn, type BlockFile, type BlockMap, type Combine, type ReadBlocks } from '../io/blockModel';
import { openBlockFile } from '../io/blockFile';
import { readInBackground, type Reading } from '../io/blockClient';
import { gridBox, turnText } from '../core/grid';
import { modelOnlyRef, useAttr, type ModelAttr } from '../models';
import { firstData } from './averages';
import { state, type FieldInfo, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { modelKey } from '../core/arrange';
import { layerPick } from './layerPick';
import { choose, field, h, modal, pickFiles, select, toast } from './dom';
import { outlookList } from './importGuide';
import type { Outlook } from '../io/outlook';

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
    note: `${file}, blocks of ${[g.dx, g.dy, g.dz].map((v) => Math.round(v * 100) / 100).join(' × ')} m${g.rot ? `, ${turnText(g)}` : ''}${r.joinedFrom ? `, combined from ${r.joinedFrom.join(' × ')} m` : ''}${r.density ? ', has density' : ', no density'}` };
  useAttr(m, attrs.find((a) => a.kind === 'grade')?.meta.field);
  return m;
}

/** `asTable`: what to do when the user says this file is not a block model. */
export async function openBlockImport(files?: File[], asTable?: (f: File) => void): Promise<void> {
  const picked = files ?? (await pickFiles('.csv,.txt', true));
  if (!picked.length) return;
  if (!state.project) state.startEmpty();
  toast('Reading the block model…', 'info', 2000);
  let csv: BlockFile | null = null, side = '', file: File | null = null;
  try {
    for (const f of picked) {
      const c = await openBlockFile(f);
      if (c && c.sample.length && !csv) { csv = c; file = f; } else if (f.size < 200_000) side += `${await f.text()}\n`;
    }
  } catch { toast('The file could not be read. Check that it is still there and choose it again.', 'error', 7000); return; }
  if (!csv || !file) { toast('No X, Y and Z columns found. A block model needs the X, Y and Z of each block centre and at least one column of data, saved as .csv.', 'error', 7000); return; }
  dialog(csv, side, file, asTable ? () => asTable(picked[0]) : undefined);
}

function dialog(csv: BlockFile, side: string, source: File, asTable: (() => void) | undefined) {
  const into = layerPick(), file = source.name;
  const map = autoBlockMap(csv), fields = state.fields();
  const name = h('input', { type: 'text', value: file.replace(/\.[^.]+$/, '') });
  const all = csv.headers.map((x, i) => ({ value: String(i), label: x })), none = { value: '-1', label: 'Not in this file' };
  let cols: ColumnChoice[] = [];
  const fit = columnsThatFit(csv);
  const guess = () => { const taken = new Set<string>(); cols = map.attrs.map((a) => { const n = csv.headers[a.col], f = matchField(n, a.kind, fields), ref = f && !taken.has(f.ref) ? f.ref : ''; if (ref) taken.add(ref); return { ...a, name: n, on: true, ref }; });
    // A large model with many columns starts with its grades and codes, as many as fit.
    const first = (c: ColumnChoice) => (isGrade(c.name) ? 0 : c.kind === 'categorical' ? 1 : 2);
    if (cols.length > fit) [...cols].sort((a, b) => first(a) - first(b)).forEach((c, i) => { c.on = i < fit; });
  };
  guess();
  const list = h('div', { class: 'import-cols' });
  const factorOf = (c: ColumnChoice): { from: string; to: string; by: number } | null => {
    const from = unitIn(c.name), to = state.field(c.ref)?.unit ?? null, by = c.kind === 'numeric' ? unitFactor(from, to) : null;
    return by && by !== 1 ? { from: from!, to: to!, by } : null;
  };
  const ahead = h('div');
  /** What this file gives as it is set now. */
  const look = () => {
    const placed = map.x >= 0 && map.y >= 0 && map.z >= 0, on = cols.filter((c) => c.on), sized = [map.dx, map.dy, map.dz].every((c) => c >= 0), out: Outlook[] = [];
    out.push(placed ? { tone: 'ok', title: 'Blocks in 3D, on the map and on sections', text: `Placed by ${[map.x, map.y, map.z].map((c) => csv.headers[c]).join(', ')}, read as the centre of each block.` } : { tone: 'need', title: 'Where the blocks are', text: 'Choose the Easting, Northing and Elevation columns below.' });
    if (placed) out.push(sized ? { tone: 'ok', title: 'Block size', text: `From ${[map.dx, map.dy, map.dz].map((c) => csv.headers[c]).join(', ')}.` } : { tone: 'note', title: 'Block size', text: 'Worked out from the distance between blocks. If your model has sub-blocks, export it with block size columns.' });
    out.push(on.length ? { tone: 'ok', title: 'Colour', text: `By ${on.length > 5 ? `${on.slice(0, 5).map((c) => c.name).join(', ')} and ${on.length - 5} more` : on.map((c) => c.name).join(', ')}. You choose which one to show.` } : { tone: 'need', title: 'Colour', text: 'Tick at least one column of data below.' });
    out.push(map.density >= 0 ? { tone: 'ok', title: 'Volumes and tonnes', text: `Tonnes use ${csv.headers[map.density]}, as tonnes per cubic metre.` } : { tone: 'note', title: 'Volumes', text: 'There is no density column. For tonnes, choose one below or type a density in Query.' });
    ahead.replaceChildren(outlookList(out, () => {}));
  };
  const draw = () => { look(); list.replaceChildren(
    h('div', { class: 'import-row head' }, h('span'), h('span', null, 'Column in the file'), h('span', null, 'Holds'), h('span', null, fields.length ? 'Same data in your holes' : '')),
    ...cols.map((c) => {
      const cb = h('input', { type: 'checkbox', checked: c.on, 'aria-label': `Import ${c.name}` });
      cb.addEventListener('change', () => { c.on = cb.checked; draw(); });
      const u = factorOf(c);
      return h('div', { class: `import-row ${c.on ? '' : 'off'}` }, cb, h('b', null, c.name),
        select([{ value: 'numeric', label: 'Numbers' }, { value: 'categorical', label: 'Codes' }], c.kind, (v) => { c.kind = v as AttrColumn['kind']; c.ref = matchField(c.name, c.kind, fields)?.ref ?? ''; draw(); }, { 'aria-label': `What ${c.name} holds`, disabled: !c.on }),
        !fields.length ? h('span') : select([{ value: '', label: 'None, only in this model' }, ...fields.filter((f) => f.kind === c.kind).map((f) => ({ value: f.ref, label: f.label }))], c.ref, (v) => { c.ref = v; draw(); }, { 'aria-label': `Same data as ${c.name}`, disabled: !c.on }),
        u && c.on ? h('span', { class: 'hint wide' }, `The file is in ${u.from} and your holes in ${u.to}, so values are changed to ${u.to}.`) : null);
    }),
    ...(cols.length ? [] : [h('div', { class: 'hint' }, 'No data columns found. Check the position columns below.')])); };
  draw();
  const col = (k: Exclude<keyof BlockMap, 'attrs'>) => select([none, ...all], String(map[k]), (v) => { map[k] = parseInt(v, 10); map.attrs = dataColumns(csv, map); guess(); draw(); });
  const more = h('details', { class: 'advanced' }, h('summary', null, 'Block position and size columns'),
    h('div', { class: 'row3' }, field('Easting', col('x')), field('Northing', col('y')), field('Elevation', col('z'))),
    h('div', { class: 'row3' }, field('Size X', col('dx')), field('Size Y', col('dy')), field('Size Z', col('dz'))));
  if (map.x < 0 || map.y < 0 || map.z < 0) more.setAttribute('open', '');
  let reading: Reading | null = null;
  const bar = h('div', { class: 'bar', style: 'width:0%' }), msg = h('span', { class: 'msg' }), busy = h('div', { class: 'progress reading hidden', role: 'progressbar', 'aria-label': 'Reading the file' }, bar, msg);
  const ask = async (c: Combine, message: string) => {
    const size = (q: number[]) => `${q.join(' × ')} m`, fewer = c.columns ? ` To keep the blocks as they are, go back and tick ${c.columns} columns or fewer.` : '';
    return (await choose('This model is very large', `${message} Its blocks can be combined from ${size(c.from)} into ${size(c.to)}. ${map.density >= 0 ? 'Total tonnes and metal stay the same, but grades are averaged' : 'Grades are averaged by volume, and blocks at the edges become whole'}, so amounts above a cut-off will change. Codes such as rock type take the one that fills most of the block.${fewer}`, [{ value: 'yes', label: 'Combine blocks', primary: true }])) === 'yes';
  };
  /** Reads the file while this window shows how far it is. Null when it was stopped. */
  const read = async (m: BlockMap): Promise<ReadBlocks | null> => {
    const box = busy.closest('.modal')!, parts = [...box.querySelectorAll<HTMLElement>('.modal-body .block-import > :not(.reading), .modal-actions .primary')];
    const show = (part: number) => { const pct = Math.round(part * 100); bar.style.width = `${pct}%`; busy.setAttribute('aria-valuenow', String(pct)); msg.textContent = part < 1 ? `Reading ${file}, ${pct}%` : 'Placing the blocks…'; };
    for (const p of parts) p.inert = true;
    busy.classList.remove('hidden');
    box.classList.add('busy');
    show(0);
    try { reading = readInBackground(source, csv, m, side, show, ask); return await reading.done; } finally { reading = null; for (const p of parts) p.inert = false; busy.classList.add('hidden'); box.classList.remove('busy'); }
  };
  const use = select([{ value: 'blocks', label: 'Block model' }, { value: 'table', label: 'Drill hole table' }], 'blocks', () => { close(); asTable?.(); });
  const close = modal('Add a block model', h('div', { class: 'block-import' },
    busy,
    h('div', { class: 'hint' }, `${file}, ${csv.headers.length} columns${source.size > 100e6 ? `, ${Math.round(source.size / 1e6).toLocaleString('en-US')} MB` : ''}. Any block model works here, whatever it is for.`),
    ahead,
    h('div', { class: 'row2' }, field('Name', name), asTable ? field('Use this file as', use) : field('Density column', col('density'))),
    into.el,
    asTable ? field('Density column', col('density')) : null,
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Data in this model'),
      map.attrs.length > 8 ? h('div', { class: 'row-actions' }, ...([['Tick all', true], ['Untick all', false]] as const).map(([text, on]) => h('button', { class: 'btn small', onclick: () => { for (const c of cols) c.on = on; draw(); } }, text)),
        map.attrs.length > fit ? h('span', { class: 'hint' }, `This is a large model, so only ${fit} of its ${map.attrs.length} columns are ticked. More may not fit in the browser.`) : null) : null, list, h('span', { class: 'hint' }, fields.length ? 'Matching a column to your holes gives both the same colours and classes. It is optional.' : 'Tick what you want to keep.')),
    more,
  ), [
    { label: 'Cancel', onClick: () => reading?.stop() },
    { label: 'Import', primary: true, onClick: async () => {
      if (reading) return false;
      try {
        const on = cols.filter((c) => c.on), twice = on.find((c, i) => c.ref && on.findIndex((q) => q.ref === c.ref) !== i);
        if (twice) throw new Error(`Two columns are matched to ${state.field(twice.ref)?.label}. Give each one its own, or untick one.`);
        const attrs = on.map((c) => ({ col: c.col, kind: c.kind, factor: factorOf(c)?.by })), project = state.project, r = await read({ ...map, attrs });
        if (!r || state.project !== project) return false;
        const m = entryFromBlocks(r, name.value.trim() || file, on, file), e = state.extent(), g = r.grid, box = gridBox(g);
        const first = !state.builtModels().length && !state.project?.tables.length;
        state.models.push(m);
        state.colourAttrs(m);
        into.put([modelKey(m.id)]);
        const far = e && (box[0] > e.maxX || box[2] < e.minX || box[1] > e.maxY || box[3] < e.minY);
        const mid = g.oz + (g.nz * g.dz) / 2;
        state.showModel(m.id);
        if (first) firstData.show();
        if (state.slice.hi < g.oz || state.slice.lo > g.oz + g.nz * g.dz) { const f = state.benching.height / state.benching.flitches, lo = state.benching.base + Math.floor((mid - state.benching.base) / f) * f; state.setSlice(lo, lo + f); }
        toast(`${r.rows.toLocaleString('en-US')} blocks read with ${on.length} ${on.length === 1 ? 'column' : 'columns'} of data${g.rot ? `, ${turnText(g)}` : ''}${r.joinedFrom ? `, combined into blocks of ${[g.dx, g.dy, g.dz].map((v) => Math.round(v * 1000) / 1000).join(' × ')} m` : r.subBlocked ? ', sub-blocks split to the smallest size' : ''}${r.negatives ? `, ${r.negatives.toLocaleString('en-US')} negative values treated as empty` : ''}`, 'ok', 7000);
        if (r.otherAzimuth !== null) toast(`The file says azimuth ${r.otherAzimuth}°, but its blocks are ${turnText(g)}. The block positions were used. Check the file.`, 'error', 9000);
        if (r.overlaps) toast(`${r.overlaps.toLocaleString('en-US')} blocks overlap others; the last one in the file was used. Check the file.`, 'error', 9000);
        if (far) toast('This model is not near your other data. Check that both use the same coordinate system.', 'error', 9000);
        return true;
      } catch (err) { toast(err instanceof Error ? err.message : String(err), 'error', 9000); return false; }
    } },
  ], true, () => reading?.stop());
}
