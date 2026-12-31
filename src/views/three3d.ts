import { cssHex, cssVar, isLight, onThemeChange } from '../ui/theme';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { positionAt } from '../core/desurvey';
import { rampColor, normalise, rgbToHex, hexToRgb } from '../core/color';
import { toNumber } from '../core/intervals';
import { state, type Extent, type Target } from '../state';
import { cursor } from '../ui/cursor';
import { icon, type IconName } from '../ui/icons';
import { pen } from '../ui/pen';
import { Ruler } from '../ui/ruler';
import { tip } from '../ui/tip';
import type { P3 } from '../core/ruler';
import type { Looks } from '../core/savedView';
import type { Spot } from '../ui/viewMenu';
import { bindPointer, boxTakes, moveKey, type Box } from '../ui/move';
import { isDrawn } from '../core/drawn';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { digColour, digSetup } from '../dig';
import { drawn } from '../models';
import { blockColour, gradeAt } from './blockDraw';
import { classOf } from '../core/mine';
import type { ValuePart } from '../core/values';
import { covered, MIN_LENGTH, placeValues, textWidth, valuesNote, writeValues, type Taken, type ValueSpot } from './values';
import { viewCube, type CubeView } from '../ui/viewCube';
import { northMark } from '../ui/northMark';
import { addModel, type Corridor } from './modelMesh';
import { demSample, demTint, layerBounds, projectDem } from '../core/layers';
import { closedIn } from '../io/solids';
import { bodiesIn, bodySolid, itemsOfAll, pieceAt, type Piece } from '../io/parts';
import { blockRows } from '../properties';
import { fromGrid, toGrid } from '../core/grid';
import { PLAIN, sampleRows } from '../ui/samplesPanel';
import type { Collar, DemLayer, ImageLayer, LinesLayer, PointsLayer, SurfaceSample } from '../core/types';
import { structureColor } from './structures';
import { download, h, toast } from '../ui/dom';
import { fieldRef, type IntervalRow } from '../core/types';
import { labelPoint, plannedToe } from '../core/mine';

