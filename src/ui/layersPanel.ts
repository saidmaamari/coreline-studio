// Read map layers: drone DEM, orthophoto, DXF lines.
import { field, h, modal, pickFiles, toast } from './dom';
import { state } from '../state';
import type { MapLayer } from '../core/types';
import { isLayerFile, readLayerFile } from '../io/layers';

export { isLayerFile };

/** Read files into map layers, one at a time, with progress toasts. */
export async function importLayerFiles(files: File[]): Promise<void> {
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
  if (read.length) nameLayers(read);
}

/** The user names each layer; the file name is only a start. */
function nameLayers(read: MapLayer[]) {
  const what = (l: MapLayer) => (l.kind === 'dem' ? `Elevation grid, ${l.nx} × ${l.ny} cells. Becomes the ground surface.` : l.kind === 'image' ? `Image, ${l.width} × ${l.height} pixels` : `${(l.starts.length - 1).toLocaleString('en-US')} lines and faces in ${l.groupNames.length} DXF layer${l.groupNames.length === 1 ? '' : 's'}`);
  const rows = read.map((l) => { const i = h('input', { type: 'text', value: l.name }); return { l, i, el: field(l.source ?? l.name, i, what(l)) }; });
  const name = h('div', { class: 'name-layers' }, h('div', { class: 'field-label' }, read.length > 1 ? 'Name each layer' : 'Name this layer'), ...rows.map((r) => r.el));
  modal('Add to layers', name, [{ label: 'Cancel', onClick: () => {} }, { label: 'Add', primary: true, onClick: () => {
    for (const r of rows) { r.l.name = r.i.value.trim() || r.l.name; state.addMapLayer(r.l); }
    const dem = read.some((l) => l.kind === 'dem') && state.models.some((m) => m.result && !m.imported);
    toast(`${read.length === 1 ? read[0].name : `${read.length} layers`} added${dem ? '. Rebuild your models to clip them to the new ground' : ''}`, 'ok', 5000);
  } }]);
  rows[0].i.focus(); rows[0].i.select();
}

export async function pickLayerFiles(accept: string) { const f = await pickFiles(accept, true); if (f.length) await importLayerFiles(f); }
