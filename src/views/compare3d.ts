// Two models in 3D, side by side or one at a time, always seen from the same place.
import * as THREE from 'three';
import type { Comparison } from '../compare';
import { gridBox } from '../core/grid';
import { positionAt } from '../core/desurvey';
import type { LinesLayer } from '../core/types';
import { state, type ModelEntry } from '../state';
import { h } from '../ui/dom';
import { bindPointer } from '../ui/move';
import { cssHex, cssVar, onThemeChange } from '../ui/theme';
import { viewCube, type CubeView } from '../ui/viewCube';
import { addModel } from './modelMesh';

export type Side = 'both' | 'a' | 'b';

export class Compare3D {
  readonly el = h('div', { class: 'compare-3d' });
  private host = h('div', { class: 'c3-host' });
  private renderer: THREE.WebGLRenderer | null = null;
  private cam = new THREE.PerspectiveCamera(40, 1, 1, 200000);
  private target = new THREE.Vector3();
  private scenes = [new THREE.Scene(), new THREE.Scene()];
  private groups = [new THREE.Group(), new THREE.Group()];
  private origin = new THREE.Vector3();
  private cube = viewCube((v) => this.look(v), (dx, dy) => this.spin(dx, dy, 0.012));
  private framed = '';
  private need = false;
  private failed = false;
  side: Side = 'both';
  /** Off to begin with: close-spaced holes would hide the ore. */
  holes = false;

  constructor() {
    this.cam.up.set(0, 0, 1);
    this.scenes.forEach((s, i) => {
      s.add(new THREE.HemisphereLight(0xdde6f0, 0x2a2f36, 1.4));
      const a = new THREE.DirectionalLight(0xffffff, 1.6), b = new THREE.DirectionalLight(0xffffff, 0.5);
      a.position.set(0.5, -0.8, 1.2); b.position.set(-0.6, 0.7, 0.3);
      s.add(a, b, this.groups[i]);
    });
    this.el.append(this.host, h('div', { class: 'nav-stack' }, this.cube.el));
    bindPointer(this.host, { move: (dx, dy, kind) => (kind === 'turn' ? this.spin(dx, dy, 0.006) : this.slide(dx, dy)) });
    this.host.addEventListener('wheel', (e) => { e.preventDefault(); const f = Math.exp(Math.max(-60, Math.min(60, e.deltaY)) * 0.004); this.cam.position.sub(this.target).multiplyScalar(f).add(this.target); this.draw(); }, { passive: false });
    new ResizeObserver(() => this.draw()).observe(this.host);
    onThemeChange(() => this.draw());
  }

