import { importLayerFiles, isLayerFile } from './layersPanel';
import { crsOptions } from '../core/crs';
import { validateProject } from '../core/validate';
import { addIntervals } from '../core/merge';
import { recomputeFormulas } from '../core/formula';
import type { ColumnKind, Project, Team } from '../core/types';
import { autoMap, buildCollars, buildIntervalTable, buildSurveys, type FieldKey, type TableKind, type TableMapping } from '../io/mapping';
import { parseFile, toCsv, type RawTable } from '../io/parse';
import { emptyProject, newId } from '../store/db';
import { state } from '../state';
import { buildDemoProject } from '../demo/synth';
import { looksLikeBlockModel, openBlockCsv } from '../io/blockModel';
import { openBlockImport } from './blockImport';
import { download, h, modal, pickFiles, select, toast } from './dom';
import { icon } from './icons';

interface Item { raw: RawTable; map: TableMapping; file: File }

const KIND_LABEL: Record<TableKind, string> = { collar: 'Collars', survey: 'Surveys', assay: 'Assays (numeric intervals)', lithology: 'Lithology / logging (categorical)', interval: 'Other interval data', ignore: 'Skip' };

const REQUIRED: Record<TableKind, FieldKey[]> = {
  collar: ['holeId', 'x', 'y', 'z', 'depth', 'azimuth', 'dip'],
  survey: ['holeId', 'depth', 'azimuth', 'dip'],
  assay: ['holeId', 'from', 'to'],
  lithology: ['holeId', 'from', 'to'],
  interval: ['holeId', 'from', 'to'],
  ignore: [],
};

const FIELD_LABEL: Record<FieldKey, string> = { holeId: 'Hole ID', x: 'Easting (X)', y: 'Northing (Y)', z: 'Elevation (Z/RL)', depth: 'Depth', azimuth: 'Azimuth', dip: 'Dip', from: 'From', to: 'To' };

