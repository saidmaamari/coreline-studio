// Import a block model from CSV.
import { autoBlockMap, openBlockCsv, readBlocks, statedRotation, valueColumns, type BlockCsv, type BlockMap, type ReadBlocks } from '../io/blockModel';
import { state, type ModelEntry } from '../state';
import { newId } from '../store/db';
import { field, fmt, h, modal, pickFiles, select, toast } from './dom';

export function entryFromBlocks(r: ReadBlocks, name: string, ref: string, file: string): ModelEntry {
  const f = state.field(ref), g = r.grid;
  return {
    id: newId(), kind: 'grade', name, visible: false, imported: true, density: r.density, settings: null, summary: '',
    note: `${file} · blocks of ${fmt(g.dx, 1)} × ${fmt(g.dy, 1)} × ${fmt(g.dz, 1)} m${r.density ? ' · has density' : ''}`,
    result: { kind: 'grade', grid: g, values: r.values, meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] },
    meta: { field: ref, label: f?.label ?? '', unit: f?.unit ?? '', sg: 0, method: 'Imported' },
  };
}

/** `asTable`: what to do when the user says this file is not a block model. */
export async function openBlockImport(files?: File[], asTable?: (f: File) => void): Promise<void> {
  if (!state.project) { toast('Open a project or import your drill holes first, then add the block model.', 'info', 6000); return; }
  const fields = state.fields().filter((f) => f.kind === 'numeric');
  if (!fields.length) { toast('The block model is matched to a grade in your drill data. Import assays first.', 'error', 6000); return; }
  const picked = files ?? (await pickFiles('.csv,.txt', true));
  if (!picked.length) return;
  toast('Reading the block model…', 'info', 2000);
  let csv: BlockCsv | null = null, side = '', file = '';
  for (const f of picked) {
    const text = await f.text(), c = openBlockCsv(text);
    if (c && c.sample.length && !csv) { csv = c; file = f.name; } else if (text.length < 200_000) side += `${text}\n`;
  }
  if (!csv) { toast('No X, Y and Z columns found. Export the block model as CSV with block centres.', 'error', 7000); return; }
  const rot = statedRotation(`${csv.preamble}\n${side}`);
  if (rot) { toast(`This block model is rotated (${rot}). Only unrotated models can be read for now.`, 'error', 8000); return; }
  dialog(csv, file, fields, asTable ? () => asTable(picked[0]) : undefined);
}

function dialog(csv: BlockCsv, file: string, fields: ReturnType<typeof state.fields>, asTable?: () => void) {
  const map = autoBlockMap(csv);
  const key = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
  const guess = () => { const v = key(csv.headers[map.value] ?? ''); return (fields.find((f) => key(f.column) === v) ?? fields.find((f) => v.slice(0, 2) === key(f.column).slice(0, 2)) ?? fields[0]).ref; };
  let ref = guess();
  const name = h('input', { type: 'text', value: file.replace(/\.[^.]+$/, '') });
  const all = csv.headers.map((x, i) => ({ value: String(i), label: x })), none = { value: '-1', label: 'Not in this file' };
  const col = (k: keyof BlockMap, opts = [none, ...all]) => select(opts, String(map[k]), (v) => { map[k] = parseInt(v, 10); if (k === 'value') { ref = guess(); link.value = ref; } });
  const link = select(fields.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })), ref, (v) => { ref = v; });
  const more = h('details', { class: 'advanced' }, h('summary', null, 'Block position and size columns'),
    h('div', { class: 'row3' }, field('Easting', col('x')), field('Northing', col('y')), field('Elevation', col('z'))),
    h('div', { class: 'row3' }, field('Size X', col('dx')), field('Size Y', col('dy')), field('Size Z', col('dz'))));
  if (map.x < 0 || map.y < 0 || map.z < 0) more.setAttribute('open', '');
  const use = select([{ value: 'blocks', label: 'Block model' }, { value: 'table', label: 'Drill hole table' }], 'blocks', () => { close(); asTable?.(); });
  const close = modal('Import CSV', h('div', { class: 'block-import' },
    h('div', { class: 'hint' }, `${file} · ${csv.headers.length} columns`),
    h('div', { class: 'row2' }, field('Name', name), asTable ? field('Use this file as', use) : null),
    h('div', { class: 'row2' }, field('Grade column', col('value', valueColumns(csv, map).map((i) => all[i]))), field('Same grade in your drill data', link)),
    field('Density column', col('density'), 'Optional. Used only when you ask for tonnes.'),
    more,
  ), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Import', primary: true, onClick: () => {
      try {
        const r = readBlocks(csv, map), m = entryFromBlocks(r, name.value.trim() || file, ref, file), e = state.extent(), g = r.grid;
        state.models.push(m);
        state.compare.a = m.id;
        const far = e && (g.ox > e.maxX || g.ox + g.nx * g.dx < e.minX || g.oy > e.maxY || g.oy + g.ny * g.dy < e.minY);
        const mid = g.oz + (g.nz * g.dz) / 2;
        state.showModel(m.id);
        if (state.slice.hi < g.oz || state.slice.lo > g.oz + g.nz * g.dz) { const f = state.benching.height / state.benching.flitches, lo = state.benching.base + Math.floor((mid - state.benching.base) / f) * f; state.setSlice(lo, lo + f); }
        toast(`${r.rows.toLocaleString('en-US')} blocks read${r.subBlocked ? ', sub-blocks split to the smallest size' : ''}${r.negatives ? `, ${r.negatives.toLocaleString('en-US')} negative values treated as empty` : ''}`, 'ok', 7000);
        if (r.overlaps) toast(`${r.overlaps.toLocaleString('en-US')} blocks overlap others; the last one in the file was used. Check the file.`, 'error', 9000);
        if (far) toast('This model is not near your drill holes. Check that both use the same coordinate system.', 'error', 9000);
        return true;
      } catch (err) { toast(err instanceof Error ? err.message : String(err), 'error', 9000); return false; }
    } },
  ]);
}
