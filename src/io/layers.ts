// Read map layers from files: GeoTIFF (DEM or orthophoto) and DXF (lines, polylines, 3D faces).
// Everything happens in the browser; big rasters are downsampled so projects stay light.
import { fromBlob, type GeoTIFFImage } from 'geotiff';
import DxfParser from 'dxf-parser';
import { GIS_ACCEPT, isGisFile, isShapePart } from './gis';
import { readDuf } from './duf';
import { linesFromObj } from './solids';
import { transformer } from '../core/crs';
import { boxesOverlap, layerBounds } from '../core/layers';
import { newId } from '../store/db';
import type { DemLayer, ImageLayer, LinesLayer, MapLayer } from '../core/types';

/** Outer corners of a raster. Files whose coordinates name the middle of a pixel start half a pixel further out. */
function rasterBox(img: GeoTIFFImage): number[] {
  const b = img.getBoundingBox();
  if (Number((img.getGeoKeys() ?? {}).GTRasterTypeGeoKey) !== 2) return b;
  const hx = (b[2] - b[0]) / img.getWidth() / 2, hy = (b[3] - b[1]) / img.getHeight() / 2;
  return [b[0] - hx, b[1] + hy, b[2] - hx, b[3] + hy];
}

const DEM_MAX = 1024; // cells on the long side
const IMG_MAX = 4096; // pixels on the long side (JPEG)
const IMG_MAX_ALPHA = 3072; // PNG keeps transparency but is bigger

export interface LayerContext {
  /** Project CRS key (EPSG:...), or null for a local grid. */
  crs: string | null;
  /** Drill-hole extent [minX, minY, maxX, maxY] for the overlap check. */
  extent: [number, number, number, number] | null;
  /** Shifts the DXF colour palette so a second DXF doesn't reuse the first one's colours. */
  colorOffset?: number;
}

export const LAYER_ACCEPT = `.tif,.tiff,.dxf,.obj,.duf,.dmx,.dm,${GIS_ACCEPT}`;
export function isLayerFile(name: string): boolean {
  return /\.(tif|tiff|dxf|obj|duf|dmx?)$/i.test(name) || isGisFile(name) || isShapePart(name);
}

/** Everything in a file. Only Deswik files hold more than one dataset. */
export async function readLayerFiles(file: File, ctx: LayerContext): Promise<MapLayer[]> {
  if (!/\.duf$/i.test(file.name)) return [await readLayerFile(file, ctx)];
  return readDuf(new Uint8Array(await file.arrayBuffer()), file.name, PALETTE, ctx.colorOffset).map((l) => placed(l, ctx));
}

export async function readLayerFile(file: File, ctx: LayerContext): Promise<MapLayer> {
  // Datamine keeps its format to itself, so say what to do instead.
  if (/\.dmx?$/i.test(file.name)) throw new Error('this is a Datamine file, which cannot be read here yet. In Datamine, save block models and drill holes as CSV, or surfaces and solids as DXF, then add that file.');
  return placed(/\.obj$/i.test(file.name) ? linesFromObj(await file.text(), file.name, newId(), PALETTE) : /\.dxf$/i.test(file.name) ? await readDxf(file, ctx.colorOffset ?? 0) : await readGeoTiff(file, ctx), ctx);
}

function placed(layer: MapLayer, ctx: LayerContext): MapLayer {
  if (ctx.extent && !boxesOverlap(layerBounds(layer), ctx.extent, Math.max(ctx.extent[2] - ctx.extent[0], ctx.extent[3] - ctx.extent[1]))) {
    layer.note = joinNote(layer.note, "doesn't overlap your drill holes, check its coordinate system");
  }
  return layer;
}

function joinNote(a: string | undefined, b: string): string {
  return a ? `${a}; ${b}` : b;
}

