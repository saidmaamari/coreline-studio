import { describe, expect, it } from 'vitest';
import { writeArrayBuffer } from 'geotiff';
import { demSample, traceLines } from '../src/core/layers';
import { isLayerFile, linesFromEntities, readLayerFile } from '../src/io/layers';
import { demoMapLayers } from '../src/demo/synth';
import type { DemLayer } from '../src/core/types';

// geotiff reads Blobs with the browser's FileReader; give Node a tiny stand-in.
if (!('FileReader' in globalThis)) {
  class FR {
    result: ArrayBuffer | null = null;
    onload: ((e: { target: FR }) => void) | null = null;
    onloadend: ((e: { target: FR }) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    readAsArrayBuffer(b: Blob) {
      b.arrayBuffer().then((r) => { this.result = r; this.onload?.({ target: this }); this.onloadend?.({ target: this }); }, (e) => this.onerror?.(e));
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = FR;
}

function dem(): DemLayer {
  // 3 x 3 grid, 10 m cells, z = x/10 + y (south row first)
  const z = new Float32Array(9);
  for (let iy = 0; iy < 3; iy++) for (let ix = 0; ix < 3; ix++) z[iy * 3 + ix] = ix * 1 + iy * 10;
  return { id: 'd', kind: 'dem', name: 'd', source: 'd.tif', visible: true, opacity: 1, ox: 0, oy: 0, dx: 10, dy: 10, nx: 3, ny: 3, z, zmin: 0, zmax: 22 };
}

describe('DEM sampling', () => {
  it('interpolates bilinearly and is NaN outside', () => {
    const d = dem();
    expect(demSample(d, 0, 0)).toBeCloseTo(0);
    expect(demSample(d, 15, 5)).toBeCloseTo(1.5 + 5);
    expect(demSample(d, 20, 20)).toBeCloseTo(22);
    expect(Number.isNaN(demSample(d, 100, 0))).toBe(true);
  });
  it('falls back to a valid neighbour next to no-data cells', () => {
    const d = dem();
    d.z[4] = NaN;
    expect(Number.isFinite(demSample(d, 9, 9))).toBe(true);
  });
});

describe('DXF reading', () => {
  it('reads polylines, faces and flags files without elevations as draped', () => {
    const L = linesFromEntities([
      { type: 'LWPOLYLINE', layer: 'PIT', shape: true, elevation: 0, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }] },
      { type: 'LINE', layer: 'ROAD', vertices: [{ x: 0, y: 0, z: 0 }, { x: 5, y: 5, z: 0 }] },
    ], 'plan.dxf');
    expect(L.starts.length - 1).toBe(2);
    expect(L.kinds[0]).toBe(1);
    expect(L.groupNames).toEqual(['PIT', 'ROAD']);
    expect(L.draped).toBe(true);
    const F = linesFromEntities([{ type: '3DFACE', layer: 'SHELL', vertices: [{ x: 0, y: 0, z: 100 }, { x: 10, y: 0, z: 100 }, { x: 0, y: 10, z: 90 }, { x: 0, y: 10, z: 90 }] }], 'shell.dxf');
    expect(F.kinds[0]).toBe(2);
    expect(F.starts[1]).toBe(3); // repeated 4th corner dropped
    expect(F.draped).toBe(false);
  });
  it('throws a clear error when nothing usable is in the file', () => {
    expect(() => linesFromEntities([{ type: 'TEXT' }], 'x.dxf')).toThrow(/No lines/);
  });
});

describe('tracing lines on a section', () => {
  it('finds where pit benches cross a vertical section', () => {
    const [, pit] = demoMapLayers();
    const cx = 432000, cy = 2621000;
    // East-west section through the pit centre: across = y offset, along = x offset.
    const tr = traceLines(pit, (_x, y) => y - cy, 5, (x, _y, z) => [x - cx, z], (x, y, z) => (Number.isFinite(z) ? z : 0));
    expect(tr.pts.length / 3).toBeGreaterThanOrEqual(10); // each closed bench crosses twice
    const rls = new Set<number>();
    for (let i = 1; i < tr.pts.length; i += 3) rls.add(Math.round(tr.pts[i]));
    expect(rls.has(440)).toBe(true);
  });
  it('turns a 3D face crossing the plane into one trace segment', () => {
    const F = linesFromEntities([{ type: '3DFACE', vertices: [{ x: -10, y: 0, z: 100 }, { x: 10, y: 0, z: 100 }, { x: 0, y: 10, z: 80 }] }], 'f.dxf');
    const tr = traceLines(F, (x) => x, 1, (_x, y, z) => [y, z], (_x, _y, z) => z);
    expect(tr.segs.length).toBe(5);
  });
});

describe('GeoTIFF DEM import', () => {
  const W = 40, H = 30;
  const values = new Float32Array(W * H);
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) values[r * W + c] = 400 + c - r; // row 0 = north
  it('reads a projected DEM in project coordinates (south row first)', async () => {
    const buf = writeArrayBuffer(values, { width: W, height: H, ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, 432000, 2621300, 0], ProjectedCSTypeGeoKey: 32640, GTModelTypeGeoKey: 1, SampleFormat: [3], BitsPerSample: [32] });
    const f = new File([buf], 'dem.tif');
    const L = await readLayerFile(f, { crs: 'EPSG:32640', extent: [432000, 2621000, 432400, 2621300] });
    expect(L.kind).toBe('dem');
    if (L.kind !== 'dem') return;
    expect(L.nx).toBe(W);
    expect(L.note).toBeUndefined();
    // North-west cell centre (c=0, r=0) is 400; south-west (r=H-1) is 400-(H-1).
    expect(demSample(L, 432005, 2621295)).toBeCloseTo(400, 3);
    expect(demSample(L, 432005, 2621005)).toBeCloseTo(400 - (H - 1), 3);
  });
  it('never blends ground without data into the heights, and keeps slopes in place when a big file is made smaller', async () => {
    const N = 1536, v = new Float32Array(N * N), tags = { width: N, height: N, ModelPixelScale: [1, 1, 0], ModelTiepoint: [0, 0, 0, 432000, 2622536, 0], ProjectedCSTypeGeoKey: 32640, GTModelTypeGeoKey: 1, SampleFormat: [3], BitsPerSample: [32] };
    for (let i = 0; i < v.length; i++) v[i] = (i % N) % 97 === 5 ? -9999 : 400 + ((i % N) + 0.5) * 0.5;
    const L = await readLayerFile(new File([writeArrayBuffer(v, tags)], 'big.tif'), { crs: 'EPSG:32640', extent: null });
    if (L.kind !== 'dem') throw new Error('not a DEM');
    expect(L.zmin).toBeGreaterThan(399.9);
    expect(Math.abs(demSample(L, 432800, 2621700) - 800)).toBeLessThan(0.3);
  });
  it('starts half a pixel further out when coordinates name the middle of a pixel', async () => {
    const buf = writeArrayBuffer(values, { width: W, height: H, ModelPixelScale: [10, 10, 0], ModelTiepoint: [0, 0, 0, 432000, 2621300, 0], ProjectedCSTypeGeoKey: 32640, GTModelTypeGeoKey: 1, GTRasterTypeGeoKey: 2, SampleFormat: [3], BitsPerSample: [32] });
    const L = await readLayerFile(new File([buf], 'point.tif'), { crs: 'EPSG:32640', extent: null });
    if (L.kind !== 'dem') throw new Error('not a DEM');
    expect([L.ox, L.oy + (L.ny - 1) * L.dy]).toEqual([432000, 2621300]);
  });
  it('reprojects a lat/lon DEM into the project UTM zone', async () => {
    const buf = writeArrayBuffer(values, { width: W, height: H, ModelPixelScale: [0.0001, 0.0001, 0], ModelTiepoint: [0, 0, 0, 57.68, 23.70, 0], GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2, SampleFormat: [3], BitsPerSample: [32] });
    const L = await readLayerFile(new File([buf], 'dem_ll.tif'), { crs: 'EPSG:32640', extent: null });
    expect(L.kind).toBe('dem');
    if (L.kind !== 'dem') return;
    expect(L.note).toMatch(/reprojected from EPSG:4326/);
    expect(L.ox).toBeGreaterThan(160000);
    expect(L.ox).toBeLessThan(840000);
    expect(L.zmin).toBeGreaterThanOrEqual(400 - H);
  });
  it('asks for a project CRS before accepting lat/lon data', async () => {
    const buf = writeArrayBuffer(values, { width: W, height: H, ModelPixelScale: [0.0001, 0.0001, 0], ModelTiepoint: [0, 0, 0, 57.68, 23.70, 0], GeographicTypeGeoKey: 4326, GTModelTypeGeoKey: 2, SampleFormat: [3], BitsPerSample: [32] });
    await expect(readLayerFile(new File([buf], 'dem_ll.tif'), { crs: null, extent: null })).rejects.toThrow(/coordinate system/);
  });
});

