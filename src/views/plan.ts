import { cssVar, onThemeChange } from '../ui/theme';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { projector, type Projector } from '../core/crs';
import { rgbToHex } from '../core/color';
import { compositeNumeric, toNumber } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { state } from '../state';
import { h, toast } from '../ui/dom';
import { hillshadeRGBA } from '../core/layers';
import { isLight } from '../ui/theme';
import type { DemLayer, LinesLayer } from '../core/types';

type Basemap = 'none' | 'imagery' | 'osm';

export class PlanView {
  readonly el: HTMLElement;
  private map: L.Map | null = null;
  private mapEl: HTMLElement;
  private layer = L.layerGroup();
  private sectionLayer = L.layerGroup();
  private userLayers = L.layerGroup();
  private lineRenderer: L.Canvas | null = null;
  private shadeCache = new WeakMap<DemLayer, { light: boolean; url: string }>();
  private tiles: L.TileLayer | null = null;
  private renderer = L.canvas({ padding: 0.3, tolerance: 6 });
  private proj: Projector | null = null;
  private mode: 'geo' | 'local' = 'local';
  private basemap: Basemap = 'none';
  private drawBtn: HTMLButtonElement;
  private clearBtn: HTMLButtonElement;
  private sectionInfo: HTMLElement;
  private coordEl: HTMLElement;
  private baseSel: HTMLSelectElement;
  private summaryCache = new Map<string, Map<string, number | string | null>>();
  private fitted = false;

  constructor() {
    this.mapEl = h('div', { class: 'leaflet-host' });
    this.drawBtn = h('button', { class: 'btn small draw-section-btn', title: 'Optional: press and drag on the map to draw a cross-section line', onclick: () => this.startDraw() }, '✎ Draw section');
    this.clearBtn = h('button', { class: 'btn small hidden', title: 'Remove the section', onclick: () => { state.section = null; state.emit('section'); } }, '✕ Clear section');
    this.sectionInfo = h('span', { class: 'hint' }, '');
    this.coordEl = h('span', { class: 'coords' }, '');
    this.baseSel = h('select', { title: 'Background map (online tiles; your data is never sent)' },
      h('option', { value: 'none' }, 'No basemap (offline)'),
      h('option', { value: 'imagery' }, 'Satellite imagery (online)'),
      h('option', { value: 'osm' }, 'OpenStreetMap (online)'),
    );
    this.baseSel.addEventListener('change', () => this.setBasemap(this.baseSel.value as Basemap));
    this.el = h('div', { class: 'view plan-view' },
      h('div', { class: 'view-toolbar' },
        this.drawBtn,
        this.clearBtn,
        this.sectionInfo,
        h('button', { class: 'btn small', onclick: () => this.fit() }, '⤢ Fit'),
        this.baseSel,
        h('span', { class: 'spacer' }),
        this.coordEl,
      ),
      this.mapEl,
      h('div', { class: 'map-legend', id: 'plan-legend' }),
    );
    state.on('project', () => { this.summaryCache.clear(); this.fitted = false; this.build(); });
    state.on('style', () => { this.summaryCache.clear(); this.draw(); });
    state.on('selection', () => this.draw());
    state.on('focus', () => {
      const c = state.project?.collars.find((x) => x.holeId === state.selectedHole);
      if (c && this.map && this.mapEl.clientWidth) this.map.panTo(this.toLL(c.x, c.y), { animate: true });
    });
    state.on('section', () => this.drawSection());
    state.on('layers', () => this.drawUserLayers());
    onThemeChange(() => { this.draw(); this.drawSection(); this.drawUserLayers(); });
  }