/** `asTable`: read these files as drill hole tables even if they look like blocks. */
export function openImport(files?: File[], asTable = false, add = false, team: Team = 'exp') {
  const items: Item[] = [];
  const list = h('div', { class: 'import-list' });
  const drop = h('div', { class: 'dropzone' },
    h('div', { class: 'drop-title' }, 'Drop CSV / TXT / XLSX files here'),
    h('div', { class: 'hint' }, 'Collars, surveys, assays, lithology: one file each, or one Excel workbook with a sheet per table. Files are read on this computer only.'),
    h('button', { class: 'btn', onclick: () => pick() }, 'Choose files…'),
    h('button', { class: 'btn link', onclick: () => downloadTemplates() }, 'Download example CSVs'),
  );
  const p = state.project;
  const target = h('select', null, h('option', { value: 'new' }, 'Create a new project'), p ? h('option', { value: 'add' }, `Add to "${p.name}"`) : null);
  const whose = select([{ value: 'exp', label: 'Exploration' }, { value: 'gc', label: 'Grade control' }], team, (v) => { team = v as Team; });
  const name = h('input', { type: 'text', value: 'My drilling project', placeholder: 'Project name' });
  const crs = select(crsOptions(), p?.crs ?? '', () => {});
  const opts = h('div', { class: 'import-opts' },
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Import into'), target),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'These holes are from'), whose),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Project name'), name),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Coordinate system (for online basemaps only)'), crs),
  );
  // Files added to an open project belong to it, unless it is only the demo.
  if (p && (add || !p.name.startsWith('Demo:'))) { target.value = 'add'; name.disabled = true; }
  target.addEventListener('change', () => { name.disabled = target.value === 'add'; });
  const body = h('div', { class: 'import' }, drop, list, opts);

  const render = () => {
    list.replaceChildren(...items.map((it, idx) => card(it, idx)));
  };

  const card = (it: Item, idx: number): HTMLElement => {
    const { raw, map } = it;
    const colOpts = [{ value: '', label: 'Not used' }, ...raw.headers.map((hd, i) => ({ value: String(i), label: hd }))];
    const kindSel = select((Object.keys(KIND_LABEL) as TableKind[]).map((k) => ({ value: k as string, label: KIND_LABEL[k] })).concat(state.project && /\.(csv|txt)$/i.test(it.file.name) ? [{ value: 'blocks', label: 'Block model' }] : []), map.kind, (v) => {
      if (v === 'blocks') { closeModal(); toBlocks(it.file); return; }
      const k = v as TableKind;
      map.kind = k;
      if (k === 'collar') map.name = 'Collars';
      if (k === 'survey') map.name = 'Surveys';
      if (['assay', 'lithology', 'interval'].includes(k)) {
        const used = new Set(Object.values(map.fields).filter((x): x is number => x !== undefined));
        map.dataColumns = raw.headers.map((_, i) => i).filter((i) => !used.has(i));
      }
      render();
    });
    const fields = h('div', { class: 'map-fields' }, ...REQUIRED[map.kind].map((fk) => {
      const s = select(colOpts, map.fields[fk] !== undefined ? String(map.fields[fk]) : '', (v) => {
        map.fields[fk] = v === '' ? undefined : parseInt(v, 10);
        if (['assay', 'lithology', 'interval'].includes(map.kind)) {
          const used = new Set(Object.values(map.fields).filter((x): x is number => x !== undefined));
          map.dataColumns = map.dataColumns.filter((i) => !used.has(i));
        }
        render();
      });
      const optional = ['z', 'depth', 'azimuth', 'dip'].includes(fk) && map.kind === 'collar';
      return h('label', { class: `field small ${map.fields[fk] === undefined && !optional ? 'missing' : ''}` }, h('span', { class: 'field-label' }, FIELD_LABEL[fk] + (optional ? '' : ' *')), s);
    }));
    let dataCols: HTMLElement | null = null;
    if (['assay', 'lithology', 'interval', 'collar'].includes(map.kind) && raw.headers.length > Object.values(map.fields).filter((v) => v !== undefined).length) {
      const used = new Set(Object.entries(map.fields).filter(([, v]) => v !== undefined).map(([, v]) => v as number));
      dataCols = h('div', { class: 'data-cols' }, h('span', { class: 'field-label' }, map.kind === 'collar' ? 'Extra columns to keep' : 'Data columns'),
        ...raw.headers.map((hd, i) => {
          if (used.has(i)) return null;
          const cb = h('input', { type: 'checkbox', checked: map.dataColumns.includes(i) });
          cb.addEventListener('change', () => { map.dataColumns = cb.checked ? [...map.dataColumns, i] : map.dataColumns.filter((x) => x !== i); });
          const kindSel2 = select([{ value: 'numeric', label: '123' }, { value: 'categorical', label: 'abc' }], map.kinds[i], (v) => { map.kinds[i] = v as ColumnKind; }, { class: 'tiny', title: 'Numeric or categorical' });
          return h('label', { class: 'chip' }, cb, hd, map.kind === 'collar' ? null : kindSel2);
        }),
      );
    }
    const nameIn = h('input', { type: 'text', value: map.name, style: 'width:160px', 'aria-label': 'Table name' });
    nameIn.addEventListener('input', () => { map.name = nameIn.value; });
    const preview = h('div', { class: 'preview' }, h('table', { class: 'grid mini' },
      h('thead', null, h('tr', null, ...raw.headers.map((x) => h('th', null, x)))),
      h('tbody', null, ...raw.rows.slice(0, 4).map((r) => h('tr', null, ...r.map((c) => h('td', null, c === null ? '' : String(c)))))),
    ));
    return h('div', { class: `import-card kind-${map.kind}` },
      h('div', { class: 'card-head' },
        h('b', null, raw.source),
        h('span', { class: 'hint' }, `${raw.rows.length} rows`),
        h('span', { class: 'spacer' }),
        h('label', { class: 'inline' }, 'Use as', kindSel),
        ['assay', 'lithology', 'interval'].includes(map.kind) ? nameIn : null,
        h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { items.splice(idx, 1); render(); } }, icon('close', 14)),
      ),
      map.kind === 'ignore' ? null : fields,
      dataCols,
      preview,
    );
  };

  const toBlocks = (f: File, more: File[] = []) => void openBlockImport([f, ...more], (x) => openImport([x], true, add, team));
  const addFiles = async (all: File[]) => {
    // DEM / orthophoto / DXF are map layers, not tables: hand them to the Map layers panel.
    const layerFiles = all.filter((f) => isLayerFile(f.name));
    if (layerFiles.length) {
      if (state.project) void importLayerFiles(layerFiles);
      else toast('DEM, orthophoto and DXF files are added after your drill holes: import the tables first, then add them as layers.', 'info', 7000);
    }
    const fs = all.filter((f) => !isLayerFile(f.name));
    for (const f of fs) {
      try {
        if (!asTable && /\.(csv|txt)$/i.test(f.name) && looksLikeBlockModel(openBlockCsv(await f.slice(0, 60_000).text()))) {
          if (state.project) { closeModal(); toBlocks(f, fs.filter((x) => x !== f && /\.txt$/i.test(x.name))); return; }
          toast(`${f.name} is a block model. Import your drill holes first, then add it as a layer.`, 'info', 7000);
          continue;
        }
        const tables = await parseFile(f);
        for (const raw of tables) items.push({ raw, map: autoMap(raw), file: f });
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error', 6000);
      }
    }
    // Suggest a project name from the first file
    if (items.length && name.value === 'My drilling project') name.value = items[0].raw.source.split(/[›.]/)[0].replace(/[_-]?(collars?|assays?|surveys?)$/i, '').trim() || name.value;
    render();
  };
  const pick = () => {
    const i = h('input', { type: 'file', multiple: true, accept: '.csv,.txt,.tsv,.xlsx' });
    i.addEventListener('change', () => i.files && void addFiles([...i.files]));
    i.click();
  };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer?.files) void addFiles([...e.dataTransfer.files]); });
  const closeModal = modal('Import CSV or Excel', body, [
    { label: 'Cancel', onClick: () => {} },
    {
      label: 'Import',
      primary: true,
      onClick: async () => {
        const usable = items.filter((i) => i.map.kind !== 'ignore');
        if (!usable.length) { toast('Add at least one file', 'error'); return false; }
        for (const it of usable) {
          const missing = REQUIRED[it.map.kind].filter((k) => it.map.fields[k] === undefined && !(it.map.kind === 'collar' && ['z', 'depth', 'azimuth', 'dip'].includes(k)));
          if (missing.length) { toast(`${it.raw.source}: map ${missing.map((m) => FIELD_LABEL[m]).join(', ')}`, 'error', 5000); return false; }
        }
        const proj: Project = target.value === 'add' && state.project ? state.project : emptyProject(name.value.trim() || 'Untitled project');
        proj.crs = crs.value || null;
        const notes: string[] = [];
        // One name, one hole: results must never overwrite a hole of the other team.
        const theirs = new Set(proj.collars.filter((c) => (c.team ?? 'exp') !== team).map((c) => c.holeId));
        const clash = usable.filter((it) => it.map.kind === 'collar').flatMap((it) => buildCollars(it.raw, it.map).collars).filter((c) => theirs.has(c.holeId));
        if (clash.length) { toast(`${clash[0].holeId}${clash.length > 1 ? ` and ${clash.length - 1} more` : ''} already exist as ${team === 'gc' ? 'exploration' : 'grade control'} holes. Choose the right team, or rename them in the file.`, 'error', 9000); return false; }
        for (const it of [...usable].sort((a, b) => Number(b.map.kind === 'collar') - Number(a.map.kind === 'collar'))) { // collars first: surveys may need them
          if (it.map.kind === 'collar') {
            const { collars, dipFlipped } = buildCollars(it.raw, it.map);
            if (team === 'gc') for (const c of collars) c.team = 'gc';
            const ids = new Set(collars.map((c) => c.holeId));
            proj.collars = [...proj.collars.filter((c) => !ids.has(c.holeId)), ...collars];
            if (dipFlipped) notes.push('Collar dips were positive-down; converted to negative-down.');
          } else if (it.map.kind === 'survey') {
            const { surveys, dipFlipped } = buildSurveys(it.raw, it.map, proj.collars);
            const ids = new Set(surveys.map((s) => s.holeId));
            proj.surveys = [...proj.surveys.filter((s) => !ids.has(s.holeId)), ...surveys];
            if (dipFlipped) notes.push('Survey dips were positive-down; converted to negative-down.');
          } else {
            const m = addIntervals(proj.tables, buildIntervalTable(it.raw, it.map, newId()));
            if (m.into) notes.push(`${it.raw.source} was added to ${m.into.name}${m.added.length ? `, with new data: ${m.added.join(', ')}` : ''}.`);
            for (const c of m.changed) notes.push(`Changed ${c} to match your other data.`);
          }
        }
        for (const t of proj.tables) recomputeFormulas(t); // new holes and changed samples get their calculated fields too
        // Holes without a collar depth: use deepest interval
        const maxTo = new Map<string, number>();
        for (const t of proj.tables) for (const r of t.rows) maxTo.set(r.holeId, Math.max(maxTo.get(r.holeId) ?? 0, r.to));
        for (const s of proj.surveys) maxTo.set(s.holeId, Math.max(maxTo.get(s.holeId) ?? 0, s.depth));
        for (const c of proj.collars) if (!(c.depth > 0)) c.depth = maxTo.get(c.holeId) ?? 0;
        if (!proj.collars.length) { toast('No collars found. A collar table (hole ID + X/Y) is required', 'error', 6000); return false; }
        state.snapshotInto(proj);
        await state.save(proj);
        state.setProject(proj);
        state.setHolesShown(true, team); // what was just brought in must be on screen
        const issues = validateProject(proj);
        const errs = issues.filter((i) => i.severity === 'error').length;
        const warns = issues.filter((i) => i.severity === 'warning').length;
        toast(`${proj.collars.length} holes in the project${errs || warns ? `, ${errs} errors, ${warns} warnings (see Data › Validation)` : ', no issues found'}`, errs ? 'error' : 'ok', 6000);
        for (const n of notes) toast(n, 'info', 6000);
        return true;
      },
    },
  ], true);
  if (files?.length) void addFiles(files);
}

