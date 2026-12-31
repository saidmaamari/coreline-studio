import { describe, expect, it } from 'vitest';
import { landsAt } from '../src/core/crs';

describe('where the data lands on the map', () => {
  it('puts UTM 40N coordinates in Oman', () => {
    const l = landsAt('EPSG:32640', 550000, 2600000)!;
    expect(l.likely).toBe(true);
    expect(l.text).toMatch(/^23\.\d+° N, 57\.\d+° E$/);
  });
  it('doubts small mine coordinates and impossible ones', () => {
    expect(landsAt('EPSG:32640', 1200, 3400)!.likely).toBe(false);
    expect(landsAt('EPSG:32640', 2600000, 550000)!.likely).toBe(false);
  });
  it('knows no place for an unknown system', () => { expect(landsAt('EPSG:1', 1, 1)).toBeNull(); });
});
