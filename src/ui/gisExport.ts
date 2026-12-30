// "Save for QGIS or Google Earth": what goes into the file, and which kind of file.
import { crsName } from '../core/crs';
import { calcIntercepts, fmtIntercept } from '../core/intervals';
import { plannedToe } from '../core/mine';
import { hasLines, linesSet, samplesSet } from '../io/gisData';
import { esriWkt, shapefileZip, toLonLat, writeGeoPackage, writeKml, type Feature, type KmlSet, type Values } from '../io/gis';
import { state } from '../state';
import { download, field, h, modal, select, toast } from './dom';

type Kind = 'gpkg' | 'shp' | 'kml';
/** Best intercept of each hole, at the cut-off set in Intercepts. */
function bestOf(): Map<string, string> {
  const ip = state.intercept, f = state.field(ip.field), out = new Map<string, string>(), top = new Map<string, number>();
  if (!f || f.kind !== 'numeric') return out;
  for (const it of calcIntercepts(f.table, f.column, { cutoff: ip.cutoff, minLength: ip.minLength, maxDilution: ip.maxDilution, includeCutoff: null })) if (it.gramMetres > (top.get(it.holeId) ?? 0)) { top.set(it.holeId, it.gramMetres); out.set(it.holeId, `${fmtIntercept(it, f.unit, 2, state.trueWidth(it))} (${f.column})`); }
  return out;
}

/** Everything that can go into the file. Sets come without a system: they are in the project's. */
function choices(): { id: string; name: string; what: string; on: boolean; make: () => KmlSet[] }[] {
  const p = state.project!, best = bestOf(), extra = [...new Set(p.collars.flatMap((c) => Object.keys(c.extra)))];
  const out: ReturnType<typeof choices> = state.holeSets.filter((q) => state.setCount(q.id)).map((q) => ({ id: `set:${q.id}`, name: q.name, what: `${state.setCount(q.id).toLocaleString('en-US')} holes: collars and traces`, on: !state.hiddenSets.has(q.id), make: () => {
    const holes = p.collars.filter((c) => state.setOf(c.holeId) === q.id), values = (c: (typeof holes)[number]): Values => ({ Hole: c.holeId, Elevation: c.z, Depth: c.depth, Azimuth: c.azimuth, Dip: c.dip, ...(best.size ? { Best: best.get(c.holeId) ?? null } : {}), ...Object.fromEntries(extra.map((k) => [k, c.extra[k] ?? null])) });
    const traces = holes.flatMap((c): Feature[] => { const t = state.paths.get(c.holeId); if (!t || t.md.length < 2) return []; const l: number[] = []; for (let i = 0; i < t.md.length; i++) l.push(t.x[i], t.y[i], t.z[i]); return [{ kind: 'line', parts: [l], values: { Hole: c.holeId, Depth: c.depth } }]; });
    return [{ name: `${q.name} collars`, crs: null, label: 'Hole', color: '#ffb43c', features: holes.map((c) => ({ kind: 'point', parts: [[c.x, c.y, c.z]], values: values(c) })) }, { name: `${q.name} traces`, crs: null, color: '#ffffff', features: traces }];
  } }));
  if (state.planned.length) out.push({ id: 'planned', name: p.names?.planned ?? 'Planned holes', what: `${state.planned.length} holes`, on: state.showPlanned, make: () => [{ name: p.names?.planned ?? 'Planned holes', crs: null, label: 'Hole', colors: state.planned.map((q) => q.color), features: state.planned.map((q) => ({ kind: 'point', parts: [[q.x, q.y, q.z]], values: { Hole: q.name, Depth: q.depth, Azimuth: q.azimuth, Dip: q.dip } })) }, { name: `${p.names?.planned ?? 'Planned holes'} traces`, crs: null, color: '#ffffff', features: state.planned.map((q) => ({ kind: 'line', parts: [[q.x, q.y, q.z, ...plannedToe(q)]], values: { Hole: q.name } })) }] });
  for (const l of state.mapLayers) {
    if (l.kind === 'points') out.push({ id: l.id, name: l.name, what: `${l.rows.length.toLocaleString('en-US')} samples`, on: l.visible, make: () => [samplesSet(l, state.sampleColour(l))] });
    if (hasLines(l)) out.push({ id: l.id, name: l.name, what: 'Lines and outlines', on: l.visible, make: () => [linesSet(l)] });
  }
  if (state.areas.length) out.push({ id: 'areas', name: 'Areas', what: `${state.areas.length} outlines`, on: true, make: () => [{ name: 'Areas', crs: null, label: 'Name', color: '#00e5ff', features: state.areas.map((a) => ({ kind: 'area', parts: [a.outline.flatMap(([x, y]) => [x, y, NaN])], values: { Name: a.name, Bottom: a.lo ?? null, Top: a.hi ?? null } })) }] });
  if (state.section && !p.sections?.length || p.sections?.length) {
    const all = p.sections?.length ? p.sections : [{ ...state.section!, name: 'Section' }];
    out.push({ id: 'sections', name: 'Section lines', what: `${all.length}`, on: false, make: () => [{ name: 'Section lines', crs: null, label: 'Name', color: '#ff5f7a', features: all.map((s) => { const a = (s.azimuth * Math.PI) / 180, e = (k: number) => [s.cx + k * Math.sin(a) * s.halfLength, s.cy + k * Math.cos(a) * s.halfLength, NaN]; return { kind: 'line', parts: [[...e(-1), ...e(1)]], values: { Name: s.name ?? 'Section' } }; }) }] });
  }
  return out;
}

