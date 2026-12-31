interface Point { x: number; y: number; z?: number; bulge?: number }

/** Polyline with its curved parts drawn out. A bulge is the tangent of a quarter of the arc's angle, positive anticlockwise. */
export function drawArcs<P extends Point>(v: P[], closed: boolean): (P | Point)[] {
  if (!v.some((p) => p.bulge)) return v;
  return v.flatMap((p, i): (P | Point)[] => {
    const q = v[i + 1] ?? (closed ? v[0] : null), t = 4 * Math.atan(p.bulge ?? 0);
    if (!q || Math.abs(t) < 1e-6) return [p];
    const L = Math.hypot(q.x - p.x, q.y - p.y);
    if (L < 1e-9) return [p];
    const k = 0.5 / Math.tan(t / 2), cx = (p.x + q.x) / 2 - (q.y - p.y) * k, cy = (p.y + q.y) / 2 + (q.x - p.x) * k;
    const r = Math.hypot(p.x - cx, p.y - cy), a0 = Math.atan2(p.y - cy, p.x - cx), n = Math.max(2, Math.ceil(Math.abs(t) / (Math.PI / 24)));
    return Array.from({ length: n }, (_, j) => (j ? { x: cx + r * Math.cos(a0 + (t * j) / n), y: cy + r * Math.sin(a0 + (t * j) / n), z: p.z === undefined ? undefined : p.z + ((q.z ?? p.z) - p.z) * (j / n) } : p));
  });
}