/** Name, value, and its colour when it has one. */
type InfoRow = [string, string, string?];
interface SegInfo { holeId: string; row: IntervalRow | null }
/** What is under the pointer. `ground`: something so wide that a click on it often means nothing else. */
interface Hit { t: Target; piece?: Piece; point: THREE.Vector3; seg?: SegInfo; row?: SurfaceSample; block?: true; ground?: true }
/** How far a click may be from a line, in pixels. */
const REACH = 6;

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
  private planeGroup = new THREE.Group();
  private modelGroup = new THREE.Group();
  private sectionGroup = new THREE.Group();
  private topo: THREE.Mesh | null = null;
  private userGroup = new THREE.Group();
  private structGroup = new THREE.Group();
  private plannedGroup = new THREE.Group();
  private areaGroup = new THREE.Group();
  /** Marks over the parts that are selected. */
  private markGroup = new THREE.Group();
  /** Data written beside the intervals: the two ends and middle of each, in model coordinates. */
  private values: { p: Float64Array; text: string; parts: ValuePart[]; hole: string; close: boolean }[] = [];
  private valueCanvas = h('canvas', { class: 'value-layer' });
  private valueNote = h('div', { class: 'values-note hidden' });
  private names: Taken[] = [];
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
  private cutKey = '|';
  private cube: ReturnType<typeof viewCube>;
  private north = northMark();
  /** The box with its floor grid and coordinates. Kept on this device, like the other choices about the screen. */
  private box = (() => { try { return localStorage.getItem('cs.box') !== 'off'; } catch { return true; } })();
  private tween: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; at: number } | null = null;
  private clipPlanes: THREE.Plane[] = [];
  /** Only the level cut: blocks of a section are left out one by one, so none is sliced open. */
  private levelPlanes: THREE.Plane[] = [];
  /** Point the view turns about while the pointer is held, and the one the wheel zooms to. */
  private pivot: THREE.Vector3 | null = null;
  private wheelAt: { x: number; y: number; at: number; p: THREE.Vector3 } | null = null;
  /** Place in the model that the details box belongs to. */
  private infoAt: THREE.Vector3 | null = null;
  private infoEl: HTMLElement;
  readonly ruler: Ruler;
  /** How each model is drawn, by its id. */
  private looks = new Map<string, { opacity: number; blocks: boolean }>();
  private showTopo = true;
  private initialised = false;

  constructor() {
    this.host = h('div', { class: 'three-host' });
    this.infoEl = h('div', { class: 'pick-info hidden' });
    this.ruler = new Ruler(this.host, () => 'Click two or more points on holes, blocks, solids or the ground. A click near the end of a hole or a corner of a line takes that exact point. Press Enter to finish.', () => { this.needsRender = true; });
    this.cube = viewCube((v) => this.viewPreset(v), (dx, dy) => this.spin(dx, dy));
    state.on('section', () => { if (!state.section) this.clipCorridor = false; });
    const nav = (name: IconName, label: string, what: string, fn: () => void) => tip(h('button', { class: 'nav-btn', onclick: fn }, icon(name, 18)), label, what, 'left');
    this.el = h('div', { class: 'view three-view' },
      this.host,
      this.north.el,
      h('div', { class: 'nav-stack' }, this.cube.el,
        h('div', { class: 'nav-col' },
          nav('iso', 'Angled view', 'Look at everything from a corner. Hold the wheel and drag to turn the view; drag with the right button to slide it.', () => this.viewPreset('iso')),
          nav('fit', 'Fit', 'Bring everything back into view.', () => this.fit()),
          nav('plus', 'Zoom in', 'Or scroll up.', () => this.zoom(0.75)),
          nav('minus', 'Zoom out', 'Or scroll down.', () => this.zoom(1.333)))),
      this.valueNote,
      this.ruler.banner,
      cursor.twin('3d', (p) => (this.controls && p.z !== null ? this.pixels([p.x, p.y, p.z]) : null)),
      pen.attach(this.host, () => { this.needsRender = true; }),
      this.infoEl,
      h('div', { class: 'map-legend', id: 'three-legend' }),
      h('div', { class: 'map-legend second', id: 'three-legend2' }),
    );
    this.scene.background = null;
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x9aa3ad, 2.3)); // bright enough that colours look like those in the legend
    const dl = new THREE.DirectionalLight(0xffffff, 1.2);
    dl.position.set(0.5, -0.8, 1.2);
    this.scene.add(dl);
    const dl2 = new THREE.DirectionalLight(0xffffff, 0.5);
    dl2.position.set(-0.6, 0.7, 0.3);
    this.scene.add(dl2);
    this.world.add(this.holesGroup, this.frameGroup, this.modelGroup, this.sectionGroup, this.planeGroup, this.labelGroup);
    this.scene.add(this.world);

    state.on('project', () => { this.hideInfo(); this.rebuildAll(true); });
    for (const e of ['model', 'level', 'section', 'view'] as const) state.on(e, () => this.hideInfo());
    state.on('style', () => { this.buildHoles(); this.buildModel(); });
    state.on('selection', () => this.buildHoles());
    for (const e of ['style', 'view'] as const) state.on(e, () => this.buildValues());
    state.on('focus', () => this.focusSelected());
    state.on('view', () => { this.buildHoles(); this.buildStructures(); });
    state.on('model', () => { this.buildModel(); });
    state.on('section', () => { this.buildSectionPlane(); this.updateClipping(); });
    state.on('plane', () => this.buildPlane());
    state.on('structures', () => this.buildStructures());
    state.on('mine', () => { this.buildPlanned(); this.buildAreas(); });
    state.on('target', () => { if (!state.targets.length) this.hideInfo(); this.buildAreas(); this.markSolids(); });
    for (const e of ['mine', 'model'] as const) state.on(e, () => this.markSolids());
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
    this.host.append(this.renderer.domElement, this.valueCanvas);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'label-layer';
    this.host.append(this.labels.domElement);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    // The mouse follows the app's own rules; the controls keep the scroll wheel and fingers.
    this.controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: null };
    bindPointer(this.host, {
      move: (dx, dy, kind, e) => { if (kind === 'turn') { this.pivot ??= this.under(e.clientX - dx, e.clientY - dy); this.spin(dx, dy, 0.006, this.pivot); } else this.slide(dx, dy); },
      end: () => { this.pivot = null; },
      box: (b) => this.boxSelect(b),
      busy: () => this.ruler.on || pen.on,
      menu: (e) => this.onMenu({ x: e.clientX, y: e.clientY, ...this.atPointer(e), p: this.measureAt(e.clientX, e.clientY) }),
    });
    this.host.addEventListener('wheel', (e) => this.onWheel(e), { capture: true, passive: false });
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.addEventListener('change', () => (this.needsRender = true));
    new ResizeObserver(() => this.resize()).observe(this.host);
    this.renderer.domElement.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    this.renderer.domElement.addEventListener('pointerup', (e) => this.onPointerUp(e));
    this.renderer.domElement.addEventListener('pointermove', (e) => {
      if (pen.dragging) { pen.drag(this.penAt(e.clientX, e.clientY, pen.snap)); return; }
      if (e.buttons) return;
      this.track(e);
      const r = this.host.getBoundingClientRect(), px: [number, number] = [e.clientX - r.left, e.clientY - r.top];
      this.ruler.follow(...px);
      if (pen.on) { const q = pen.drawing && pen.snap ? this.look(e.clientX, e.clientY, true, false, state.workZ) : null; pen.follow(this.host, (q && this.pixels(q)) ?? px, !!q); }
    });
    this.renderer.domElement.addEventListener('pointerleave', () => { cursor.set(null); pen.leave(); });
    for (const k of ['pointerup', 'pointercancel'] as const) this.renderer.domElement.addEventListener(k, () => { if (pen.dragging) pen.drop(); });
    const loop = () => {
      this.raf = requestAnimationFrame(loop);
      if (!this.el.isConnected || this.el.offsetParent === null) return;
      if (this.tween) this.step();
      const moved = this.controls?.update() ?? false;
      if (this.needsRender || moved) {
        this.needsRender = false;
        this.setDepth();
        this.placeInfo();
        this.cube.turn(this.camera.matrixWorldInverse.elements);
        this.north.turn(this.camera.matrixWorldInverse.elements);
        this.renderer!.render(this.scene, this.camera);
        this.labels!.render(this.scene, this.camera);
        this.thinNames();
        this.drawValues();
        this.drawRuler();
      }
    };
    loop();
    this.rebuildAll(true);
  }

  /** Hole names never pile up: the selected one first, then the nearest, then the numbers on the box; a name that would cover another waits. */
  private thinNames() {
    const W = this.host.clientWidth, H = this.host.clientHeight, v = new THREE.Vector3();
    const all = [...this.labelGroup.children, ...this.frameGroup.children].filter((o): o is CSS2DObject => o.visible && o instanceof CSS2DObject).map((o) => {
      v.setFromMatrixPosition(o.matrixWorld).project(this.camera);
      return { el: o.element, x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H, z: v.z, w: (o.element.textContent?.length ?? 0) * 3.5 + 4, first: o.element.classList.contains('sel') ? 2 : o.parent === this.labelGroup ? 1 : 0 };
    }).sort((a, b) => b.first - a.first || a.z - b.z);
    const shown: typeof all = [];
    this.names = [];
    for (const a of all) {
      const free = !shown.some((b) => Math.abs(a.y - b.y) < 14 && Math.abs(a.x - b.x) < a.w + b.w);
      if (free) { shown.push(a); this.names.push({ x: a.x - a.w, y: a.y, w: a.w * 2 }); }
      a.el.style.visibility = free ? '' : 'hidden';
    }
  }

  activate() {
    this.init();
    this.resize();
    const w = this.wanted;
    if (!w || !this.controls) return;
    this.wanted = undefined;
    const put = ([x, y, z]: P3) => { const q = this.local(x, y, z); q.z *= this.exag; return q; };
    this.glide(put(w.eye), put(w.at));
  }

  /** Where the viewer stands and what is in the middle. */
  get where(): Looks['3d'] {
    if (!this.controls) return undefined;
    const real = (p: THREE.Vector3): P3 => [p.x + this.origin.x, p.y + this.origin.y, p.z / this.exag + this.origin.z];
    return { eye: real(this.tween?.p1 ?? this.camera.position), at: real(this.tween?.t1 ?? this.controls.target) };
  }
  private wanted: Looks['3d'];
  /** Go there the next time the view is drawn. */
  aim(q: NonNullable<Looks['3d']>) { this.wanted = q; }

  private resize() {
    if (!this.renderer) return;
    const w = this.host.clientWidth, hgt = this.host.clientHeight;
    if (!w || !hgt) return;
    this.renderer.setSize(w, hgt);
    this.labels?.setSize(w, hgt);
    const k = this.renderer.getPixelRatio();
    this.valueCanvas.width = w * k; this.valueCanvas.height = hgt * k;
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
      if (resetCamera) {
        const was = this.origin.clone();
        this.origin.set(Math.round((e.minX + e.maxX) / 2), Math.round((e.minY + e.maxY) / 2), Math.round(e.maxZ));
        const by = was.sub(this.origin); by.z *= this.exag;
        this.camera.position.add(by); this.controls?.target.add(by); // the view stays where it was, and glides from there
      }
      const q = state.holesExtent() ?? e, span = Math.max(q.maxX - q.minX, q.maxY - q.minY, q.maxZ - q.minZ, 10); // holes keep their size when a wider model comes in
      this.radius = Math.max(0.6, span / 320);
    }
    this.buildFrame();
    this.buildTopo();
    this.buildUserLayers();
    this.buildHoles();
    this.buildValues();
    this.buildStructures();
    this.buildPlanned();
    this.buildAreas();
    this.buildModel();
    this.markSolids();
    this.buildSectionPlane();
    this.buildPlane();
    this.updateClipping();
    if (resetCamera) this.viewPreset('iso');
    this.needsRender = true;
  }

  /** The ground covered has changed: draw the box around it again, and `look` at all of it. */
  reframe(look = true) { this.rebuildAll(look); }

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
      if (!state.holeShown(path.holeId)) continue;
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
    const list = state.shownCollars(), names = (c: Collar) => state.showLabels && (!state.isClose(c) || state.setCount(state.setOf(c.holeId)) <= 150 || state.holeSel(c.holeId));
    const cg = new THREE.ConeGeometry(this.radius * 2.2, this.radius * 4, 8);
    cg.rotateX(-Math.PI / 2);
    cg.translate(0, 0, this.radius * 2);
    const cm = new THREE.MeshLambertMaterial({ color: cssHex('--c-collar'), clippingPlanes: this.clipPlanes });
    const inst = new THREE.InstancedMesh(cg, cm, list.length);
    const mtx = new THREE.Matrix4();
    list.forEach((c, i) => {
      const q = state.isClose(c) ? 0.45 : 1; // close-spaced holes get smaller collars
      mtx.makeScale(q, q, q).setPosition(c.x - this.origin.x, c.y - this.origin.y, c.z - this.origin.z);
      inst.setMatrixAt(i, mtx);
      if (names(c)) {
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

  /** What is written beside each interval, and where. */
  private buildValues() {
    this.values = [];
    this.needsRender = true;
    if (!this.renderer || !state.showValues || !state.holesVisible()) return;
    const fields = state.valueFields();
    for (const c of state.shownCollars()) {
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const close = state.isClose(c);
      for (const v of state.valuesOf(c.holeId, fields)) {
        const p = new Float64Array(9);
        [v.a, (v.a + v.b) / 2, v.b].forEach((d, i) => { const q = positionAt(path, d); p[i * 3] = q.x - this.origin.x; p[i * 3 + 1] = q.y - this.origin.y; p[i * 3 + 2] = q.z - this.origin.z; });
        this.values.push({ p, text: v.text, parts: v.parts, hole: c.holeId, close });
      }
    }
  }

  /** Write the data beside the intervals that are long enough on screen, those of selected holes and the nearest first. */
  private drawValues() {
    const ctx = this.valueCanvas.getContext('2d')!, W = this.host.clientWidth, H = this.host.clientHeight, k = this.renderer!.getPixelRatio();
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, W, H);
    let small = 0;
    const spots: ValueSpot[] = [];
    if (this.values.length) {
      const m = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).elements, half = H / 2 / Math.tan((this.camera.fov * Math.PI) / 360), beside = state.stripField ? 3.3 : 1;
      // Screen place of a point, and how far in front of the camera it is.
      const at = (x: number, y: number, z: number): [number, number, number] => { const w = m[3] * x + m[7] * y + m[11] * z + m[15]; return [(((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) / 2) * W, ((1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) / 2) * H, w]; };
      const inside = (q: number[]) => q[2] > this.camera.near && q[0] >= 0 && q[0] <= W && q[1] >= 0 && q[1] <= H, v = new THREE.Vector3();
      for (const { p, text, parts, hole, close } of this.values) {
        const e = this.exag, long = Math.hypot(p[6] - p[0], p[7] - p[1], (p[8] - p[2]) * e);
        // A long interval whose middle is off the screen is named where it can be seen.
        const point = (t: number): [number, number, number] => { const i = t < 0.5 ? 0 : 3, f = t < 0.5 ? t * 2 : t * 2 - 1; return [p[i] + (p[i + 3] - p[i]) * f, p[i + 1] + (p[i + 4] - p[i + 1]) * f, (p[i + 2] + (p[i + 5] - p[i + 2]) * f) * e]; };
        let c = point(0.5), q = at(...c);
        const seen = () => inside(q) && this.clipPlanes.every((pl) => pl.distanceToPoint(v.set(...c)) >= 0);
        let ok = seen();
        if (!ok && (long * half) / Math.max(this.camera.near, Math.abs(q[2])) > 60) for (const t of [0.375, 0.625, 0.25, 0.75, 0.125, 0.875, 0.05, 0.95]) { c = point(t); q = at(...c); if ((ok = seen())) break; }
        if (!ok) continue;
        const px = half / q[2];
        if (long * px < MIN_LENGTH) { small++; continue; }
        const sel = state.holeSel(hole), a = at(p[0], p[1], p[2] * e), b = at(p[6], p[7], p[8] * e), flat = a[2] > 0 && b[2] > 0 && Math.abs(b[0] - a[0]) > 1.5 * Math.abs(b[1] - a[1]);
        const off = this.radius * (sel ? 1.6 : 1) * (close ? 0.5 : 1) * px, w = textWidth(ctx, text);
        spots.push({ x: flat ? q[0] - w / 2 : q[0] + (beside > 1 ? Math.max(off, this.radius * beside * px) : off) + 5, y: flat ? q[1] - off - 9 : q[1], w, parts, sel, rank: q[2] - (sel ? 1e9 : 0) });
      }
    }
    const { shown, waiting } = placeValues(spots, spots.length ? [...this.names, ...covered(this.host.parentElement!, '.view-cube, .north-mark, .nav-col, .map-legend, .pick-info')] : []);
    writeValues(ctx, shown, state.showValues ? state.valueFields() : []);
    valuesNote(this.valueNote, small + waiting);
  }

  /** Move the 3D camera so the selected hole is in the centre (keeps zoom and angle). */
  /** Bring the selected hole to the middle, only when it is out of view. */
  reveal(holeId: string) { const t = state.paths.get(holeId), k = t ? t.md.length >> 1 : 0, q = t && this.controls ? this.pixels([t.x[k], t.y[k], t.z[k]]) : null; if (t && (!q || q[0] < 0 || q[1] < 0 || q[0] > this.host.clientWidth || q[1] > this.host.clientHeight)) this.focusSelected(); }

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
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const A = new THREE.Vector3(), B = new THREE.Vector3(), d = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), tmp = new THREE.Vector3(), side = new THREE.Vector3();
    const c3 = new THREE.Color();
    for (const c of state.shownCollars()) {
      const path = state.paths.get(c.holeId);
      if (!path) continue;
      const sel = state.holeSel(c.holeId);
      const r = this.radius * radiusFactor * (sel ? 1.6 : 1) * (state.isClose(c) ? 0.5 : 1);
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
        // The colour of the legend, only a little darker on the side away from the light.
        const lit = (x: number, y: number, z: number) => 0.8 + 0.2 * Math.max(0, x * 0.33 - y * 0.52 + z * 0.79);
        const base = pos.length / 3;
        for (let k = 0; k < n; k++) {
          const t = (k / n) * Math.PI * 2;
          const ox = Math.cos(t), oy = Math.sin(t);
          const nx = u.x * ox + v.x * oy, ny = u.y * ox + v.y * oy, nz = u.z * ox + v.z * oy;
          pos.push(A.x + nx * r, A.y + ny * r, A.z + nz * r, B.x + nx * r, B.y + ny * r, B.z + nz * r);
          const s = lit(nx, ny, nz);
          for (let e = 0; e < 2; e++) col.push(c3.r * s, c3.g * s, c3.b * s);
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
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, clippingPlanes: this.clipPlanes }));
  }

  get boxShown(): boolean { return this.box; }
  setBox(on: boolean) {
    this.box = on;
    try { localStorage.setItem('cs.box', on ? 'on' : 'off'); } catch { /* storage may be blocked */ }
    if (this.renderer) this.buildFrame();
    this.needsRender = true;
  }

  private buildFrame() {
    this.disposeGroup(this.frameGroup);
    const e = state.extent();
    if (!e || !this.box) return;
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
      lines.userData = { segs: pos, planned: state.planned.map((p) => p.id) };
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
    const set = state.areas.some((a) => a.dig) ? digSetup() : undefined;
    for (const a of state.shownAreas) {
      const lo = a.lo ?? full.lo, hi = a.hi ?? full.hi, sel = state.isTarget('area', a.id), own = digColour(a, set), col = own && !sel ? new THREE.Color(own) : cssHex(sel ? '--c-hl' : '--c-area');
      if (!(hi > lo) || a.outline.length < 3) continue;
      const flat = a.outline.map(([x, y]) => new THREE.Vector2(x - this.origin.x, y - this.origin.y));
      const g = new THREE.ExtrudeGeometry(new THREE.Shape(flat), { depth: hi - lo, bevelEnabled: false });
      g.translate(0, 0, lo - this.origin.z);
      const body = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: sel ? 0.3 : own ? 0.35 : 0.18, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: this.clipPlanes }));
      body.renderOrder = 70;
      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(g, 1), new THREE.LineBasicMaterial({ color: col, transparent: true, depthTest: false, clippingPlanes: this.clipPlanes }));
      edge.renderOrder = 71;
      edge.userData = { segs: edge.geometry.getAttribute('position').array, area: a.id }; body.userData.area = a.id;
      if (a.dig && !sel) { this.areaGroup.add(body, edge); continue; } // many small blocks: only the selected one is named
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
  private terrainWindow(e = state.extent()): [number, number, number, number] | null {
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
    // Estimated ground stops where the collars stop.
    const [x0, y0, x1, y1] = this.terrainWindow(state.holesExtent())!;
    const n = 70;
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0, n, n);
    const pa = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pa.count; i++) {
      const x = pa.getX(i) + (x0 + x1) / 2, y = pa.getY(i) + (y0 + y1) / 2;
      const z = state.topoAt(x, y);
      pa.setXYZ(i, x - this.origin.x, y - this.origin.y, z - this.origin.z + 0.2);
    }
    g.computeVertexNormals();
    const m = new THREE.MeshLambertMaterial({ color: p.style.ground ?? 0xb8a582, transparent: true, opacity: isLight() ? 0.4 : 0.28, side: THREE.DoubleSide, depthWrite: false, clippingPlanes: this.clipPlanes });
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
    const cell = Math.max(dem.dx, dem.dy, (x1 - x0) / 600, (y1 - y0) / 600);
    const nx = Math.max(2, Math.round((x1 - x0) / cell) + 1), ny = Math.max(2, Math.round((y1 - y0) / cell) + 1);
    const pos = new Float32Array(nx * ny * 3), col = new Float32Array(nx * ny * 3);
    const ok = new Uint8Array(nx * ny);
    const range = Math.max(1e-6, dem.zmax - dem.zmin), tint = demTint(dem), c = new THREE.Color();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const x = x0 + ((x1 - x0) * i) / (nx - 1), y = y0 + ((y1 - y0) * j) / (ny - 1);
      const z = demSample(dem, x, y);
      const k = j * nx + i;
      ok[k] = Number.isFinite(z) ? 1 : 0;
      pos[k * 3] = x - this.origin.x; pos[k * 3 + 1] = y - this.origin.y; pos[k * 3 + 2] = (Number.isFinite(z) ? z : dem.zmin) - this.origin.z;
      const t = Number.isFinite(z) ? (z - dem.zmin) / range : 0;
      if (tint) { const [r, g, b] = tint(Number.isFinite(z) ? z : dem.zmin); c.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace).toArray(col, k * 3); continue; }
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
    if (tint) { // light from the north-west as on the map, or benches would vanish in one flat colour; level ground keeps the picked colour
      const N = g.getAttribute('normal').array;
      for (let k = 0; k < nx * ny; k++) { const f = 0.58 + 0.6 * Math.max(0, -0.5 * N[k * 3] + 0.5 * N[k * 3 + 1] + Math.SQRT1_2 * N[k * 3 + 2]); for (let q = 0; q < 3; q++) col[k * 3 + q] *= f; }
    }
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: seeThrough(dem.opacity), side: THREE.DoubleSide, depthWrite: dem.opacity > 0.95, clippingPlanes: this.clipPlanes, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this.topo = new THREE.Mesh(g, m);
    this.topo.renderOrder = 4;
    this.topo.visible = dem.visible;
    this.topo.userData.ground = dem.id;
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
      else if (l.kind === 'points' && l.rows.length) this.userGroup.add(this.sampleBalls(l));
    }
    for (const [url, t] of this.texCache) if (!live.has(url)) { t.dispose(); this.texCache.delete(url); }
    this.markSolids();
  }

  /** Surface samples: a small ball each, on the ground when the file gives no height. */
  private sampleBalls(l: PointsLayer): THREE.Object3D {
    const r = this.radius * 2 * (l.size ?? 1), colour = state.sampleColour(l), m = new THREE.Matrix4(), c = new THREE.Color();
    const inst = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(r, l.rows.length > 20000 ? 0 : 1), new THREE.MeshLambertMaterial({ transparent: l.opacity < 1, opacity: l.opacity, clippingPlanes: this.clipPlanes }), l.rows.length);
    l.rows.forEach((q, i) => { inst.setMatrixAt(i, m.setPosition(q.x - this.origin.x, q.y - this.origin.y, this.sampleZ(q) - this.origin.z)); inst.setColorAt(i, c.set(colour(q) ?? PLAIN)); });
    inst.userData.samples = l.id;
    return inst;
  }
  private sampleZ(q: SurfaceSample): number { return q.z ?? state.topoAt(q.x, q.y); }

  /** Selected solids and surfaces light up. Of a file with many things in it, only those that were clicked. */
  private markSolids() {
    const hl = cssHex('--c-hl', 0x00e5ff);
    for (const o of this.userGroup.children) if (o.userData.cad && (o as THREE.Mesh).isMesh && !(o instanceof LineSegments2)) {
      const m = (o as THREE.Mesh).material as THREE.MeshLambertMaterial;
      m.emissive.set(state.isTarget('layer', o.userData.cad) && !state.partsOf(o.userData.cad).length ? hl : 0x000000);
      m.emissiveIntensity = 0.45;
    }
    this.disposeGroup(this.markGroup);
    this.markGroup.clear();
    if (!this.markGroup.parent) this.world.add(this.markGroup);
    const segs: number[] = [], tris: number[] = [], line = (a: number[], b: number[]) => { segs.push(...a, ...b); }, O = this.origin;
    for (const t of state.targets) {
      if (t.kind === 'planned') { const p = state.showPlanned ? state.planned.find((q) => q.id === t.id) : undefined; if (p) { const e = plannedToe(p); line([p.x - O.x, p.y - O.y, p.z - O.z], [e[0] - O.x, e[1] - O.y, e[2] - O.z]); } }
      if (t.kind === 'model') this.markBlock(t.id, line);
      const l = t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id && q.visible) : undefined, parts = l ? state.partsOf(l.id) : [];
      if (l?.kind === 'points') for (const p of parts) { const q = l.rows[p.row ?? -1]; if (q) { const g = new THREE.Mesh(new THREE.IcosahedronGeometry(this.radius * 2.7 * (l.size ?? 1), 1), new THREE.MeshBasicMaterial({ color: hl, transparent: true, opacity: 0.55, depthTest: false, clippingPlanes: this.clipPlanes })); g.position.set(q.x - O.x, q.y - O.y, this.sampleZ(q) - O.z); g.renderOrder = 80; this.markGroup.add(g); } }
      if (l?.kind !== 'lines') continue;
      const on = parts.length ? new Set(itemsOfAll(l, parts)) : null;
      for (const o of this.userGroup.children) if (o.userData.cad === l.id) {
        const items = o.userData.items as number[], flat = o.userData.segs as number[] | undefined;
        if (flat) { if (on || items.length < 60000) items.forEach((k, i) => { if (!on || on.has(k)) for (let q = 6 * i; q < 6 * i + 6; q++) segs.push(flat[q]); }); }
        else if (on) { const at = (o as THREE.Mesh).geometry.getAttribute('position').array; items.forEach((k, i) => { if (on.has(k)) for (let q = 9 * i; q < 9 * i + 9; q++) tris.push(at[q]); }); }
      }
    }
    if (tris.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: hl, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, clippingPlanes: this.clipPlanes }));
      m.renderOrder = 78;
      this.markGroup.add(m);
      if (tris.length < 9 * 20000) { const e = new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), new THREE.LineBasicMaterial({ color: hl, transparent: true, clippingPlanes: this.clipPlanes })); e.renderOrder = 79; this.markGroup.add(e); }
    }
    if (segs.length) {
      const m = new LineMaterial({ color: hl, linewidth: 4, transparent: true, depthTest: false });
      m.clippingPlanes = this.clipPlanes; m.clipping = true;
      const e = new LineSegments2(new LineSegmentsGeometry().setPositions(segs), m);
      e.renderOrder = 80;
      this.markGroup.add(e);
    }
    for (const o of this.markGroup.children) o.raycast = () => {};
    this.needsRender = true;
  }
  /** The edges of the block that was clicked. */
  private markBlock(id: string, line: (a: number[], b: number[]) => void) {
    const g = state.models.find((m) => m.id === id && m.visible)?.result?.grid, at = state.partsOf(id)[0]?.at;
    if (!g || !at) return;
    const [u, v] = toGrid(g, at[0], at[1]), i = Math.floor((u - g.ox) / g.dx + 0.5), j = Math.floor((v - g.oy) / g.dy + 0.5), k = Math.floor((at[2] - g.oz) / g.dz + 0.5);
    const c = (n: number) => { const [x, y] = fromGrid(g, g.ox + (i + (n & 1 ? 0.5 : -0.5)) * g.dx, g.oy + (j + (n & 2 ? 0.5 : -0.5)) * g.dy); return [x - this.origin.x, y - this.origin.y, g.oz + (k + (n & 4 ? 0.5 : -0.5)) * g.dz - this.origin.z]; };
    for (const [a, b] of [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) line(c(a), c(b));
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
    mesh.userData.ground = l.id;
    return mesh;
  }

  private cadObjects(l: LinesLayer): THREE.Object3D[] {
    const out: THREE.Object3D[] = [];
    const span = Math.max(l.bbox[3] - l.bbox[0], l.bbox[4] - l.bbox[1], 10);
    const lift = Math.max(0.6, span / 2000);
    const zOf = (x: number, y: number, z: number) => (l.draped || !Number.isFinite(z) ? state.topoAt(x, y) + lift : z) - this.origin.z;
    const linePos: number[] = [], lineCol: number[] = [], facePos: number[] = [], faceCol: number[] = [], lineItem: number[] = [], faceItem: number[] = [];
    const cols = l.groupColors.map((c) => new THREE.Color(c));
    const P = l.xyz;
    for (let k = 0; k < l.starts.length - 1; k++) {
      const a = l.starts[k], b = l.starts[k + 1];
      if (l.hiddenGroups?.includes(l.group[k])) continue;
      const c = cols[l.group[k]];
      const pt = (i: number) => [P[3 * i] - this.origin.x, P[3 * i + 1] - this.origin.y, zOf(P[3 * i], P[3 * i + 1], P[3 * i + 2])];
      if (l.kinds[k] === 2) {
        const v = Array.from({ length: b - a }, (_, i) => pt(a + i));
        for (let t = 1; t + 1 < v.length; t++) faceItem.push(k);
        for (let t = 1; t + 1 < v.length; t++) for (const q of [v[0], v[t], v[t + 1]]) { facePos.push(q[0], q[1], q[2]); faceCol.push(c.r, c.g, c.b); }
        continue;
      }
      const m = b - a + (l.kinds[k] === 1 ? 1 : 0);
      for (let i = 0; i < m - 1; i++) {
        const p = pt(a + (i % (b - a))), q = pt(a + ((i + 1) % (b - a)));
        linePos.push(p[0], p[1], p[2], q[0], q[1], q[2]); lineItem.push(k);
        lineCol.push(c.r, c.g, c.b, c.r, c.g, c.b);
      }
    }
    if (linePos.length && isDrawn(l)) { // the user's own lines are thick enough to see from afar
      const g = new LineSegmentsGeometry().setPositions(linePos).setColors(lineCol);
      const m = new LineMaterial({ vertexColors: true, linewidth: 3, transparent: true, opacity: l.opacity });
      m.clippingPlanes = this.clipPlanes; m.clipping = true;
      const ls = new LineSegments2(g, m);
      ls.renderOrder = 6; ls.raycast = () => {};
      ls.userData = { segs: linePos, items: lineItem, cad: l.id };
      out.push(ls);
    } else if (linePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(lineCol, 3));
      const ls = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: l.opacity, clippingPlanes: this.clipPlanes }));
      ls.renderOrder = 6;
      ls.userData = { segs: linePos, items: lineItem, cad: l.id };
      out.push(ls);
    }
    if (facePos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(facePos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(faceCol, 3));
      g.computeVertexNormals();
      const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: (l.pit ? 1 : 0.6) * l.opacity, side: THREE.DoubleSide, depthWrite: !!l.pit && l.opacity > 0.95, polygonOffset: !!l.pit, polygonOffsetFactor: 1, polygonOffsetUnits: 2, clippingPlanes: this.clipPlanes }));
      mesh.renderOrder = 6;
      mesh.userData = { cad: l.id, items: faceItem, ...(closedIn(l).length ? { solid: l.id } : {}) };
      out.push(mesh);
      if (l.pit) return out; // a design has its crests and toes instead
      const edges = new THREE.LineSegments(new THREE.WireframeGeometry(g), new THREE.LineBasicMaterial({ color: cols[0] ?? 0xffffff, transparent: true, opacity: (facePos.length > 54000 ? 0.05 : 0.18) * l.opacity, clippingPlanes: this.clipPlanes })); // many small faces would be all lines
      out.push(edges);
    }
    return out;
  }


  private buildModel() {
    if (!this.renderer) return;
    this.disposeGroup(this.modelGroup);
    const all = state.shownModels;
    all.forEach((m, i) => {
      const n = this.modelGroup.children.length;
      addModel(this.modelGroup, drawn(m), { origin: this.origin, clip: this.clipPlanes, band: this.band(), ...this.modelLook(undefined, m.id), corridor: this.corridorGround(), blockClip: this.levelPlanes, behind: all.length - 1 - i });
      for (const c of this.modelGroup.children.slice(n)) c.userData.model = m.id;
    });
    this.applyExag();
    this.needsRender = true;
  }

  /** The working plane: a thin grid at its height, with the height written at a corner. */
  private buildPlane() {
    this.disposeGroup(this.planeGroup);
    this.needsRender = true;
    const e = state.extent(), z = state.workZ;
    if (!e || z === null || !this.renderer) return;
    const pad = Math.max(10, (e.maxX - e.minX) * 0.04), x0 = e.minX - pad, x1 = e.maxX + pad, y0 = e.minY - pad, y1 = e.maxY + pad, step = niceStep(Math.max(x1 - x0, y1 - y0) / 12);
    const colour = cssHex('--accent-2'), geo = (q: number[][]) => new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(q.flatMap(([x, y]) => this.local(x, y, z).toArray()), 3));
    const lines = (q: number[][], opacity: number) => this.planeGroup.add(new THREE.LineSegments(geo(q), new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity, depthWrite: false })));
    const grid: number[][] = [];
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) grid.push([x, y0], [x, y1]);
    for (let y = Math.ceil(y0 / step) * step; y <= y1; y += step) grid.push([x0, y], [x1, y]);
    lines(grid, 0.3);
    lines([[x0, y0], [x1, y0], [x1, y0], [x1, y1], [x1, y1], [x0, y1], [x0, y1], [x0, y0]], 0.9);
    this.planeGroup.add(new THREE.Mesh(geo([[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]]), new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.06, side: THREE.DoubleSide, depthWrite: false })));
    const name = new CSS2DObject(h('div', { class: 'tick-label plane' }, `Working plane ${+z.toFixed(2)} m`));
    name.position.copy(this.local(x1, y1, z));
    this.planeGroup.add(name);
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

  /** The section as a slab of ground, when only that is shown. */
  private corridorGround(): Corridor | null {
    const s = state.section;
    if (!this.clipCorridor || !s) return null;
    const a = (s.azimuth * Math.PI) / 180;
    return { cx: s.cx, cy: s.cy, vx: Math.cos(a), vy: -Math.sin(a), half: s.halfWidth };
  }

  setExag(v: number) { this.exag = v; this.applyExag(); }
  getExag(): number { return this.exag; }
  setCorridor(on: boolean) { this.clipCorridor = on && !!state.section; this.updateClipping(); }
  get corridor(): boolean { return this.clipCorridor; }
  setTopo(on: boolean) { this.showTopo = on; if (this.topo) this.topo.visible = on; this.needsRender = true; }
  get topoShown(): boolean { return this.showTopo; }
  /** How a model is drawn: the leading one, unless another is named. */
  modelLook(p?: { opacity?: number; blocks?: boolean }, id = state.activeModelId ?? ''): { opacity: number; blocks: boolean } {
    const look = { opacity: 0.75, blocks: false, ...this.looks.get(id), ...p };
    if (p) { this.looks.set(id, look); this.buildModel(); }
    return look;
  }

  private updateClipping() {
    this.clipPlanes.length = 0; this.levelPlanes.length = 0;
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
      this.levelPlanes.push(new THREE.Plane(new THREE.Vector3(0, 0, -1), (band.hi - this.origin.z) * this.exag + 0.01));
      this.levelPlanes.push(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(band.lo - this.origin.z) * this.exag + 0.01));
      this.clipPlanes.push(...this.levelPlanes);
    }
    // Cutting the view opens up hidden blocks, so redraw them when the cut changes.
    const slab = this.corridorGround(), key = `${slab ? Object.values(slab).join() : ''}|${band ? `${band.lo},${band.hi}` : ''}`;
    if (key !== this.cutKey) { this.cutKey = key; if (band || slab || this.modelGroup.getObjectByName('__blocks')) this.buildModel(); }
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
  viewPreset(kind: CubeView | 'section' | 'fit', only: ReturnType<typeof state.extent> = null) {
    if (!this.controls) return;
    const e = only ?? state.shownExtent();
    if (!e) return;
    const cx = (e.minX + e.maxX) / 2 - this.origin.x, cy = (e.minY + e.maxY) / 2 - this.origin.y, cz = ((e.minZ + e.maxZ) / 2 - this.origin.z) * this.exag;
    const span = Math.max(e.maxX - e.minX, e.maxY - e.minY, (e.maxZ - e.minZ) * this.exag, only ? 5 : 50);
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
      dir = new THREE.Vector3(Math.cos(a), -Math.sin(a), 0.05) /* A on the left, as on the section itself */;
      target.set(state.section.cx - this.origin.x, state.section.cy - this.origin.y, cz);
    }
    dir.normalize();
    const dist = this.distanceFor(e, target, dir, span);
    this.glide(target.clone().addScaledVector(dir, dist), target);
  }

  private glide(to: THREE.Vector3, target: THREE.Vector3) {
    if (!this.controls) return;
    const from = { p: this.camera.position.clone(), t: this.controls.target.clone() };
    if (this.framed && !matchMedia('(prefers-reduced-motion: reduce)').matches) this.tween = { p0: from.p, p1: to, t0: from.t, t1: target, at: performance.now() };
    else { this.camera.position.copy(to); this.controls.target.copy(target); this.controls.update(); }
    this.framed = true;
    this.needsRender = true;
  }
  private framed = false;

  /** How far back to stand so that every corner of this ground is on screen, whatever the shape of the window. */
  private distanceFor(e: Extent, target: THREE.Vector3, dir: THREE.Vector3, span: number): number {
    const right = new THREE.Vector3(-dir.y, dir.x, 0);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(dir, right), t = Math.tan((this.camera.fov * Math.PI) / 360) * 0.9, tw = t * Math.max(0.2, this.camera.aspect);
    let d = span * 0.6;
    for (const x of [e.minX, e.maxX]) for (const y of [e.minY, e.maxY]) for (const z of [e.minZ, e.maxZ]) {
      const c = this.local(x, y, z); c.z *= this.exag; c.sub(target);
      d = Math.max(d, c.dot(dir) + Math.max(Math.abs(c.dot(right)) / tw, Math.abs(c.dot(up)) / t));
    }
    return d;
  }

  /** Nearest and farthest ground drawn: close enough to look at one sample, far enough to see everything from a distance. */
  private setDepth() {
    const e = state.extent();
    if (!e || !this.controls) return;
    const full = Math.max(e.maxX - e.minX, e.maxY - e.minY, (e.maxZ - e.minZ) * this.exag, 50), d = this.camera.position.distanceTo(this.controls.target);
    const near = Math.max(0.1, Math.min(full / 2000, d / 100)), far = Math.max(full * 20, d * 3);
    if (Math.abs(near / this.camera.near - 1) < 0.02 && Math.abs(far / this.camera.far - 1) < 0.02) return;
    this.camera.near = near; this.camera.far = far;
    this.camera.updateProjectionMatrix();
  }

  private rayAt(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.renderer!.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.camera);
    return ray;
  }

  /** The hole, block or solid under the pointer, or else the point as deep as the middle of the view. */
  private under(clientX: number, clientY: number): THREE.Vector3 {
    const ray = this.rayAt(clientX, clientY), { origin: o, direction: d } = ray.ray, t = this.controls!.target;
    const kept = (p: THREE.Vector3) => this.clipPlanes.every((q) => q.distanceToPoint(p) >= -0.05);
    const seen = [this.tubeMesh, ...this.userGroup.children.filter((c) => c.userData.solid)].filter((x): x is THREE.Mesh => !!x);
    let k = ray.intersectObjects(seen, false).find((q) => kept(q.point))?.distance ?? Infinity;
    // Blocks: walk along the ray through the model, which is much quicker than testing each block.
    for (const m of state.shownModels.map(drawn)) {
      const g = m.result!.grid;
      const colour = blockColour(m), waste = m.kind === 'grade' && !this.band() && !this.clipCorridor ? state.materials(m.meta!.field).breaks[0] : -Infinity, shown = (v: number) => v >= waste && colour(v) !== null;
      const step = Math.max(Math.min(g.dx, g.dy, g.dz * this.exag) * 0.7, 0.2), box = new THREE.Vector3(g.nx * g.dx, g.ny * g.dy, g.nz * g.dz * this.exag).length(), start = Math.max(0, o.distanceTo(this.local(g.ox, g.oy, g.oz)) - box * 1.5), end = Math.min(k, start + box * 4), p = new THREE.Vector3();
      for (let q = start, n = 0; q < end && n < 6000; q += step, n++) {
        p.copy(o).addScaledVector(d, q);
        if (kept(p) && gradeAt(m, p.x + this.origin.x, p.y + this.origin.y, p.z / this.exag + this.origin.z, shown) !== null) { k = q; break; }
      }
    }
    if (!Number.isFinite(k)) { const f = t.clone().sub(this.camera.position); k = f.lengthSq() / Math.max(1e-6, f.dot(d)); }
    return o.clone().addScaledVector(d, k);
  }

  /** Scroll towards or away from what is under the pointer. */
  private onWheel(e: WheelEvent) {
    if (!this.controls) return;
    e.preventDefault(); e.stopPropagation();
    this.tween = null;
    const w = this.wheelAt, now = performance.now();
    if (!w || now - w.at > 400 || Math.hypot(w.x - e.clientX, w.y - e.clientY) > 6) this.wheelAt = { x: e.clientX, y: e.clientY, at: now, p: this.under(e.clientX, e.clientY) };
    const at = this.wheelAt!; at.at = now;
    const by = Math.max(-240, Math.min(240, e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 240 : 1) * (e.ctrlKey ? 6 : 1))), f = Math.exp(by * 0.0016);
    const ext = state.extent(), full = ext ? Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY, 50) : 1000, t = this.controls.target, d = this.camera.position.distanceTo(t);
    if ((f > 1 && d > full * 12) || (f < 1 && d < 0.5)) return;
    for (const v of [this.camera.position, t]) v.sub(at.p).multiplyScalar(f).add(at.p);
    this.controls.update();
    this.needsRender = true;
  }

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

  /** Everything, or only the given ground. */
  fit(only: ReturnType<typeof state.extent> = null) { this.viewPreset('fit', only); }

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
    for (const c of state.shownCollars()) {
      const t = state.paths.get(c.holeId);
      if (!t) continue;
      const n = t.md.length - 1, step = Math.max(1, Math.floor(n / 8)), pts: [number, number][] = [];
      for (let i = 0; i <= n; i += step) { const q = at(t.x[i], t.y[i], t.z[i]); if (q) pts.push(q); }
      const q = at(t.x[n], t.y[n], t.z[n]);
      if (q) pts.push(q);
      if (boxTakes(b, pts)) ids.push({ kind: 'hole', id: c.holeId });
    }
    state.setTargets(b.add ? [...state.targets, ...ids.filter((t) => 'id' in t && !state.isTarget('hole', t.id))] : ids, b.add ? state.parts : []);
  }

  /** Turn the model by a drag: its near side follows the pointer. `about` stays where it is on screen. */
  private spin(dx: number, dy: number, k = 0.015, about: THREE.Vector3 | null = null) {
    if (!this.controls) return;
    this.tween = null;
    const t = this.controls.target, o = this.camera.position.clone().sub(t), r = o.length();
    const turn = Math.atan2(o.y, o.x) - dx * k, tilt = Math.min(Math.PI - 0.001, Math.max(0.001, Math.acos(o.z / r) - dy * k));
    const to = new THREE.Vector3(Math.sin(tilt) * Math.cos(turn), Math.sin(tilt) * Math.sin(turn), Math.cos(tilt));
    if (about) { // the same turn, first about the upright, then about the level line across the view
      const a0 = Math.atan2(o.y, o.x), z = new THREE.Vector3(0, 0, 1), side = new THREE.Vector3(-Math.sin(turn), Math.cos(turn), 0), by = new THREE.Quaternion().setFromAxisAngle(side, tilt - Math.acos(o.z / r)).multiply(new THREE.Quaternion().setFromAxisAngle(z, turn - a0));
      t.sub(about).applyQuaternion(by).add(about);
    }
    this.camera.position.copy(t).addScaledVector(to, r);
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
    const ray = this.rayAt(e.clientX, e.clientY), o = ray.ray.origin, d = ray.ray.direction;
    const at = (k: number) => ({ x: o.x + d.x * k + this.origin.x, y: o.y + d.y * k + this.origin.y, z: (o.z + d.z * k) / this.exag + this.origin.z });
    const flat = pen.on ? state.workZ : null, hit = (z: number) => ((z - this.origin.z) * this.exag - o.z) / d.z;
    if (Math.abs(d.z) < 1e-6) { cursor.set(null); return; }
    let k = hit(flat ?? (state.picked ? state.picked.hi : this.origin.z));
    // The ground is not flat: a few corrections land the ray on it.
    if (flat === null && !state.picked) for (let i = 0; i < 6; i++) { const q = at(k); k = hit(state.topoAt(q.x, q.y)); }
    const ext = state.extent(), q = at(k);
    const pad = ext ? Math.max(ext.maxX - ext.minX, ext.maxY - ext.minY) : 0;
    if (!(k > 0) || !ext || q.x < ext.minX - pad || q.x > ext.maxX + pad || q.y < ext.minY - pad || q.y > ext.maxY + pad) { cursor.set(null); return; }
    cursor.set(flat === null && state.picked ? { ...q, z: state.picked.lo } : q, '3d');
  }

  private downAt: { x: number; y: number } | null = null;
  private onPointerDown(e: PointerEvent) {
    if (pen.mode === 'corners' && e.button === 0 && !moveKey(e)) {
      const r = this.host.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      if (pen.grab(x, y, (p) => this.pixels(p), this.penAt(e.clientX, e.clientY, false))) { this.downAt = null; this.renderer!.domElement.setPointerCapture(e.pointerId); return; }
    }
    this.downAt = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
  }
  private onPointerUp(e: PointerEvent) {
    if (!this.downAt || Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 4) return;
    if (pen.on) {
      const p = pen.drawing ? this.penAt(e.clientX, e.clientY, pen.snap) : null;
      if (p) pen.add(p); else if (pen.drawing) toast('The working plane is not under the pointer here. Turn the view to look at it more from above.', 'info', 5000);
    } else if (this.ruler.on) this.ruler.add(this.measureAt(e.clientX, e.clientY)); else this.pick(e);
  }

  // ---------- Measuring ----------
  private drawRuler() {
    const ctx = this.valueCanvas.getContext('2d')!, place = (p: P3) => this.pixels(p);
    this.ruler.draw(ctx, place); pen.draw(ctx, this.host, place);
  }
  private spare = new THREE.Vector3();
  /** Where a point is on screen, or null when it is behind the viewer. */
  private pixels([x, y, z]: P3): [number, number] | null {
    const v = this.spare.set(x - this.origin.x, y - this.origin.y, (z - this.origin.z) * this.exag).project(this.camera);
    return v.z > 1 ? null : [((v.x + 1) / 2) * this.host.clientWidth, ((1 - v.y) / 2) * this.host.clientHeight];
  }

  /** What was clicked, in project coordinates: a nearby hole end, sample boundary or line corner if there is one, else the surface, else a point as deep as the middle of the view. */
  private measureAt(clientX: number, clientY: number, snap = true): P3 { return this.look(clientX, clientY, snap, true)!; }
  /** Where a drawn point goes: on the working plane when there is one, whatever is in front of it; null when the plane is not there. */
  private penAt(clientX: number, clientY: number, snap: boolean): P3 | null { return this.look(clientX, clientY, snap, true, state.workZ); }
  private onPlane(ray: THREE.Ray, z: number): P3 | null {
    const e = state.extent(), at = ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -(z - this.origin.z) * this.exag), new THREE.Vector3());
    if (!at || !e) return null;
    // Seen almost edge-on, a pixel is kilometres: stay near the data.
    const x = at.x + this.origin.x, y = at.y + this.origin.y, pad = Math.max(e.maxX - e.minX, e.maxY - e.minY, 100);
    return x < e.minX - pad || x > e.maxX + pad || y < e.minY - pad || y > e.maxY + pad ? null : [x, y, z];
  }
  /** `level`: only points at this height count, and a click in the open lands on it. */
  private look(clientX: number, clientY: number, snap: boolean, else_: boolean, level: number | null = null): P3 | null {
    const ray = this.rayAt(clientX, clientY), kept = (p: THREE.Vector3) => this.clipPlanes.every((q) => q.distanceToPoint(p) >= -0.05);
    const real = (p: THREE.Vector3): P3 => [p.x + this.origin.x, p.y + this.origin.y, p.z / this.exag + this.origin.z];
    const solid = [this.tubeMesh, ...this.modelGroup.children.filter((c) => c.visible && c.name !== '__depth' && !c.userData.faint), ...this.userGroup.children, this.topo].filter((x): x is THREE.Mesh => !!x && x.visible && (x as THREE.Mesh).isMesh);
    const hit = level === null ? ray.intersectObjects(solid, false).find((q) => kept(q.point)) : undefined;
    const r = this.renderer!.domElement.getBoundingClientRect(), px = clientX - r.left, py = clientY - r.top, v = new THREE.Vector3(), w = new THREE.Vector3(), eye = this.camera.position;
    let best = 10, spot: P3 | null = null;
    const consider = (x: number, y: number, z: number) => {
      if (level !== null && Math.abs(z - level) > 0.005) return;
      v.set(x - this.origin.x, y - this.origin.y, (z - this.origin.z) * this.exag);
      if (hit && v.distanceTo(eye) > hit.distance * 1.01 + this.radius * 3) return; // behind what was clicked
      if (!kept(v)) return;
      w.copy(v).project(this.camera);
      if (w.z > 1) return;
      const d = Math.hypot(((w.x + 1) / 2) * r.width - px, ((1 - w.y) / 2) * r.height - py);
      if (d < best) { best = d; spot = [x, y, z]; }
    };
    if (snap) {
    if (pen.mode === 'outline' && pen.points.length > 2) consider(...pen.points[0]);
    if (state.holesVisible()) for (const c of state.shownCollars()) { const t = state.paths.get(c.holeId); if (t) for (const i of [0, t.md.length - 1]) consider(t.x[i], t.y[i], t.z[i]); }
    if (state.showPlanned) for (const p of state.planned) { consider(p.x, p.y, p.z); consider(...plannedToe(p)); }
    const seg = hit?.object === this.tubeMesh && typeof hit?.faceIndex === 'number' ? this.segs[Math.floor(hit.faceIndex / (this.sides * 2))] : null, path = seg && state.paths.get(seg.holeId);
    if (seg?.row && path) for (const d of [seg.row.from, seg.row.to]) { const q = positionAt(path, d); consider(q.x, q.y, q.z); }
    for (const l of state.mapLayers) if (l.kind === 'lines' && l.visible) for (let i = 0, own = pen.dragging && pen.held && l.id === pen.into ? (l.starts[pen.held.k] + pen.held.i) * 3 : -1; i < l.xyz.length; i += 3) {
      if (i === own) continue;
      const x = l.xyz[i], y = l.xyz[i + 1], z = l.xyz[i + 2]; consider(x, y, l.draped || !Number.isFinite(z) ? state.topoAt(x, y) : z); }
    }
    if (spot || !else_) return spot;
    if (level !== null) return this.onPlane(ray.ray, level);
    // With only the section shown, a point in the open is on the section itself.
    const s = this.clipCorridor && pen.on && !hit ? state.section : null, a = ((s?.azimuth ?? 0) * Math.PI) / 180;
    const on = s && ray.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(Math.cos(a), -Math.sin(a), 0), new THREE.Vector3(s.cx - this.origin.x, s.cy - this.origin.y, 0)), new THREE.Vector3());
    return real(on || (hit ? hit.point : this.under(clientX, clientY)));
  }

  /** Set by the shell: a right-click that did not move. */
  onMenu: (s: Spot) => void = () => {};
  /** For the menu: a block keeps its place, so that Properties can say what is in it. */
  private atPointer(e: { clientX: number; clientY: number }): Pick<Spot, 'hit' | 'piece'> {
    const q = this.hitAt(e.clientX, e.clientY), m = q?.block && q.t.kind === 'model' ? q.t.id : null;
    return { hit: q?.t ?? null, piece: m ? { id: m, at: this.insideBlock(m, q!.point) } : q?.piece };
  }
  /** The line nearest to the pointer, if one is close enough to be meant. */
  private lineAt(clientX: number, clientY: number): { o: THREE.Object3D; seg: number; distance: number; point: THREE.Vector3 } | null {
    const r = this.renderer!.domElement.getBoundingClientRect(), px = clientX - r.left, py = clientY - r.top, W = r.width / 2, H = r.height / 2;
    const e = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse).multiply(this.world.matrixWorld).elements, p = new THREE.Vector3();
    let best = REACH, out: ReturnType<ThreeView['lineAt']> = null;
    for (const o of [...this.plannedGroup.children, ...this.userGroup.children, ...this.areaGroup.children]) {
      const s = o.userData.segs as ArrayLike<number> | undefined;
      if (!s || !o.visible) continue;
      for (let i = 0; i + 5 < s.length; i += 6) {
        const w0 = e[3] * s[i] + e[7] * s[i + 1] + e[11] * s[i + 2] + e[15], w1 = e[3] * s[i + 3] + e[7] * s[i + 4] + e[11] * s[i + 5] + e[15], near = this.camera.near;
        if (w0 < near && w1 < near) continue;
        // The part in front of the viewer.
        const a = w0 < near ? (near - w0) / (w1 - w0) : 0, b = w1 < near ? (near - w0) / (w1 - w0) : 1, at = (t: number, k: number) => s[i + k] + (s[i + 3 + k] - s[i + k]) * t;
        const put = (t: number): [number, number, number] => { const x = at(t, 0), y = at(t, 1), z = at(t, 2), w = e[3] * x + e[7] * y + e[11] * z + e[15]; return [((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) * W - px, (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * H - py, w]; };
        const [x0, y0, q0] = put(a), [x1, y1, q1] = put(b);
        if (Math.min(x0, x1) > best || Math.max(x0, x1) < -best || Math.min(y0, y1) > best || Math.max(y0, y1) < -best) continue;
        const dx = x1 - x0, dy = y1 - y0, n = dx * dx + dy * dy, f = n ? Math.max(0, Math.min(1, -(x0 * dx + y0 * dy) / n)) : 0, d = Math.hypot(x0 + f * dx, y0 + f * dy);
        if (d >= best) continue;
        const t = a + (b - a) * ((f / q1) / ((1 - f) / q0 + f / q1)); // even steps on screen are not even steps along the line
        p.set(at(t, 0), at(t, 1), at(t, 2) * this.exag);
        if (!this.clipPlanes.every((c) => c.distanceToPoint(p) >= -0.05)) continue;
        best = d; out = { o, seg: i / 6, distance: p.distanceTo(this.camera.position), point: p.clone() };
      }
    }
    return out;
  }

  /** What is meant by a click here. Thin things win over the wide ones they lie on. `only`: leave out blocks and the ground, as with Shift. */
  private hitAt(clientX: number, clientY: number, only = false): Hit | null {
    const ray = this.rayAt(clientX, clientY), cad = (id: string) => state.mapLayers.find((q): q is LinesLayer => q.id === id && q.kind === 'lines');
    // Each thing is cut by its own planes: blocks of a section are kept whole.
    const kept = (q: THREE.Intersection) => (((q.object as THREE.Mesh).material as THREE.Material).clippingPlanes ?? []).every((p) => p.distanceToPoint(q.point) >= -0.05), first = (l: THREE.Object3D[]) => ray.intersectObjects(l, false).find(kept);
    const tube = this.tubeMesh ? first([this.tubeMesh]) : undefined, ball = first(this.userGroup.children.filter((c) => c.userData.samples));
    if (ball?.instanceId !== undefined && !(tube && tube.distance < ball.distance)) {
      const id = ball.object.userData.samples as string, l = state.mapLayers.find((q) => q.id === id), row = l?.kind === 'points' ? l.rows[ball.instanceId] : undefined;
      if (row) return { t: { kind: 'layer', id }, piece: { id, row: ball.instanceId }, point: ball.point, row };
    }
    if (tube && typeof tube.faceIndex === 'number') { const seg = this.segs[Math.floor(tube.faceIndex / (this.sides * 2))]; return { t: { kind: 'hole', id: seg.holeId }, point: tube.point, seg }; } // a hole is seen through what is around it
    // Solids stop a click; an open surface lets it through to what is behind it, unless it is drawn solid.
    let solid: Hit & { distance: number } | null = null, open: Hit & { distance: number } | null = null;
    for (const q of ray.intersectObjects(this.userGroup.children.filter((c) => c.userData.cad && (c as THREE.Mesh).isMesh && !c.userData.segs), false)) {
      const l = cad(q.object.userData.cad), item = (q.object.userData.items as number[])[q.faceIndex ?? -1];
      if (!l || item === undefined || !kept(q)) continue;
      const wall = ((q.object as THREE.Mesh).material as THREE.Material).depthWrite || (!l.draped && bodySolid(l, bodiesIn(l).body[item]).closed), hit = { t: { kind: 'layer' as const, id: l.id }, piece: pieceAt(l, item), point: q.point, distance: q.distance };
      if (wall) { solid = hit; break; }
      open ??= hit;
    }
    const blocks = only ? [] : this.modelGroup.children.filter((c) => c.visible && c.name !== '__depth'), block = first(blocks.filter((c) => !c.userData.faint)) ?? first(blocks.filter((c) => c.userData.faint)); // the ore that is seen, not the glassy waste in front of it
    const line = this.lineAt(clientX, clientY);
    if (line) {
      const { o, seg } = line, plan = o.userData.planned as string[] | undefined;
      if (plan) return { t: { kind: 'planned', id: plan[seg] }, point: line.point };
      if (o.userData.area) return { t: { kind: 'area', id: o.userData.area }, point: line.point };
      const l = cad(o.userData.cad);
      if (l && line.distance <= (solid?.distance ?? Infinity) * 1.01 + this.radius * 3) return { t: { kind: 'layer', id: l.id }, piece: pieceAt(l, (o.userData.items as number[])[seg]), point: line.point };
    }
    if (solid && (!block || solid.distance <= block.distance)) return solid;
    if (block?.object.userData.model) return { t: { kind: 'model', id: block.object.userData.model }, point: block.point, block: true };
    const area = first(this.areaGroup.children.filter((c) => c.userData.area && (c as THREE.Mesh).isMesh));
    if (area) return { t: { kind: 'area', id: area.object.userData.area }, point: area.point };
    if (open) return open;
    const wide = only ? undefined : first([...this.userGroup.children, ...(this.topo?.visible ? [this.topo] : [])].filter((c) => c.userData.ground));
    return wide ? { t: { kind: 'layer', id: wide.object.userData.ground }, point: wide.point, ground: true } : null;
  }

  /** Bring one place to the middle of the view, near enough to see it, with its details beside it. */
  showPlace(x: number, y: number, z: number, title: string, sub: string, rows: [string, string, string?][]) {
    if (!this.controls) return;
    const at = this.local(x, y, z);
    at.z *= this.exag;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize(), far = Math.min(this.camera.position.distanceTo(this.controls.target), this.radius * 60);
    this.tween = null;
    this.controls.target.copy(at);
    this.camera.position.copy(at).addScaledVector(dir, far);
    this.controls.update();
    this.needsRender = true;
    this.showInfo(title, sub, rows, at);
  }

  /** The box with details of what was clicked. It stays with that point while the view moves. */
  private showInfo(title: string, sub: string, rows: InfoRow[], at: THREE.Vector3) {
    const most = 14;
    this.infoEl.replaceChildren(
      h('div', { class: 'pick-head' }, h('b', null, title), h('button', { class: 'icon-btn', 'aria-label': 'Close details', onclick: () => this.hideInfo() }, icon('close', 12))),
      h('div', { class: 'hint' }, sub),
      h('dl', null, ...rows.slice(0, most).flatMap(([k, v, c]) => [h('dt', null, k), h('dd', null, c ? h('span', { class: 'swatch', style: `background:${c}` }) : null, v)])),
      rows.length > most ? h('div', { class: 'hint' }, `and ${rows.length - most} more`) : '');
    this.infoAt = at.clone();
    this.infoEl.classList.remove('hidden');
    this.placeInfo();
  }
  private hideInfo() { this.infoAt = null; this.infoEl.classList.add('hidden'); }
  private placeInfo() {
    if (!this.infoAt) return;
    const W = this.host.clientWidth, H = this.host.clientHeight, v = this.infoAt.clone().project(this.camera), x = ((v.x + 1) / 2) * W, y = ((1 - v.y) / 2) * H;
    const off = v.z > 1 || x < 0 || y < 0 || x > W || y > H;
    this.infoEl.classList.toggle('hidden', off);
    if (off) return;
    const w = this.infoEl.offsetWidth, q = this.infoEl.offsetHeight;
    this.infoEl.style.left = `${x + 14 + w > W - 8 ? Math.max(8, x - 14 - w) : x + 14}px`;
    this.infoEl.style.top = `${Math.max(8, Math.min(H - q - 8, y + 14))}px`;
  }

  private pick(e: PointerEvent) {
    if (!this.renderer) return;
    const hit = this.hitAt(e.clientX, e.clientY, e.shiftKey), add = e.shiftKey;
    this.hideInfo();
    if (!hit || (hit.ground && 'id' in hit.t && state.isTarget('layer', hit.t.id))) { if (!add) state.setTargets([]); return; } // a second click on the ground lets go of it
    const { t, point } = hit;
    if (hit.block && t.kind === 'model') { this.pickBlock(t.id, point); return; }
    state.pick(t, add, hit.piece);
    const l = hit.row && t.kind === 'layer' ? state.mapLayers.find((q) => q.id === t.id) : null, r = hit.row;
    if (l?.kind === 'points' && r) { this.showInfo(r.name || l.name, `X ${r.x.toFixed(1)}   Y ${r.y.toFixed(1)}   Z ${this.sampleZ(r).toFixed(1)}`, sampleRows(l, r), point); return; }
    if (!hit.seg) return;
    const { holeId, row } = hit.seg, rows: InfoRow[] = [];
    if (row) for (const t of state.project?.tables ?? []) {
      const mid = (row.from + row.to) / 2, hit = (state.byHole.get(t.id)?.get(holeId) ?? []).find((r) => r.from <= mid && r.to >= mid);
      if (!hit) continue;
      for (const c of t.columns) {
        const v = hit.values[c.name], ref = fieldRef(t.id, c.name);
        if (v === null || v === undefined || v === '') continue;
        const nv = c.kind === 'numeric' ? toNumber(v) : null, rgb = ref === state.holeField || c.kind === 'categorical' ? state.colorOf(ref, v) : null, line: InfoRow = [c.name, `${nv ?? v}${c.unit ? ` ${c.unit}` : ''}`, rgb ? rgbToHex(rgb) : undefined];
        if (ref === state.holeField) rows.unshift(line); else rows.push(line);
      }
    }
    this.showInfo(holeId, row ? `${row.from} to ${row.to} m down the hole, Z ${(point.z / this.exag + this.origin.z).toFixed(1)}` : '', rows, point);
  }

  /** A place just behind the face that was clicked, in project coordinates. */
  private insideBlock(id: string, point: THREE.Vector3): P3 {
    const q = point.clone().addScaledVector(point.clone().sub(this.camera.position).normalize(), (state.models.find((m) => m.id === id)?.result?.grid.dz ?? 0) * 0.05);
    return [q.x + this.origin.x, q.y + this.origin.y, q.z / this.exag + this.origin.z];
  }
  /** Select a model, and show the block that was clicked. */
  private pickBlock(id: string, point: THREE.Vector3) {
    const m = state.shownModels.find((q) => q.id === id);
    if (!m?.result || !m.meta) { state.setTargets([]); return; }
    const at = this.insideBlock(id, point);
    state.leadModel(m.id);
    state.pick({ kind: 'model', id: m.id }, false, { id: m.id, at });
    this.showInfo(m.name, `X ${at[0].toFixed(1)}   Y ${at[1].toFixed(1)}   Z ${at[2].toFixed(1)}`, blockRows(m, ...at), point);
  }

  screenshot() {
    const out = this.picture();
    out?.toBlob((b) => { if (b) download(`${state.project?.name ?? '3d'}-view.png`.replace(/[^\w.\- ]+/g, ''), b); else toast('Could not capture image', 'error'); });
  }

  /** The view as it looks now; `paper` leaves the background white. */
  picture(paper = false): HTMLCanvasElement | null {
    if (!this.renderer || !this.renderer.domElement.width) return null;
    this.planeGroup.visible = false; // an aid for drawing, not part of the picture
    this.renderer.render(this.scene, this.camera);
    this.planeGroup.visible = this.needsRender = true;
    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = paper ? '#ffffff' : cssVar('--bg-3d', '#11161d');
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);
    if (this.values.length || this.ruler.points.length || pen.on) ctx.drawImage(this.valueCanvas, 0, 0, out.width, out.height);
    return out;
  }
}

/** Ground at the usual opacity lets the holes and blocks under it show; only at 100% is it solid. */
const seeThrough = (o: number) => o ** 5;

export function niceStep(raw: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1e-9))));
  const f = raw / p;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p;
}

// Re-export for colour conversions in other modules
export { hexToRgb };
