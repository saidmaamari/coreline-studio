// Map layer geometry: DEM sampling, hillshade, and tracing CAD lines on sections / level plans.
import { hexToRgb, normalise, rampColor, type RGB } from './color';
import { sampleBounds } from './samples';
import type { DemLayer, LinesLayer, MapLayer } from './types';

/** Bilinear DEM height at (x, y); NaN outside the grid or over no-data cells. */
export function demSample(d: DemLayer, x: number, y: number): number {
  const fx = (x - d.ox) / d.dx, fy = (y - d.oy) / d.dy;
  if (fx < -0.5 || fy < -0.5 || fx > d.nx - 0.5 || fy > d.ny - 0.5) return NaN;
  const ix = Math.min(Math.max(Math.floor(fx), 0), d.nx - 2), iy = Math.min(Math.max(Math.floor(fy), 0), d.ny - 2);
  if (d.nx < 2 || d.ny < 2) return d.z[0];
  const tx = Math.min(Math.max(fx - ix, 0), 1), ty = Math.min(Math.max(fy - iy, 0), 1);
  const z00 = d.z[iy * d.nx + ix], z10 = d.z[iy * d.nx + ix + 1], z01 = d.z[(iy + 1) * d.nx + ix], z11 = d.z[(iy + 1) * d.nx + ix + 1];
  const ok = [z00, z10, z01, z11].filter(Number.isFinite);
  if (ok.length < 4) {
    // Near a no-data edge: use the nearest valid corner instead of blending into NaN.
    if (!ok.length) return NaN;
    const near = d.z[Math.round(Math.min(Math.max(fy, 0), d.ny - 1)) * d.nx + Math.round(Math.min(Math.max(fx, 0), d.nx - 1))];
    return Number.isFinite(near) ? near : ok[0];
  }
  return (z00 * (1 - tx) + z10 * tx) * (1 - ty) + (z01 * (1 - tx) + z11 * tx) * ty;
}

/** Colour of a surface until the user picks one. */
export const GROUND = '#c8b48a';

/** The user's colour of a surface at each height, before shading. Null = the natural colours, which each view draws its own way. */
export function demTint(d: DemLayer): ((z: number) => RGB) | null {
  if (d.plain) { const c = hexToRgb(d.color ?? GROUND); return () => c; }
  const ramp = d.ramp;
  return ramp ? (z) => rampColor(ramp, normalise(z, d.zmin, d.zmax, false)) : null;
}

export function layerBounds(l: MapLayer): [number, number, number, number] {
  if (l.kind === 'dem') return [l.ox - l.dx / 2, l.oy - l.dy / 2, l.ox + (l.nx - 0.5) * l.dx, l.oy + (l.ny - 0.5) * l.dy];
  if (l.kind === 'points') return sampleBounds(l);
  if (l.kind === 'image') return [l.minX, l.minY, l.maxX, l.maxY];
  return [l.bbox[0], l.bbox[1], l.bbox[3], l.bbox[4]];
}

/** Do two [minX, minY, maxX, maxY] boxes overlap (with a margin)? */
export function boxesOverlap(a: [number, number, number, number], b: [number, number, number, number], margin = 0): boolean {
  return a[0] - margin <= b[2] && b[0] - margin <= a[2] && a[1] - margin <= b[3] && b[1] - margin <= a[3];
}

/** Shaded-relief picture of a DEM (RGBA, north row first, ready for a canvas). */
export function hillshadeRGBA(d: DemLayer, light: boolean): Uint8ClampedArray<ArrayBuffer> {
  const { nx, ny, z } = d;
  const out = new Uint8ClampedArray(new ArrayBuffer(nx * ny * 4));
  const az = (315 * Math.PI) / 180, alt = (45 * Math.PI) / 180;
  const lx = Math.cos(alt) * Math.sin(az), ly = Math.cos(alt) * Math.cos(az), lz = Math.sin(alt);
  const range = Math.max(1e-6, d.zmax - d.zmin), tint = demTint(d);
  const at = (ix: number, iy: number) => {
    const v = z[Math.min(Math.max(iy, 0), ny - 1) * nx + Math.min(Math.max(ix, 0), nx - 1)];
    return Number.isFinite(v) ? v : NaN;
  };
  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      const c = at(ix, iy);
      const o = ((ny - 1 - iy) * nx + ix) * 4;
      if (!Number.isFinite(c)) continue;
      let gx = (at(ix + 1, iy) - at(ix - 1, iy)) / (2 * d.dx);
      let gy = (at(ix, iy + 1) - at(ix, iy - 1)) / (2 * d.dy);
      if (!Number.isFinite(gx)) gx = 0;
      if (!Number.isFinite(gy)) gy = 0;
      const n = Math.hypot(gx, gy, 1);
      const shade = Math.max(0, (-gx * lx - gy * ly + lz) / n);
      const t = (c - d.zmin) / range; // hypsometric tint: low = green, high = tan
      const [r, g, b] = tint ? tint(c) : [120 + 90 * t, 150 + 30 * t - 40 * t * t, 105 + 30 * t];
      const k = light ? 0.55 + 0.6 * shade : 0.35 + 0.75 * shade;
      out[o] = r * k; out[o + 1] = g * k; out[o + 2] = b * k; out[o + 3] = 255;
    }
  }
  return out;
}