  private build() {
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
        preferCanvas: true,
        attributionControl: true,
      });
      this.map.attributionControl.setPrefix('');
      L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(this.map);
      // User map layers sit between the basemap and the drill holes.
      this.map.createPane('userImages').style.zIndex = '330';
      this.map.createPane('userLines').style.zIndex = '360';
      this.lineRenderer = L.canvas({ pane: 'userLines', padding: 0.3 });
      this.userLayers = L.layerGroup().addTo(this.map);
      this.layer.addTo(this.map);
      this.sectionLayer.addTo(this.map);
      this.map.on('mousemove', (e: L.LeafletMouseEvent) => {
        const [x, y] = this.toXY(e.latlng);
        this.coordEl.textContent = `E ${x.toFixed(1)}   N ${y.toFixed(1)}`;
      });
      this.bindDrawing(this.map);
      this.tiles = null;
      this.fitted = false;
    }
    this.baseSel.disabled = mode !== 'geo';
    if (mode !== 'geo') { this.baseSel.value = 'none'; this.basemap = 'none'; }
    this.setBasemap(this.basemap);
    this.draw();
    this.drawSection();
    this.drawUserLayers();
    if (!this.fitted) this.fit();
  }

  private demUrl(d: DemLayer): string {
    const light = isLight();
    const c = this.shadeCache.get(d);
    if (c && c.light === light) return c.url;
    const cv = document.createElement('canvas');
    cv.width = d.nx; cv.height = d.ny;
    cv.getContext('2d')!.putImageData(new ImageData(hillshadeRGBA(d, light), d.nx, d.ny), 0, 0);
    const url = cv.toDataURL('image/png');
    this.shadeCache.set(d, { light, url });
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
        L.imageOverlay(url, L.latLngBounds(this.toLL(b[0], b[1]), this.toLL(b[2], b[3])), { pane: 'userImages', opacity: l.opacity, interactive: false }).addTo(this.userLayers);
      } else this.drawLines(l);
    }
  }

  private drawLines(l: LinesLayer) {
    const n = l.starts.length - 1;
    let faces = 0;
    for (let k = 0; k < n; k++) if (l.kinds[k] === 2) faces++;
    const drawFaces = faces <= 6000;
    const byGroup = new Map<number, L.LatLng[][]>();
    for (let k = 0; k < n; k++) {
      if (l.kinds[k] === 2 && !drawFaces) continue;
      const pts: L.LatLng[] = [];
      for (let i = l.starts[k]; i < l.starts[k + 1]; i++) pts.push(this.toLL(l.xyz[3 * i], l.xyz[3 * i + 1]));
      if (l.kinds[k] !== 0) pts.push(pts[0]);
      let arr = byGroup.get(l.group[k]);
      if (!arr) byGroup.set(l.group[k], (arr = []));
      arr.push(pts);
    }
    for (const [g, lines] of byGroup) {
      L.polyline(lines, { renderer: this.lineRenderer ?? undefined, color: l.groupColors[g], weight: drawFaces && faces ? 0.8 : 1.6, opacity: (drawFaces && faces ? 0.55 : 0.95) * l.opacity, interactive: false }).addTo(this.userLayers);
    }
  }

  private setBasemap(b: Basemap) {
    this.basemap = b;
    if (!this.map) return;
    if (this.tiles) { this.tiles.remove(); this.tiles = null; }
    if (b === 'imagery') {
      this.tiles = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
    } else if (b === 'osm') {
      this.tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 21, maxNativeZoom: 19, attribution: '© OpenStreetMap contributors' });
    }
    this.tiles?.addTo(this.map).bringToBack();
    this.mapEl.classList.toggle('no-basemap', b === 'none');
  }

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

  fit() {
    const e = state.extent();
    if (!this.map || !e) return;
    if (!this.mapEl.clientWidth || !this.mapEl.clientHeight) { this.fitted = false; return; }
    this.map.invalidateSize();
    const pad = Math.max(20, (e.maxX - e.minX) * 0.05);
    this.map.fitBounds(L.latLngBounds(this.toLL(e.minX - pad, e.minY - pad), this.toLL(e.maxX + pad, e.maxY + pad)));
    this.fitted = true;
  }

  invalidate() {
    if (!this.map) { this.build(); return; }
    this.map.invalidateSize();
    if (!this.fitted) this.fit();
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
    const p = state.project;
    if (!p) return;
    const ref = state.holeField;
    const f = state.field(ref);
    const sum = ref ? this.summary(ref) : null;
    for (const c of p.collars) {
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const sel = c.holeId === state.selectedHole;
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
          let runCol = '';
          const flush = () => { if (run.length > 1 && runCol) L.polyline(run, { renderer: this.renderer, color: runCol, weight: 5, opacity: 0.95, interactive: false, lineCap: 'butt' }).addTo(this.layer); };
          for (const r of rows) {
            const col = state.colorOf(ref, r.values[f.column]);
            const hex = col ? rgbToHex(col) : '';
            const a = positionAt(path, r.from), b = positionAt(path, r.to);
            if (hex !== runCol) { flush(); run = [this.toLL(a.x, a.y)]; runCol = hex; }
            run.push(this.toLL(b.x, b.y));
          }
          flush();
        }
      }
      const v = sum?.get(c.holeId) ?? null;
      const col = ref ? state.colorOf(ref, v) : null;
      const m = L.circleMarker(this.toLL(c.x, c.y), {
        renderer: this.renderer,
        radius: sel ? 8 : 5,
        color: sel ? cssVar('--c-hl') : cssVar('--c-collar-edge'),
        weight: sel ? 4 : 1.2,
        fillColor: col ? rgbToHex(col) : '#9aa4b2',
        fillOpacity: 1,
      });
      const valTxt = v === null ? 'no data' : typeof v === 'number' ? `${f?.kind === 'numeric' ? 'best 10 m: ' : ''}${v.toFixed(3)} ${f?.unit ?? ''}` : v;
      m.bindTooltip(`<b>${esc(c.holeId)}</b><br>${c.depth} m · az ${c.azimuth ?? '–'} / dip ${c.dip ?? '–'}<br>${f ? esc(f.column) + ': ' + esc(String(valTxt)) : ''}`, { direction: 'top', offset: [0, -6] });
      m.on('click', (e) => { if (this.isDrawing) return; L.DomEvent.stop(e); state.select(c.holeId); });
      m.addTo(this.layer);
      if (state.showLabels) {
        L.marker(this.toLL(c.x, c.y), {
          icon: L.divIcon({ className: 'hole-label' + (sel ? ' sel' : ''), html: esc(c.holeId), iconSize: [0, 0], iconAnchor: [-7, 6] }),
          interactive: false,
          keyboard: false,
        }).addTo(this.layer);
      }
    }
  }

  drawSection() {
    this.syncSectionUi();
    if (!this.map) return;
    this.sectionLayer.clearLayers();
    const s = state.section;
    if (!s) return;
    const col = cssVar('--c-section');
    const poly = L.polygon(this.sectionCorners(s), { renderer: this.renderer, color: col, weight: 1, dashArray: '4 4', fillOpacity: 0.07, interactive: false }).addTo(this.sectionLayer);
    const [p1, p2] = this.sectionEnds(s);
    const line = L.polyline([this.toLL(p1[0], p1[1]), this.toLL(p2[0], p2[1])], { renderer: this.renderer, color: col, weight: 2, interactive: false }).addTo(this.sectionLayer);
    const lab = (x: number, y: number, t: string) => L.marker(this.toLL(x, y), { icon: L.divIcon({ className: 'section-label', html: t, iconSize: [0, 0], iconAnchor: [-8, 18] }), interactive: false, keyboard: false }).addTo(this.sectionLayer);
    const labA = lab(p1[0], p1[1], 'A');
    const labB = lab(p2[0], p2[1], "A'");
    const handle = (kind: 'end' | 'side' | 'move', title: string) => L.marker([0, 0], { draggable: true, keyboard: false, title, icon: L.divIcon({ className: `sec-handle ${kind === 'end' ? '' : kind}`, iconSize: kind === 'side' ? [12, 12] : [14, 14] }) }).addTo(this.sectionLayer);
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
      labA.setLatLng(this.toLL(a[0], a[1]));
      labB.setLatLng(this.toLL(b[0], b[1]));
      const set = (m: L.Marker, x: number, y: number) => { if (m !== skip) m.setLatLng(this.toLL(x, y)); };
      set(hA, a[0], a[1]);
      set(hB, b[0], b[1]);
      set(hW1, cur.cx + vx * cur.halfWidth, cur.cy + vy * cur.halfWidth);
      set(hW2, cur.cx - vx * cur.halfWidth, cur.cy - vy * cur.halfWidth);
      set(hM, cur.cx, cur.cy);
      this.syncSectionUi();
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
      m.on('dragend', () => state.emit('section'));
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

  private syncSectionUi() {
    const s = state.section;
    this.clearBtn.classList.toggle('hidden', !s);
    this.sectionInfo.textContent = s ? `Section ${Math.round(s.halfLength * 2)} m long · ${Math.round(s.halfWidth * 2)} m wide · az ${Math.round(s.azimuth)}°` : '';
    if (!this.isDrawing) this.drawBtn.textContent = s ? '✎ Redraw section' : '✎ Draw section';
  }

  // ---------- Press-and-drag drawing ----------
  private isDrawing = false;
  private dragStart: L.LatLng | null = null;
  private preview: L.Polyline | null = null;

  private startDraw() {
    if (!this.map) return;
    if (this.isDrawing) { this.stopDraw(); return; }
    this.isDrawing = true;
    this.drawBtn.classList.add('active');
    this.drawBtn.textContent = 'Click and drag across the map… (Esc to cancel)';
    this.mapEl.style.cursor = 'crosshair';
    this.map.dragging.disable();
  }

  private stopDraw() {
    this.isDrawing = false;
    this.dragStart = null;
    this.preview?.remove();
    this.preview = null;
    this.drawBtn.classList.remove('active');
    this.mapEl.style.cursor = '';
    this.map?.dragging.enable();
    this.syncSectionUi();
  }

  private bindDrawing(map: L.Map) {
    map.on('mousedown', (e: L.LeafletMouseEvent) => {
      if (!this.isDrawing) return;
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
      state.section = { ...base, cx: (x1 + x2) / 2, cy: (y1 + y2) / 2, azimuth: ((Math.atan2(x2 - x1, y2 - y1) * 180) / Math.PI + 360) % 360, halfLength: len / 2 };
      state.emit('section');
      toast('Section drawn. Drag the square handles to change its width, the round ones to change its ends. View it in Section / Level.', 'ok', 6000);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && this.isDrawing) this.stopDraw(); });
  }
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
}
