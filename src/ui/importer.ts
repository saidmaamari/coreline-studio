import { importLayerFiles, isLayerFile, onTables } from './layersPanel';
import { newSamples } from './samplesPanel';
import { utmOf } from '../io/gis';
import { crsName, gridTurn, transformer } from '../core/crs';
import { crsPicker } from './crsPicker';
import { countText, showChecks } from './checks';
import { addIntervals } from '../core/merge';
import { recomputeFormulas } from '../core/formula';
import { mapKey, setIdOf, setKey } from '../core/arrange';
import { detach } from '../core/history';
import { keepUndo } from './undo';
import { layerPick } from './layerPick';
import type { Collar, ColumnKind, Project } from '../core/types';
import { autoMap, buildCollars, buildIntervalTable, buildSamples, buildSurveys, collarsFromIntervals, guessField, wholeHoles, type FieldKey, type TableKind, type TableMapping } from '../io/mapping';
import { EXTRA, FIELD_NAME, inDegrees, isSamples, missingFields, NEEDED, outlook } from '../io/outlook';
import { importGuide, outlookList } from './importGuide';
import { LAYER_ACCEPT } from '../io/layers';
import { asCurves } from '../io/mapping';
import { depthSteps, isLas, lasTable } from '../io/curves';
import { isPhoto } from '../core/photos';
import { addPhotos } from './photoImport';
import { parseFile, toCsv, type RawTable } from '../io/parse';
import { emptyProject, newId } from '../store/db';
import { state } from '../state';
import { buildDemoProject } from '../demo/synth';
import { looksLikeBlockModel, openBlockCsv } from '../io/blockModel';
import { openBlockImport } from './blockImport';
import { choose, download, field, h, keepFocus, modal, select, toast } from './dom';
import { icon } from './icons';

interface Item { raw: RawTable; map: TableMapping; /** Missing for points out of a map file. */ file?: File }

const KIND_LABEL: Record<TableKind, string> = { collar: 'Collars: where holes start', survey: 'Survey: how holes lean and bend', assay: 'Assays: numbers by depth', lithology: 'Logging: codes by depth', interval: 'Other data by depth', surface: 'Surface samples: soil, rock chips, trenches', ignore: 'Leave this file out' };