function baseName(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

// ---------------------------------------------------------------- GeoTIFF

function fileCrs(img: GeoTIFFImage): string | null {
  const k = img.getGeoKeys() ?? {};
  const pcs = Number(k.ProjectedCSTypeGeoKey);
  if (Number.isFinite(pcs) && pcs > 0 && pcs !== 32767) return `EPSG:${pcs}`;
  const gcs = Number(k.GeographicTypeGeoKey);
  if (Number.isFinite(gcs) && gcs > 0 && gcs !== 32767 && Number(k.GTModelTypeGeoKey) === 2) return `EPSG:${gcs}`;
  return null;
}

function looksGeographic(b: number[]): boolean {
  return b.every((v) => Math.abs(v) <= 360) && Math.abs(b[1]) <= 90 && Math.abs(b[3]) <= 90 && b[2] - b[0] < 5;
}

type XY = (x: number, y: number) => [number, number];

/** Work out how to bring file coordinates into project coordinates. */
function planTransform(img: GeoTIFFImage, ctx: LayerContext): { fwd: XY | null; inv: XY | null; note?: string } {
  const bbox = rasterBox(img);
  let src = fileCrs(img);
  if (!src && looksGeographic(bbox)) src = 'EPSG:4326';
  const geographic = src === 'EPSG:4326' || src === 'EPSG:4269' || src === 'EPSG:4258';
  if (geographic) src = 'EPSG:4326';
  if (!src || !ctx.crs || src === ctx.crs) {
    if (geographic && !ctx.crs) throw new Error('This file is in latitude/longitude. Set your project coordinate system first (project button next to the logo).');
    return { fwd: null, inv: null };
  }
  const fwd = transformer(src, ctx.crs), inv = transformer(ctx.crs, src);
  if (!fwd || !inv) return { fwd: null, inv: null, note: `${src} assumed to match your project coordinates` };
  return { fwd, inv, note: `reprojected from ${src}` };
}

/** Pick the smallest overview that is still at least `want` pixels wide (COGs carry several). */
async function pickImage(tiff: Awaited<ReturnType<typeof fromBlob>>, want: number): Promise<GeoTIFFImage> {
  const first = await tiff.getImage(0);
  let best = first;
  // Not getImageCount(): in a damaged file the list of images can loop back on itself, and counting never ends.
  for (let i = 1; i < 32; i++) {
    const im = await tiff.getImage(i).catch(() => null);
    if (!im) break;
    if (im.getSamplesPerPixel() !== first.getSamplesPerPixel()) continue;
    if (im.getWidth() >= want && im.getWidth() < best.getWidth()) best = im;
  }
  return best;
}

async function readGeoTiff(file: File, ctx: LayerContext): Promise<MapLayer> {
  const tiff = await fromBlob(file);
  const first = await tiff.getImage(0);
  const spp = first.getSamplesPerPixel();
  const bits = first.getBitsPerSample(0);
  const fmt = first.getSampleFormat(0); // 1 uint, 2 int, 3 float
  const isDem = spp <= 2 && (fmt === 3 || bits > 8);
  try { first.getBoundingBox(); } catch { throw new Error('This TIFF has no coordinates (not georeferenced)'); }
  return isDem ? readDem(tiff, first, file.name, ctx) : readOrtho(tiff, first, file.name, ctx);
}

async function readDem(tiff: Awaited<ReturnType<typeof fromBlob>>, first: GeoTIFFImage, name: string, ctx: LayerContext): Promise<DemLayer> {
  const W = first.getWidth(), H = first.getHeight();
  const [bx0, by0, bx1, by1] = rasterBox(first);
  const plan = planTransform(first, ctx);
  const scale = Math.min(1, DEM_MAX / Math.max(W, H));
  const nxs = Math.max(2, Math.round(W * scale)), nys = Math.max(2, Math.round(H * scale));
  const img = await pickImage(tiff, nxs);
  // Every cell is the mean of the pixels in it. Pixels without data are left out, never blended in.
  const nodata = first.getGDALNoData(), iw = img.getWidth(), ih = img.getHeight(), sum = new Float64Array(nxs * nys), cnt = new Uint32Array(nxs * nys);
  const bad = (v: number) => !Number.isFinite(v) || (nodata !== null && Math.abs(v - nodata) <= Math.abs(nodata) * 1e-6) || v <= -9999 || v > 1e5;
  for (let y0 = 0; y0 < ih; y0 += 512) { // in strips, so a big file is never in memory as a whole
    const y1 = Math.min(ih, y0 + 512), ras = (await img.readRasters({ samples: [0], window: [0, y0, iw, y1], interleave: true })) as unknown as ArrayLike<number>;
    for (let y = y0, k = 0; y < y1; y++) {
      const row = Math.min(nys - 1, Math.floor(((y + 0.5) * nys) / ih)) * nxs;
      for (let x = 0; x < iw; x++, k++) { const v = Number(ras[k]); if (bad(v)) continue; const c = row + Math.min(nxs - 1, Math.floor(((x + 0.5) * nxs) / iw)); sum[c] += v; cnt[c]++; }
    }
  }
  const src = Float32Array.from(sum, (v, i) => (cnt[i] ? v / cnt[i] : NaN));
  // Source cell centres (row 0 = north).
  const sdx = (bx1 - bx0) / nxs, sdy = (by1 - by0) / nys;
  const srcAt = (x: number, y: number): number => {
    const fx = (x - bx0) / sdx - 0.5, fy = (by1 - y) / sdy - 0.5;
    if (fx < -0.5 || fy < -0.5 || fx > nxs - 0.5 || fy > nys - 0.5) return NaN;
    const ix = Math.min(Math.max(Math.round(fx), 0), nxs - 1), iy = Math.min(Math.max(Math.round(fy), 0), nys - 1);
    return src[iy * nxs + ix];
  };
  let ox: number, oy: number, dx: number, dy: number, nx: number, ny: number, z: Float32Array;
  if (!plan.fwd || !plan.inv) {
    nx = nxs; ny = nys; dx = sdx; dy = sdy; ox = bx0 + sdx / 2; oy = by0 + sdy / 2;
    z = new Float32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) z.set(src.subarray((ny - 1 - iy) * nx, (ny - iy) * nx), iy * nx); // flip to south-first
  } else {
    // Resample into a project-aligned grid.
    const corners = [plan.fwd(bx0, by0), plan.fwd(bx1, by0), plan.fwd(bx0, by1), plan.fwd(bx1, by1)];
    const minX = Math.min(...corners.map((c) => c[0])), maxX = Math.max(...corners.map((c) => c[0]));
    const minY = Math.min(...corners.map((c) => c[1])), maxY = Math.max(...corners.map((c) => c[1]));
    const cell = Math.max((maxX - minX) / nxs, (maxY - minY) / nys);
    nx = Math.max(2, Math.round((maxX - minX) / cell)); ny = Math.max(2, Math.round((maxY - minY) / cell));
    dx = (maxX - minX) / nx; dy = (maxY - minY) / ny; ox = minX + dx / 2; oy = minY + dy / 2;
    z = new Float32Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const [sx, sy] = plan.inv(ox + ix * dx, oy + iy * dy);
      z[iy * nx + ix] = srcAt(sx, sy);
    }
  }
  let zmin = Infinity, zmax = -Infinity, valid = 0;
  for (const v of z) if (Number.isFinite(v)) { valid++; if (v < zmin) zmin = v; if (v > zmax) zmax = v; }
  if (!valid) throw new Error('The DEM has no valid elevations');
  return { id: newId(), kind: 'dem', name: baseName(name), source: name, visible: true, opacity: 0.85, note: plan.note, ox, oy, dx, dy, nx, ny, z, zmin, zmax };
}

