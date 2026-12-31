import { cssVar, onThemeChange } from '../ui/theme';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { projector, type Projector } from '../core/crs';
import { rgbToHex } from '../core/color';
import { compositeNumeric, toNumber } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { state, type Target } from '../state';
import { h, toast } from '../ui/dom';
import { icon, type IconName } from '../ui/icons';
import { tip } from '../ui/tip';
import { bindPointer, boxTakes, type Box } from '../ui/move';
import { demSample, hillshadeRGBA } from '../core/layers';
import { fromGrid, toGrid } from '../core/grid';
import { itemsOfAll, pieceAt, type Piece } from '../io/parts';
import { isLight } from '../ui/theme';
import { PLAIN, sampleRows } from '../ui/samplesPanel';
import type { Collar, DemLayer, LinesLayer, PointsLayer } from '../core/types';
import { r2 } from '../measure';
import { openSection } from '../ui/sections';
import { leg, type P3 } from '../core/ruler';
import { areaRange, labelPoint, plannedToe, pointInPoly, polyArea, selfIntersects, type Pt } from '../core/mine';
import { cursor } from '../ui/cursor';
import { handles } from '../ui/handles';
import { snapTo } from '../core/digBlocks';
import { digColour, digLine, digSetup } from '../dig';
import { drawn } from '../models';
import { blockColour, gradeAt, levelImage } from './blockDraw';
import type { Spot } from '../ui/viewMenu';
import { freeLabels } from './labels';
import { GroundImage } from './groundImage';
import type { GridDef } from '../model/engine';

export type Basemap = 'none' | 'imagery' | 'osm';

export class PlanView {
  readonly el: HTMLElement;
  private map: L.Map | null = null;
  private mapEl: HTMLElement;
  private layer = L.layerGroup();
  private nameLayer = L.layerGroup();
  private sectionLayer = L.layerGroup();
  private userLayers = L.layerGroup();
  private blockLayer = L.layerGroup();
  private areaLayer = L.layerGroup();
  /** Thin lines between blocks, only when zoomed in enough to see them. */
  private blockLines = '';
  private plannedLayer = L.layerGroup();
  private banner = h('div', { class: 'map-banner hidden', role: 'status' });
  /** Set by the Plan tool: a click on the map places a hole here. */
  onPlace: ((x: number, y: number) => void) | null = null;
  private lineRenderer: L.Canvas | null = null;
  private shadeCache = new WeakMap<DemLayer, { look: string; url: string }>();
  private tiles: L.TileLayer | null = null;
  private renderer = L.canvas({ padding: 0.3, tolerance: 6 });
  private proj: Projector | null = null;
  private mode: 'geo' | 'local' = 'local';
  basemap: Basemap = 'none';
  private projectId: string | undefined;
  /** Called when section drawing starts or stops, so the ribbon can show it. */
  onDrawing: () => void = () => {};
  private summaryCache = new Map<string, Map<string, number | string | null>>();
  private fitted = false;

  constructor() {
    const nav = (name: IconName, label: string, what: string, fn: () => void) => tip(h('button', { class: 'nav-btn', onclick: fn }, icon(name, 18)), label, what, 'left');
    this.mapEl = h('div', { class: 'leaflet-host' });
    this.el = h('div', { class: 'view plan-view' },
      h('div', { class: 'map-wrap' }, this.mapEl, this.banner,
        h('div', { class: 'nav-stack' }, h('div', { class: 'nav-col' },
          nav('fit', 'Fit', 'Bring everything that is switched on back into view. To move the map, drag with the right button or the wheel.', () => this.fit()),
          nav('plus', 'Zoom in', 'Or scroll up.', () => this.zoom(1)),
          nav('minus', 'Zoom out', 'Or scroll down.', () => this.zoom(-1))))),
      cursor.twin('map', (p) => this.spot(p.x, p.y)),
      h('div', { class: 'map-legend', id: 'plan-legend' }),
    );
    bindPointer(this.mapEl, {
      move: (dx, dy) => this.map?.panBy([-dx, -dy], { animate: false }),
      box: (b) => this.boxSelect(b),
      busy: () => this.busy(),
      menu: (e) => this.onMenu(this.spotAt(e)),
    });
    // Leaflet's own drag is only for fingers.
    const wrap = this.mapEl.parentElement!;
    wrap.addEventListener('mousedown', () => this.map?.dragging.disable(), true);
    wrap.addEventListener('touchstart', () => { if (!this.isDrawing) this.map?.dragging.enable(); }, { capture: true, passive: true });
    state.on('project', () => { this.summaryCache.clear(); this.fitted = false; this.build(); });
    state.on('style', () => { this.summaryCache.clear(); this.draw(); this.drawBlocks(); if (state.mapLayers.some((l) => l.kind === 'points')) this.drawUserLayers(); });
    state.on('selection', () => this.draw());
    state.on('target', () => { if (state.mapLayers.some((l) => l.kind === 'points')) this.drawUserLayers(); this.drawSection(); this.drawAreas(); this.drawPlanned(); this.drawMarks(); });
    state.on('focus', () => {
      const c = state.project?.collars.find((x) => x.holeId === state.selectedHole);
      if (c && this.map && this.mapEl.clientWidth) this.map.panTo(this.toLL(c.x, c.y), { animate: true });
    });
    state.on('section', () => this.drawSection());
    state.on('layers', () => { this.drawUserLayers(); this.drawMarks(); });
    state.on('model', () => { this.drawBlocks(); this.drawMarks(); });
    state.on('level', () => { this.drawBlocks(); this.drawAreas(); });
    state.on('mine', () => { this.drawAreas(); this.drawPlanned(); });
    state.on('tool', () => { this.drawAreas(); this.drawPlanned(); this.syncCursor(); });
    state.on('view', () => this.draw());
    handles.draw = () => this.drawHandles();
    onThemeChange(() => { this.draw(); this.drawSection(); this.drawUserLayers(); this.drawHandles(); });
  }

  private build() {
    // The map background shows its provider where the project is, so it is asked for again in each project.
    if (state.project?.id !== this.projectId) { this.finishOutline(true); this.dropKept(); this.projectId = state.project?.id; this.basemap = 'none'; }
    const crs = state.project?.crs ?? null;
    this.proj = projector(crs);
    const mode = this.proj ? 'geo' : 'local';
    if (!this.map || mode !== this.mode) {
      this.map?.remove();
      this.mode = mode;
      this.map = L.map(this.mapEl, {
        crs: mode === 'geo' ? L.CRS.EPSG3857 : L.CRS.Simple,
        minZoom: mode === 'geo' ? 2 : -12,
        maxZoom: mode === 'geo' ? 21 : 8,
        zoomSnap: 0.25,
        zoomControl: false,
        preferCanvas: true,
        attributionControl: true,
      });
      this.map.attributionControl.setPrefix('');
      L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(this.map);
      // User map layers sit between the basemap and the drill holes.
      this.map.createPane('userImages').style.zIndex = '330';
      this.map.createPane('userLines').style.zIndex = '360';
      this.lineRenderer = L.canvas({ pane: 'userLines', padding: 0.3 });
      this.map.createPane('blocks').style.zIndex = '345';
      const above = this.map.createPane('areas').style;
      above.zIndex = '420';
      above.pointerEvents = 'none'; // only drawn on: it lies over the holes and outlines, which are what gets clicked
      this.userLayers = L.layerGroup().addTo(this.map);
      this.blockLayer = L.layerGroup().addTo(this.map);
      this.areaLayer = L.layerGroup().addTo(this.map);
      this.plannedLayer = L.layerGroup().addTo(this.map);
      this.layer.addTo(this.map);
      this.nameLayer.addTo(this.map);
      this.sectionLayer.addTo(this.map);
      this.handleLayer.addTo(this.map);
      this.heightLayer.addTo(this.map);
      this.markLayer.addTo(this.map);
      this.map.on('mousemove', (e: L.LeafletMouseEvent) => {
        const [x, y] = this.toXY(e.latlng);
        cursor.set({ x, y, z: state.picked ? state.picked.lo : state.topoAt(x, y) }, 'map');
      });
      this.map.on('zoomend', () => {
        for (const [d, apart] of this.dots) d.setRadius(this.dotSize(apart));
        this.fitPlannedNames();
        if (this.linesNow() !== this.blockLines) this.drawBlocks();
        this.clearLabels();
      });
      this.map.on('moveend', () => { this.drawNames(); this.drawHeights(); });
      this.map.on('mouseout', () => cursor.set(null));
      this.bindDrawing(this.map);
      this.tiles = null;
      this.fitted = false;
    }
    if (mode !== 'geo') this.basemap = 'none';
    this.setBasemap(this.basemap);
    this.draw();
    this.drawSection();
    this.drawUserLayers();
    this.drawBlocks();
    this.drawAreas();
    this.drawPlanned();
    this.drawHandles();
    this.syncCursor();
    if (!this.fitted) this.fit();
  }