/** Straight to the file window, then the mapping. */
export async function pickTables(add = false, team: Team = 'exp') { const f = await pickFiles('.csv,.txt,.tsv,.xlsx', true); if (f.length) openImport(f, false, add || team === 'gc', team); }

function downloadTemplates() {
  const p = buildDemoProject(), ours = (r: { holeId: string }) => r.holeId.startsWith('MZD'); // exploration holes only
  p.collars = p.collars.filter(ours); p.surveys = p.surveys.filter(ours);
  for (const t of p.tables) { t.rows = t.rows.filter(ours); t.columns = t.columns.filter((c) => t.rows.some((r) => (r.values[c.name] ?? null) !== null)); }
  download('example_collars.csv', toCsv(['HoleID', 'Easting', 'Northing', 'RL', 'Depth', 'Azimuth', 'Dip'], p.collars.map((c) => [c.holeId, c.x, c.y, c.z, c.depth, c.azimuth, c.dip])));
  setTimeout(() => download('example_surveys.csv', toCsv(['HoleID', 'Depth', 'Azimuth', 'Dip'], p.surveys.map((s) => [s.holeId, s.depth, s.azimuth, s.dip]))), 300);
  const a = p.tables[0], l = p.tables[1];
  setTimeout(() => download('example_assays.csv', toCsv(['HoleID', 'From', 'To', ...a.columns.map((c) => c.name)], a.rows.map((r) => [r.holeId, r.from, r.to, ...a.columns.map((c) => r.values[c.name] ?? null)]))), 600);
  setTimeout(() => download('example_lithology.csv', toCsv(['HoleID', 'From', 'To', ...l.columns.map((c) => c.name)], l.rows.map((r) => [r.holeId, r.from, r.to, ...l.columns.map((c) => r.values[c.name] ?? null)]))), 900);
}
