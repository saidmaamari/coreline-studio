import { importLayerFiles, isLayerFile } from './layersPanel';
import { crsOptions } from '../core/crs';
import { validateProject } from '../core/validate';
import { addIntervals } from '../core/merge';
import { recomputeFormulas } from '../core/formula';
import { setIdOf, setKey } from '../core/arrange';
import { layerPick } from './layerPick';
import type { Collar, ColumnKind, Project } from '../core/types';
import { autoMap, buildCollars, buildIntervalTable, buildSurveys, type FieldKey, type TableKind, type TableMapping } from '../io/mapping';
import { parseFile, toCsv, type RawTable } from '../io/parse';
import { emptyProject, newId } from '../store/db';
import { state } from '../state';
import { buildDemoProject } from '../demo/synth';
import { looksLikeBlockModel, openBlockCsv } from '../io/blockModel';
import { openBlockImport } from './blockImport';
import { choose, download, field, h, modal, pickFiles, select, toast } from './dom';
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
export function openImport(files?: File[], asTable = false, add = false) {
  const items: Item[] = [];
  const list = h('div', { class: 'import-list' });
  const drop = h('div', { class: 'dropzone' },
    h('div', { class: 'drop-title' }, 'Drop CSV / TXT / XLSX files here'),
    h('div', { class: 'hint' }, 'Collars, surveys, assays, lithology: one file each, or one Excel workbook with a sheet per table. Files are read on this computer only.'),
    h('button', { class: 'btn', onclick: () => pick() }, 'Choose files…'),
    h('button', { class: 'btn link', onclick: () => downloadTemplates() }, 'Download example CSVs'),
  );
  const p = state.project;
  // An empty project is the one being started, so its name can still be chosen here.
  const fresh = !p || state.untouched;
  const target = h('select', { 'aria-label': 'Import into' }, h('option', { value: 'new' }, 'A new project'), p && !fresh ? h('option', { value: 'add' }, `This project, ${p.name}`) : null);
  const name = h('input', { type: 'text', value: '', placeholder: 'Untitled project' });
  const setName = h('input', { type: 'text', value: '', placeholder: 'Drill holes' });
  const empty = state.holeSets.find((q) => !state.setCount(q.id));
  const set = select([{ value: '', label: 'A new dataset' }, ...state.holeSets.map((q) => ({ value: q.id, label: q.name }))], empty?.id ?? '', () => sync());
  const into = layerPick();
  const crs = select(crsOptions(), p?.crs ?? '', () => {});
  const rows = { target: field('Import into', target), name: field('Project name', name), set: field('Add the holes to', set), setName: field('Call these holes', setName), crs: field('Coordinate system (for online basemaps only)', crs) };
  const opts = h('div', { class: 'import-opts' }, rows.target, rows.name, rows.set, rows.setName, into.el, rows.crs);
  // Files added to an open project belong to it, unless it is only the demo.
  if (p && !fresh && (add || !p.name.startsWith('Demo:'))) target.value = 'add';
  /** Only what matters for these files is asked: samples join the holes they belong to by hole name. */
  const sync = () => {
    const here = target.value === 'add', holes = !items.length || items.some((it) => it.map.kind === 'collar') || !here || !p?.collars.length;
    rows.target.classList.toggle('hidden', fresh || add);
    rows.name.classList.toggle('hidden', here);
    rows.set.classList.toggle('hidden', !here || !holes || !state.holeSets.length);
    const naming = holes && !(here && set.value);
    rows.setName.classList.toggle('hidden', !naming);
    into.el.classList.toggle('hidden', !naming || (!here && !fresh));
  };
  target.addEventListener('change', sync);
  const body = h('div', { class: 'import' }, drop, list, opts);

  const render = () => {
    list.replaceChildren(...items.map((it, idx) => card(it, idx)));
    sync();
  };

  const card = (it: Item, idx: number): HTMLElement => {
    const { raw, map } = it;
    const colOpts = [{ value: '', label: 'Not used' }, ...raw.headers.map((hd, i) => ({ value: String(i), label: hd }))];
    const kindSel = select((Object.keys(KIND_LABEL) as TableKind[]).map((k) => ({ value: k as string, label: KIND_LABEL[k] })).concat(/\.(csv|txt)$/i.test(it.file.name) ? [{ value: 'blocks', label: 'Block model' }] : []), map.kind, (v) => {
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

  const toBlocks = (f: File, more: File[] = []) => void openBlockImport([f, ...more], (x) => openImport([x], true, add));
  const addFiles = async (all: File[]) => {
    // Elevation, pictures and CAD files are not tables: they have their own window.
    const layerFiles = all.filter((f) => isLayerFile(f.name)), fs = all.filter((f) => !isLayerFile(f.name));
    if (layerFiles.length) { if (!fs.length && !items.length) closeModal(); void importLayerFiles(layerFiles); }
    for (const f of fs) {
      try {
        if (!asTable && /\.(csv|txt)$/i.test(f.name) && looksLikeBlockModel(openBlockCsv(await f.slice(0, 60_000).text()))) {
          if (!items.length) closeModal();
          toBlocks(f, fs.filter((x) => x !== f && /\.txt$/i.test(x.name)));
          return;
        }
        const tables = await parseFile(f);
        for (const raw of tables) items.push({ raw, map: autoMap(raw), file: f });
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error', 6000);
      }
    }
    // The first file suggests the names; both can be typed over.
    const from = items[0]?.raw.source.split(/[›.]/)[0].trim() ?? '', start = from.replace(/[ _-]?(collars?|assays?|surveys?|litho(logy)?|logging)$/i, '').trim() || from;
    if (!name.value) name.value = start;
    if (!setName.value) setName.value = start;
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
        const reuse = !!state.project && (target.value === 'add' || state.untouched), proj: Project = reuse ? state.project! : emptyProject('');
        const built = new Map(usable.filter((it) => it.map.kind === 'collar').map((it) => [it, buildCollars(it.raw, it.map)])), coming = [...built.values()].flatMap((x) => x.collars);
        if (built.size && !coming.length) { toast('No collars could be read. Check the hole ID, X and Y columns.', 'error', 6000); return false; }
        const joined = target.value === 'add' ? set.value : '';
        // One name, one hole. When another dataset already has the name, the user says what should happen.
        const asNew = new Map<string, string>(), taken = new Set(proj.collars.map((c) => c.holeId)), theirs = new Map(proj.collars.filter((c) => setIdOf(c) !== joined).map((c) => [c.holeId, c]));
        const clash = [...new Set(coming.map((c) => c.holeId))].filter((id) => theirs.has(id));
        let update = false;
        if (clash.length) {
          const what = await choose('Same hole names', `${clash[0]}${clash.length > 1 ? ` and ${clash.length - 1} more are` : ' is'} already in this project, in another dataset.`, [{ value: 'update', label: 'Update those holes' }, { value: 'both', label: 'Keep both, add “-2” to the new ones', primary: true }]);
          if (!what) return false;
          update = what === 'update';
          for (const c of coming) taken.add(c.holeId);
          if (!update) for (const id of clash) { let n = 2; while (taken.has(`${id}-${n}`)) n++; asNew.set(id, `${id}-${n}`); taken.add(`${id}-${n}`); }
        }
        const renamed = <T extends { holeId: string }>(list: T[]): T[] => { if (asNew.size) for (const x of list) x.holeId = asNew.get(x.holeId) ?? x.holeId; return list; };
        if (!reuse || state.untouched) proj.name = name.value.trim() || 'Untitled project';
        proj.crs = crs.value || null;
        // Holes need a dataset; samples for holes that are here already do not.
        let made: string | null = null;
        const home = () => { if (joined) return joined; if (!made) { made = newId(); (proj.holeSets ??= []).push({ id: made, name: setName.value.trim() || 'Drill holes' }); } return made; };
        if (coming.some((c) => !(update && theirs.has(c.holeId))) || !proj.collars.length && !proj.holeSets?.length) home();
        const place = (c: Collar) => { const old = update ? theirs.get(c.holeId) : undefined; c.set = old ? setIdOf(old) : home(); if (c.set === 'gc') c.team = 'gc'; }; // versions before datasets had names read team
        const asRead = coming.map((c) => ({ ...c })); // surveys look holes up by the names in the files
        const notes: string[] = [];
        for (const it of [...usable].sort((a, b) => Number(b.map.kind === 'collar') - Number(a.map.kind === 'collar'))) { // collars first: surveys may need them
          if (it.map.kind === 'collar') {
            const { collars, dipFlipped } = built.get(it)!;
            collars.forEach(place);
            renamed(collars);
            const ids = new Set(collars.map((c) => c.holeId));
            proj.collars = [...proj.collars.filter((c) => !ids.has(c.holeId)), ...collars];
            if (dipFlipped) notes.push('Collar dips were positive-down; converted to negative-down.');
          } else if (it.map.kind === 'survey') {
            const { surveys, dipFlipped } = buildSurveys(it.raw, it.map, [...proj.collars.filter((c) => !asRead.some((q) => q.holeId === c.holeId)), ...asRead]);
            renamed(surveys);
            const ids = new Set(surveys.map((s) => s.holeId));
            proj.surveys = [...proj.surveys.filter((s) => !ids.has(s.holeId)), ...surveys];
            if (dipFlipped) notes.push('Survey dips were positive-down; converted to negative-down.');
          } else {
            const t = buildIntervalTable(it.raw, it.map, newId());
            renamed(t.rows);
            const m = addIntervals(proj.tables, t);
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
        state.snapshotInto(proj);
        await state.save(proj);
        state.setProject(proj);
        const now = made ?? joined;
        if (now) state.setHolesShown(true, now); // what was just brought in must be on screen
        if (made) into.put([setKey(made)]);
        if (!proj.collars.length) { toast('Added. The holes will show on the map and in 3D once their collars (hole ID, X, Y) are here too.', 'info', 9000); return true; }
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
export async function pickTables() { const f = await pickFiles('.csv,.txt,.tsv,.xlsx', true); if (f.length) { state.into = null; openImport(f); } }

/** Any files the app reads, sorted to the right window. `layer`: the user's layer they go into, or null. */
export async function openFiles(files: File[], openProject: (f: File) => Promise<void>, layer: string | null = null): Promise<void> {
  state.into = layer;
  const known = files.filter((f) => isLayerFile(f.name) || /\.(csv|txt|tsv|xlsx|json)$/i.test(f.name));
  if (known.length < files.length) toast(`${files.find((f) => !known.includes(f))!.name}: this kind of file cannot be opened here. Use CSV, Excel, DXF, OBJ or GeoTIFF.`, 'error', 7000);
  if (!known.length) return;
  const saved = known.find((f) => /\.json$/i.test(f.name));
  if (saved) return openProject(saved);
  if (known.every((f) => isLayerFile(f.name))) return importLayerFiles(known);
  openImport(known, false, !!layer);
}
export const ANY_FILE = '.csv,.txt,.tsv,.xlsx,.dxf,.obj,.tif,.tiff,.png,.jpg,.jpeg,.asc,.tfw,.jgw,.pgw,.wld,.prj';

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
