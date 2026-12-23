// Read map layers: drone DEM, orthophoto, DXF lines.
import { field, h, modal, pickFiles, select, toast } from './dom';
import { openBlockImport } from './blockImport';
import { openSolids } from './solidImport';
import { solidsOf } from '../io/solids';
import { state } from '../state';
import type { MapLayer } from '../core/types';
import { isLayerFile, readLayerFile } from '../io/layers';

export { isLayerFile };

/** Read files into map layers, one at a time, with progress toasts. */
export async function importLayerFiles(files: File[], reserve = false): Promise<void> {
  const p = state.project;
  if (!p) { toast('Open or import a project first, then add map layers.', 'error'); return; }
  const e = state.extent(), read: MapLayer[] = [];
  for (const f of files) {
    toast(`Reading ${f.name}…`, 'info', 2500);
    try {
      const lineGroups = state.mapLayers.reduce((n, l) => n + (l.kind === 'lines' ? l.groupNames.length : 0), 0);
      const layer = await readLayerFile(f, { crs: p.crs, extent: e ? [e.minX, e.minY, e.maxX, e.maxY] : null, colorOffset: lineGroups });
      read.push(layer);
    } catch (err) {
      toast(`${f.name}: ${err instanceof Error ? err.message : String(err)}`, 'error', 8000);
    }
  }
  if (read.length) nameLayers(read, reserve);
}

/** The user names each layer; the file name is only a start. Files with closed solids can become part of the reserve model instead. */
function nameLayers(read: MapLayer[], reserve: boolean) {
  const what = (l: MapLayer) => (l.kind === 'dem' ? `Elevation grid, ${l.nx} × ${l.ny} cells. Becomes the ground surface.` : l.kind === 'image' ? `Image, ${l.width} × ${l.height} pixels` : `${(l.starts.length - 1).toLocaleString('en-US')} lines and faces in ${l.groupNames.length} layer${l.groupNames.length === 1 ? '' : 's'}`);
  const rows = read.map((l) => {
    const i = h('input', { type: 'text', value: l.name }), solids = l.kind === 'lines' && l.kinds.some((k) => k === 2) ? solidsOf(l) : [], closed = solids.filter((s) => s.closed).length;
    // Mostly closed solids are ore zones or rock units; open faces are pits and topography.
    const row = { l, i, solids, use: closed && (reserve || closed > solids.length / 2) ? 'solids' : 'layer', el: h('div') };
    const pick = closed ? select([{ value: 'solids', label: `Part of a block model, ${closed} closed ${closed === 1 ? 'solid' : 'solids'}` }, { value: 'layer', label: 'Lines and surfaces, only to look at' }], row.use, (v) => { row.use = v; }) : null;
    row.el.append(field(l.source ?? l.name, i, what(l)), ...(pick ? [field('Use it as', pick)] : reserve && l.kind === 'lines' ? [h('div', { class: 'hint warn-text' }, 'This file has no closed solids, so it cannot be measured as a model. It will be added to look at.')] : []));
    return row;
  });
  const name = h('div', { class: 'name-layers' }, h('div', { class: 'field-label' }, read.length > 1 ? 'Name each file' : 'Name this file'), ...rows.map((r) => r.el));
  modal(reserve ? 'Reserve model from exploration' : 'Add to the project', name, [{ label: 'Cancel', onClick: () => {} }, { label: 'Next', primary: true, onClick: () => {
    const layers = rows.filter((r) => r.use === 'layer'), solid = rows.filter((r) => r.use === 'solids');
    for (const r of rows) r.l.name = r.i.value.trim() || r.l.name;
    for (const r of layers) state.addMapLayer(r.l);
    const dem = layers.some((r) => r.l.kind === 'dem') && state.models.some((m) => m.result && !m.imported);
    if (layers.length) toast(`${layers.length === 1 ? layers[0].l.name : `${layers.length} layers`} added${dem ? '. Rebuild your models to clip them to the new ground' : ''}`, 'ok', 5000);
    const next = () => { const r = solid.shift(); if (r) openSolids(r.l.name, r.solids, next); };
    next();
  } }]);
  rows[0].i.focus(); rows[0].i.select();
}

export async function pickLayerFiles(accept: string) { const f = await pickFiles(accept, true); if (f.length) await importLayerFiles(f); }

/** The model exploration hands over, in whatever form it comes. */
export async function pickReserve() {
  const all = await pickFiles('.csv,.txt,.dxf,.obj', true), wire = all.filter((f) => isLayerFile(f.name)), blocks = all.filter((f) => !isLayerFile(f.name));
  if (blocks.length) await openBlockImport(blocks, undefined, 'reserve');
  if (wire.length) await importLayerFiles(wire, true);
}