describe('Deswik .duf files', () => {
  it('are recognised and explained instead of failing as a broken picture', async () => {
    expect(isLayerFile('Pit top.DUF')).toBe(true);
    await expect(readLayerFile(new File(['x'], 'Pit top.DUF'), { crs: null, extent: null })).rejects.toThrow(/Deswik.*DXF/);
  });
});

describe('Datamine .dmx and .dm files', () => {
  it('are recognised and explained', async () => {
    for (const name of ['model.dmx', 'MODEL.DM']) {
      expect(isLayerFile(name)).toBe(true);
      await expect(readLayerFile(new File(['x'], name), { crs: null, extent: null })).rejects.toThrow(/Datamine.*CSV.*DXF/);
    }
  });
});

describe('CAD blocks placed in a DXF', () => {
  const line = { type: 'LINE', vertices: [{ x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 1 }] };
  it('are moved, scaled, turned and take the layer they are placed on', () => {
    const l = linesFromEntities([{ type: 'INSERT', name: 'B', layer: 'HG', position: { x: 100, y: 200, z: 300 }, xScale: 5, yScale: 5, zScale: 5, rotation: 90 }], 'm.dxf', {}, 0, { B: { position: { x: 1, y: 0, z: 0 }, entities: [line] } });
    expect(l.groupNames).toEqual(['HG']);
    [100, 200, 300, 100, 205, 305].forEach((v, i) => expect(l.xyz[i]).toBeCloseTo(v, 9));
  });
  it('can hold other blocks, and one that holds itself does not hang', () => {
    const blocks = { A: { entities: [{ type: 'INSERT', name: 'B', layer: '0', position: { x: 10, y: 0, z: 0 } }, { type: 'INSERT', name: 'A' }] }, B: { entities: [line] } };
    const l = linesFromEntities([{ type: 'INSERT', name: 'A', layer: 'LG', position: { x: 0, y: 7, z: 0 }, columnCount: 2, columnSpacing: 100 }], 'm.dxf', {}, 0, blocks);
    expect(l.groupNames).toEqual(['LG']);
    expect([...l.xyz]).toEqual([11, 7, 0, 12, 7, 1, 111, 7, 0, 112, 7, 1]);
  });
});