  private demUrl(d: DemLayer): string {
    const light = isLight(), look = `${light} ${d.plain ? d.color : d.ramp}`;
    const c = this.shadeCache.get(d);
    if (c && c.look === look) return c.url;
    const cv = document.createElement('canvas');
    cv.width = d.nx; cv.height = d.ny;
    cv.getContext('2d')!.putImageData(new ImageData(hillshadeRGBA(d, light), d.nx, d.ny), 0, 0);
    const url = cv.toDataURL('image/png');
    this.shadeCache.set(d, { look, url });
    return url;
  }

  /** DEM (shaded relief), orthophotos and DXF lines the user added. */
  private drawUserLayers() {
    if (!this.map) return;
    this.userLayers.clearLayers();
    for (const l of state.mapLayers) {
      if (!l.visible) continue;
      if (l.kind === 'dem' || l.kind === 'image') {
        const b = l.kind === 'dem' ? [l.ox - l.dx / 2, l.oy - l.dy / 2, l.ox + (l.nx - 0.5) * l.dx, l.oy + (l.ny - 0.5) * l.dy] : [l.minX, l.minY, l.maxX, l.maxY];
        const url = l.kind === 'dem' ? this.demUrl(l) : l.dataUrl;
        new GroundImage(url, this.corners(b), { pane: 'userImages', opacity: l.opacity, interactive: false }).addTo(this.userLayers);
      } else if (l.kind === 'lines') this.drawLines(l);
      else this.drawSamples(l);
    }
  }

  private drawSamples(l: PointsLayer) {
    const colour = state.sampleColour(l), edge = cssVar('--c-collar-edge'), sel = state.isTarget('layer', l.id) && !state.partsOf(l.id).length, radius = 4 * (l.size ?? 1), named = l.names && l.rows.length <= 2000;
    for (const [row, r] of l.rows.entries()) {
      const m = L.circleMarker(this.toLL(r.x, r.y), { renderer: this.renderer, radius, color: sel ? cssVar('--c-hl') : edge, weight: sel ? 1.8 : 0.7, opacity: l.opacity, fillColor: colour(r) ?? PLAIN, fillOpacity: l.opacity });
      m.bindTooltip(() => `<b>${esc(r.name || l.name)}</b>${sampleRows(l, r).slice(0, 12).map(([k, v]) => `<br>${esc(k)}: ${esc(v)}`).join('')}`, { direction: 'top', offset: [0, -5] });
      m.on('click', (e) => { if (this.isDrawing || this.poly) return; L.DomEvent.stop(e); state.pick({ kind: 'layer', id: l.id }, e.originalEvent.shiftKey, { id: l.id, row }); });
      m.addTo(this.userLayers);
      if (named && r.name) L.marker(this.toLL(r.x, r.y), { icon: L.divIcon({ className: 'hole-label', html: esc(r.name), iconSize: [0, 0], iconAnchor: [-6, 6] }), interactive: false, keyboard: false }).addTo(this.userLayers);
    }
    this.drawHeights();
  }