/** The one window for adding data. Without files it shows what each kind of file needs. `asTable`: read these files as drill hole tables even if they look like blocks. */
export function openImport(files?: File[], asTable = false, add = false, given: { raw: RawTable; crs: string | null }[] = []) {
  const items: Item[] = [];
  const list = h('div', { class: 'import-list' });
  const drop = h('div', { class: 'dropzone' },
    h('div', { class: 'drop-title' }, 'Drop your files here'),
    h('button', { class: 'btn primary', onclick: () => pick() }, 'Choose files'),
    h('div', { class: 'hint' }, 'CSV, TXT, Excel, DUF, DXF, OBJ, GeoTIFF, shapefile, GeoPackage, KML, LAS or core photos. Files are read on this computer only.'),
  );
  const guide = h('details', { class: 'advanced import-guide', open: true }, h('summary', null, 'What each file needs'), importGuide(), h('button', { class: 'btn link', onclick: () => downloadTemplates() }, 'Download example drill hole files'));
  const ahead = h('div');
  const p = state.project;
  // An empty project is the one being started, so its name can still be chosen here.
  const fresh = !p || state.untouched;
  const target = h('select', { 'aria-label': 'Import into' }, h('option', { value: 'new' }, 'A new project'), p && !fresh ? h('option', { value: 'add' }, `This project, ${p.name}`) : null);
  const name = h('input', { type: 'text', value: '', placeholder: 'Untitled project' });
  const setName = h('input', { type: 'text', value: '', placeholder: 'Drill holes' });
  const empty = state.holeSets.find((q) => !state.setCount(q.id));
  const set = select([{ value: '', label: 'A new dataset' }, ...state.holeSets.map((q) => ({ value: q.id, label: q.name }))], empty?.id ?? '', () => sync());
  const into = layerPick();
  const crs = crsPicker(given.find((t) => t.crs)?.crs ?? p?.crs ?? '', () => sync());
  /** Files in another system than the project they are added to are converted to it. */
  const converts = () => { const to = p && !fresh && target.value === 'add' ? p.crs : null; return to && crs.value && crs.value !== to ? to : null; };
  const crsLabel = h('span', { class: 'field-label' }), crsHint = h('span', { class: 'hint' });
  const rows = { target: field('Import into', target), name: field('Project name', name), set: field('Add the holes to', set), setName: field('Call these holes', setName), crs: h('div', { class: 'field' }, crsLabel, crs.el, crsHint) };
  const opts = h('div', { class: 'import-opts' }, rows.target, rows.name, rows.set, rows.setName, into.el, rows.crs);
  // Files added to an open project belong to it, unless it is only the demo.
  if (p && !fresh && (add || !p.name.startsWith('Demo:'))) target.value = 'add';
  /** Only what matters for these files is asked: samples join the holes they belong to by hole name. */
  const sync = () => {
    opts.classList.toggle('hidden', !items.length);
    const here = target.value === 'add', holes = !items.length || items.some((it) => it.map.kind === 'collar' || (isSamples(it.map.kind) && it.map.fields.x !== undefined && !p?.collars.length)) || !here || !p?.collars.length;
    rows.target.classList.toggle('hidden', fresh || add);
    rows.name.classList.toggle('hidden', here);
    const only = items.length > 0 && items.every((it) => it.map.kind === 'surface' || it.map.kind === 'ignore');
    rows.set.classList.toggle('hidden', only || !here || !holes || !state.holeSets.length);
    const naming = holes && !only && !(here && set.value);
    rows.setName.classList.toggle('hidden', !naming);
    into.el.classList.toggle('hidden', !(naming || only) || (!here && !fresh));
    const to = converts();
    crsLabel.textContent = here && p?.crs ? 'Coordinate system of these files' : 'Coordinate system';
    crsHint.textContent = to ? `Coordinates will be converted to ${crsName(to)}, the system of this project, and azimuths turned to its north. Heights stay as they are.` : here && p?.crs ? '' : 'For map backgrounds, and to line up other files. Leave it on Local grid if you are not sure.';
  };
  target.addEventListener('change', sync);
  const body = h('div', { class: 'import' }, drop, ahead, list, opts, guide);

  /** Files are added to this project, or to an empty one. */
  const joins = () => !!state.project && (target.value === 'add' || state.untouched);
  const look = () => ahead.replaceChildren(...(items.length ? [outlookList(outlook(items, joins() ? state.project! : { collars: [], surveys: [], tables: [] }), (l) => { l.whole!.map.whole = true; render(); })] : []));
  target.addEventListener('change', look);
  const render = () => {
    drop.classList.toggle('slim', items.length > 0);
    drop.querySelector('.drop-title')!.textContent = items.length ? 'Add more files' : 'Drop your files here';
    drop.querySelector('.btn')!.classList.toggle('primary', !items.length);
    look();
    list.replaceChildren(...items.map((it, idx) => card(it, idx)));
    sync();
  };

  const card = (it: Item, idx: number): HTMLElement => {
    const { raw, map } = it;
    const colOpts = [{ value: '', label: 'Not used' }, ...raw.headers.map((hd, i) => ({ value: String(i), label: hd }))];
    const kindSel = select((Object.keys(KIND_LABEL) as TableKind[]).map((k) => ({ value: k as string, label: KIND_LABEL[k] })).concat(it.file && /\.(csv|txt)$/i.test(it.file.name) ? [{ value: 'blocks', label: 'Block model' }] : []), map.kind, (v) => {
      if (v === 'blocks') { closeModal(); toBlocks(it.file!); return; }
      const k = v as TableKind;
      map.kind = k;
      if (k === 'collar') map.name = 'Collars';
      if (k === 'survey') map.name = 'Surveys';
      // Fill in what this kind needs and the file seems to have.
      const taken = new Set<number>();
      for (const fk of [...NEEDED[k], ...(isSamples(k) ? [] : EXTRA[k])]) { const at = map.fields[fk] ?? guessField(raw.headers, fk, taken); if (at !== undefined) { map.fields[fk] = at; taken.add(at); } }
      for (const fk of Object.keys(map.fields) as FieldKey[]) if (!NEEDED[k].includes(fk) && !EXTRA[k].includes(fk)) delete map.fields[fk];
      map.whole = false;
      if (k === 'surface') map.name = raw.source.replace(/\.(csv|txt|tsv|xlsx)$/i, '');
      if (isSamples(k) || k === 'collar' || k === 'surface') {
        const used = new Set(Object.values(map.fields).filter((x): x is number => x !== undefined));
        map.dataColumns = raw.headers.map((_, i) => i).filter((i) => !used.has(i));
      }
      render();
    });
    const pickField = (fk: FieldKey, needed: boolean) => h('label', { class: `field small ${needed && map.fields[fk] === undefined ? 'missing' : ''}` }, h('span', { class: 'field-label' }, FIELD_NAME[fk]),
      select(colOpts, map.fields[fk] !== undefined ? String(map.fields[fk]) : '', (v) => {
        const was = map.fields[fk], now = v === '' ? undefined : parseInt(v, 10);
        map.fields[fk] = now;
        const used = new Set(Object.values(map.fields).filter((x): x is number => x !== undefined));
        if (isSamples(map.kind) || map.kind === 'collar' || map.kind === 'surface') {
          map.dataColumns = map.dataColumns.filter((i) => !used.has(i));
          if (was !== undefined && !used.has(was)) map.dataColumns.push(was);
        }
        keepFocus(list, render);
      }));
    // Coordinates on a sample table only matter when nothing else says where the holes are.
    const alone = map.fields.x !== undefined || map.fields.y !== undefined || !(items.some((q) => q.map.kind === 'collar') || (joins() && state.project!.collars.length));
    const extra = isSamples(map.kind) && !alone ? [] : EXTRA[map.kind];
    const fields = h('div', { class: 'map-groups' },
      h('div', { class: 'map-group' }, h('div', { class: 'map-title' }, 'Needed'), h('div', { class: 'map-fields' }, ...NEEDED[map.kind].map((fk) => pickField(fk, true)))),
      extra.length ? h('div', { class: 'map-group' }, h('div', { class: 'map-title' }, isSamples(map.kind) ? 'Optional, if the collar is in this file too' : 'Optional'), h('div', { class: 'map-fields' }, ...extra.map((fk) => pickField(fk, false)))) : null);
    let dataCols: HTMLElement | null = null;
    if (['assay', 'lithology', 'interval', 'collar', 'surface'].includes(map.kind) && raw.headers.length > Object.values(map.fields).filter((v) => v !== undefined).length) {
      const used = new Set(Object.entries(map.fields).filter(([, v]) => v !== undefined).map(([, v]) => v as number));
      const box = h('input', { type: 'checkbox', checked: !!map.whole });
      box.addEventListener('change', () => { map.whole = box.checked; keepFocus(list, render); });
      const whole = h('label', { class: 'inline whole' }, box, 'Colour the whole hole by these, as for blast holes');
      dataCols = h('div', { class: 'data-cols' }, h('span', { class: 'field-label' }, map.kind === 'collar' ? 'Other columns to keep' : 'Data to colour by'),
        ...raw.headers.map((hd, i) => {
          if (used.has(i)) return null;
          const cb = h('input', { type: 'checkbox', checked: map.dataColumns.includes(i) });
          cb.addEventListener('change', () => { map.dataColumns = cb.checked ? [...map.dataColumns, i] : map.dataColumns.filter((x) => x !== i); look(); });
          const kindSel2 = select([{ value: 'numeric', label: 'Numbers' }, { value: 'categorical', label: 'Codes' }], map.kinds[i], (v) => { map.kinds[i] = v as ColumnKind; }, { class: 'tiny', title: 'Numeric or categorical' });
          return h('label', { class: 'chip' }, cb, hd, map.kind === 'collar' && !map.whole ? null : kindSel2);
        }),
        map.kind === 'collar' && map.fields.depth !== undefined ? whole : null,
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
        h('span', { class: 'hint' }, `${raw.rows.length.toLocaleString('en-US')} rows`),
        h('span', { class: 'spacer' }),
        h('label', { class: 'inline' }, 'This file holds', kindSel),
        isSamples(map.kind) || map.kind === 'surface' ? nameIn : null,
        h('button', { class: 'icon-btn', title: 'Remove', onclick: () => { items.splice(idx, 1); render(); } }, icon('close', 14)),
      ),
      map.kind === 'ignore' ? null : fields,
      dataCols,
      preview,
    );
  };

  /** Surface samples become a set of points each. `after`: holes of the same files are in the open project already. */
  const addSamples = async (list: Item[], after = false): Promise<boolean> => {
    const lonLat = new Set<string>(), made = list.map((it) => { const b = buildSamples(it.raw, it.map), l = newSamples(it.map.name.trim() || 'Samples', it.raw.source, b.columns, b.rows); if (inDegrees(it)) lonLat.add(l.id); return l; }).filter((l) => l.rows.length);
    if (!made.length) { toast('No sample has a number for Easting and Northing. Check these columns.', 'error', 6000); return false; }
    const reuse = after || joins();
    if (lonLat.size && reuse && !state.project!.crs && !crs.value && state.extent()) { toast('These samples are in longitude and latitude, and this project is on a local grid. Set the coordinate system of the project first, in Settings.', 'error', 8000); return false; }
    let to = reuse ? state.project!.crs || crs.value || null : crs.value || null;
    const far = made.find((l) => lonLat.has(l.id));
    if (far && !to) { const r = far.rows[0]; to = utmOf(r.x, r.y); }
    for (const l of made) {
      const from = lonLat.has(l.id) ? 'EPSG:4326' : crs.value || null, t = from && to && from !== to ? transformer(from, to) : null;
      if (!t) continue;
      l.rows = l.rows.flatMap((r) => { const [x, y] = t(r.x, r.y); return Number.isFinite(x) && Number.isFinite(y) ? [{ ...r, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 }] : []; });
      l.note = `Converted from ${from === 'EPSG:4326' ? 'longitude and latitude' : crsName(from)} to ${crsName(to)}`;
    }
    if (!reuse) { const q = emptyProject(name.value.trim() || 'Untitled project'); q.crs = to; await state.save(q); state.setProject(q); }
    else if (!after && state.untouched) { state.project!.name = name.value.trim() || 'Untitled project'; state.project!.crs = to; state.emit('project'); }
    else if (!state.project!.crs && to) { state.project!.crs = to; state.emit('project'); }
    for (const l of made) state.addMapLayer(l);
    into.put(made.map((l) => mapKey(l.id)));
    if (after) return true;
    keepUndo(made.length === 1 ? made[0].name : 'Added samples');
    fitAll.run();
    toast(`${made.reduce((n, l) => n + l.rows.length, 0).toLocaleString('en-US')} surface samples added.${made[0].note ? ` ${made[0].note}.` : ''}`, 'ok', 6000);
    return true;
  };

  const toBlocks = (f: File, more: File[] = []) => void openBlockImport([f, ...more], (x) => openImport([x], true, add));
  const addFiles = async (all: File[]) => {
    // Elevation, pictures and CAD files are not tables: they have their own window.
    const shots = all.filter((f) => isPhoto(f.name));
    if (shots.length) { all = all.filter((f) => !isPhoto(f.name)); if (!all.length && !items.length) closeModal(); if (all.length || items.length) toast('Add the core photos once the holes are in.', 'info', 7000); else void addPhotos(shots); }
    const odd = all.find((f) => !isLayerFile(f.name) && !isTable(f.name));
    if (odd) toast(cannotOpen(odd.name), 'error', 7000);
    all = all.filter((f) => isLayerFile(f.name) || isTable(f.name));
    if (!all.length) return;
    const layerFiles = all.filter((f) => isLayerFile(f.name)), fs = all.filter((f) => !isLayerFile(f.name) && !isLas(f.name)), las = all.filter((f) => isLas(f.name));
    if (layerFiles.length) { if (!fs.length && !las.length && !items.length) closeModal(); void importLayerFiles(layerFiles); }
    for (const f of fs) {
      try {
        if (!asTable && /\.(csv|txt)$/i.test(f.name) && looksLikeBlockModel(openBlockCsv(await f.slice(0, 60_000).text()))) {
          if (!items.length) closeModal();
          toBlocks(f, fs.filter((x) => x !== f && /\.txt$/i.test(x.name)));
          return;
        }
        const tables = await parseFile(f);
        for (const one of tables) { const raw = asCurves(one) ?? one; items.push({ raw, map: autoMap(raw), file: f }); }
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error', 6000);
      }
    }
    if (las.length) try {
      const known = [...(state.project?.collars.map((c) => c.holeId) ?? []), ...items.filter((q) => q.map.kind === 'collar').flatMap((q) => buildCollars(q.raw, q.map).collars.map((c) => c.holeId))];
      const raw = depthSteps(lasTable(await Promise.all(las.map(async (f) => ({ name: f.name, text: await f.text() }))), known), 0, 1);
      items.push({ raw, map: autoMap(raw), file: las[0] });
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error', 6000); }
    if (items.length) guide.open = false;
    // Only samples or curves, of holes that are open here: they belong with them, also in the demo.
    if (p && !fresh && items.length && items.every((q) => isSamples(q.map.kind) && q.map.fields.holeId !== undefined && q.map.fields.x === undefined)) {
      const here = new Set(p.collars.map((c) => c.holeId));
      if (items.every((q) => here.has(String(q.raw.rows[0]?.[q.map.fields.holeId!] ?? '').trim()))) target.value = 'add';
    }
    // The first file suggests the names; both can be typed over.
    const from = items[0]?.raw.source.split(/[›.]/)[0].trim() ?? '', start = from.replace(/[ _-]?(collars?|assays?|surveys?|litho(logy)?|logging)$/i, '').trim() || from;
    if (!name.value) name.value = start;
    if (!setName.value) setName.value = start;
    render();
  };
  const pick = () => {
    const i = h('input', { type: 'file', multiple: true, accept: ANY_FILE });
    i.addEventListener('change', () => i.files && void addFiles([...i.files]));
    i.click();
  };
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer?.files) void addFiles([...e.dataTransfer.files]); });
  const closeModal = modal('Add data', body, [
    { label: 'Cancel', onClick: () => {} },
    {
      label: 'Import',
      primary: true,
      onClick: async () => {
        const usable = items.filter((i) => i.map.kind !== 'ignore');
        if (!usable.length) { toast(items.length ? 'Choose what your file holds first.' : 'Choose a file first.', 'error'); return false; }
        for (const it of usable) {
          const missing = missingFields(it.map);
          if (missing.length) { toast(`${it.raw.source}: choose the column for ${missing.map((m) => FIELD_NAME[m]).join(', ')}`, 'error', 5000); return false; }
        }
        const surface = usable.filter((it) => it.map.kind === 'surface');
        if (surface.length === usable.length) return addSamples(surface);
        const reuse = joins(), proj: Project = reuse ? state.project! : emptyProject('');
        const built = new Map(usable.filter((it) => it.map.kind === 'collar').map((it) => [it, buildCollars(it.raw, it.map)])), coming = [...built.values()].flatMap((x) => x.collars);
        // Holes whose samples carry the coordinates, when no collar gives them.
        const own = new Map<Item, Collar[]>();
        {
          const seen = new Set([...proj.collars, ...coming].map((c) => c.holeId));
          for (const it of usable) if (isSamples(it.map.kind)) {
            const more = collarsFromIntervals(it.raw, it.map).collars.filter((c) => !seen.has(c.holeId));
            for (const c of more) seen.add(c.holeId);
            if (more.length) { own.set(it, more); coming.push(...more); }
          }
        }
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
        if (reuse) detach(proj); // so that Undo has the data as it was
        const renamed = <T extends { holeId: string }>(list: T[]): T[] => { if (asNew.size) for (const x of list) x.holeId = asNew.get(x.holeId) ?? x.holeId; return list; };
        if (!reuse || state.untouched) proj.name = name.value.trim() || 'Untitled project';
        const to = reuse ? converts() : null;
        if (!to) { if ((crs.value || null) !== proj.crs) delete proj.grid; proj.crs = crs.value || null; }
        // Holes need a dataset; samples for holes that are here already do not.
        let made: string | null = null;
        const home = () => { if (joined) return joined; if (!made) { made = newId(); (proj.holeSets ??= []).push({ id: made, name: setName.value.trim() || 'Drill holes' }); } return made; };
        if (coming.some((c) => !(update && theirs.has(c.holeId))) || !proj.collars.length && !proj.holeSets?.length) home();
        const place = (c: Collar) => { const old = update ? theirs.get(c.holeId) : undefined; c.set = old ? setIdOf(old) : home(); if (c.set === 'gc') c.team = 'gc'; }; // versions before datasets had names read team
        const asRead = coming.map((c) => ({ ...c })); // surveys look holes up by the names in the files
        const notes: string[] = [];
        const move = to ? transformer(crs.value, to) : null;
        /** Where each hole was turned, for its surveys. */
        const turns = new Map<string, number>();
        if (move) for (const c of new Set(coming)) { const [x, y] = move(c.x, c.y), t = gridTurn(move, c.x, c.y); if (!Number.isFinite(x) || !Number.isFinite(y)) continue; c.x = Math.round(x * 1000) / 1000; c.y = Math.round(y * 1000) / 1000; turns.set(c.holeId, t); if (c.azimuth !== null) c.azimuth = around(c.azimuth + t); }
        if (to) notes.push(`Converted from ${crsName(crs.value)} to ${crsName(to)}.`);
        for (const more of own.values()) { more.forEach(place); proj.collars.push(...more); }
        for (const it of usable.filter((q) => q.map.kind !== 'surface').sort((a, b) => Number(b.map.kind === 'collar') - Number(a.map.kind === 'collar'))) { // collars first: surveys may need them
          if (it.map.kind === 'collar') {
            const { collars, dipFlipped } = built.get(it)!;
            collars.forEach(place);
            renamed(collars);
            const ids = new Set(collars.map((c) => c.holeId));
            proj.collars = [...proj.collars.filter((c) => !ids.has(c.holeId)), ...collars];
            if (dipFlipped) notes.push('Collar dips were positive-down; converted to negative-down.');
          } else if (it.map.kind === 'survey') {
            const { surveys, dipFlipped } = buildSurveys(it.raw, it.map, [...proj.collars.filter((c) => !asRead.some((q) => q.holeId === c.holeId)), ...asRead]);
            if (to) turnSurveys(surveys, transformer(to, crs.value), turns, proj.collars);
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
        // Holes without a collar depth: use deepest interval
        const maxTo = new Map<string, number>();
        for (const t of proj.tables) for (const r of t.rows) maxTo.set(r.holeId, Math.max(maxTo.get(r.holeId) ?? 0, r.to));
        for (const s of proj.surveys) maxTo.set(s.holeId, Math.max(maxTo.get(s.holeId) ?? 0, s.depth));
        for (const c of proj.collars) if (!(c.depth > 0)) c.depth = maxTo.get(c.holeId) ?? 0;
        for (const [it, { collars }] of built) if (it.map.whole && it.map.dataColumns.length) {
          const names = new Set(collars.map((c) => c.holeId)), t = wholeHoles(it.map, it.raw, proj.collars.filter((c) => names.has(c.holeId)), newId());
          if (t.rows.length) addIntervals(proj.tables, t);
        }
        for (const t of proj.tables) recomputeFormulas(t); // new holes and changed samples get their calculated fields too
        state.snapshotInto(proj);
        await state.save(proj);
        state.setProject(proj);
        const now = made ?? joined;
        if (now) state.setHolesShown(true, now); // what was just brought in must be on screen
        if (made) into.put([setKey(made)]);
        if (surface.length) await addSamples(surface, true);
        if (reuse) keepUndo('Added data');
        if (!proj.collars.length) { toast('Added. The holes will show once you add a collar file with Hole ID, Easting and Northing.', 'info', 9000); return true; }
        const issues = showChecks(), text = countText(issues), bad = issues.some((i) => i.severity !== 'info');
        toast(`${proj.collars.length.toLocaleString('en-US')} ${proj.collars.length === 1 ? 'hole' : 'holes'} in the project. ${bad ? `${text} to look at in Check data.` : issues.length ? `${text} in Check data, on the Geology tab.` : 'No problems found.'}`, issues.some((i) => i.severity === 'error') ? 'error' : 'ok', 6000);
        for (const n of notes) toast(n, 'info', 6000);
        return true;
      },
    },
  ], true);
  for (const t of given) items.push({ raw: t.raw, map: autoMap(t.raw) });
  if (given.length) { guide.open = false; name.value ||= given[0].raw.source; setName.value ||= given[0].raw.source; }
  render();
  if (files?.length) void addFiles(files);
}

/** Set by the shell: bring everything into view. */
export const fitAll: { run: () => void } = { run: () => {} };
onTables.open = (t) => openImport(undefined, false, true, t);

const around = (a: number) => Math.round((((a % 360) + 360) % 360) * 1000) / 1000;
/** Surveys of files in another system: turned as their collar was, or as the ground is at the hole they join. */
function turnSurveys(l: Project['surveys'], back: ((x: number, y: number) => [number, number]) | null, turns: Map<string, number>, here: Collar[]) {
  const at = new Map(here.map((c) => [c.holeId, c]));
  for (const s of l) {
    let t = turns.get(s.holeId);
    if (t === undefined) { const c = at.get(s.holeId); t = c && back ? -gridTurn(back, c.x, c.y) : 0; turns.set(s.holeId, t); }
    s.azimuth = around(s.azimuth + t);
  }
}

const cannotOpen = (name: string) => `${name}: this kind of file cannot be added here. Use CSV, TXT, Excel (.xlsx), DUF, DXF, OBJ, GeoTIFF, shapefile, GeoPackage, KML, LAS, JPG or PNG.${/\.json$/i.test(name) ? ' To open a saved project, use the project name at the top left.' : ''}`;
/** Any files the app reads, sorted to the right window. `layer`: the user's layer they go into, or null. */
export async function openFiles(files: File[], openProject: (f: File) => Promise<void>, layer: string | null = null): Promise<void> {
  state.into = layer;
  const known = files.filter((f) => isLayerFile(f.name) || /\.(json)$/i.test(f.name) || isTable(f.name) || isPhoto(f.name));
  if (known.length < files.length) toast(cannotOpen(files.find((f) => !known.includes(f))!.name), 'error', 7000);
  if (!known.length) return;
  const saved = known.find((f) => /\.json$/i.test(f.name));
  if (saved) return openProject(saved);
  if (known.every((f) => isPhoto(f.name))) return addPhotos(known);
  if (known.every((f) => isLayerFile(f.name))) return importLayerFiles(known);
  openImport(known, false, !!layer);
}
const isTable = (name: string) => /\.(csv|txt|tsv|xlsx|las)$/i.test(name);
const ANY_FILE = `.csv,.txt,.tsv,.xlsx,.las,.jpg,.jpeg,.png,${LAYER_ACCEPT}`;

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
