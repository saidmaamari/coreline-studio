// Read map layers: drone DEM, orthophoto, DXF lines.
import { pickFiles, toast } from './dom';
import { state } from '../state';
import { LAYER_ACCEPT, isLayerFile, readLayerFile } from '../io/layers';

export { isLayerFile };

/** Read files into map layers, one at a time, with progress toasts. */
export async function importLayerFiles(files: File[]): Promise<void> {
  const p = state.project;
  if (!p) { toast('Open or import a project first, then add map layers.', 'error'); return; }
  const e = state.extent();
  for (const f of files) {
    toast(`Reading ${f.name}…`, 'info', 2500);
    try {
      const lineGroups = state.mapLayers.reduce((n, l) => n + (l.kind === 'lines' ? l.groupNames.length : 0), 0);
      const layer = await readLayerFile(f, { crs: p.crs, extent: e ? [e.minX, e.minY, e.maxX, e.maxY] : null, colorOffset: lineGroups });
      state.addMapLayer(layer);
      const what = { dem: 'elevation (DEM)', image: 'orthophoto', lines: 'CAD lines' }[layer.kind];
      const built = state.models.some((m) => m.result);
      toast(layer.kind === 'dem' ? `Added ${what}. Topography and sections now follow it${built ? '; rebuild your models to clip them to it' : ''}.` : `Added ${what}: ${layer.name}`, 'ok', 6000);
    } catch (err) {
      toast(`${f.name}: ${err instanceof Error ? err.message : String(err)}`, 'error', 8000);
    }
  }
}

export async function pickLayerFiles() { const f = await pickFiles(LAYER_ACCEPT, true); if (f.length) await importLayerFiles(f); }