async function readOrtho(tiff: Awaited<ReturnType<typeof fromBlob>>, first: GeoTIFFImage, name: string, ctx: LayerContext): Promise<ImageLayer> {
  const W = first.getWidth(), H = first.getHeight();
  const [bx0, by0, bx1, by1] = rasterBox(first);
  const plan = planTransform(first, ctx);
  const spp = first.getSamplesPerPixel();
  const hasAlpha = spp === 4 || spp === 2 || first.getGDALNoData() !== null;
  const max = hasAlpha ? IMG_MAX_ALPHA : IMG_MAX;
  const scale = Math.min(1, max / Math.max(W, H));
  const w = Math.max(1, Math.round(W * scale)), hgt = Math.max(1, Math.round(H * scale));
  const img = await pickImage(tiff, w);
  const rgba = new Uint8ClampedArray(w * hgt * 4);
  const bitsDeep = first.getBitsPerSample(0) > 8;
  if (spp >= 3 || first.fileDirectory.getValue('PhotometricInterpretation') === 6) {
    const ras = (await img.readRGB({ width: w, height: hgt, resampleMethod: 'bilinear', interleave: true, enableAlpha: true })) as unknown as ArrayLike<number>;
    const ch = Math.round(ras.length / (w * hgt));
    let maxV = 255;
    if (bitsDeep) { maxV = 1; for (let i = 0; i < ras.length; i++) if (ras[i] > maxV) maxV = ras[i]; }
    for (let i = 0, j = 0; i < w * hgt; i++, j += ch) {
      rgba[i * 4] = (ras[j] / maxV) * 255; rgba[i * 4 + 1] = (ras[j + 1] / maxV) * 255; rgba[i * 4 + 2] = (ras[j + 2] / maxV) * 255;
      rgba[i * 4 + 3] = ch >= 4 ? (ras[j + 3] / maxV) * 255 : 255;
    }
  } else {
    const ras = (await img.readRasters({ samples: [0], width: w, height: hgt, resampleMethod: 'bilinear', interleave: true })) as unknown as ArrayLike<number>;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < ras.length; i++) { const v = ras[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    const nd = first.getGDALNoData();
    for (let i = 0; i < w * hgt; i++) {
      const v = ras[i];
      const g = ((v - lo) / Math.max(1e-9, hi - lo)) * 255;
      rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = g;
      rgba[i * 4 + 3] = nd !== null && v === nd ? 0 : 255;
    }
  }
  let transparent = false;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] < 250) { transparent = true; break; }
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = hgt;
  cv.getContext('2d')!.putImageData(new ImageData(rgba, w, hgt), 0, 0);
  const dataUrl = transparent ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.85);
  let minX = bx0, minY = by0, maxX = bx1, maxY = by1;
  if (plan.fwd) {
    const c = [plan.fwd(bx0, by0), plan.fwd(bx1, by0), plan.fwd(bx0, by1), plan.fwd(bx1, by1)];
    minX = (c[0][0] + c[2][0]) / 2; maxX = (c[1][0] + c[3][0]) / 2; minY = (c[0][1] + c[1][1]) / 2; maxY = (c[2][1] + c[3][1]) / 2;
  }
  return { id: newId(), kind: 'image', name: baseName(name), source: name, visible: true, opacity: 0.9, note: plan.note, minX, minY, maxX, maxY, width: w, height: hgt, dataUrl };
}