export function openGisExport() {
  const p = state.project;
  if (!p) return;
  const all = choices(), on = new Set(all.filter((c) => c.on).map((c) => c.id));
  if (!all.length) { toast('There is nothing to save yet. This saves holes, surface samples, lines and areas.', 'info', 5000); return; }
  let kind: Kind = p.crs ? 'kml' : 'gpkg';
  const hint = h('div', { class: 'hint' });
  const say = () => {
    const local = !p.crs;
    hint.className = `hint ${local && kind === 'kml' ? 'warn-text' : ''}`;
    hint.textContent = kind === 'kml' ? (local ? 'Google Earth needs to know where the project is. Set its coordinate system first, in Settings.' : 'Places are saved in longitude and latitude, and lie on the ground: Google Earth hides what is below it.')
      : local ? 'The project is on a local grid, so QGIS will ask which coordinate system to use.' : kind === 'shp' && !esriWkt(p.crs!) ? 'Saved in longitude and latitude, because a shapefile cannot describe the coordinate system of this project exactly.' : `Saved in ${crsName(p.crs)}. ${kind === 'shp' ? 'A .zip with one shapefile for each line below. Column names are shortened to 10 letters.' : 'One file with everything in it, for QGIS and ArcGIS.'}`;
  };
  const pick = select([{ value: 'kml', label: 'Google Earth (.kml)' }, { value: 'gpkg', label: 'QGIS, one file (.gpkg)' }, { value: 'shp', label: 'Shapefiles (.zip)' }], kind, (v) => { kind = v as Kind; say(); });
  say();
  const rows = all.map((c) => { const b = h('input', { type: 'checkbox', checked: on.has(c.id) }); b.addEventListener('change', () => { if (b.checked) on.add(c.id); else on.delete(c.id); }); return h('label', { class: 'pick-row' }, b, h('span', null, c.name), h('span', { class: 'hint' }, c.what)); });
  modal('Save for QGIS or Google Earth', h('div', null, field('Kind of file', pick), hint, h('div', { class: 'field-label', style: 'margin-top:12px' }, 'What to save'), h('div', { class: 'pick-list' }, ...rows)), [
    { label: 'Cancel', onClick: () => {} },
    { label: 'Save file', primary: true, onClick: () => {
      const sets = all.filter((c) => on.has(c.id)).flatMap((c) => c.make()).filter((s) => s.features.length).map((s) => ({ ...s, crs: p.crs }));
      if (!sets.length) { toast('Tick something to save.', 'info'); return false; }
      const name = p.name.replace(/[^\p{L}\p{N}_\- ]+/gu, '').trim() || 'project';
      try {
        if (kind === 'kml') {
          const ll = toLonLat(sets, p.crs);
          if (!ll) { toast('Set the coordinate system of the project first, in Settings.', 'error', 5000); return false; }
          download(`${name}.kml`, writeKml(p.name, ll), 'application/vnd.google-earth.kml+xml');
        } else if (kind === 'gpkg') download(`${name}.gpkg`, new Blob([writeGeoPackage(sets) as BlobPart]), 'application/geopackage+sqlite3');
        else download(`${name} shapefiles.zip`, new Blob([shapefileZip(p.crs && !esriWkt(p.crs) ? toLonLat(sets, p.crs) ?? sets : sets) as BlobPart]), 'application/zip');
      } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error', 6000); return false; }
      toast('Saved to your downloads', 'ok');
      return true;
    } },
  ]);
}
