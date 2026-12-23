// Sidebar panel: add and manage map layers (drone DEM, orthophoto, DXF lines).
import { h, toast } from './dom';
import { state } from '../state';
import { LAYER_ACCEPT, isLayerFile, readLayerFile } from '../io/layers';
import type { MapLayer } from '../core/types';

const KIND_LABEL: Record<MapLayer['kind'], { icon: string; text: string }> = {
  dem: { icon: '⛰', text: 'Elevation (DEM)' },
  image: { icon: '🛰', text: 'Orthophoto' },
  lines: { icon: '✏', text: 'CAD lines (DXF)' },
};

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

export function layersPanel(): HTMLElement {
  const host = h('div', { class: 'map-layers' });
  const input = h('input', { type: 'file', accept: LAYER_ACCEPT, multiple: true, style: 'display:none' }) as HTMLInputElement;
  input.addEventListener('change', () => { if (input.files?.length) void importLayerFiles([...input.files]); input.value = ''; });
  const render = () => {
    const list = state.mapLayers;
    const kids: Node[] = [input, ...list.map((l) => row(l))];
    if (!list.length) kids.push(h('div', { class: 'hint' }, 'None yet. GeoTIFF elevation (DEM) or orthophoto, and DXF lines such as pit outlines or contours. You can also drop the files anywhere.'));
    kids.push(h('button', { class: 'btn small add-layer', onclick: () => input.click() }, '+ Add DEM, orthophoto or DXF'));
    host.replaceChildren(...kids);
  };
  render();
  const off = state.on('layers', () => { if (!host.isConnected) { off(); return; } render(); });
  return host;
}

function row(l: MapLayer): HTMLElement {
  const k = KIND_LABEL[l.kind];
  const eye = h('button', { class: `icon-btn eye ${l.visible ? '' : 'off'}`, title: l.visible ? 'Hide' : 'Show', 'aria-pressed': String(l.visible), onclick: () => state.updateMapLayer(l.id, { visible: !l.visible }) }, l.visible ? '👁' : '◌');
  const del = h('button', { class: 'icon-btn', title: 'Remove layer', onclick: () => { if (confirm(`Remove "${l.name}" from this project?`)) state.removeMapLayer(l.id); } }, '✕');
  const op = h('input', { type: 'range', min: '0.1', max: '1', step: '0.05', value: String(l.opacity), title: 'Opacity' }) as HTMLInputElement;
  op.addEventListener('change', () => state.updateMapLayer(l.id, { opacity: parseFloat(op.value) }));
  const detail = l.kind === 'dem' ? `${l.zmin.toFixed(0)} to ${l.zmax.toFixed(0)} RL · ${Math.round(l.dx * 10) / 10} m cells`
    : l.kind === 'image' ? `${l.width} × ${l.height} px`
    : `${l.starts.length - 1} items · ${l.groupNames.length} DXF layer${l.groupNames.length === 1 ? '' : 's'}`;
  return h('div', { class: `layer-item ${l.visible ? '' : 'dim'}` },
    h('div', { class: 'layer-head' }, h('span', { class: 'layer-icon', title: k.text }, k.icon), h('span', { class: 'layer-name', title: l.source }, l.name), eye, del),
    h('div', { class: 'hint' }, `${k.text} · ${detail}`),
    l.note ? h('div', { class: `hint ${/overlap/.test(l.note) ? 'warn-text' : ''}` }, l.note) : null,
    l.kind === 'lines' && l.groupNames.length > 1 ? h('div', { class: 'layer-groups' }, ...l.groupNames.slice(0, 12).map((g, i) => h('span', { class: 'chip-sm' }, h('span', { class: 'swatch', style: `background:${l.groupColors[i]}` }), g))) : null,
    l.kind !== 'lines' ? h('label', { class: 'layer-op' }, 'Opacity', op) : null,
  );
}