  private start(): boolean {
    if (this.renderer) return true;
    if (this.failed) return false;
    try { this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' }); } catch { this.failed = true; this.host.append(h('div', { class: 'empty' }, 'WebGL is not available in this browser, so the 3D comparison cannot be shown.')); return false; }
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.renderer.setScissorTest(true);
    this.host.append(this.renderer.domElement);
    return true;
  }

  /** Put the two models of a comparison on stage. The point of view stays, unless the models are new. */
  show(c: Comparison) {
    if (!this.start()) return;
    const g = [c.a, c.b].map((m) => m.result!.grid), lo = [0, 1, 2].map((d) => Math.min(...g.map((q) => [...gridBox(q).slice(0, 2), q.oz - q.dz / 2][d]))), hi = [0, 1, 2].map((d) => Math.max(...g.map((q) => [...gridBox(q).slice(2), q.oz + (q.nz - 0.5) * q.dz][d])));
    const key = `${c.a.id}|${c.b.id}`;
    if (key !== this.framed) this.origin.set(Math.round((lo[0] + hi[0]) / 2), Math.round((lo[1] + hi[1]) / 2), Math.round((lo[2] + hi[2]) / 2));
    const band = state.cut.on && state.picked ? { lo: state.picked.lo - state.cut.below, hi: state.picked.hi + state.cut.above } : null;
    const clip = band ? [new THREE.Plane(new THREE.Vector3(0, 0, -1), band.hi - this.origin.z + 0.01), new THREE.Plane(new THREE.Vector3(0, 0, 1), -(band.lo - this.origin.z) + 0.01)] : [];
    [c.a, c.b].forEach((m, i) => {
      const to = this.groups[i];
      to.traverse((o) => { const q = o as THREE.Mesh; q.geometry?.dispose(); const mat = q.material as THREE.Material | THREE.Material[] | undefined; if (Array.isArray(mat)) mat.forEach((x) => x.dispose()); else mat?.dispose(); });
      to.clear();
      addModel(to, m, { origin: this.origin, clip, band, opacity: 0.8, blocks: false, corridor: false });
      this.addLines(to, clip);
      if (this.holes) this.addHoles(to, m, clip);
      if (!c.whole) for (const a of c.areas) this.addArea(to, a.outline, a.lo ?? lo[2], a.hi ?? hi[2]);
    });
    if (key !== this.framed) { this.framed = key; this.size = Math.max(hi[0] - lo[0], hi[1] - lo[1], 50); this.look('iso'); }
    this.draw();
  }
  private size = 100;

  /** The drill holes that are switched on; for a model built here, only those it was built from. */
  private addHoles(to: THREE.Group, m: ModelEntry, clip: THREE.Plane[]) {
    const from = (m.settings as { team?: string } | null)?.team, only = from && from !== 'all' ? from : null, ref = m.meta!.own ?? m.meta!.field, f = state.field(ref), pos: number[] = [], col: number[] = [], c3 = new THREE.Color(), grey = new THREE.Color(cssHex('--c-hole'));
    const put = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, q: THREE.Color) => { pos.push(a.x - this.origin.x, a.y - this.origin.y, a.z - this.origin.z, b.x - this.origin.x, b.y - this.origin.y, b.z - this.origin.z); col.push(q.r, q.g, q.b, q.r, q.g, q.b); };
    for (const c of state.project!.collars) {
      if (!state.holeShown(c.holeId) || (only && state.setOf(c.holeId) !== only)) continue;
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const rows = f?.table.rows.length ? state.rowsFor(ref, c.holeId) : [];
      if (!rows.length) { put(positionAt(path, 0), positionAt(path, path.depth), grey); continue; }
      for (const r of rows) { const rgb = state.colorOf(ref, r.values[f!.column]); if (rgb) put(positionAt(path, r.from), positionAt(path, r.to), c3.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace)); }
    }
    this.segments(to, pos, col, clip, 0.9, 5);
  }

  private addLines(to: THREE.Group, clip: THREE.Plane[]) {
    for (const l of state.mapLayers) {
      if (l.kind !== 'lines' || !l.visible || l.draped) continue;
      const pos: number[] = [], col: number[] = [], L: LinesLayer = l, colors = L.groupColors.map((q) => new THREE.Color(q));
      for (let k = 0; k < L.starts.length - 1; k++) {
        if (L.kinds[k] === 2 || L.hiddenGroups?.includes(L.group[k])) continue;
        const a = L.starts[k], n = L.starts[k + 1] - a, c = colors[L.group[k]];
        for (let i = 0; i < (L.kinds[k] === 1 ? n : n - 1); i++) for (const v of [a + i, a + ((i + 1) % n)]) { const z = L.xyz[3 * v + 2]; if (Number.isNaN(z)) { pos.length -= pos.length % 6; col.length = pos.length; break; } pos.push(L.xyz[3 * v] - this.origin.x, L.xyz[3 * v + 1] - this.origin.y, z - this.origin.z); col.push(c.r, c.g, c.b); }
      }
      this.segments(to, pos, col, clip, 0.7 * l.opacity, 6);
    }
  }

  private addArea(to: THREE.Group, o: [number, number][], lo: number, hi: number) {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(o.map(([x, y]) => new THREE.Vector2(x - this.origin.x, y - this.origin.y))), { depth: hi - lo, bevelEnabled: false });
    g.translate(0, 0, lo - this.origin.z);
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), new THREE.LineBasicMaterial({ color: cssHex('--c-area'), transparent: true, depthTest: false }));
    g.dispose(); e.renderOrder = 71; to.add(e);
  }

  private segments(to: THREE.Group, pos: number[], col: number[], clip: THREE.Plane[], opacity: number, order: number) {
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const s = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity, clippingPlanes: clip }));
    s.renderOrder = order; to.add(s);
  }

  look(v: CubeView) {
    const d: Record<string, [number, number, number]> = { iso: [-0.6, -0.9, 0.7], top: [0, -0.001, 1], bottom: [0, -0.001, -1], south: [0, -1, 0.05], north: [0, 1, 0.05], west: [-1, 0, 0.05], east: [1, 0, 0.05] };
    this.target.set(0, 0, 0);
    this.cam.position.set(...(d[v] ?? d.iso)).normalize().multiplyScalar(this.size * (this.side === 'both' ? 1.7 : 1.35));
    this.draw();
  }

  private spin(dx: number, dy: number, k: number) {
    const o = this.cam.position.clone().sub(this.target), r = o.length(), turn = Math.atan2(o.y, o.x) - dx * k, tilt = Math.min(Math.PI - 0.001, Math.max(0.001, Math.acos(o.z / r) - dy * k));
    this.cam.position.set(this.target.x + r * Math.sin(tilt) * Math.cos(turn), this.target.y + r * Math.sin(tilt) * Math.sin(turn), this.target.z + r * Math.cos(tilt));
    this.draw();
  }
  private slide(dx: number, dy: number) {
    const px = (2 * this.cam.position.distanceTo(this.target) * Math.tan((this.cam.fov * Math.PI) / 360)) / Math.max(1, this.host.clientHeight), e = this.cam.matrix.elements;
    const by = new THREE.Vector3(e[0], e[1], e[2]).multiplyScalar(-dx * px).addScaledVector(new THREE.Vector3(e[4], e[5], e[6]), dy * px);
    this.cam.position.add(by); this.target.add(by);
    this.draw();
  }

  draw() { if (this.need) return; this.need = true; requestAnimationFrame(() => { this.need = false; this.paint(); }); }

  private paint() {
    const r = this.renderer, w = this.host.clientWidth, H = this.host.clientHeight;
    if (!r || !w || !H) return;
    const s = r.getSize(new THREE.Vector2());
    if (s.x !== w || s.y !== H) r.setSize(w, H);
    const parts = this.side === 'both' ? [[0, 0, Math.floor(w / 2) - 1], [1, Math.ceil(w / 2) + 1, w - Math.ceil(w / 2) - 1]] : [[this.side === 'a' ? 0 : 1, 0, w]];
    this.cam.near = this.size / 500; this.cam.far = this.size * 40;
    this.cam.aspect = parts[0][2] / H; this.cam.updateProjectionMatrix();
    this.cam.lookAt(this.target); this.cam.updateMatrixWorld();
    r.setScissor(0, 0, w, H); r.setClearColor(0, 0); r.clear();
    for (const [i, x, pw] of parts) { r.setViewport(x, 0, pw, H); r.setScissor(x, 0, pw, H); r.render(this.scenes[i], this.cam); }
    this.cube.turn(this.cam.matrixWorldInverse.elements);
  }

  /** What is on screen, on white, for a layout. */
  picture(names: string[]): HTMLCanvasElement | null {
    if (!this.renderer || !this.framed) return null;
    this.paint();
    const src = this.renderer.domElement, out = document.createElement('canvas'), ctx = out.getContext('2d');
    if (!ctx || !src.width) return null;
    out.width = src.width; out.height = src.height;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    const k = this.renderer.getPixelRatio(), shown = this.side === 'both' ? names : [names[this.side === 'a' ? 0 : 1]];
    ctx.fillStyle = '#17202a'; ctx.font = `600 ${15 * k}px "Helvetica Neue", Arial, sans-serif`;
    shown.forEach((n, i) => ctx.fillText(n, 12 * k + (i * out.width) / 2, 22 * k));
    if (this.side === 'both') { ctx.fillStyle = cssVar('--c-text-2', '#888'); ctx.fillRect(out.width / 2, 0, k, out.height); }
    return out;
  }
}
