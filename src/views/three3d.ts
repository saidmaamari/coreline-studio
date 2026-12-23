import { cssHex, cssVar, isLight, onThemeChange } from '../ui/theme';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { positionAt } from '../core/desurvey';
import { rampColor, normalise, rgbToHex, hexToRgb } from '../core/color';
import { toNumber } from '../core/intervals';
import { state, type Target } from '../state';
import { cursor } from '../ui/cursor';
import { icon, type IconName } from '../ui/icons';
import { tip } from '../ui/tip';
import { bindPointer, boxTakes, type Box } from '../ui/move';
import { gradeAt } from './blockDraw';
import { classOf } from '../core/mine';
import { viewCube, type CubeView } from '../ui/viewCube';
import { surfaceNets, type ModelResult } from '../model/engine';
import { demSample, layerBounds, projectDem } from '../core/layers';
import type { DemLayer, ImageLayer, LinesLayer } from '../core/types';
import { structureColor } from './structures';
import { download, h, toast } from '../ui/dom';
import type { IntervalRow } from '../core/types';
import { labelPoint, plannedToe } from '../core/mine';

interface SegInfo { holeId: string; row: IntervalRow | null }

export class ThreeView {
  readonly el: HTMLElement;
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private labels: CSS2DRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(45, 1, 1, 200000);
  private controls: OrbitControls | null = null;
  private world = new THREE.Group();
  private holesGroup = new THREE.Group();
  private labelGroup = new THREE.Group();
  private frameGroup = new THREE.Group();
  private modelGroup = new THREE.Group();
  private sectionGroup = new THREE.Group();
  private topo: THREE.Mesh | null = null;
  private userGroup = new THREE.Group();
  private structGroup = new THREE.Group();
  private plannedGroup = new THREE.Group();
  private areaGroup = new THREE.Group();
  private texCache = new Map<string, THREE.Texture>();
  private tubeMesh: THREE.Mesh | null = null;
  private segs: SegInfo[] = [];
  private sides = 6;
  private origin = new THREE.Vector3();
  private radius = 2;
  private exag = 1;
  private needsRender = true;
  private raf = 0;
  private clipCorridor = false;
  private cutKey = 'false|';
  private cube: ReturnType<typeof viewCube>;
  private tween: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; at: number } | null = null;
  private clipPlanes: THREE.Plane[] = [];
  private infoEl: HTMLElement;
  private opacity = 0.75;
  private showTopo = true;
  private showBlocks = false;
  private initialised = false;

  constructor() {
    this.host = h('div', { class: 'three-host' });
    this.infoEl = h('div', { class: 'pick-info hidden' });
    this.cube = viewCube((v) => this.viewPreset(v), (dx, dy) => this.spin(dx, dy));
    state.on('section', () => { if (!state.section) this.clipCorridor = false; });
    const nav = (name: IconName, label: string, what: string, fn: () => void) => tip(h('button', { class: 'nav-btn', onclick: fn }, icon(name, 18)), label, what, 'left');
    this.el = h('div', { class: 'view three-view' },
      this.host,
      h('div', { class: 'nav-stack' }, this.cube.el,
        h('div', { class: 'nav-col' },
          nav('iso', 'Angled view', 'Look at everything from a corner. Hold the wheel and drag to turn the view; drag with the right button to slide it.', () => this.viewPreset('iso')),
          nav('fit', 'Fit', 'Bring everything back into view.', () => this.fit()),
          nav('plus', 'Zoom in', 'Or scroll up.', () => this.zoom(0.75)),
          nav('minus', 'Zoom out', 'Or scroll down.', () => this.zoom(1.333)))),
      this.infoEl,
      h('div', { class: 'map-legend', id: 'three-legend' }),
      h('div', { class: 'map-legend second', id: 'three-legend2' }),
    );
    this.scene.background = null;
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xdde6f0, 0x2a2f36, 1.4));
    const dl = new THREE.DirectionalLight(0xffffff, 1.6);
    dl.position.set(0.5, -0.8, 1.2);
    this.scene.add(dl);
    const dl2 = new THREE.DirectionalLight(0xffffff, 0.5);
    dl2.position.set(-0.6, 0.7, 0.3);
    this.scene.add(dl2);
    this.world.add(this.holesGroup, this.frameGroup, this.modelGroup, this.sectionGroup, this.labelGroup);
    this.scene.add(this.world);

    state.on('project', () => this.rebuildAll(true));
    state.on('style', () => { this.buildHoles(); this.buildModel(); });
    state.on('selection', () => this.buildHoles());
    state.on('focus', () => this.focusSelected());
    state.on('view', () => { this.buildHoles(); this.buildStructures(); });
    state.on('model', () => { this.buildModel(); });
    state.on('section', () => { this.buildSectionPlane(); this.updateClipping(); });
    state.on('structures', () => this.buildStructures());
    state.on('mine', () => { this.buildPlanned(); this.buildAreas(); });
    state.on('target', () => this.buildAreas());
    state.on('level', () => this.updateClipping());
    state.on('layers', () => { this.buildTopo(); this.buildUserLayers(); this.needsRender = true; });
    onThemeChange(() => this.rebuildAll(false));
  }

  private init() {
    if (this.initialised) return;
    this.initialised = true;
    try {
      this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'low-power' });
    } catch {
      this.host.append(h('div', { class: 'empty' }, 'WebGL is not available in this browser, so the 3D view cannot be shown.'));
      return;
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.localClippingEnabled = true;
    this.host.append(this.renderer.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'label-layer';
    this.host.append(this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // The mouse follows the app's own rules; the controls keep the scroll wheel and fingers.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: null };
    bindPointer(this.host, {
      move: (dx, dy, kind) => (kind === 'turn' ? this.spin(dx, dy, 0.006) : this.slide(dx, dy)),
      box: (b) => this.boxSelect(b),
    });
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => (this.needsRender = true));
    new ResizeObserver(() => this.resize()).observe(this.host);
    this.renderer.domElement.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.renderer.domElement.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.renderer.domElement.addEventListener('pointermove', (e) => { if (!e.buttons) this.track(e); });
    this.renderer.domElement.addEventListener('pointerleave', () => cursor.set(null));
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      if (!this.el.isConnected || this.el.offsetParent === null) return;
      if (this.tween) this.step();
      const moved = this.controls?.update() ?? false;
      if (this.needsRender || moved) {
        this.needsRender = false;
        this.cube.turn(this.camera.matrixWorldInverse.elements);
        this.renderer!.render(this.scene, this.camera);
        this.labels!.render(this.scene, this.camera);
      }
    };
    loop();
    this.rebuildAll(true);
  }

  activate() {
    this.init();
    this.resize();
  }

  private resize() {
    if (!this.renderer) return;
    const w = this.host.clientWidth, hgt = this.host.clientHeight;
    if (!w || !hgt) return;
    this.renderer.setSize(w, hgt);
    this.labels?.setSize(w, hgt);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    this.needsRender = true;
  }

  private local(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(x - this.origin.x, y - this.origin.y, z - this.origin.z);
  }

  private rebuildAll(resetCamera: boolean) {
    if (!this.renderer) return;
    const e = state.extent();
    if (e) {
      this.origin.set(Math.round((e.minX + e.maxX) / 2), Math.round((e.minY + e.maxY) / 2), Math.round(e.maxZ));
      const span = Math.max(e.maxX - e.minX, e.maxY - e.minY, e.maxZ - e.minZ, 10);
      this.radius = Math.max(0.6, span / 320);
    }
    this.buildFrame();
    this.buildTopo();
    this.buildUserLayers();
    this.buildHoles();
    this.buildStructures();
    this.buildPlanned();
    this.buildAreas();
    this.buildModel();
    this.buildSectionPlane();
    this.updateClipping();
    if (resetCamera) this.viewPreset('iso');
    this.needsRender = true;
  }

  private disposeGroup(g: THREE.Group) {
    g.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose();
      if (o instanceof CSS2DObject) o.element.remove();
    });
    g.clear();
  }

  private buildHoles() {
    if (!this.renderer) return;
    this.disposeGroup(this.holesGroup);
    this.disposeGroup(this.labelGroup);
    this.tubeMesh = null;
    this.segs = [];
    const p = state.project;
    if (!p || !state.holesVisible()) { this.needsRender = true; return; }
    const ref = state.holeField;
    const f = state.field(ref);
    // Thin traces for all holes
    const linePos: number[] = [];
    const selPos: number[] = [];
    for (const path of state.paths.values()) {
      const target = state.holeSel(path.holeId) ? selPos : linePos;
      for (let i = 1; i < path.md.length; i++) {
        target.push(path.x[i - 1] - this.origin.x, path.y[i - 1] - this.origin.y, path.z[i - 1] - this.origin.z);
        target.push(path.x[i] - this.origin.x, path.y[i] - this.origin.y, path.z[i] - this.origin.z);
      }
    }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
    this.holesGroup.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: cssHex('--c-hole'), transparent: true, opacity: 0.7, clippingPlanes: this.clipPlanes })));
    if (selPos.length) {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(selPos, 3));
      this.holesGroup.add(new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: cssHex('--c-hl', 0x00e5ff) })));
      this.addHighlight();
    }
    // Coloured tubes per interval (+ optional secondary strip beside them)
    if (ref && f) {
      this.tubeMesh = this.buildTubes(ref, 0, 1, this.segs);
      if (this.tubeMesh) this.holesGroup.add(this.tubeMesh);
    }
    const ref2 = state.stripField;
    if (ref2 && ref2 !== ref && state.field(ref2)) {
      const sec = this.buildTubes(ref2, 2.3, 0.75, null);
      if (sec) this.holesGroup.add(sec);
    }
    // Collars + labels
    const showLabels = state.showLabels && p.collars.length <= 600;
    const cg = new THREE.ConeGeometry(this.radius * 2.2, this.radius * 4, 8);
    cg.rotateX(-Math.PI / 2);
    cg.translate(0, 0, this.radius * 2);
    const cm = new THREE.MeshLambertMaterial({ color: cssHex('--c-collar'), clippingPlanes: this.clipPlanes });
    const inst = new THREE.InstancedMesh(cg, cm, p.collars.length);
    const mtx = new THREE.Matrix4();
    p.collars.forEach((c, i) => {
      mtx.makeTranslation(c.x - this.origin.x, c.y - this.origin.y, c.z - this.origin.z);
      inst.setMatrixAt(i, mtx);
      if (showLabels) {
        const div = h('div', { class: 'hole-label3d' + (state.holeSel(c.holeId) ? ' sel' : '') }, c.holeId);
        const o = new CSS2DObject(div);
        o.position.set(c.x - this.origin.x, c.y - this.origin.y, c.z - this.origin.z + this.radius * 6);
        this.labelGroup.add(o);
      }
    });
    this.holesGroup.add(inst);
    this.applyExag();
    if (this.clipPlanes.length) this.updateClipping();
    this.needsRender = true;
  }

  /** Glowing halo + collar ring around the selected hole so it stands out in any colour scheme. */
  private addHighlight() {
    const path = state.selectedHole ? state.paths.get(state.selectedHole) : undefined;
    if (!path || path.md.length < 2) return;
    const pts = Array.from(path.md, (_, i) => new THREE.Vector3(path.x[i] - this.origin.x, path.y[i] - this.origin.y, path.z[i] - this.origin.z));
    const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
    const col = cssHex('--c-hl', 0x00e5ff);
    const halo = new THREE.Mesh(
      new THREE.TubeGeometry(curve, Math.min(400, pts.length * 2), this.radius * 3.2, 10, false),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false, clippingPlanes: this.clipPlanes }),
    );
    halo.renderOrder = 50;
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(this.radius * 7, this.radius * 0.9, 8, 40),
      new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.9, depthWrite: false }),
    );
    ring.position.copy(pts[0]).add(new THREE.Vector3(0, 0, this.radius * 0.5));
    ring.renderOrder = 51;
    this.holesGroup.add(halo, ring);
  }

  /** Move the 3D camera so the selected hole is in the centre (keeps zoom and angle). */
  private focusSelected() {
    if (!this.controls) return;
    const path = state.selectedHole ? state.paths.get(state.selectedHole) : undefined;
    if (!path) return;
    const n = path.md.length - 1;
    const target = new THREE.Vector3((path.x[0] + path.x[n]) / 2 - this.origin.x, (path.y[0] + path.y[n]) / 2 - this.origin.y, ((path.z[0] + path.z[n]) / 2 - this.origin.z) * this.exag);
    const delta = target.clone().sub(this.controls.target);
    this.controls.target.copy(target);
    this.camera.position.add(delta);
    this.controls.update();
    this.needsRender = true;
  }

  /**
   * One merged tube mesh for all intervals of a field. `offset` (in tube radii) shifts the
   * strip sideways (horizontal, perpendicular to the hole) so a secondary field sits beside the main one.
   */
  private buildTubes(ref: string, offset: number, radiusFactor: number, segs: SegInfo[] | null): THREE.Mesh | null {
    const p = state.project;
    const f = state.field(ref);
    if (!p || !f) return null;
    const n = this.sides;
    const pos: number[] = [], nor: number[] = [], col: number[] = [], idx: number[] = [];
    const A = new THREE.Vector3(), B = new THREE.Vector3(), d = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), tmp = new THREE.Vector3(), side = new THREE.Vector3();
    const c3 = new THREE.Color();
    for (const c of p.collars) {
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const sel = state.holeSel(c.holeId);
      const r = this.radius * radiusFactor * (sel ? 1.6 : 1);
      for (const row of state.rowsFor(ref, c.holeId)) {
        const rgb = state.colorOf(ref, row.values[f.column]);
        if (!rgb) continue;
        const a = positionAt(path, row.from), b = positionAt(path, row.to);
        A.set(a.x - this.origin.x, a.y - this.origin.y, a.z - this.origin.z);
        B.set(b.x - this.origin.x, b.y - this.origin.y, b.z - this.origin.z);
        d.subVectors(B, A).normalize();
        if (offset) {
          // horizontal direction perpendicular to the hole (east for vertical holes)
          side.set(d.y, -d.x, 0);
          if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
          side.normalize().multiplyScalar(this.radius * offset);
          A.add(side); B.add(side);
        }
        tmp.set(Math.abs(d.z) < 0.9 ? 0 : 1, 0, Math.abs(d.z) < 0.9 ? 1 : 0);
        u.crossVectors(d, tmp).normalize();
        v.crossVectors(d, u).normalize();
        c3.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
        const base = pos.length / 3;
        for (let k = 0; k < n; k++) {
          const t = (k / n) * Math.PI * 2;
          const ox = Math.cos(t), oy = Math.sin(t);
          const nx = u.x * ox + v.x * oy, ny = u.y * ox + v.y * oy, nz = u.z * ox + v.z * oy;
          pos.push(A.x + nx * r, A.y + ny * r, A.z + nz * r, B.x + nx * r, B.y + ny * r, B.z + nz * r);
          nor.push(nx, ny, nz, nx, ny, nz);
          col.push(c3.r, c3.g, c3.b, c3.r, c3.g, c3.b);
        }
        for (let k = 0; k < n; k++) {
          const k2 = (k + 1) % n;
          const a0 = base + k * 2, a1 = a0 + 1, b0 = base + k2 * 2, b1 = b0 + 1;
          idx.push(a0, b0, a1, a1, b0, b1);
        }
        segs?.push({ holeId: c.holeId, row });
      }
    }
    if (!pos.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, clippingPlanes: this.clipPlanes }));
  }

  private buildFrame() {
    this.disposeGroup(this.frameGroup);
    const e = state.extent();
    if (!e) return;
    const pad = Math.max(10, (e.maxX - e.minX) * 0.04);
    const x0 = e.minX - pad, x1 = e.maxX + pad, y0 = e.minY - pad, y1 = e.maxY + pad, z0 = e.minZ - 5, z1 = e.maxZ + 10;
    const step = niceStep(Math.max(x1 - x0, y1 - y0) / 6);
    const pts: number[] = [];
    const L = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      const a = this.local(ax, ay, az), b = this.local(bx, by, bz);
      pts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    };
    // Floor grid
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) L(x, y0, z0, x, y1, z0);
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) L(x0, y, z0, x1, y, z0);
    // Box edges
    for (const [ax, ay] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) L(ax, ay, z0, ax, ay, z1);
    L(x0, y0, z1, x1, y0, z1); L(x1, y0, z1, x1, y1, z1); L(x1, y1, z1, x0, y1, z1); L(x0, y1, z1, x0, y0, z1);
    L(x0, y0, z0, x1, y0, z0); L(x1, y0, z0, x1, y1, z0); L(x1, y1, z0, x0, y1, z0); L(x0, y1, z0, x0, y0, z0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.frameGroup.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: cssHex('--c-frame'), transparent: true, opacity: 0.8 })));
    const tick = (txt: string, x: number, y: number, z: number, cls = '') => {
      const o = new CSS2DObject(h('div', { class: 'tick-label ' + cls }, txt));
      o.position.copy(this.local(x, y, z));
      this.frameGroup.add(o);
    };
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) tick(`${x.toFixed(0)}E`, x, y0, z0);
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) tick(`${y.toFixed(0)}N`, x1, y, z0);
    const zs = niceStep((z1 - z0) / 5);
    for (let z = Math.ceil(z0 / zs) * zs; z <= z1; z += zs) tick(`${z.toFixed(0)} RL`, x0, y0, z, 'rl');
    tick('N ↑', (x0 + x1) / 2, y1 + pad * 0.8, z0, 'north');
  }

  private buildPlanned() {
    if (!this.renderer) return;
    this.disposeGroup(this.plannedGroup);
    if (!this.plannedGroup.parent) this.world.add(this.plannedGroup);
    if (state.showPlanned && state.planned.length) {
      const pos: number[] = [], col: number[] = [];
      const c = new THREE.Color();
      for (const p of state.planned) {
        const t = plannedToe(p);
        c.set(p.color);
        pos.push(p.x - this.origin.x, p.y - this.origin.y, p.z - this.origin.z, t[0] - this.origin.x, t[1] - this.origin.y, t[2] - this.origin.z);
        col.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, clippingPlanes: this.clipPlanes }));
      lines.renderOrder = 60;
      this.plannedGroup.add(lines);
    }
    this.needsRender = true;
  }

  /** Areas as see-through blocks from their bottom to their top. */
  private buildAreas() {
    if (!this.renderer) return;
    this.disposeGroup(this.areaGroup);
    if (!this.areaGroup.parent) this.world.add(this.areaGroup);
    const full = state.fullRange();
    for (const a of state.shownAreas) {
      const lo = a.lo ?? full.lo, hi = a.hi ?? full.hi, sel = state.isTarget('area', a.id), col = cssHex(sel ? '--c-hl' : '--c-area');
      if (!(hi > lo) || a.outline.length < 3) continue;
      const flat = a.outline.map(([x, y]) => new THREE.Vector2(x - this.origin.x, y - this.origin.y));
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(flat), { depth: hi - lo, bevelEnabled: false });
      g.translate(0, 0, lo - this.origin.z);
      const body = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: sel ? 0.3 : 0.18, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: this.clipPlanes }));
      body.renderOrder = 70;
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), new THREE.LineBasicMaterial({ color: col, transparent: true, depthTest: false, clippingPlanes: this.clipPlanes }));
      edge.renderOrder = 71;
      const [lx, ly] = labelPoint(a.outline), tag = new CSS2DObject(h('div', { class: 'area-label3d' }, a.name));
      tag.renderOrder = 10; // above the hole names
      tag.position.set(lx - this.origin.x, ly - this.origin.y, hi - this.origin.z);
      this.areaGroup.add(body, edge, tag);
    }
    this.needsRender = true;
  }

  /** Oriented-core structures as small discs on the holes, coloured by type. */
  private buildStructures() {
    this.disposeGroup(this.structGroup);
    if (!this.structGroup.parent) this.world.add(this.structGroup);
    if (!state.showStructures) { this.needsRender = true; return; }
    const { items } = state.orientedStructures();
    const byType = new Map<string, typeof items>();
    for (const it of items) {
      if (state.hiddenStructureTypes.has(it.row.type)) continue;
      let a = byType.get(it.row.type);
      if (!a) byType.set(it.row.type, (a = []));
      a.push(it);
    }
    const disc = new THREE.CircleGeometry(this.radius * 4.5, 20);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1), nv = new THREE.Vector3(), pv = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    for (const [type, list] of byType) {
      const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(structureColor(type)), side: THREE.DoubleSide, transparent: true, opacity: 0.9, clippingPlanes: this.clipPlanes });
      const inst = new THREE.InstancedMesh(disc, mat, list.length);
      list.forEach((it, i) => {
        nv.set(it.normal[0], it.normal[1], it.normal[2]).normalize();
        q.setFromUnitVectors(up, nv);
        pv.set(it.pos.x - this.origin.x, it.pos.y - this.origin.y, it.pos.z - this.origin.z);
        m4.compose(pv, q, one);
        inst.setMatrixAt(i, m4);
      });
      inst.renderOrder = 7;
      this.structGroup.add(inst);
    }
    this.needsRender = true;
  }

  /** Area worth drawing terrain over: the drill holes plus a margin, or the DEM if smaller. */
  private terrainWindow(): [number, number, number, number] | null {
    const e = state.extent();
    if (!e) return null;
    const span = Math.max(e.maxX - e.minX, e.maxY - e.minY, 50);
    const pad = Math.max(10, span * 0.04);
    return [e.minX - pad, e.minY - pad, e.maxX + pad, e.maxY + pad];
  }

  private buildTopo() {
    if (this.topo) { this.topo.geometry.dispose(); (this.topo.material as THREE.Material).dispose(); this.world.remove(this.topo); this.topo = null; }
    const e = state.extent();
    const p = state.project;
    const win = this.terrainWindow();
    if (!e || !p || !win) return;
    const dem = projectDem(p.mapLayers);
    if (dem) { this.buildDemTerrain(dem, win); return; }
    if (p.collars.length < 3) return;
    const [x0, y0, x1, y1] = win;
    const n = 70;
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, n, n);
    const pa = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i) + (x0 + x1) / 2, y = pa.getY(i) + (y0 + y1) / 2;
      const z = state.topoAt(x, y);
      pa.setXYZ(i, x - this.origin.x, y - this.origin.y, z - this.origin.z + 0.2);
    }
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ color: 0xb8a582, transparent: true, opacity: isLight() ? 0.4 : 0.28, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: this.clipPlanes });
    this.topo = new THREE.Mesh(g, m);
    this.topo.renderOrder = 5;
    this.topo.visible = this.showTopo;
    this.world.add(this.topo);
  }

  /** Real terrain from the user's DEM, shaded by elevation, cropped to the drilling area. */
  private buildDemTerrain(dem: DemLayer, win: [number, number, number, number]) {
    const [b0, b1, b2, b3] = layerBounds(dem);
    const x0 = Math.max(win[0], b0), y0 = Math.max(win[1], b1), x1 = Math.min(win[2], b2), y1 = Math.min(win[3], b3);
    if (x1 <= x0 || y1 <= y0) return;
    const cell = Math.max(dem.dx, dem.dy, (x1 - x0) / 320, (y1 - y0) / 320);
    const nx = Math.max(2, Math.round((x1 - x0) / cell) + 1), ny = Math.max(2, Math.round((y1 - y0) / cell) + 1);
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3);
    const ok = new Uint8Array(nx * ny);
    const range = Math.max(1e-6, dem.zmax - dem.zmin);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + ((x1 - x0) * i) / (nx - 1), y = y0 + ((y1 - y0) * j) / (ny - 1);
      const z = demSample(dem, x, y);
      const k = j * nx + i;
      ok[k] = Number.isFinite(z) ? 1 : 0;
      pos[k * 3] = x - this.origin.x; pos[k * 3 + 1] = y - this.origin.y; pos[k * 3 + 2] = (Number.isFinite(z) ? z : dem.zmin) - this.origin.z;
      const t = Number.isFinite(z) ? (z - dem.zmin) / range : 0;
      col[k * 3] = 0.42 + 0.3 * t; col[k * 3 + 1] = 0.5 + 0.12 * t; col[k * 3 + 2] = 0.38 + 0.12 * t;
    }
    const idx: number[] = [];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      if (ok[a] && ok[b] && ok[c]) idx.push(a, b, c);
      if (ok[b] && ok[d] && ok[c]) idx.push(b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: dem.opacity * 0.9, side: THREE.DoubleSide, depthWrite: dem.opacity > 0.95, clippingPlanes: this.clipPlanes, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.topo = new THREE.Mesh(g, m);
    this.topo.renderOrder = 4;
    this.topo.visible = dem.visible;
    this.world.add(this.topo);
  }

  private texture(url: string): THREE.Texture {
    let t = this.texCache.get(url);
    if (!t) {
      t = new THREE.TextureLoader().load(url, () => { this.needsRender = true; });
      t.colorSpace = THREE.SRGBColorSpace;
      t.anisotropy = 4;
      this.texCache.set(url, t);
    }
    return t;
  }

  /** Orthophotos draped on the terrain, and DXF lines / 3D faces. */
  private buildUserLayers() {
    this.disposeGroup(this.userGroup);
    this.userGroup.clear();
    if (!this.userGroup.parent) this.world.add(this.userGroup);
    const win = this.terrainWindow();
    if (!win || !state.project) return;
    const live = new Set<string>();
    for (const l of state.mapLayers) {
      if (l.kind === 'image') live.add(l.dataUrl);
      if (!l.visible) continue;
      if (l.kind === 'image') this.userGroup.add(this.drapeImage(l, win));
      else if (l.kind === 'lines') for (const o of this.cadObjects(l)) this.userGroup.add(o);
    }
    for (const [url, t] of this.texCache) if (!live.has(url)) { t.dispose(); this.texCache.delete(url); }
  }

  private drapeImage(l: ImageLayer, win: [number, number, number, number]): THREE.Object3D {
    const span = Math.max(win[2] - win[0], win[3] - win[1]);
    const x0 = Math.max(l.minX, win[0] - span), y0 = Math.max(l.minY, win[1] - span), x1 = Math.min(l.maxX, win[2] + span), y1 = Math.min(l.maxY, win[3] + span);
    if (x1 <= x0 || y1 <= y0) return new THREE.Group();
    const n = 160;
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, n, n);
    const pa = g.getAttribute('position') as THREE.BufferAttribute, uv = g.getAttribute('uv') as THREE.BufferAttribute;
    const lift = Math.max(0.3, span / 4000);
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i) + (x0 + x1) / 2, y = pa.getY(i) + (y0 + y1) / 2;
      pa.setXYZ(i, x - this.origin.x, y - this.origin.y, state.topoAt(x, y) + lift - this.origin.z);
      uv.setXY(i, (x - l.minX) / (l.maxX - l.minX), (y - l.minY) / (l.maxY - l.minY));
    }
    g.computeVertexNormals();
    const m = new THREE.MeshBasicMaterial({ map: this.texture(l.dataUrl), transparent: true, opacity: l.opacity, side: THREE.DoubleSide, depthWrite: l.opacity > 0.95, clippingPlanes: this.clipPlanes, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 5;
    return mesh;
  }

  private cadObjects(l: LinesLayer): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const span = Math.max(l.bbox[3] - l.bbox[0], l.bbox[4] - l.bbox[1], 10);
    const lift = Math.max(0.6, span / 2000);
    const zOf = (x: number, y: number, z: number) => (l.draped || !Number.isFinite(z) ? state.topoAt(x, y) + lift : z) - this.origin.z;
    const linePos: number[] = [], lineCol: number[] = [], facePos: number[] = [], faceCol: number[] = [];
    const cols = l.groupColors.map((c) => new THREE.Color(c));
    const P = l.xyz;
    for (let k = 0; k < l.starts.length - 1; k++) {
      const a = l.starts[k], b = l.starts[k + 1];
      if (l.hiddenGroups?.includes(l.group[k])) continue;
      const c = cols[l.group[k]];
      const pt = (i: number) => [P[3 * i] - this.origin.x, P[3 * i + 1] - this.origin.y, zOf(P[3 * i], P[3 * i + 1], P[3 * i + 2])];
      if (l.kinds[k] === 2) {
        const v = Array.from({ length: b - a }, (_, i) => pt(a + i));
        for (let t = 1; t + 1 < v.length; t++) for (const q of [v[0], v[t], v[t + 1]]) { facePos.push(q[0], q[1], q[2]); faceCol.push(c.r, c.g, c.b); }
        continue;
      }
      const m = b - a + (l.kinds[k] === 1 ? 1 : 0);
      for (let i = 0; i < m - 1; i++) {
        const p = pt(a + (i % (b - a))), q = pt(a + ((i + 1) % (b - a)));
        linePos.push(p[0], p[1], p[2], q[0], q[1], q[2]);
        lineCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }
    if (linePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(lineCol, 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: l.opacity, clippingPlanes: this.clipPlanes }));
      ls.renderOrder = 6;
      out.push(ls);
    }
    if (facePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(facePos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(faceCol, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.6 * l.opacity, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: this.clipPlanes }));
      mesh.renderOrder = 6;
      out.push(mesh);
      const edges = new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: cols[0] ?? 0xffffff, transparent: true, opacity: 0.18 * l.opacity, clippingPlanes: this.clipPlanes }));
      out.push(edges);
    }
    return out;
  }


  private buildModel() {
    if (!this.renderer) return;
    this.disposeGroup(this.modelGroup);
    const r = state.model;
    const meta = state.modelMeta;
    if (r && meta) {
      // A cut level is shown as filled blocks; shells cut that thin would only be outlines.
      const cut = !!this.band();
      const list = cut ? [] : displayMeshes(r, meta.field);
      const nShell = list.length;
      list.forEach((m, i) => {
        if (!m.indices.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(m.positions.slice(), 3));
        g.setIndex(new THREE.BufferAttribute(m.indices, 1));
        g.translate(-this.origin.x, -this.origin.y, -this.origin.z);
        g.computeVertexNormals();
        const op = m.below ? this.opacity * 0.4 : r.kind === 'grade' ? Math.min(1, this.opacity * (0.45 + 0.55 * ((i + 1) / nShell))) : this.opacity;
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(m.hex), roughness: 0.65, metalness: 0.05, transparent: op < 1, opacity: op,
          side: THREE.DoubleSide, depthWrite: op >= 0.95, clippingPlanes: this.clipPlanes, polygonOffset: true, polygonOffsetFactor: 1,
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.name = m.key;
        mesh.visible = m.shown;
        mesh.renderOrder = 10 + i;
        this.modelGroup.add(mesh);
      });
      if (cut || (r.kind === 'grade' && (this.showBlocks || state.activeModel()?.imported))) this.buildBlocks();
    }
    this.applyExag();
    this.needsRender = true;
  }

  private buildBlocks() {
    const r = state.model, meta = state.modelMeta;
    if (!r || !meta) return;
    const g = r.grid;
    const V = r.values, sx = 1, sy = g.nx, sz = g.nx * g.ny;
    const band = this.band();
    const k0 = band ? Math.max(0, Math.floor((band.lo - (g.oz - g.dz / 2)) / g.dz + 1e-6)) : 0, k1 = band ? Math.min(g.nz - 1, Math.ceil((band.hi - (g.oz - g.dz / 2)) / g.dz - 1e-6) - 1) : g.nz - 1;
    // Whole model: richer material is solid and poorer material is glass around it, so the ore inside shows. Cut to a level: all solid.
    const geo = r.kind === 'geology', unit = state.project?.style.categoryColors[meta.field] ?? {};
    const { breaks, colors } = geo ? { breaks: [], colors: r.categories.map((c) => unit[c] ?? '#999999') } : state.materials(meta.field);
    const n = colors.length, on = colors.map((_, i) => state.classShown(meta.field, geo ? r.categories[i] : i));
    const cls = (v: number) => { if (geo) return v; let i = 0; while (i < breaks.length && v >= breaks[i]) i++; return i; };
    const alpha = (c: number) => (band || geo || c === n - 1 ? 1 : c === 0 ? 0.07 : 0.14 + 0.5 * ((c - 1) / Math.max(1, n - 2)));
    // Class of every block, -1 for empty or hidden.
    const K = new Int16Array(V.length);
    for (let i = k0 * sz; i < (k1 + 1) * sz; i++) { const c = Number.isNaN(V[i]) || V[i] < 0 && geo ? -1 : cls(V[i]); K[i] = c >= 0 && on[c] ? c : -1; }
    // Only blocks touching something else can be seen; skipping the rest keeps big models smooth. Glass needs its edge against richer blocks left out.
    const open = (i: number, c: number) => (alpha(c) < 1 ? K[i] < c : K[i] < 0 || alpha(K[i]) < 1);
    const seenFrom = (i: number, c: number, ix: number, iy: number, iz: number) => ix === 0 || iy === 0 || iz === k0 || ix === g.nx - 1 || iy === g.ny - 1 || iz === k1
      || open(i - sx, c) || open(i + sx, c) || open(i - sy, c) || open(i + sy, c) || open(i - sz, c) || open(i + sz, c) || (this.clipCorridor && alpha(c) === 1);
    const list: number[][] = colors.map(() => []);
    for (let iz = k0, i = k0 * sz; iz <= k1; iz++) for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++, i++) { const c = K[i]; if (c >= 0 && seenFrom(i, c, ix, iy, iz)) list[c].push(i); }
    const total = list.reduce((q, l) => q + l.length, 0), stride = Math.max(1, Math.ceil(total / 250000));
    const m4 = new THREE.Matrix4();
    const sizes = { solid: new THREE.BoxGeometry(g.dx * 0.94, g.dy * 0.94, g.dz * 0.94), glass: new THREE.BoxGeometry(g.dx, g.dy, g.dz) };
    for (let c = n - 1; c >= 0; c--) {
      const a = alpha(c), ids = list[c], count = Math.ceil(ids.length / stride);
      if (!count) continue;
      const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(colors[c]), clippingPlanes: this.clipPlanes, transparent: a < 1, opacity: a });
      const inst = new THREE.InstancedMesh(a < 1 ? sizes.glass : sizes.solid, mat, count);
      for (let k = 0; k < count; k++) {
        const i = ids[k * stride], iz = Math.floor(i / sz), iy = Math.floor((i - iz * sz) / sy), ix = i - iz * sz - iy * sy;
        m4.makeTranslation(g.ox + ix * g.dx - this.origin.x, g.oy + iy * g.dy - this.origin.y, g.oz + iz * g.dz - this.origin.z);
        inst.setMatrixAt(k, m4);
      }
      inst.name = '__blocks';
      inst.userData.faint = a < 0.1;
      inst.renderOrder = 40 + (n - c) * 2;
      if (a < 1) {
        // First only depth, then colour: every class shows one clean skin instead of stacked faces.
        const depth = new THREE.InstancedMesh(sizes.glass, new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true, clippingPlanes: this.clipPlanes }), count);
        depth.instanceMatrix = inst.instanceMatrix;
        depth.name = '__depth';
        depth.renderOrder = inst.renderOrder - 1;
        this.modelGroup.add(depth);
      }
      this.modelGroup.add(inst);
    }
  }

  private buildSectionPlane() {
    this.disposeGroup(this.sectionGroup);
    const s = state.section;
    const e = state.extent();
    if (!s || !e || !this.renderer) return;
    const a = (s.azimuth * Math.PI) / 180;
    const ux = Math.sin(a), uy = Math.cos(a);
    const z0 = e.minZ - 10, z1 = e.maxZ + 15;
    const p1 = this.local(s.cx - ux * s.halfLength, s.cy - uy * s.halfLength, z0);
    const p2 = this.local(s.cx + ux * s.halfLength, s.cy + uy * s.halfLength, z0);
    const q1 = this.local(s.cx - ux * s.halfLength, s.cy - uy * s.halfLength, z1);
    const q2 = this.local(s.cx + ux * s.halfLength, s.cy + uy * s.halfLength, z1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([p1.x, p1.y, p1.z, p2.x, p2.y, p2.z, q2.x, q2.y, q2.z, p1.x, p1.y, p1.z, q2.x, q2.y, q2.z, q1.x, q1.y, q1.z], 3));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: cssHex('--c-section'), transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false }));
    const eg = new THREE.EdgesGeometry(g);
    this.sectionGroup.add(m, new THREE.LineSegments(eg, new THREE.LineBasicMaterial({ color: cssHex('--c-section'), transparent: true, opacity: 0.5 })));
    this.sectionGroup.visible = this.clipCorridor;
    this.applyExag();
    this.needsRender = true;
  }

  /** Elevations between which the ground is shown, when the view is cut to the picked level. */
  private band(): { lo: number; hi: number } | null {
    return state.cut.on && state.picked ? { lo: state.picked.lo - state.cut.below, hi: state.picked.hi + state.cut.above } : null;
  }

  setExag(v: number) { this.exag = v; this.applyExag(); }
  getExag(): number { return this.exag; }
  setCorridor(on: boolean) { this.clipCorridor = on && !!state.section; this.updateClipping(); }
  get corridor(): boolean { return this.clipCorridor; }
  setTopo(on: boolean) { this.showTopo = on; if (this.topo) this.topo.visible = on; this.needsRender = true; }
  get topoShown(): boolean { return this.showTopo; }
  /** How the shown model is drawn. */
  modelLook(p?: { opacity?: number; blocks?: boolean }): { opacity: number; blocks: boolean } {
    if (p) { if (p.opacity !== undefined) this.opacity = p.opacity; if (p.blocks !== undefined) this.showBlocks = p.blocks; this.buildModel(); }
    return { opacity: this.opacity, blocks: this.showBlocks };
  }

  private updateClipping() {
    this.clipPlanes.length = 0;
    const s = state.section;
    if (this.clipCorridor && s) {
      const a = (s.azimuth * Math.PI) / 180;
      const vx = Math.cos(a), vy = -Math.sin(a);
      const cx = s.cx - this.origin.x, cy = s.cy - this.origin.y;
      const d = vx * cx + vy * cy;
      this.clipPlanes.push(new THREE.Plane(new THREE.Vector3(vx, vy, 0), -(d - s.halfWidth)));
      this.clipPlanes.push(new THREE.Plane(new THREE.Vector3(-vx, -vy, 0), d + s.halfWidth));
    }
    const band = this.band();
    if (band) {
      this.clipPlanes.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), (band.hi - this.origin.z) * this.exag + 0.01));
      this.clipPlanes.push(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(band.lo - this.origin.z) * this.exag + 0.01));
    }
    // Cutting the view opens up hidden blocks, so redraw them when the cut changes.
    const key = `${this.clipCorridor}|${band ? `${band.lo},${band.hi}` : ''}`;
    if (key !== this.cutKey) { this.cutKey = key; if (band || this.modelGroup.getObjectByName('__blocks')) this.buildModel(); }
    this.sectionGroup.visible = this.clipCorridor;
    const tmp = new THREE.Vector3();
    for (const o of [...this.labelGroup.children, ...this.areaGroup.children.filter((q) => q instanceof CSS2DObject)]) {
      tmp.set(o.position.x, o.position.y, o.position.z * this.exag);
      o.visible = this.clipPlanes.every((pl) => pl.distanceToPoint(tmp) >= -this.radius * 4);
    }
    this.needsRender = true;
  }

  private applyExag() {
    this.world.scale.set(1, 1, this.exag);
    if (this.band()) this.updateClipping();
    this.needsRender = true;
  }

  /** Glide to a standard view that frames everything. */
  viewPreset(kind: CubeView | 'section' | 'fit') {
    if (!this.controls) return;
    const e = state.extent();
    if (!e) return;
    const cx = (e.minX + e.maxX) / 2 - this.origin.x, cy = (e.minY + e.maxY) / 2 - this.origin.y, cz = ((e.minZ + e.maxZ) / 2 - this.origin.z) * this.exag;
    const span = Math.max(e.maxX - e.minX, e.maxY - e.minY, (e.maxZ - e.minZ) * this.exag, 50);
    const dist = span * (kind === 'iso' ? 1.75 : 1.45);
    const target = new THREE.Vector3(cx, cy, cz);
    let dir = new THREE.Vector3(-0.6, -0.9, 0.7);
    if (kind === 'fit') dir = this.camera.position.clone().sub(this.controls.target);
    if (kind === 'top') dir = new THREE.Vector3(0, -0.001, 1);
    if (kind === 'bottom') dir = new THREE.Vector3(0, -0.001, -1);
    if (kind === 'south') dir = new THREE.Vector3(0, -1, 0.05);
    if (kind === 'north') dir = new THREE.Vector3(0, 1, 0.05);
    if (kind === 'west') dir = new THREE.Vector3(-1, 0, 0.05);
    if (kind === 'east') dir = new THREE.Vector3(1, 0, 0.05);
    if (kind === 'section' && state.section) {
      const a = (state.section.azimuth * Math.PI) / 180;
      dir = new THREE.Vector3(-Math.cos(a), Math.sin(a), 0.05);
      target.set(state.section.cx - this.origin.x, state.section.cy - this.origin.y, cz);
    }
    dir.normalize();
    const from = { p: this.camera.position.clone(), t: this.controls.target.clone() }, to = target.clone().addScaledVector(dir, dist);
    this.camera.near = Math.max(0.5, span / 2000);
    this.camera.far = span * 50;
    this.camera.updateProjectionMatrix();
    if (this.framed && !matchMedia('(prefers-reduced-motion: reduce)').matches) this.tween = { p0: from.p, p1: to, t0: from.t, t1: target, at: performance.now() };
    else { this.camera.position.copy(to); this.controls.target.copy(target); this.controls.update(); }
    this.framed = true;
    this.needsRender = true;
  }
  private framed = false;

  private step() {
    const w = this.tween!, k = Math.min(1, (performance.now() - w.at) / 380), e = 1 - (1 - k) ** 3;
    const t = w.t0.clone().lerp(w.t1, e), a = w.p0.clone().sub(w.t0), b = w.p1.clone().sub(w.t1);
    const len = a.length() + (b.length() - a.length()) * e;
    const d = a.normalize().lerp(b.normalize(), e);
    if (d.lengthSq() < 1e-4) d.set(0.3, -0.6, 0.6); // passing straight through the target
    this.camera.position.copy(t).addScaledVector(d.normalize(), len);
    this.controls!.target.copy(t);
    if (k >= 1) this.tween = null;
    this.needsRender = true;
  }

  fit() { this.viewPreset('fit'); }

  /** Slide the model so the point under the pointer stays under it. */
  private slide(dx: number, dy: number) {
    if (!this.controls) return;
    this.tween = null;
    const t = this.controls.target, d = this.camera.position.distanceTo(t);
    const px = (2 * d * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.host.clientHeight);
    const e = this.camera.matrix.elements;
    const by = new THREE.Vector3(e[0], e[1], e[2]).multiplyScalar(-dx * px).addScaledVector(new THREE.Vector3(e[4], e[5], e[6]), dy * px);
    this.camera.position.add(by); t.add(by);
    this.controls.update();
    this.needsRender = true;
  }

  private boxSelect(b: Box) {
    const p = state.project, W = this.host.clientWidth, H = this.host.clientHeight, v = new THREE.Vector3();
    if (!p || !state.holesVisible()) return;
    const at = (x: number, y: number, z: number): [number, number] | null => {
      v.set(x - this.origin.x, y - this.origin.y, (z - this.origin.z) * this.exag);
      if (this.clipPlanes.some((q) => q.distanceToPoint(v) < 0)) return null;
      v.project(this.camera);
      return v.z > 1 ? null : [((v.x + 1) / 2) * W, ((1 - v.y) / 2) * H];
    };
    const ids: Target[] = [];
    for (const c of p.collars) {
      const t = state.paths.get(c.holeId);
      if (!t) continue;
      const n = t.md.length - 1, step = Math.max(1, Math.floor(n / 8)), pts: [number, number][] = [];
      for (let i = 0; i <= n; i += step) { const q = at(t.x[i], t.y[i], t.z[i]); if (q) pts.push(q); }
      const q = at(t.x[n], t.y[n], t.z[n]);
      if (q) pts.push(q);
      if (boxTakes(b, pts)) ids.push({ kind: 'hole', id: c.holeId });
    }
    state.setTargets(b.add ? [...state.targets, ...ids.filter((t) => 'id' in t && !state.isTarget('hole', t.id))] : ids);
  }

  /** Turn the model by a drag on the cube: its near side follows the pointer. */
  private spin(dx: number, dy: number, k = 0.015) {
    if (!this.controls) return;
    this.tween = null;
    const t = this.controls.target, o = this.camera.position.clone().sub(t), r = o.length();
    const turn = Math.atan2(o.y, o.x) - dx * k, tilt = Math.min(Math.PI - 0.001, Math.max(0.001, Math.acos(o.z / r) - dy * k));
    this.camera.position.set(t.x + r * Math.sin(tilt) * Math.cos(turn), t.y + r * Math.sin(tilt) * Math.sin(turn), t.z + r * Math.cos(tilt));
    this.controls.update();
    this.needsRender = true;
  }

  zoom(f: number) {
    if (!this.controls) return;
    const t = this.controls.target;
    this.tween = { p0: this.camera.position.clone(), p1: t.clone().add(this.camera.position.clone().sub(t).multiplyScalar(f)), t0: t.clone(), t1: t.clone(), at: performance.now() };
  }

  /** Pointer position on the picked level, or on the ground surface when all levels are shown. */
  private track(e: PointerEvent) {
    if (!this.renderer) return;
    const r = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), this.camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    const at = (k: number) => ({ x: o.x + d.x * k + this.origin.x, y: o.y + d.y * k + this.origin.y, z: (o.z + d.z * k) / this.exag + this.origin.z });
    const hit = (z: number) => ((z - this.origin.z) * this.exag - o.z) / d.z;
    if (Math.abs(d.z) < 1e-6) { cursor.set(null); return; }
    let k = hit(state.picked ? state.picked.hi : this.origin.z);
    // The ground is not flat: a few corrections land the ray on it.
    if (!state.picked) for (let i = 0; i < 6; i++) { const q = at(k); k = hit(state.topoAt(q.x, q.y)); }
    const ext = state.extent(), q = at(k);
    const pad = ext ? Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY) : 0;
    if (!(k > 0) || !ext || q.x < ext.minX - pad || q.x > ext.maxX + pad || q.y < ext.minY - pad || q.y > ext.maxY + pad) { cursor.set(null); return; }
    cursor.set(q);
  }

  private downAt: { x: number; y: number } | null = null;
  private onPointerDown(e: PointerEvent) { this.downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null; }
  private onPointerUp(e: PointerEvent) {
    if (!this.downAt || Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 4) return;
    this.pick(e);
  }

  /** No hole under the pointer: try the model, and show the block that was clicked. */
  private pickBlock(ray: THREE.Raycaster, px: number, py: number) {
    this.infoEl.classList.add('hidden');
    const m = state.activeModel(), seen = this.modelGroup.children.filter((c) => c.visible && c.name !== '__depth' && !c.userData.faint);
    const hit = ray.intersectObjects(seen, false).find((q) => this.clipPlanes.every((p) => p.distanceToPoint(q.point) >= -0.05));
    if (!hit || !m?.result || !m.meta) { state.setTargets([]); return; }
    state.pick({ kind: 'model', id: m.id });
    const q = hit.point.clone().addScaledVector(ray.ray.direction, m.result.grid.dz * 0.05);
    const x = q.x + this.origin.x, y = q.y + this.origin.y, z = q.z / this.exag + this.origin.z, v = gradeAt(m, x, y, z);
    const lines: Node[] = [h('b', null, m.name)];
    if (v !== null) {
      const mat = m.kind === 'grade' ? state.materials(m.meta.field) : null;
      lines.push(h('div', null, mat ? `${mat.names[classOf(mat.breaks, v)]}, ${v.toFixed(3)} ${m.meta.unit}` : m.result.categories[v] ?? ''));
    }
    lines.push(h('div', null, `X ${x.toFixed(1)}  Y ${y.toFixed(1)}  Z ${z.toFixed(1)}`));
    this.infoEl.replaceChildren(...lines);
    this.infoEl.style.left = `${px + 12}px`;
    this.infoEl.style.top = `${py + 12}px`;
    this.infoEl.classList.remove('hidden');
  }

  private pick(e: PointerEvent) {
    if (!this.renderer) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = (this.tubeMesh ? ray.intersectObject(this.tubeMesh, false) : []).filter((hh) => this.clipPlanes.every((p) => p.distanceToPoint(hh.point) >= 0));
    if (!hits.length || hits[0].faceIndex === undefined || hits[0].faceIndex === null) {
      if (!e.shiftKey) this.pickBlock(ray, e.clientX - rect.left, e.clientY - rect.top);
      return;
    }
    const seg = this.segs[Math.floor(hits[0].faceIndex / (this.sides * 2))];
    if (!seg) return;
    state.pick({ kind: 'hole', id: seg.holeId }, e.shiftKey);
    const row = seg.row;
    const lines: Node[] = [h('b', null, seg.holeId)];
    if (row) {
      lines.push(h('div', null, `${row.from}–${row.to} m`));
      for (const t of state.project?.tables ?? []) {
        const rows = state.byHole.get(t.id)?.get(seg.holeId) ?? [];
        const mid = (row.from + row.to) / 2;
        const hit = rows.find((r) => r.from <= mid && r.to >= mid);
        if (!hit) continue;
        for (const c of t.columns) {
          const v = hit.values[c.name];
          if (v === null || v === undefined) continue;
          const nv = toNumber(v);
          lines.push(h('div', null, `${c.name}: ${c.kind === 'numeric' && nv !== null ? nv : v}${c.unit ? ' ' + c.unit : ''}`));
        }
      }
    }
    this.infoEl.replaceChildren(...lines);
    this.infoEl.style.left = `${e.clientX - rect.left + 12}px`;
    this.infoEl.style.top = `${e.clientY - rect.top + 12}px`;
    this.infoEl.classList.remove('hidden');
  }

  screenshot() {
    const out = this.picture();
    out?.toBlob((b) => { if (b) download(`${state.project?.name ?? '3d'}-view.png`.replace(/[^\w.\- ]+/g, ''), b); else toast('Could not capture image', 'error'); });
  }

  /** The view as it looks now; `paper` leaves the background white. */
  picture(paper = false): HTMLCanvasElement | null {
    if (!this.renderer || !this.renderer.domElement.width) return null;
    this.renderer.render(this.scene, this.camera);
    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = paper ? '#ffffff' : cssVar('--bg-3d', '#11161d');
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    return out;
  }
}

