import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('document', { addEventListener: () => {} });
vi.stubGlobal('window', { addEventListener: () => {} });
const { boxTakes } = await import('../src/ui/move');

const box = (touch: boolean) => ({ x0: 0, y0: 0, x1: 100, y1: 100, touch, add: false });
describe('selection box', () => {
  it('left to right takes only what is fully inside', () => {
    expect(boxTakes(box(false), [[10, 10], [90, 90]])).toBe(true);
    expect(boxTakes(box(false), [[10, 10], [120, 90]])).toBe(false);
  });
  it('right to left takes whatever it touches', () => {
    expect(boxTakes(box(true), [[10, 10], [120, 90]])).toBe(true);
    expect(boxTakes(box(true), [[-50, 50], [150, 50]])).toBe(true); // passes through, no end inside
    expect(boxTakes(box(true), [[-50, 120], [150, 130]])).toBe(false);
    expect(boxTakes(box(true), [[-10, 95], [60, 165]])).toBe(false); // cuts past the corner
  });
  it('takes nothing from an empty item', () => { expect(boxTakes(box(true), [])).toBe(false); });
});