  private markLayer = L.layerGroup();
  /** Marks over what is selected in CAD files, samples and block models. */
  private drawMarks() {
    this.markLayer.clearLayers();
    if (!this.map) return;
    const color = cssVar('--c-hl'), base = { pane: 'areas', color, interactive: false };
    for (const t of state.targets) {
      if (t.kind === 'model') {
        const g = state.models.find((m) => m.id === t.id && m.visible)?.result?.grid, at = state.partsOf(t.id)[0]?.at;
        if (!g || !at) continue;
        const [u, v] = toGrid(g, at[0], at[1]), i = Math.floor((u - g.ox) / g.dx + 0.5), j = Math.floor((v - g.oy) / g.dy + 0.5);
        L.polygon([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]].map(([a, b]) => { const [x, y] = fromGrid(g, g.ox + (i + a) * g.dx, g.oy + (j + b) * g.dy); return this.toLL(x, y); }), { ...base, weight: 3, fill: false }).addTo(this.markLayer);
      }
      const l = t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id && q.visible) : undefined, parts = l ? state.partsOf(l.id) : [];
      if (l?.kind === 'points') for (const p of parts) { const q = l.rows[p.row ?? -1]; if (q) L.circleMarker(this.toLL(q.x, q.y), { ...base, radius: 4 * (l.size ?? 1) + 4, weight: 3, fill: false }).addTo(this.markLayer); }
      if (l?.kind !== 'lines') continue;
      const items = itemsOfAll(l, parts).filter((k) => !l.hiddenGroups?.includes(l.group[k])), lines: L.LatLng[][] = [], faces: L.LatLng[][] = [];
      if (items.length > 20000) continue; // the whole of a large file: its row in the list says it is selected
      for (const k of items) {
        const pts: Pt[] = [];
        for (let i = l.starts[k]; i < l.starts[k + 1]; i++) pts.push([l.xyz[3 * i], l.xyz[3 * i + 1]]);
        if (l.kinds[k] === 2) { if (pts.reduce((s, q, i) => { const n = pts[(i + 1) % pts.length]; return s + (q[0] - pts[0][0]) * (n[1] - pts[0][1]) - (n[0] - pts[0][0]) * (q[1] - pts[0][1]); }, 0) < 0) pts.reverse(); faces.push(pts.map(([x, y]) => this.toLL(x, y))); } // all the same way round, so that faces over each other do not cancel out
        else lines.push([...pts, ...(l.kinds[k] === 1 ? [pts[0]] : [])].map(([x, y]) => this.toLL(x, y)));
      }
      if (faces.length && !(l.pit && lines.length)) L.polygon(faces.map((f) => [f]), { ...base, weight: 1, opacity: 0.6, fill: true, fillOpacity: 0.3, fillRule: 'nonzero' }).addTo(this.markLayer);
      if (lines.length) L.polyline(lines, { ...base, weight: 4 }).addTo(this.markLayer);
    }
  }

  private heightLayer = L.layerGroup();
  /** The level of the main contours, once on each line, as many as fit. */
  private drawHeights() {
    this.heightLayer.clearLayers();
    const w = this.window(), map = this.map;
    if (!map || !w) return;
    const spots: { x: number; y: number; text: string; at: L.LatLng; long: number }[] = [];
    for (const l of state.mapLayers) if (l.kind === 'lines' && l.heights && l.visible) for (let k = 0; k < l.starts.length - 1; k++) {
      if (l.group[k] !== 1 || l.hiddenGroups?.includes(1)) continue;
      // Beside the corner nearest to the middle of the screen, among those that are on it.
      let best = -1, off = Infinity, on = 0;
      for (let i = l.starts[k]; i < l.starts[k + 1]; i++) { const x = l.xyz[3 * i], y = l.xyz[3 * i + 1]; if (x < w[0] || x > w[2] || y < w[1] || y > w[3]) continue; on++; const d = Math.hypot(x - (w[0] + w[2]) / 2, y - (w[1] + w[3]) / 2); if (d < off) { off = d; best = i; } }
      if (best < 0) continue;
      const at = this.toLL(l.xyz[3 * best], l.xyz[3 * best + 1]), q = map.latLngToContainerPoint(at);
      spots.push({ x: q.x, y: q.y, text: r2(l.xyz[3 * best + 2]), at, long: on });
    }
    spots.sort((a, b) => b.long - a.long);
    freeLabels(spots).forEach((ok, i) => { if (ok) L.marker(spots[i].at, { icon: L.divIcon({ className: 'height-label', html: spots[i].text, iconSize: [0, 0] }), interactive: false, keyboard: false }).addTo(this.heightLayer); });
  }

  /** Many faces would be all lines, and a design is read from its crests, toes and ramp. */
  private facesShown(l: LinesLayer): boolean {
    let faces = 0;
    for (let k = 0; k < l.kinds.length; k++) if (l.kinds[k] === 2) faces++;
    return faces > 0 && faces <= 6000 && !l.pit;
  }
  private drawLines(l: LinesLayer) {
    const n = l.starts.length - 1, drawFaces = this.facesShown(l);
    const byGroup = new Map<number, L.LatLng[][]>();
    for (let k = 0; k < n; k++) {
      if ((l.kinds[k] === 2 && !drawFaces) || l.hiddenGroups?.includes(l.group[k])) continue;
      const pts: L.LatLng[] = [];
      for (let i = l.starts[k]; i < l.starts[k + 1]; i++) pts.push(this.toLL(l.xyz[3 * i], l.xyz[3 * i + 1]));
      if (l.kinds[k] !== 0) pts.push(pts[0]);
      let arr = byGroup.get(l.group[k]);
      if (!arr) byGroup.set(l.group[k], (arr = []));
      arr.push(pts);
    }
    for (const [g, lines] of byGroup) {
      L.polyline(lines, { renderer: this.lineRenderer ?? undefined, color: l.groupColors[g], weight: drawFaces ? 0.8 : 1.6, opacity: (drawFaces ? 0.55 : 0.95) * l.opacity, interactive: false }).addTo(this.userLayers);
    }
  }

  /** Online backgrounds need a coordinate system. */
  get canBasemap(): boolean { return this.mode === 'geo'; }

  setBasemap(b: Basemap) {
    this.basemap = b;
    if (!this.map) return;
    if (this.tiles) { this.tiles.remove(); this.tiles = null; }
    if (b === 'imagery') {
      this.tiles = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 21, maxNativeZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
    } else if (b === 'osm') {
      this.tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors' });
    }
    this.tiles?.addTo(this.map).bringToBack();
    this.mapEl.classList.toggle('no-basemap', b === 'none');
  }

  /** North-west, north-east and south-west corners of a box of ground. */
  private corners(b: number[]): [L.LatLng, L.LatLng, L.LatLng] { return [this.toLL(b[0], b[3]), this.toLL(b[2], b[3]), this.toLL(b[0], b[1])]; }

  toLL(x: number, y: number): L.LatLng {
    if (this.proj) {
      const [lat, lon] = this.proj.toLatLon(x, y);
      return L.latLng(lat, lon);
    }
    return L.latLng(y, x);
  }

  toXY(ll: L.LatLng): [number, number] {
    if (this.proj) return this.proj.fromLatLon(ll.lat, ll.lng);
    return [ll.lng, ll.lat];
  }

  zoom(d: number) { this.map?.setZoom(this.map.getZoom() + d); }

  fit(e = state.shownExtent()) {
    if (!this.map || this.poly) return;
    if (!this.mapEl.clientWidth || !this.mapEl.clientHeight) { this.fitted = false; return; }
    this.map.invalidateSize();
    if (!e) { // nothing in the project yet: an open sheet to look at and draw on
      if (this.mode === 'geo') this.map.setView(this.toLL(500000, 0), 5); else this.map.fitBounds(L.latLngBounds([0, 0], [1000, 1000]));
      this.fitted = true;
      return;
    }
    const pad = Math.max(20, Math.max(e.maxX - e.minX, e.maxY - e.minY) * 0.05);
    this.map.fitBounds(L.latLngBounds(this.toLL(e.minX - pad, e.minY - pad), this.toLL(e.maxX + pad, e.maxY + pad)));
    this.fitted = true;
    this.drawNames(); // the first fit ends before the map counts as placed
  }

  /** Ground on screen: min x, min y, max x, max y. Null before the map was ever shown. */
  window(): [number, number, number, number] | null {
    if (!this.map || !this.fitted) return null;
    const s = this.map.getSize(), a = this.toXY(this.map.containerPointToLatLng([0, s.y])), b = this.toXY(this.map.containerPointToLatLng([s.x, 0]));
    return s.x && s.y ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] : null;
  }

  private wanted: [number, number, number, number] | null = null;
  /** Show this ground the next time the map is drawn, as `window` gave it. */
  aim(w: [number, number, number, number]) { this.wanted = w; }
  private useWanted() {
    const w = this.wanted, now = this.window();
    if (!w || !now || !this.map || this.poly) return;
    this.wanted = null;
    const step = -Math.log2(Math.max((w[2] - w[0]) / (now[2] - now[0]), (w[3] - w[1]) / (now[3] - now[1]))), zoom = Math.floor((this.map.getZoom() + step) * 4 + 0.05) / 4;
    this.map.setView(this.toLL((w[0] + w[2]) / 2, (w[1] + w[3]) / 2), zoom, { animate: false });
  }

  /** Pixels of a place on the map. */
  private spot = (x: number, y: number): [number, number] | null => { if (!this.map) return null; const q = this.map.latLngToContainerPoint(this.toLL(x, y)); return [q.x, q.y]; };
  /** Bring a hole into view, only when it is outside it. */
  reveal(holeId: string) {
    const c = state.project?.collars.find((x) => x.holeId === holeId), q = c && this.spot(c.x, c.y), m = 24;
    if (c && q && (q[0] < m || q[1] < m || q[0] > this.mapEl.clientWidth - m || q[1] > this.mapEl.clientHeight - m)) this.map!.panTo(this.toLL(c.x, c.y), { animate: true });
  }

  invalidate() {
    if (!this.map) { this.build(); this.useWanted(); return; }
    this.map.invalidateSize();
    if (!this.fitted) this.fit();
    this.useWanted();
  }

  /** One value per hole for collar colouring: best 10 m composite, or dominant category. */
  private summary(ref: string): Map<string, number | string | null> {
    let m = this.summaryCache.get(ref);
    if (m) return m;
    m = new Map();
    const f = state.field(ref);
    if (f && state.project) {
      for (const c of state.project.collars) {
        const rows = state.rowsFor(ref, c.holeId);
        if (!rows.length) { m.set(c.holeId, null); continue; }
        if (f.kind === 'numeric') {
          const comp = compositeNumeric(rows, f.column, 10, 0.3);
          let best: number | null = null;
          for (const cp of comp) if (best === null || cp.value > best) best = cp.value;
          if (best === null) for (const r of rows) { const v = toNumber(r.values[f.column]); if (v !== null && (best === null || v > best)) best = v; }
          m.set(c.holeId, best);
        } else {
          const acc = new Map<string, number>();
          for (const r of rows) { const v = r.values[f.column]; if (v !== null && v !== undefined) acc.set(String(v), (acc.get(String(v)) ?? 0) + r.to - r.from); }
          let best: string | null = null, bw = 0;
          for (const [k, w] of acc) if (w > bw) { bw = w; best = k; }
          m.set(c.holeId, best);
        }
      }
    }
    this.summaryCache.set(ref, m);
    return m;
  }

  draw() {
    if (!this.map) return;
    this.layer.clearLayers();
    this.drawNames();
    const p = state.project;
    if (!p || !state.holesVisible()) return;
    const ref = state.holeField;
    const f = state.field(ref);
    const sum = ref ? this.summary(ref) : null;
    for (const c of state.shownCollars()) {
      const path = state.paths.get(c.holeId), close = state.isClose(c);
      if (!path) continue;
      const sel = state.holeSel(c.holeId);
      // Trace (projected)
      const pts: L.LatLng[] = [];
      for (let i = 0; i < path.md.length; i += Math.max(1, Math.floor(path.md.length / 60))) pts.push(this.toLL(path.x[i], path.y[i]));
      pts.push(this.toLL(path.x[path.md.length - 1], path.y[path.md.length - 1]));
      const horiz = Math.hypot(path.x[path.md.length - 1] - path.x[0], path.y[path.md.length - 1] - path.y[0]);
      if (sel) L.polyline(pts.length > 1 ? pts : [pts[0], pts[0]], { renderer: this.renderer, color: cssVar('--c-hl'), weight: 14, opacity: 0.35, lineCap: 'round', interactive: false }).addTo(this.layer);
      if (horiz > 1) {
        L.polyline(pts, { renderer: this.renderer, color: sel ? cssVar('--c-hl') : cssVar('--c-hole'), weight: sel ? 2.5 : 1.2, opacity: 0.9, interactive: false }).addTo(this.layer);
        if (ref && f) {
          // Coloured intervals, merged where colour is unchanged
          const rows = state.rowsFor(ref, c.holeId);
          let run: L.LatLng[] = [];
          let runCol = '', end = -Infinity;
          const flush = () => { if (run.length > 1 && runCol) L.polyline(run, { renderer: this.renderer, color: runCol, weight: 5, opacity: 0.95, interactive: false, lineCap: 'butt' }).addTo(this.layer); };
          for (const r of rows) {
            const col = state.colorOf(ref, r.values[f.column]);
            const hex = col ? rgbToHex(col) : '';
            const a = positionAt(path, r.from), b = positionAt(path, r.to);
            if (hex !== runCol || r.from > end + 0.01) { // ground nobody sampled stays bare
              flush(); run = [this.toLL(a.x, a.y)]; runCol = hex;
            }
            run.push(this.toLL(b.x, b.y)); end = r.to;
          }
          flush();
        }
      }
      const v = sum?.get(c.holeId) ?? null;
      const col = ref ? state.colorOf(ref, v) : null;
      const m = L.circleMarker(this.toLL(c.x, c.y), {
        renderer: this.renderer,
        radius: sel ? 8 : close ? 3.5 : 5,
        color: sel ? cssVar('--c-hl') : cssVar('--c-collar-edge'),
        weight: sel ? 4 : close ? 0.8 : 1.2,
        fillColor: col ? rgbToHex(col) : '#9aa4b2',
        fillOpacity: 1,
      });
      const valTxt = v === null ? 'no data' : typeof v === 'number' ? `${f?.kind === 'numeric' ? 'best 10 m: ' : ''}${v.toFixed(3)} ${f?.unit ?? ''}` : v;
      m.bindTooltip(`<b>${esc(c.holeId)}</b><br>${esc(c.depth)} m · az ${esc(c.azimuth ?? '–')} / dip ${esc(c.dip ?? '–')}<br>${f ? esc(f.column) + ': ' + esc(String(valTxt)) : ''}`, { direction: 'top', offset: [0, -6] });
      m.on('click', (e) => { if (this.isDrawing || this.poly) return; L.DomEvent.stop(e); state.pick({ kind: 'hole', id: c.holeId }, e.originalEvent.shiftKey); });
      m.addTo(this.layer);
    }
  }

  /** Hole names, as many as fit without covering each other; zooming in brings out the rest. Picked holes come first; close-spaced ones come last and never cover their neighbours. */
  private drawNames() {
    this.nameLayer.clearLayers();
    const w = this.window();
    if (!this.map || !this.fitted || !w || !state.project || !state.showLabels || !state.holesVisible()) return;
    const map = this.map, rank = (c: Collar) => (state.holeSel(c.holeId) ? 0 : state.isClose(c) ? 2 : 1);
    const holes = state.shownCollars().filter((c) => state.paths.has(c.holeId)).map((c) => ({ c, r: rank(c) })).sort((a, b) => a.r - b.r);
    const free = freeLabels(holes.map(({ c, r }) => { const q = map.latLngToContainerPoint(this.toLL(c.x, c.y)); return { x: q.x, y: q.y, text: c.holeId, shy: r === 2 }; }));
    const at = this.mapEl.getBoundingClientRect(), kept = [...this.mapEl.querySelectorAll<HTMLElement>('.area-label span')].filter((e) => e.style.visibility !== 'hidden').map((e) => e.getBoundingClientRect());
    const under = (c: Collar) => { const q = map.latLngToContainerPoint(this.toLL(c.x, c.y)), x = q.x + at.left, y = q.y + at.top; return kept.some((k) => x < k.right && x + 13 + c.holeId.length * 7.5 > k.left && y - 9 < k.bottom && y + 9 > k.top); };
    holes.forEach(({ c, r }, i) => {
      if (r && (!free[i] || (kept.length && under(c))) || c.x < w[0] || c.x > w[2] || c.y < w[1] || c.y > w[3]) return;
      L.marker(this.toLL(c.x, c.y), {
        icon: L.divIcon({ className: 'hole-label' + (r ? '' : ' sel'), html: esc(c.holeId), iconSize: [0, 0], iconAnchor: [-7, 6] }),
        interactive: false,
        keyboard: false,
      }).addTo(this.nameLayer);
    });
  }

  /** Width of one block on screen; 0 before the map has a position. */
  private blockPx(g: GridDef): number {
    if (!this.map || !this.fitted) return 0;
    return this.map.latLngToContainerPoint(this.toLL(g.ox, g.oy)).distanceTo(this.map.latLngToContainerPoint(this.toLL(g.ox + g.dx, g.oy)));
  }

  /** Which of the shown models have blocks large enough on screen for lines between them. */
  private linesNow(): string { return state.shownModels.filter((m) => this.blockPx(m.result!.grid) >= 9).map((m) => m.id).join(); }
  /** Blocks of the shown models at the level picked on the ladder. The leading one lies on top. */
  private drawBlocks() {
    this.blockLayer.clearLayers();
    if (!this.map) return;
    this.blockLines = this.linesNow();
    for (const m of state.shownModels) {
      const lines = this.blockPx(m.result!.grid) >= 9, im = levelImage(drawn(m), state.mapRl, lines);
      if (im) new GroundImage(im.url, this.corners(im.bounds), { pane: 'blocks', opacity: 0.88, interactive: false, className: lines ? '' : 'block-image' }).addTo(this.blockLayer);
    }
  }

  private drawAreas() {
    this.areaLayer.clearLayers();
    if (!this.map) return;
    const set = state.areas.some((a) => a.dig) ? digSetup() : undefined;
    state.areas.forEach((a, i) => {
      if (a.hidden) return;
      const here = !state.picked || !!areaRange(a, state.picked); // an area above or below the picked level is only a faint dashed line
      const sel = state.isTarget('area', a.id);
      if (a.dig && !here && !sel) return; // blocks of other flitches would only be in the way
      const own = digColour(a, set);
      if (own) L.polygon(a.outline.map(([x, y]) => this.toLL(x, y)), { pane: 'areas', color: cssVar('--c-area'), weight: sel ? 8 : 6, opacity: 0.9, fill: false, interactive: false }).addTo(this.areaLayer);
      const pick = (e: L.LeafletMouseEvent) => { if (this.busy()) return; L.DomEvent.stop(e); state.pick({ kind: 'area', id: a.id }, e.originalEvent.shiftKey); };
      L.polygon(a.outline.map(([x, y]) => this.toLL(x, y)), { pane: 'areas', color: own && !sel ? own : cssVar(sel ? '--c-hl' : '--c-area'), weight: here ? (sel ? 3.5 : own ? 3 : 2) : 1.5, dashArray: here ? undefined : '3 6', opacity: here ? 1 : 0.6, fill: true, fillOpacity: !here ? 0 : sel ? 0.12 : own ? 0.1 : 0.03, interactive: false }).addTo(this.areaLayer);
      // A wide unseen edge makes the outline easy to click without covering the holes inside it.
      L.polyline([...a.outline, a.outline[0]].map(([x, y]) => this.toLL(x, y)), { renderer: this.renderer, weight: 12, opacity: 0.001 }).on('click', pick).addTo(this.areaLayer).bringToBack();
      if (a.dig && !state.picked && !sel) return; // on all levels at once the names would lie over each other
      const [x, y] = labelPoint(a.outline);
      L.marker(this.toLL(x, y), { icon: L.divIcon({ className: `area-label${here ? '' : ' away'}${sel ? ' sel' : ''}`, html: `<span>${esc(a.name)}<small>${esc(a.dig ? digLine(a, set) : here ? state.digName(i) : `RL ${r2(a.lo!)} to ${r2(a.hi!)}`)}</small></span>`, iconSize: [0, 0] }), keyboard: false, bubblingMouseEvents: true }).on('click', pick).addTo(this.areaLayer);
    });
    this.clearLabels();
    this.drawNames(); // names of holes make room for them
  }

  /** Labels of outlines never lie over each other: the selected one stays, then those made first. */
  private clearLabels() {
    const taken: DOMRect[] = [];
    for (const el of [...this.mapEl.querySelectorAll<HTMLElement>('.area-label span')].sort((a, b) => Number(b.parentElement!.classList.contains('sel')) - Number(a.parentElement!.classList.contains('sel')))) {
      el.style.visibility = '';
      const r = el.getBoundingClientRect();
      if (taken.some((q) => r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top)) el.style.visibility = 'hidden'; else taken.push(r);
    }
  }

  /** Corners of the outline a tool is working on. While one is dragged only its own lines are redrawn. */
  private drawHandles() {
    if (this.pulling) return;
    this.handleLayer.clearLayers();
    const q = handles.now, map = this.map;
    if (!map || !q) return;
    const pts = q.outline.map((p): Pt => [...p]), closed = () => [...pts, pts[0]].map(([x, y]) => this.toLL(x, y)), round = (ll: L.LatLng): Pt => { const [x, y] = this.toXY(ll); return [Math.round(x * 100) / 100, Math.round(y * 100) / 100]; };
    const line = L.polyline(closed(), { pane: 'areas', color: cssVar('--c-area'), weight: 2.5, interactive: false }).addTo(this.handleLayer);
    let start: Pt | null = q.start && [...q.start];
    const mark = (at: Pt, cls: string, title: string, size: number, text = '') => L.marker(this.toLL(at[0], at[1]), { draggable: true, zIndexOffset: 2000, keyboard: false, title, icon: L.divIcon({ className: `sec-handle shape ${cls}`, html: text, iconSize: [size, size] }) }).addTo(this.handleLayer);
    const pull = (m: L.Marker, to: (p: Pt) => void) => {
      m.on('dragstart', () => { this.pulling = true; });
      m.on('drag', () => { const p = round(m.getLatLng()); to(p); line.setLatLngs(closed()); this.say(`E ${p[0].toFixed(1)}   N ${p[1].toFixed(1)}`); handles.now?.change(pts.map((c): Pt => [...c]), start, false); });
      m.on('dragend', () => { this.pulling = false; this.say(null); handles.now?.change(pts.map((c): Pt => [...c]), start, true); });
      m.on('click', (e) => L.DomEvent.stop(e));
    };
    pts.forEach((p, i) => {
      const m = mark(p, '', 'Drag to move this corner. Double-click to remove it.', 14);
      pull(m, (to) => { pts[i] = to; });
      m.on('dblclick', (e) => { L.DomEvent.stop(e); if (pts.length < 4) { toast('An outline needs at least three corners', 'info'); return; } handles.now?.change(pts.filter((_, k) => k !== i), start, true); });
      const n = pts[(i + 1) % pts.length], mid = mark([(p[0] + n[0]) / 2, (p[1] + n[1]) / 2], 'mid', 'Drag to add a corner here', 9);
      let own = -1;
      mid.on('dragstart', () => { own = i + 1; pts.splice(own, 0, round(mid.getLatLng())); });
      pull(mid, (to) => { pts[own] = to; });
    });
    if (start) pull(mark(start, 'ramp', 'Drag along the outline: the ramp starts here', 18, 'R'), (to) => { start = to; });
  }
  private pulling = false;
  private handleLayer = L.layerGroup();

  private dots: [L.CircleMarker, number][] = [];
  private dotSize(apart: number) {
    if (!this.fitted) return 1; // no scale yet: the first view sets it
    const m = this.map!, c = m.getCenter(), [x, y] = this.toXY(c), px = m.latLngToContainerPoint(c).distanceTo(m.latLngToContainerPoint(this.toLL(x + 100, y))) / 100; return Math.max(0.8, Math.min(6, apart * px * 0.25));
  }
  private drawPlanned() {
    this.plannedLayer.clearLayers();
    this.dots = []; this.plannedNames = [];
    if (!this.map || !state.showPlanned) return;
    const editable = state.tool === 'plan', labels = state.planned.length <= 150, burden = new Map((state.project?.blasts ?? []).map((b) => [b.id, Math.min(b.burden, b.spacing)]));
    for (const p of state.planned) {
      const sel = p.id === state.selectedPlanned || state.isTarget('planned', p.id);
      // Hundreds of blast holes stand close together: dots that never touch each other.
      const apart = p.blast ? burden.get(p.blast) : undefined;
      if (apart && !sel) {
        const dot = L.circleMarker(this.toLL(p.x, p.y), { pane: 'areas', radius: this.dotSize(apart), stroke: false, fillColor: p.color, fillOpacity: 1, bubblingMouseEvents: false }).addTo(this.plannedLayer);
        this.dots.push([dot, apart]);
        dot.bindTooltip(`${p.name}, ${p.depth} m`);
        dot.on('click', (e) => { if (this.poly || this.isDrawing || this.onPlace) { this.map?.fire('click', e); return; } state.pick({ kind: 'planned', id: p.id }, e.originalEvent.shiftKey); });
        continue;
      }
      const toe = plannedToe(p);
      const trace = Math.hypot(toe[0] - p.x, toe[1] - p.y) > 0.5 ? L.polyline([this.toLL(p.x, p.y), this.toLL(toe[0], toe[1])], { pane: 'areas', color: p.color, weight: 2.5, dashArray: '5 4', interactive: false }).addTo(this.plannedLayer) : null;
      const m = L.marker(this.toLL(p.x, p.y), {
        draggable: editable, keyboard: false, bubblingMouseEvents: true, title: `${p.name} · level ${p.z} m · ${p.depth} m deep · dip ${p.dip} · azimuth ${p.azimuth}`,
        icon: L.divIcon({ className: `planned-hole${sel ? ' sel' : ''}`, html: `<i style="background:${esc(p.color)}"></i>${labels || sel ? `<b>${esc(p.name)}${editable ? ` <small>${p.z.toFixed(1)} m</small>` : ''}</b>` : ''}`, iconSize: [18, 18], iconAnchor: [9, 9] }),
      });
      m.on('click', (e) => { if (this.poly || this.isDrawing) return; L.DomEvent.stop(e); state.pick(sel && !e.originalEvent.shiftKey ? null : { kind: 'planned', id: p.id }, e.originalEvent.shiftKey); });
      m.on('drag', () => {
        const [x, y] = this.toXY(m.getLatLng());
        this.say(`${p.name}   E ${x.toFixed(1)}   N ${y.toFixed(1)}`);
        trace?.setLatLngs([this.toLL(x, y), this.toLL(x + toe[0] - p.x, y + toe[1] - p.y)]);
      });
      m.on('dragend', () => {
        const [x, y] = this.toXY(m.getLatLng());
        // Dragging one of several selected holes moves them all.
        const dx = x - p.x, dy = y - p.y, all = state.planned.filter((q) => state.isTarget('planned', q.id)), group = all.length > 1 && all.includes(p) ? all : [p];
        for (const q of group) { q.x = Math.round((q.x + dx) * 100) / 100; q.y = Math.round((q.y + dy) * 100) / 100; }
        if (group.length === 1) state.pick({ kind: 'planned', id: p.id });
        this.say(null);
        state.emit('mine');
      });
      m.addTo(this.plannedLayer);
      const b = m.getElement()?.querySelector('b');
      if (b) this.plannedNames.push({ b, m, sel, text: b.textContent ?? '' });
    }
    this.fitPlannedNames();
  }
  private plannedNames: { b: HTMLElement; m: L.Marker; sel: boolean; text: string }[] = [];
  /** Names of planned holes, as many as fit without covering each other. Selected holes come first. */
  private fitPlannedNames() {
    if (!this.map) return;
    const l = [...this.plannedNames].sort((a, b) => Number(b.sel) - Number(a.sel)), map = this.map;
    const free = freeLabels(l.map((q) => { const p = map.latLngToContainerPoint(q.m.getLatLng()); return { x: p.x, y: p.y, text: q.text, shy: true }; }));
    l.forEach((q, i) => { q.b.hidden = !free[i] && !(q.sel && l.filter((k) => k.sel).length === 1); });
  }

  /** Leave the placing mode; set by the shell. */
  onStopPlacing: () => void = () => {};
  /** Message over the map, always with a button to get out. With nothing to say it falls back to the placing hint. */
  private say(t: string | null, ...out: [string, () => void][]) {
    if (!t && !this.poly && !this.isDrawing && this.onPlace && state.tool === 'plan') { t = 'Click the map to place holes.'; out = [['Done', () => this.onStopPlacing()]]; }
    this.banner.classList.toggle('hidden', !t);
    this.banner.replaceChildren(t ?? '', ...out.map(([label, fn]) => h('button', { class: 'btn small', onclick: fn }, label)));
  }

  /** Crosshair while a click would do something. */
  syncCursor() {
    if (!this.poly && !this.isDrawing) this.say(null);
    this.mapEl.classList.toggle('placing', !!this.poly || (!!this.onPlace && state.tool === 'plan'));
  }

  // ---------- Outline drawing ----------
  private poly: { pts: Pt[]; /** Outlines whose corners and edges are taken hold of. */ snap?: Pt[][]; line: L.Polyline; dots: L.LayerGroup; done: (p: Pt[] | null) => void; /** A line instead of an outline. */ path?: { most: number; keep: boolean; say: (p: Pt[]) => string } } | null = null;
  /** A measured line that stays on the map until it is closed. */
  private kept: { line: L.Polyline; dots: L.LayerGroup } | null = null;

  private dropKept() { this.kept?.line.remove(); this.kept?.dots.remove(); this.kept = null; }

  /** Click along a line. `say` writes the message over the map as it grows; it ends by itself after `most` points. */
  private drawPath(path: { most: number; keep: boolean; say: (p: Pt[]) => string }): Promise<Pt[] | null> {
    const out = this.drawOutline();
    if (this.poly) { this.poly.path = path; this.sayPath(this.poly.pts); this.onDrawing(); }
    return out;
  }
  private sayPath(p: Pt[]) { this.say(this.poly!.path!.say(p), ['Finish', () => this.finishOutline(false)], ['Cancel', () => this.finishOutline(true)]); }

  /** From one point to another, for moving things by eye. */
  pickMove(): Promise<Pt[] | null> {
    return this.drawPath({ most: 2, keep: false, say: (p) => (p.length ? `Click where that point should go.   ${lineText(p)}` : 'Click a point to move from.') });
  }

  get measuring(): boolean { return !!this.poly?.path?.keep; }
  async measure() {
    if (this.measuring) { this.finishOutline(true); return; }
    const p = await this.drawPath({ most: Infinity, keep: true, say: (q) => (q.length ? lineText(q) : 'Click two or more points to measure between them. Press Enter to finish.') });
    if (!p) return;
    const ground = p.map(([x, y]): P3 => [x, y, state.topoAt(x, y)]), l = leg(ground[0], ground[ground.length - 1]);
    this.say(`${lineText(p)}   Ground ${l.rise >= 0 ? 'rises' : 'falls'} ${Math.abs(l.rise).toFixed(1)} m${l.percent === null ? '' : `, slope ${Math.abs(l.slope).toFixed(1)}° (${Math.abs(l.percent).toFixed(1)}%)`}`, ['Measure again', () => void this.measure()], ['Close', () => { this.dropKept(); this.say(null); }]);
  }


  /** Click corner by corner; Enter, double-click or a click on the first corner closes the outline. `under`: outlines to show meanwhile. */
  drawOutline(under: Pt[][] = [], snap = false): Promise<Pt[] | null> {
    this.finishOutline(true);
    this.dropKept();
    if (!this.map) return Promise.resolve(null);
    if (this.isDrawing) this.stopDraw();
    const map = this.map;
    map.doubleClickZoom.disable();
    const guides = L.layerGroup(under.map((o) => L.polygon(o.map(([x, y]) => this.toLL(x, y)), { pane: 'areas', color: cssVar('--c-area'), weight: 1.5, dashArray: '3 6', fill: false, interactive: false }))).addTo(map);
    return new Promise((done) => {
      this.poly = { pts: [], snap: snap ? under : undefined, line: L.polyline([], { pane: 'areas', color: cssVar('--c-area'), weight: 2.5, dashArray: '6 4', interactive: false }).addTo(map), dots: L.layerGroup().addTo(map), done: (o) => { guides.remove(); done(o); } };
      this.say(`Click the corners of the outline. Press Enter or click the first corner to finish. Delete takes back a corner.${snap && under.length ? ' Corners snap to the blocks beside.' : ''}`, ['Finish', () => this.finishOutline(false)], ['Cancel', () => this.finishOutline(true)]);
      this.syncCursor();
    });
  }

  private addCorner(ll: L.LatLng) {
    const d = this.poly, map = this.map;
    if (!d || !map) return;
    const px = map.latLngToContainerPoint(ll);
    const near = (q: Pt) => map.latLngToContainerPoint(this.toLL(q[0], q[1])).distanceTo(px);
    if (!d.path && d.pts.length >= 3 && near(d.pts[0]) < 12) { this.finishOutline(false); return; }
    if (d.pts.length && near(d.pts[d.pts.length - 1]) < 4) return; // second click of a double-click
    let [x, y] = this.toXY(ll);
    if (d.snap) { const q = this.toXY(map.containerPointToLatLng([px.x + 10, px.y])), hold = snapTo([x, y], d.snap, Math.hypot(q[0] - x, q[1] - y)); if (hold) [x, y] = hold; }
    d.pts.push([Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
    L.circleMarker(this.toLL(x, y), { pane: 'areas', radius: d.pts.length === 1 ? 7 : 4, color: cssVar('--c-area'), fillColor: cssVar('--bg-2'), fillOpacity: 1, weight: 2, interactive: false }).addTo(d.dots);
    d.line.setLatLngs(d.pts.map((q) => this.toLL(q[0], q[1])));
    if (d.path && d.pts.length >= d.path.most) this.finishOutline(false); else if (d.path) this.sayPath(d.pts);
  }

  /** Take back the last corner. */
  private dropCorner() {
    const d = this.poly, last = d?.dots.getLayers().pop();
    if (!d || !last) return;
    d.pts.pop();
    d.dots.removeLayer(last);
    d.line.setLatLngs(d.pts.map((q) => this.toLL(q[0], q[1])));
  }

  /** Everything shown on the map that the box takes. */
  private boxSelect(b: Box) {
    const map = this.map, p = state.project;
    if (!map || !p) return;
    const at = (x: number, y: number): [number, number] => { const q = map.latLngToContainerPoint(this.toLL(x, y)); return [q.x, q.y]; };
    const out: Target[] = [];
    for (const c of state.shownCollars()) {
      const t = state.paths.get(c.holeId), n = t ? t.md.length - 1 : 0;
      // A hole is taken whole by its collar; a right-to-left box also takes holes whose trace it crosses.
      if (boxTakes(b, b.touch && t ? [at(c.x, c.y), at(t.x[n >> 1], t.y[n >> 1]), at(t.x[n], t.y[n])] : [at(c.x, c.y)])) out.push({ kind: 'hole', id: c.holeId });
    }
    if (state.showPlanned) for (const q of state.planned) if (boxTakes(b, [at(q.x, q.y)])) out.push({ kind: 'planned', id: q.id });
    for (const a of state.shownAreas) if (boxTakes(b, [...a.outline, a.outline[0]].map(([x, y]) => at(x, y)))) out.push({ kind: 'area', id: a.id });
    if (state.section && boxTakes(b, this.sectionEnds(state.section).map(([x, y]) => at(x, y)))) out.push({ kind: 'section' });
    state.setTargets(b.add ? [...state.targets, ...out.filter((t) => !state.isTarget(t.kind, 'id' in t ? t.id : undefined))] : out, b.add ? state.parts : []);
  }

  /** Set by the shell: a right-click that did not move. */
  onMenu: (s: Spot) => void = () => {};
  /** What is under the pointer, and where that is in the ground. The nearest thing within reach counts, small things before large ones. */
  /** What is meant by a click here. `only`: leave out blocks and the ground, as with Shift. */
  private spotAt(e: MouseEvent, only = false): Spot {
    const map = this.map!, r = this.mapEl.getBoundingClientRect(), px: Pt = [e.clientX - r.left, e.clientY - r.top], [x, y] = this.toXY(map.containerPointToLatLng(px)), z = state.mapRl ?? state.topoAt(x, y);
    const at = (a: number, b: number): Pt => { const q = map.latLngToContainerPoint(this.toLL(a, b)); return [q.x, q.y]; }, out: Spot = { x: e.clientX, y: e.clientY, hit: null, p: [x, y, z] };
    let near = 10;
    const dot = (a: number, b: number, t: Target, piece?: Piece) => { const q = at(a, b), d = Math.hypot(q[0] - px[0], q[1] - px[1]); if (d < near) { near = d; out.hit = t; out.piece = piece; } };
    const line = (pts: Pt[], t: Target, reach: number, item?: number) => { const d = offLine(px, pts.map(([a, b]) => at(a, b))); if (d < Math.min(near, reach)) { near = d; out.hit = t; hitItem = item ?? -1; } };
    let hitItem = -1;
    if (state.showPlanned) for (const q of state.planned) dot(q.x, q.y, { kind: 'planned', id: q.id });
    for (const c of state.shownCollars()) if (state.paths.has(c.holeId)) dot(c.x, c.y, { kind: 'hole', id: c.holeId });
    if (out.hit) return out;
    for (const l of state.mapLayers) if (l.kind === 'points' && l.visible) l.rows.forEach((q, row) => dot(q.x, q.y, { kind: 'layer', id: l.id }, { id: l.id, row }));
    if (out.hit) return out;
    near = 7;
    for (const c of state.shownCollars()) { const t = state.paths.get(c.holeId), n = t ? t.md.length - 1 : 0; if (t) line([[t.x[0], t.y[0]], [t.x[n >> 1], t.y[n >> 1]], [t.x[n], t.y[n]]], { kind: 'hole', id: c.holeId }, 5); }
    for (const a of state.shownAreas) line([...a.outline, a.outline[0]], { kind: 'area', id: a.id }, 7);
    if (state.section) line(this.sectionEnds(state.section), { kind: 'section' }, 7);
    if (out.hit) return out;
    const cads = state.mapLayers.filter((l): l is LinesLayer => l.kind === 'lines' && l.visible);
    const w = this.window(), pad = w ? ((w[2] - w[0]) / Math.max(1, r.width)) * 8 : 0;
    for (const l of cads) {
      if (x < l.bbox[0] - pad || x > l.bbox[3] + pad || y < l.bbox[1] - pad || y > l.bbox[4] + pad) continue;
      const faces = this.facesShown(l);
      for (let k = 0; k < l.starts.length - 1; k++) {
        if (l.hiddenGroups?.includes(l.group[k]) || (l.kinds[k] === 2 && !faces)) continue;
        for (let i = l.starts[k], n = l.starts[k + 1], last = l.kinds[k] ? n : n - 1; i < last; i++) {
          const j = i + 1 < n ? i + 1 : l.starts[k], ax = l.xyz[3 * i], ay = l.xyz[3 * i + 1], bx = l.xyz[3 * j], by = l.xyz[3 * j + 1];
          if (Math.max(ax, bx) < x - pad || Math.min(ax, bx) > x + pad || Math.max(ay, by) < y - pad || Math.min(ay, by) > y + pad) continue;
          if (l.kinds[k] !== 2) line([[ax, ay], [bx, by]], { kind: 'layer', id: l.id }, 6, k); // faces are found by what is inside them
        }
      }
    }
    if (out.hit) { const l = cads.find((q) => out.hit!.kind === 'layer' && 'id' in out.hit! && q.id === out.hit!.id); if (l && hitItem >= 0) out.piece = pieceAt(l, hitItem); return out; }
    // Inside something: dig blocks lie over the block model, everything else under it.
    const inside = (dig: boolean) => [...state.shownAreas].reverse().find((a) => !!a.dig === dig && (!state.picked || !!areaRange(a, state.picked)) && pointInPoly(x, y, a.outline)), dug = inside(true);
    if (dug) { out.hit = { kind: 'area', id: dug.id }; return out; }
    if (!only) for (const m of [...state.shownModels].reverse()) {
      const d = drawn(m), colour = blockColour(d), shown = (v: number) => colour(v) !== null, g = d.result!.grid;
      if (gradeAt(d, x, y, state.mapRl, shown) === null) continue;
      let top = state.mapRl;
      for (let k = g.nz - 1; top === null && k >= 0; k--) if (gradeAt(d, x, y, g.oz + k * g.dz, shown) !== null) top = g.oz + k * g.dz;
      out.hit = { kind: 'model', id: m.id }; out.piece = { id: m.id, at: [x, y, top ?? g.oz] };
      return out;
    }
    const area = inside(false);
    if (area) { out.hit = { kind: 'area', id: area.id }; return out; }
    let high = -Infinity, small = Infinity;
    for (const l of cads) { // the highest face here, or else the smallest polygon around this place
      if (x < l.bbox[0] || x > l.bbox[3] || y < l.bbox[1] || y > l.bbox[4]) continue;
      const faces = this.facesShown(l);
      for (let k = 0; k < l.starts.length - 1; k++) {
        if (!l.kinds[k] || (l.kinds[k] === 2 && !faces) || l.hiddenGroups?.includes(l.group[k])) continue;
        const pts: Pt[] = [];
        let top = -Infinity;
        for (let i = l.starts[k]; i < l.starts[k + 1]; i++) { pts.push([l.xyz[3 * i], l.xyz[3 * i + 1]]); top = Math.max(top, l.xyz[3 * i + 2] || 0); }
        if (!pointInPoly(x, y, pts)) continue;
        if (l.kinds[k] === 2 ? top > high : high === -Infinity && polyArea(pts) < small) { if (l.kinds[k] === 2) high = top; else small = polyArea(pts); out.hit = { kind: 'layer', id: l.id }; out.piece = pieceAt(l, k); }
      }
    }
    if (out.hit || only) return out;
    const ground = [...state.mapLayers].reverse().find((l) => l.visible && (l.kind === 'image' ? x >= l.minX && x <= l.maxX && y >= l.minY && y <= l.maxY : l.kind === 'dem' && Number.isFinite(demSample(l, x, y))));
    if (ground) { out.hit = { kind: 'layer', id: ground.id }; out.ground = true; }
    return out;
  }
  /** Start measuring at this place. */
  measureFrom(x: number, y: number) { this.finishOutline(true); void this.measure(); this.addCorner(this.toLL(x, y)); }

  /** A click means something else while drawing or placing. */
  busy(): boolean { return this.isDrawing || !!this.poly || (state.tool === 'plan' && !!this.onPlace); }

  private finishOutline(cancel: boolean) {
    const d = this.poly;
    if (!d) return;
    if (!cancel && d.path && d.pts.length < 2) { toast('Click at least two points', 'error'); return; }
    if (!cancel && !d.path && d.pts.length < 3) { toast('An outline needs at least three corners', 'error'); return; }
    if (!cancel && !d.path && selfIntersects(d.pts)) { toast('The outline crosses itself. Press Esc and draw it again.', 'error', 6000); return; }
    d.line.setLatLngs(d.pts.map((q) => this.toLL(q[0], q[1])));
    if (!cancel && d.path?.keep) this.kept = { line: d.line, dots: d.dots }; else { d.line.remove(); d.dots.remove(); }
    this.poly = null;
    this.map?.doubleClickZoom.enable();
    this.say(null);
    this.syncCursor();
    this.onDrawing();
    d.done(cancel ? null : d.pts);
  }

  drawSection() {
    this.onDrawing();
    if (!this.map) return;
    this.sectionLayer.clearLayers();
    const s = state.section;
    if (state.sectionLines) for (const q of state.project?.sections ?? []) {
      if (q.id === s?.id) continue;
      const [a, b] = this.sectionEnds(q), ll = [this.toLL(a[0], a[1]), this.toLL(b[0], b[1])];
      L.polyline(ll, { renderer: this.renderer, color: cssVar('--c-section'), weight: 1, opacity: 0.55, interactive: false }).addTo(this.sectionLayer);
      L.polyline(ll, { renderer: this.renderer, weight: 12, opacity: 0.001 }).bindTooltip(esc(q.name), { sticky: true }).on('click', (e) => { if (this.busy()) return; L.DomEvent.stop(e); openSection(q.id); state.pick({ kind: 'section' }); }).addTo(this.sectionLayer).bringToBack();
    }
    if (!s) return;
    const on = state.isTarget('section'), col = cssVar(on ? '--c-hl' : '--c-section');
    const pick = (e: L.LeafletMouseEvent) => { if (this.busy()) return; L.DomEvent.stop(e); state.pick({ kind: 'section' }, e.originalEvent.shiftKey); };
    const poly = L.polygon(this.sectionCorners(s), { renderer: this.renderer, color: col, weight: 1, dashArray: '4 4', fillOpacity: 0.07, interactive: false }).addTo(this.sectionLayer);
    const [p1, p2] = this.sectionEnds(s);
    const line = L.polyline([this.toLL(p1[0], p1[1]), this.toLL(p2[0], p2[1])], { renderer: this.renderer, color: col, weight: on ? 3.5 : 2, interactive: false }).addTo(this.sectionLayer);
    const grab = L.polyline(line.getLatLngs() as L.LatLng[], { renderer: this.renderer, weight: 14, opacity: 0.001 }).on('click', pick).addTo(this.sectionLayer).bringToBack();
    const lab = (x: number, y: number, t: string) => L.marker(this.toLL(x, y), { icon: L.divIcon({ className: 'section-label', html: t, iconSize: [0, 0], iconAnchor: [-8, 18] }), interactive: false, keyboard: false }).addTo(this.sectionLayer);
    const name = state.project?.sections?.find((q) => q.id === s.id)?.name;
    const labA = lab(p1[0], p1[1], name ? `A <small>${esc(name)}</small>` : 'A');
    const labB = lab(p2[0], p2[1], "A'");
    const handle = (kind: 'end' | 'side' | 'move', title: string) => L.marker([0, 0], { draggable: true, keyboard: false, title, icon: L.divIcon({ className: `sec-handle ${kind === 'end' ? '' : kind}`, iconSize: kind === 'side' ? [12, 12] : [14, 14] }) }).on('click', pick).addTo(this.sectionLayer);
    const hA = handle('end', 'Drag to move this end (changes length and direction)');
    const hB = handle('end', 'Drag to move this end (changes length and direction)');
    const hW1 = handle('side', 'Drag to make the section corridor wider or narrower');
    const hW2 = handle('side', 'Drag to make the section corridor wider or narrower');
    const hM = handle('move', 'Drag to move the whole section');
    const place = (cur: typeof s, skip?: L.Marker) => {
      const [a, b] = this.sectionEnds(cur);
      const ang = (cur.azimuth * Math.PI) / 180;
      const vx = Math.cos(ang), vy = -Math.sin(ang);
      poly.setLatLngs(this.sectionCorners(cur));
      line.setLatLngs([this.toLL(a[0], a[1]), this.toLL(b[0], b[1])]);
      grab.setLatLngs([this.toLL(a[0], a[1]), this.toLL(b[0], b[1])]);
      labA.setLatLng(this.toLL(a[0], a[1]));
      labB.setLatLng(this.toLL(b[0], b[1]));
      const set = (m: L.Marker, x: number, y: number) => { if (m !== skip) m.setLatLng(this.toLL(x, y)); };
      set(hA, a[0], a[1]);
      set(hB, b[0], b[1]);
      set(hW1, cur.cx + vx * cur.halfWidth, cur.cy + vy * cur.halfWidth);
      set(hW2, cur.cx - vx * cur.halfWidth, cur.cy - vy * cur.halfWidth);
      set(hM, cur.cx, cur.cy);
      this.onDrawing();
    };
    place(s);
    const fromEnds = (a: [number, number], b: [number, number]) => {
      const cur = state.section!;
      const len = Math.max(1, Math.hypot(b[0] - a[0], b[1] - a[1]));
      return { ...cur, cx: (a[0] + b[0]) / 2, cy: (a[1] + b[1]) / 2, azimuth: ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360, halfLength: len / 2 };
    };
    const onDrag = (m: L.Marker, fn: (x: number, y: number) => typeof s) => {
      m.on('drag', () => {
        const [x, y] = this.toXY(m.getLatLng());
        state.section = fn(x, y);
        place(state.section!, m);
      });
      m.on('dragend', () => { state.emit('section'); state.pick({ kind: 'section' }); });
    };
    onDrag(hA, (x, y) => fromEnds([x, y], this.sectionEnds(state.section!)[1]));
    onDrag(hB, (x, y) => fromEnds(this.sectionEnds(state.section!)[0], [x, y]));
    const width = (x: number, y: number) => {
      const cur = state.section!;
      const ang = (cur.azimuth * Math.PI) / 180;
      const across = Math.abs((x - cur.cx) * Math.cos(ang) - (y - cur.cy) * Math.sin(ang));
      return { ...cur, halfWidth: Math.max(1, Math.round(across)) };
    };
    onDrag(hW1, width);
    onDrag(hW2, width);
    onDrag(hM, (x, y) => ({ ...state.section!, cx: x, cy: y }));
  }

  private sectionEnds(s: { cx: number; cy: number; azimuth: number; halfLength: number }): [[number, number], [number, number]] {
    const a = (s.azimuth * Math.PI) / 180;
    const ux = Math.sin(a), uy = Math.cos(a);
    return [[s.cx - ux * s.halfLength, s.cy - uy * s.halfLength], [s.cx + ux * s.halfLength, s.cy + uy * s.halfLength]];
  }

  private sectionCorners(s: { cx: number; cy: number; azimuth: number; halfLength: number; halfWidth: number }): L.LatLng[] {
    const [p1, p2] = this.sectionEnds(s);
    const a = (s.azimuth * Math.PI) / 180;
    const vx = Math.cos(a), vy = -Math.sin(a);
    return [
      [p1[0] - vx * s.halfWidth, p1[1] - vy * s.halfWidth],
      [p2[0] - vx * s.halfWidth, p2[1] - vy * s.halfWidth],
      [p2[0] + vx * s.halfWidth, p2[1] + vy * s.halfWidth],
      [p1[0] + vx * s.halfWidth, p1[1] + vy * s.halfWidth],
    ].map(([x, y]) => this.toLL(x, y));
  }

  // ---------- Press-and-drag drawing ----------
  private isDrawing = false;
  private keysBound = false;
  private dragStart: L.LatLng | null = null;
  private preview: L.Polyline | null = null;

  get drawing(): boolean { return this.isDrawing; }

  get outlining(): boolean { return !!this.poly; }

  startDraw() {
    if (!this.map) return;
    if (this.isDrawing) { this.stopDraw(); return; }
    this.finishOutline(true);
    this.isDrawing = true;
    this.say('Press and drag across the map to draw the section line.', ['Cancel', () => this.stopDraw()]);
    this.onDrawing();
    this.mapEl.style.cursor = 'crosshair';
    this.map.dragging.disable();
  }

  private stopDraw() {
    this.isDrawing = false;
    this.dragStart = null;
    this.preview?.remove();
    this.preview = null;
    this.say(null);
    this.mapEl.style.cursor = '';
    this.onDrawing();
  }

  private bindDrawing(map: L.Map) {
    map.on('mousedown', (e: L.LeafletMouseEvent) => {
      if (!this.isDrawing || e.originalEvent.button !== 0) return;
      this.dragStart = e.latlng;
      this.preview = L.polyline([e.latlng, e.latlng], { renderer: this.renderer, color: cssVar('--c-section'), weight: 2, dashArray: '6 4', interactive: false }).addTo(map);
    });
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      if (this.isDrawing && this.dragStart && this.preview) this.preview.setLatLngs([this.dragStart, e.latlng]);
    });
    map.on('mouseup', (e: L.LeafletMouseEvent) => {
      if (!this.isDrawing || !this.dragStart) return;
      const [x1, y1] = this.toXY(this.dragStart);
      const [x2, y2] = this.toXY(e.latlng);
      this.stopDraw();
      const len = Math.hypot(x2 - x1, y2 - y1);
      if (len < 2) { toast('Press and drag to draw the section line', 'info'); return; }
      const base = state.section ?? state.defaultSection();
      if (!base) return;
      state.section = { ...base, id: undefined, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, azimuth: ((Math.atan2(x2 - x1, y2 - y1) * 180) / Math.PI + 360) % 360, halfLength: len / 2 };
      state.emit('section');
      state.pick({ kind: 'section' });
      toast('Section drawn. Drag its handles to change it, press Delete to remove it, or open the Section view to see it and to save it.', 'ok', 6000);
    });
    map.on('click', (e: L.LeafletMouseEvent) => {
      if (this.isDrawing) return;
      if (this.poly) { this.addCorner(e.latlng); return; }
      if (state.tool === 'plan' && this.onPlace) { const [x, y] = this.toXY(e.latlng); this.onPlace(Math.round(x * 100) / 100, Math.round(y * 100) / 100); }
      else {
        const s = this.spotAt(e.originalEvent, e.originalEvent.shiftKey), t = s.hit, again = s.ground && t?.kind === 'layer' && state.isTarget('layer', t.id);
        if (t && !again) state.pick(t, e.originalEvent.shiftKey, s.piece); else if ((state.target || state.selectedHole) && !e.originalEvent.shiftKey) state.setTargets([]);
      }
    });
    map.on('dblclick', () => { if (this.poly && this.poly.pts.length >= (this.poly.path ? 2 : 3)) this.finishOutline(false); });
    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      if (this.poly?.pts.length) { this.poly.line.setLatLngs([...this.poly.pts.map((q) => this.toLL(q[0], q[1])), e.latlng]); if (this.poly.path) this.banner.firstChild!.textContent = this.poly.path.say([...this.poly.pts, this.toXY(e.latlng)]); }
    });
    if (this.keysBound) return;
    this.keysBound = true;
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { if (this.isDrawing) this.stopDraw(); if (this.poly) this.finishOutline(true); }
      if ((e.key === 'Backspace' || e.key === 'Delete') && this.poly) this.dropCorner();
      if (e.key === 'Enter' && this.poly) { e.preventDefault(); this.finishOutline(false); }
    });
  }
}

function esc(s: string | number): string {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}

/** Pixels from a point to a line. */
export function offLine([x, y]: Pt, l: Pt[]): number {
  let best = Infinity;
  for (let i = 1; i < l.length; i++) {
    const [ax, ay] = l[i - 1], dx = l[i][0] - ax, dy = l[i][1] - ay, n = dx * dx + dy * dy, t = n > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / n)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

/** Length and direction of a line; with more than two points also its last leg. */
function lineText(p: Pt[]): string {
  const legs = p.slice(1).map((q, i) => Math.hypot(q[0] - p[i][0], q[1] - p[i][1])), total = legs.reduce((s, v) => s + v, 0);
  if (!legs.length) return 'Click the next point.';
  const a = p[p.length - 2], b = p[p.length - 1], az = ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360, way = `azimuth ${az.toFixed(1)}°`;
  return legs.length === 1 ? `${total.toFixed(1)} m, ${way}` : `${total.toFixed(1)} m in all. Last leg ${legs[legs.length - 1].toFixed(1)} m, ${way}`;
}