export interface Trace {
  /** Line pieces (a0, b0, a1, b1, colourIndex) in the view's 2D coordinates. */
  segs: number[];
  /** Crossing points (a, b, colourIndex). */
  pts: number[];
  /** The line or face that each piece, and each point, is a part of. */
  segItems: number[]; ptItems: number[];
}

/**
 * Trace CAD lines on a slab: dist(x,y,z) is the signed distance from the slab's middle plane,
 * half is the slab half-thickness, to2d maps a 3D point to the view's 2D axes.
 * Segments lying inside the slab are drawn as lines, polylines crossing the middle plane give points,
 * and faces (3DFACE) crossing it give the surface's trace line.
 */
export function traceLines(
  L: LinesLayer,
  dist: (x: number, y: number, z: number) => number,
  half: number,
  to2d: (x: number, y: number, z: number) => [number, number],
  zOf: (x: number, y: number, z: number) => number,
): Trace {
  const segs: number[] = [], pts: number[] = [], segItems: number[] = [], ptItems: number[] = [];
  const P = L.xyz;
  const n = L.starts.length - 1;
  const v = (i: number): [number, number, number] => { const x = P[3 * i], y = P[3 * i + 1]; return [x, y, zOf(x, y, P[3 * i + 2])]; };
  for (let k = 0; k < n; k++) {
    const a = L.starts[k], b = L.starts[k + 1];
    if (b - a < 2 || L.hiddenGroups?.includes(L.group[k])) continue;
    const col = L.group[k];
    const kind = L.kinds[k];
    const closed = kind !== 0;
    const m = b - a + (closed ? 1 : 0);
    if (kind === 2) {
      // Face: collect the edge crossings of the middle plane -> one trace segment.
      const cross: [number, number][] = [];
      for (let i = 0; i < m - 1; i++) {
        const p = v(a + (i % (b - a))), q = v(a + ((i + 1) % (b - a)));
        const dp = dist(p[0], p[1], p[2]), dq = dist(q[0], q[1], q[2]);
        if ((dp <= 0 && dq > 0) || (dp > 0 && dq <= 0)) {
          const t = dp / (dp - dq);
          cross.push(to2d(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t));
        }
      }
      if (cross.length >= 2) { segs.push(cross[0][0], cross[0][1], cross[1][0], cross[1][1], col); segItems.push(k); }
      continue;
    }
    for (let i = 0; i < m - 1; i++) {
      const p = v(a + (i % (b - a))), q = v(a + ((i + 1) % (b - a)));
      const dp = dist(p[0], p[1], p[2]), dq = dist(q[0], q[1], q[2]);
      if (Math.abs(dp) <= half && Math.abs(dq) <= half) {
        const A = to2d(p[0], p[1], p[2]), B = to2d(q[0], q[1], q[2]);
        segs.push(A[0], A[1], B[0], B[1], col); segItems.push(k);
      } else if ((dp <= 0 && dq > 0) || (dp > 0 && dq <= 0)) {
        const t = dp / (dp - dq);
        const C = to2d(p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t);
        pts.push(C[0], C[1], col); ptItems.push(k);
      }
    }
  }
  return { segs, pts, segItems, ptItems };
}

/** Elevation layer used as the ground: the newest one switched on, else the newest one. */
export function projectDem(layers: MapLayer[] | undefined): DemLayer | null {
  const all = (layers ?? []).filter((l): l is DemLayer => l.kind === 'dem').reverse();
  return all.find((l) => l.visible) ?? all[0] ?? null;
}
