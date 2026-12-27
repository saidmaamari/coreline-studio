import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { northAngle } from '../src/ui/northMark';

/** Camera looking at the middle from this direction, as in the 3D view. */
function from(x: number, y: number, z: number) {
  const c = new PerspectiveCamera();
  c.up.set(0, 0, 1); c.position.set(x, y, z); c.lookAt(0, 0, 0); c.updateMatrixWorld();
  return c;
}
const angle = (x: number, y: number, z: number) => northAngle(from(x, y, z).matrixWorldInverse.elements);

describe('north symbol', () => {
  it('points up when looking north, right when looking west, left when looking east', () => {
    expect(angle(0, -10, 5)).toBeCloseTo(0);
    expect(angle(10, 0, 5)).toBeCloseTo(90);
    expect(angle(-10, 0, 5)).toBeCloseTo(-90);
    expect(Math.abs(angle(0, 10, 5))).toBeCloseTo(180);
    expect(angle(0, -0.001, 1)).toBeCloseTo(0);
  });

  it('points to the side of the screen where north is, from above and from below', () => {
    for (const p of [[-6, -9, 7], [5, 8, 3], [7, -2, 9], [-6, -9, -7], [4, 6, -8]] as [number, number, number][]) {
      const n = new Vector3(0, 0.01, 0).project(from(...p)), a = (angle(...p) * Math.PI) / 180;
      expect(Math.sign(Math.sin(a))).toBe(Math.sign(n.x));
      expect(Math.sign(Math.cos(a))).toBe(Math.sign(n.y));
    }
  });
});