// ---------------------------------------------------------------- DXF

export const PALETTE = ['#ffb347', '#4fd1c5', '#f687b3', '#9ae66e', '#63b3ed', '#f6e05e', '#b794f4', '#fc8181'];
// Common AutoCAD colour index values; 7 (white/black) uses the palette instead.
const ACI: Record<number, string> = { 1: '#ff4d4d', 2: '#ffe14d', 3: '#4dff6a', 4: '#4de8ff', 5: '#4d7bff', 6: '#ff4dff', 30: '#ff9f2e', 40: '#ffbf40', 140: '#40a0ff' };

interface DxfPoint { x: number; y: number; z?: number }
interface DxfEntity {
  type: string; layer?: string; colorIndex?: number; color?: number;
  vertices?: (DxfPoint & { bulge?: number; threeDPolylineMesh?: boolean; faceA?: number; faceB?: number; faceC?: number; faceD?: number })[]; elevation?: number; shape?: boolean; /** Corners of a SOLID, the last two crossed over. */ points?: DxfPoint[];
  center?: DxfPoint; radius?: number; startAngle?: number; endAngle?: number;
  controlPoints?: DxfPoint[]; fitPoints?: DxfPoint[];
  isPolyfaceMesh?: boolean; is3dPolygonMesh?: boolean;
  /** INSERT: a CAD block (a drawing kept once) placed here. */
  name?: string; position?: DxfPoint; xScale?: number; yScale?: number; zScale?: number; rotation?: number; columnCount?: number; rowCount?: number; columnSpacing?: number; rowSpacing?: number;
}
type DxfBlocks = Record<string, { position?: DxfPoint; entities?: DxfEntity[] }>;
/** Blocks can hold blocks, so a small file could unfold into more than a browser can hold. */
const MAX_POINTS = 20_000_000;

