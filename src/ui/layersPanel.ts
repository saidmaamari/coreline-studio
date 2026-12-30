// Read map layers: drone DEM, orthophoto, DXF lines.
import { mapKey } from '../core/arrange';
import { layerPick } from './layerPick';
import { field, h, modal, pickFiles, select, toast } from './dom';
import { openSolids } from './solidImport';
import { solidsOf } from '../io/solids';
import { keepUndo } from './undo';
import { showChecks } from './checks';
import { state } from '../state';
import { isGisFile, isShapePart, readGis, settle } from '../io/gis';
import { linesOf, tableOf } from '../io/gisData';
import type { RawTable } from '../io/parse';
import type { MapLayer } from '../core/types';
import { isLayerFile, PALETTE, readLayerFiles } from '../io/layers';

export { isLayerFile };

/** What files with closed solids are for: a block model, solids to keep, or whichever fits the file. */
type Use = 'auto' | 'blocks' | 'solids';
/** Read files into map layers, one at a time, with progress toasts. */
export async function importLayerFiles(files: File[], solids: Use = 'auto'): Promise<void> {
  if (!state.project) state.startEmpty();
  const p = state.project!;
  const e = state.extent(), read: MapLayer[] = [], tables: { raw: RawTable; crs: string | null }[] = [];
  const gis = files.filter((f) => isGisFile(f.name) || isShapePart(f.name));
  let crs = p.crs;
  if (gis.length) {
    toast(`Reading ${gis.find((f) => isGisFile(f.name))?.name ?? gis[0].name}…`, 'info', 2500);
    await new Promise((r) => setTimeout(r, 30));
    try {
      if (!gis.some((f) => isGisFile(f.name))) throw new Error(`${gis[0].name} is one part of a shapefile. Choose its .shp file together with it.`);
      const got = settle(await readGis(gis), p.crs, !p.crs && !!state.extent());
      const found = got.sets.filter((s) => s.features.length);
      if (!found.length) throw new Error('No points, lines or areas were found in this file.');
      crs = got.crs;
      for (const n of got.notes) toast(n, 'info', 9000);
      for (const s of found) {
        const src = gis.length === 1 ? gis[0].name : `${s.name}.shp`, l = linesOf(s, src, PALETTE, read.length + state.mapLayers.length), t = tableOf(s, s.name);
        if (l) { if (s.note) l.note = s.note; read.push(l); }
        if (t) tables.push({ raw: t, crs });
      }
    } catch (err) { toast(err instanceof Error ? err.message : String(err), 'error', 9000); }
  }
  for (const f of files) {
    if (gis.includes(f)) continue;
    toast(`Reading ${f.name}…`, 'info', 2500);
    try {
      await new Promise((r) => setTimeout(r, 30)); // so the message shows before a large file is read
      const lineGroups = state.mapLayers.reduce((n, l) => n + (l.kind === 'lines' ? l.groupNames.length : 0), 0);
      const layers = await readLayerFiles(f, { crs: p.crs, extent: e ? [e.minX, e.minY, e.maxX, e.maxY] : null, colorOffset: lineGroups });
      read.push(...layers);
    } catch (err) {
      toast(`${f.name}: ${err instanceof Error ? err.message : String(err)}`, 'error', 8000);
    }
  }
  if (state.project !== p) return;
  const rest = () => { if (tables.length) onTables.open(tables); };
  if (read.length) nameLayers(read, solids, crs, rest); else rest();
}

/** Set by the import window: points of a map file are read as a table there. */
export const onTables: { open: (t: { raw: RawTable; crs: string | null }[]) => void } = { open: () => {} };

/** The user names each file; its own name is only a start. Files with closed solids can become part of a block model instead. */
function nameLayers(read: MapLayer[], want: Use, crs: string | null, then: () => void) {
  const into = layerPick();
  const what = (l: MapLayer) => (l.kind === 'dem' ? `Elevation grid, ${l.nx} × ${l.ny} cells. Can be used as the ground surface.` : l.kind === 'image' ? `Image, ${l.width} × ${l.height} pixels` : l.kind === 'points' ? `${l.rows.length.toLocaleString('en-US')} samples` : `${(l.starts.length - 1).toLocaleString('en-US')} lines and faces in ${l.groupNames.length} layer${l.groupNames.length === 1 ? '' : 's'}`);
  const rows = read.map((l) => {
    const i = h('input', { type: 'text', value: l.name }), solids = l.kind === 'lines' && l.kinds.some((k) => k === 2) ? solidsOf(l) : [], closed = solids.filter((s) => s.closed).length;
    // Mostly closed solids are ore zones or rock units; open faces are pits and topography.
    const row = { l, i, solids, use: closed && (want === 'blocks' || (want === 'auto' && closed > solids.length / 2)) ? 'solids' : 'layer', el: h('div') };
    const pick = closed ? select([{ value: 'solids', label: `Part of a block model, ${closed} closed ${closed === 1 ? 'solid' : 'solids'}` }, { value: 'layer', label: want === 'solids' ? 'Solids to keep, measure and edit' : 'Lines, surfaces and solids, as they are' }], row.use, (v) => { row.use = v; }) : null;
    row.el.append(field(l.source ?? l.name, i, `${what(l)}${l.note && /\.dbf/.test(l.note) ? `. Note: ${l.note}` : ''}`), ...(pick ? [field('Use it as', pick)] : want !== 'auto' && l.kind === 'lines' ? [h('div', { class: 'hint warn-text' }, 'This file has no closed solids, so its volume cannot be measured. It will be added to look at.')] : []));
    return row;
  });
  const name = h('div', { class: 'name-layers' }, h('div', { class: 'field-label' }, read.length > 1 ? 'Name each file' : 'Name this file'), ...rows.map((r) => r.el), into.el);
  modal('Add to the project', name, [{ label: 'Cancel', onClick: () => {} }, { label: 'Next', primary: true, onClick: () => {
    const layers = rows.filter((r) => r.use === 'layer'), solid = rows.filter((r) => r.use === 'solids');
    for (const r of rows) r.l.name = r.i.value.trim() || r.l.name;
    if (crs && !state.project!.crs) { state.project!.crs = crs; state.emit('project'); } // a new project takes the system of its first file
    for (const r of layers) state.addMapLayer(r.l);
    into.put(layers.map((r) => mapKey(r.l.id)));
    if (layers.length) keepUndo(layers.length === 1 ? layers[0].l.name : `${layers.length} files`);
    const dem = layers.some((r) => r.l.kind === 'dem') && state.models.some((m) => m.result && !m.imported);
    if (layers.length) toast(`${layers.length === 1 ? layers[0].l.name : `${layers.length} files`} added${dem ? '. Rebuild your models to clip them to the new ground' : ''}`, 'ok', 5000);
    if (layers.some((r) => r.l.kind !== 'image') && state.project) showChecks((i) => i.kind === 'Collars off the ground' || layers.some((r) => r.l.id === i.layer));
    const next = () => { const r = solid.shift(); if (r) openSolids(r.l.name, r.solids, next, into.put); else then(); };
    next();
  } }]);
  rows[0].i.focus(); rows[0].i.select();
}

export async function pickLayerFiles(accept: string) { const f = await pickFiles(accept, true); if (f.length) await importLayerFiles(f); }

/** Files with solids, to keep as they are or to turn into a block model. */
export async function pickSolids(use: 'blocks' | 'solids') { const f = await pickFiles('.dxf,.obj,.duf,.dmx,.dm', true); if (f.length) await importLayerFiles(f, use); }
