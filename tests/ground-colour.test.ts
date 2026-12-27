import { describe, expect, it } from 'vitest';
import { demTint, hillshadeRGBA } from '../src/core/layers';
import { rampColor } from '../src/core/color';
import { sanitiseProject } from '../src/store/sanitise';
import type { DemLayer } from '../src/core/types';

const dem = (look: Partial<DemLayer> = {}): DemLayer => ({ id: 'd', kind: 'dem', name: 'd', source: 'd.duf', visible: true, opacity: 1, ox: 0, oy: 0, dx: 10, dy: 10, nx: 2, ny: 2, z: new Float32Array([100, 100, 200, 200]), zmin: 100, zmax: 200, ...look });

describe('Ground colours', () => {
  it('keeps the natural colours until the user picks others', () => {
    expect(demTint(dem())).toBeNull();
    expect(demTint(dem({ color: '#ff0000' }))).toBeNull(); // picked before, now back to colours by height
  });
  it('gives one colour at every height', () => {
    const t = demTint(dem({ plain: true, color: '#3366cc' }))!;
    expect(t(100)).toEqual([0x33, 0x66, 0xcc]);
    expect(t(200)).toEqual(t(100));
  });
  it('spreads a colour set from the lowest to the highest point', () => {
    const t = demTint(dem({ ramp: 'heat' }))!;
    expect(t(100)).toEqual(rampColor('heat', 0));
    expect(t(150)).toEqual(rampColor('heat', 0.5));
    expect(t(200)).toEqual(rampColor('heat', 1));
  });
  it('survives a flat surface', () => {
    expect(demTint(dem({ ramp: 'geo', zmin: 100, zmax: 100 }))!(100).every(Number.isFinite)).toBe(true);
  });
  it('shades the map picture in the picked colour', () => {
    const px = hillshadeRGBA(dem({ plain: true, color: '#0000ff' }), false);
    for (let i = 0; i < 4; i++) { expect(px[i * 4]).toBe(0); expect(px[i * 4 + 1]).toBe(0); expect(px[i * 4 + 2]).toBeGreaterThan(60); expect(px[i * 4 + 3]).toBe(255); }
  });
  it('checks the colours of a project file', () => {
    const read = (l: object, style: object = {}) => sanitiseProject({ collars: [], tables: [], style, mapLayers: [{ ...dem(), ...l }] });
    const bad = read({ color: 'url(https://evil.example/x)', ramp: 'constructor', plain: 'yes' }, { ground: 'red;x' }), l = bad.mapLayers![0] as DemLayer;
    expect([l.color, l.ramp, l.plain, bad.style.ground]).toEqual(['#999999', undefined, undefined, '#999999']);
    const ok = read({ color: '#112233', ramp: 'grey', plain: true }, { ground: '#445566' }), k = ok.mapLayers![0] as DemLayer;
    expect([k.color, k.ramp, k.plain, ok.style.ground]).toEqual(['#112233', 'grey', true, '#445566']);
  });
});