export async function readDxf(file: File, colorOffset = 0): Promise<LinesLayer> {
  const text = await file.text();
  const dxf = new DxfParser().parseSync(text) as unknown as { entities: DxfEntity[]; blocks?: DxfBlocks; tables?: { layer?: { layers?: Record<string, { color?: number; colorIndex?: number }> } } } | null;
  if (!dxf) throw new Error('Could not read this DXF');
  return linesFromEntities(dxf.entities, file.name, dxf.tables?.layer?.layers ?? {}, colorOffset, dxf.blocks ?? {});
}

export function linesFromEntities(entities: DxfEntity[], name: string, layerTable: Record<string, { color?: number; colorIndex?: number }> = {}, colorOffset = 0, blocks: DxfBlocks = {}): LinesLayer {
  const xyz: number[] = [], starts: number[] = [0], kinds: number[] = [], group: number[] = [];
  const groupNames: string[] = [], groupColors: string[] = [];
  const gIndex = new Map<string, number>();
  /** Where the CAD block being drawn sits, and the layer its own layer 0 takes. */
  let place: ((p: DxfPoint) => DxfPoint) | null = null, host = '0';
  const layerOf = (e: DxfEntity) => (!e.layer || e.layer === '0' ? host : e.layer);
  const groupOf = (e: DxfEntity): number => {
    const key = layerOf(e);
    let g = gIndex.get(key);
    if (g === undefined) {
      g = groupNames.length;
      gIndex.set(key, g);
      groupNames.push(key);
      const ci = layerTable[key]?.colorIndex ?? e.colorIndex;
      groupColors.push((ci && ACI[ci]) || PALETTE[(g + colorOffset) % PALETTE.length]);
    }
    return g;
  };
  const push = (pts: DxfPoint[], kind: number, e: DxfEntity, zDefault = 0) => {
    const clean = pts.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
    if (clean.length < 2) return;
    if (xyz.length / 3 + clean.length > MAX_POINTS) throw new Error('This DXF holds more than a browser can show. Export a smaller part of it.');
    for (const p of clean) {
      const z = Number.isFinite(p.z) ? (p.z as number) : zDefault, q = place ? place({ x: p.x, y: p.y, z }) : p;
      xyz.push(q.x, q.y, place ? q.z! : z);
    }
    starts.push(xyz.length / 3);
    kinds.push(kind);
    group.push(groupOf(e));
  };
  const arc = (c: DxfPoint, r: number, a0: number, a1: number): DxfPoint[] => {
    let sweep = a1 - a0;
    if (sweep <= 0) sweep += Math.PI * 2;
    const n = Math.max(8, Math.ceil((sweep / (Math.PI * 2)) * 48));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos(a0 + (sweep * i) / n), y: c.y + r * Math.sin(a0 + (sweep * i) / n), z: c.z ?? 0 }));
  };
  /** Polyline with its curved parts drawn out. A bulge is the tangent of a quarter of the arc's angle, positive anticlockwise. */
  const curved = (e: DxfEntity): DxfPoint[] => {
    const v = e.vertices ?? [];
    if (!v.some((p) => p.bulge)) return v;
    return v.flatMap((p, i) => {
      const q = v[i + 1] ?? (e.shape ? v[0] : null), t = 4 * Math.atan(p.bulge ?? 0);
      if (!q || Math.abs(t) < 1e-6) return [p];
      const L = Math.hypot(q.x - p.x, q.y - p.y);
      if (L < 1e-9) return [p];
      const k = 0.5 / Math.tan(t / 2), cx = (p.x + q.x) / 2 - (q.y - p.y) * k, cy = (p.y + q.y) / 2 + (q.x - p.x) * k;
      const r = Math.hypot(p.x - cx, p.y - cy), a0 = Math.atan2(p.y - cy, p.x - cx), n = Math.max(2, Math.ceil(Math.abs(t) / (Math.PI / 24)));
      return Array.from({ length: n }, (_, j) => (j ? { x: cx + r * Math.cos(a0 + (t * j) / n), y: cy + r * Math.sin(a0 + (t * j) / n), z: p.z === undefined ? undefined : p.z + ((q.z ?? p.z) - p.z) * (j / n) } : p));
    });
  };
  const draw = (list: DxfEntity[], inside: string[]) => { for (const e of list) {
    switch (e.type) {
      case 'LINE':
        if (e.vertices) push(e.vertices, 0, e);
        break;
      case 'LWPOLYLINE':
        if (e.vertices) push(curved(e), e.shape ? 1 : 0, e, e.elevation ?? 0);
        break;
      case 'POLYLINE':
        if (e.vertices && e.isPolyfaceMesh) { // corners first, then faces that name them by number; how most mining packages write wireframes
          const v = e.vertices.filter((q) => q.threeDPolylineMesh);
          for (const f of e.vertices) if (f.faceA !== undefined && !f.threeDPolylineMesh) push([f.faceA, f.faceB, f.faceC, f.faceD].flatMap((i) => (i && v[Math.abs(i) - 1] ? [v[Math.abs(i) - 1]] : [])), 2, e);
        } else if (e.vertices) push(curved(e), e.shape ? 1 : 0, e);
        break;
      case '3DFACE':
      case 'SOLID': {
        const s = e.points, v = (e.vertices ?? (s && s.length > 3 ? [s[0], s[1], s[3], s[2]] : s) ?? []).filter((p, i, a) => i === 0 || p.x !== a[i - 1].x || p.y !== a[i - 1].y || p.z !== a[i - 1].z);
        if (v.length >= 3) push(v.slice(0, 4), 2, e);
        break;
      }
      case 'CIRCLE':
        if (e.center && e.radius) push(arc(e.center, e.radius, 0, Math.PI * 2), 1, e);
        break;
      case 'ARC':
        if (e.center && e.radius) push(arc(e.center, e.radius, e.startAngle ?? 0, e.endAngle ?? Math.PI * 2), 0, e);
        break;
      case 'SPLINE': {
        const p = e.fitPoints?.length ? e.fitPoints : e.controlPoints;
        if (p) push(p, 0, e);
        break;
      }
      case 'INSERT': {
        const b = e.name !== undefined && Object.hasOwn(blocks, e.name) ? blocks[e.name] : undefined;
        if (!b?.entities?.length || inside.includes(e.name!)) break;
        const outer = place, was = host, o = b.position ?? { x: 0, y: 0 }, at = e.position ?? { x: 0, y: 0 };
        const a = ((e.rotation ?? 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a), sx = e.xScale || 1, sy = e.yScale || 1, sz = e.zScale || 1;
        host = layerOf(e);
        for (let r = 0; r < (e.rowCount || 1); r++) for (let c = 0; c < (e.columnCount || 1); c++) {
          place = (p) => {
            const x = (p.x - o.x) * sx + c * (e.columnSpacing ?? 0), y = (p.y - o.y) * sy + r * (e.rowSpacing ?? 0);
            const q = { x: at.x + x * cos - y * sin, y: at.y + x * sin + y * cos, z: (at.z ?? 0) + ((p.z ?? 0) - (o.z ?? 0)) * sz };
            return outer ? outer(q) : q;
          };
          draw(b.entities, [...inside, e.name!]);
        }
        place = outer; host = was;
        break;
      }
      default:
        break;
    }
  } };
  draw(entities, []);
  if (kinds.length === 0) throw new Error('No lines, polylines or 3D faces found in this DXF');
  const arr = new Float64Array(xyz);
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, allZero = true;
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], y = arr[i + 1], z = arr[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    if (z !== 0) allZero = false;
  }
  return {
    id: newId(), kind: 'lines', name: baseName(name), source: name, visible: true, opacity: 1,
    note: allZero ? 'no elevations, draped on the topography' : undefined,
    xyz: arr, starts: new Uint32Array(starts), kinds: new Uint8Array(kinds), group: new Uint16Array(group),
    groupNames, groupColors, draped: allZero, bbox: [x0, y0, z0, x1, y1, z1],
  };
}