interface DisplayMesh { shown: boolean; key: string; text: string; hex: string; below: boolean; positions: Float32Array; indices: Uint32Array }
const envelopeCache = new WeakMap<ModelResult, { positions: Float32Array; indices: Uint32Array }>();

/**
 * Meshes to draw for a model. Grade models also get the "below lowest cut-off" body:
 * the outline of every block the model estimated, so low grades are shown too.
 */
function displayMeshes(r: ModelResult, field: string): DisplayMesh[] {
  const unit = state.field(field)?.unit ?? '';
  const hexOf = (v: number) => { const rgb = state.colorOf(field, v); return rgb ? rgbToHex(rgb) : '#999999'; };
  if (r.kind === 'geology') return r.meshes.map((m) => ({ shown: state.classShown(field, m.label), key: m.label, text: m.label, hex: state.project?.style.categoryColors[field]?.[m.label] ?? '#999999', below: false, positions: m.positions, indices: m.indices }));
  if (!r.meshes.length) return []; // imported models are drawn as blocks
  const out: DisplayMesh[] = [];
  const levels = r.meshes.map((m) => parseFloat(m.label)).filter(Number.isFinite);
  const lowest = levels.length ? Math.min(...levels) : NaN;
  let env = envelopeCache.get(r);
  if (!env) {
    const f = new Float32Array(r.values.length);
    for (let i = 0; i < f.length; i++) f[i] = Number.isNaN(r.values[i]) ? -1 : 1;
    env = surfaceNets(f, r.grid, 2);
    envelopeCache.set(r, env);
  }
  out.push({ shown: state.classShown(field, 0), key: '__below', text: Number.isFinite(lowest) ? `< ${lowest} ${unit} (rest of model)` : 'All modelled', hex: hexOf(Number.isFinite(lowest) ? lowest * 0.5 : 0), below: true, ...env });
  const br = state.materials(field).breaks;
  for (const m of r.meshes) out.push({ shown: state.classShown(field, Math.max(1, br.indexOf(parseFloat(m.label)) + 1)), key: m.label, text: `≥ ${m.label} ${unit}`, hex: hexOf(parseFloat(m.label)), below: false, positions: m.positions, indices: m.indices });
  return out;
}

export function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

// Re-export for colour conversions in other modules
export { hexToRgb };
