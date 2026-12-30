import { describe, expect, it } from 'vitest';
import { crsName, defFor, findSystems, gridTurn, mineKey, mineOf, projector, tieOf, transformer, trueNorth, type KnownPoint } from '../src/core/crs';
import { desurveyAll } from '../src/core/desurvey';
import type { Collar } from '../src/core/types';

describe('coordinate systems', () => {
  it('finds systems by name, country and number', () => {
    const first = (t: string) => findSystems(t).best.map((s) => s.key);
    expect(first('psd93 40')[0]).toBe('EPSG:3440'); expect(first('ongd14 40')[0]).toBe('EPSG:7375'); expect(first('7375')[0]).toBe('EPSG:7375'); expect(first('utm 40n')).toContain('EPSG:32640');
    expect(first('oman')).toEqual(expect.arrayContaining(['EPSG:3440', 'EPSG:7375', 'EPSG:9296', 'EPSG:23240'])); expect(first('mga zone 51')).toContain('EPSG:28351'); expect(first('')[0]).toBe('EPSG:32640');
    expect(first('zzzz')).toEqual([]); expect(crsName('EPSG:3440')).toBe('PSD93 / UTM 40N'); expect(crsName(null)).toBe('Local grid'); expect(crsName('EPSG:1')).toBe('EPSG:1');
  });
  it('knows where the Omani systems are', () => {
    // PSD93 uses the Clarke 1880 ellipsoid and lies a few hundred metres off WGS 84; ONGD14 is the same to within a metre.
    expect(defFor('EPSG:3440')).toBe('+proj=utm +zone=40 +a=6378249.145 +rf=293.465 +towgs84=-180.624,-225.516,173.919,-0.81,-1.898,8.336,16.71006 +units=m +no_defs');
    const o = transformer('EPSG:7375', 'EPSG:32640')!(440000, 2620000); expect(Math.hypot(o[0] - 440000, o[1] - 2620000)).toBeLessThan(0.01);
    const p = transformer('EPSG:3440', 'EPSG:32640')!(440000, 2620000), d = Math.hypot(p[0] - 440000, p[1] - 2620000); expect(d).toBeGreaterThan(100); expect(d).toBeLessThan(600);
    const back = transformer('EPSG:32640', 'EPSG:3440')!(...p); expect(back[0]).toBeCloseTo(440000, 2); expect(back[1]).toBeCloseTo(2620000, 2);
  });
  it('still reads what earlier versions saved', () => { for (const k of ['EPSG:32640', 'EPSG:32701', 'EPSG:32760']) expect(projector(k)).not.toBeNull(); expect(projector('EPSG:99999')).toBeNull(); expect(projector('mine:x|1')).toBeNull(); });
});
describe('mine grid', () => {
  // Turned 30 degrees, scale 0.9996.
  const A = (30 * Math.PI) / 180, k = 0.9996, a = k * Math.cos(A), b = k * Math.sin(A), pt = (x: number, y: number): KnownPoint => ({ name: '', x, y, e: 430000 + a * x - b * y, n: 2620000 + b * x + a * y });
  const pts = [pt(1000, 5000), pt(3000, 5000), pt(2000, 8000)];
  it('is found from known points', () => {
    const t = tieOf(pts)!; expect(t.scale).toBeCloseTo(k, 9); expect(t.turn).toBeCloseTo(-30, 6); expect(Math.max(...t.off)).toBeLessThan(1e-6);
    expect(tieOf(pts.slice(0, 2))!.scale).toBeCloseTo(k, 9);
    expect(tieOf([pts[0], pts[0]])).toBeNull(); expect(tieOf([pts[0]])).toBeNull();
    const off = tieOf([...pts, { ...pt(1000, 8000), e: pt(1000, 8000).e + 4 }])!; expect(Math.max(...off.off)).toBeGreaterThan(0.9); expect(off.off.indexOf(Math.max(...off.off))).toBeGreaterThanOrEqual(0);
  });
  it('goes to the map and back', () => {
    const key = mineKey('EPSG:32640', tieOf(pts)!.tie); expect(mineOf(key)!.base).toBe('EPSG:32640'); expect(crsName(key)).toBe('Mine grid on WGS 84 / UTM 40N');
    const p = projector(key)!, [lat, lon] = p.toLatLon(2000, 6000), q = pt(2000, 6000), [la, lo] = projector('EPSG:32640')!.toLatLon(q.e, q.n);
    expect(lat).toBeCloseTo(la, 9); expect(lon).toBeCloseTo(lo, 9);
    const r = p.fromLatLon(lat, lon); expect(r[0]).toBeCloseTo(2000, 3); expect(r[1]).toBeCloseTo(6000, 3);
    const to = transformer('EPSG:32640', key)!; expect(to(q.e, q.n)[0]).toBeCloseTo(2000, 3);
    // Map north lies 30 degrees clockwise from the mine's north, so azimuths grow by 30 on the way in.
    expect(gridTurn(to, q.e, q.n)).toBeCloseTo(30, 3);
  });
  it('knows true north', () => {
    // At 58 E in zone 40 (middle 57 E) the grid's north is east of true north by sin(lat): 0.40 degrees at 23.7 N.
    const [x, y] = projector('EPSG:32640')!.fromLatLon(23.7, 58); expect(trueNorth('EPSG:32640', x, y)).toBeCloseTo(-Math.sin((23.7 * Math.PI) / 180), 2); expect(trueNorth(null, 1, 1)).toBeNull();
  });
});
it('the magnetic correction turns every hole', () => {
  const c = (holeId: string, azimuth: number | null): Collar => ({ holeId, x: 0, y: 0, z: 0, depth: 100, azimuth, dip: 0, extra: {} });
  const p = desurveyAll([c('A', 80), c('B', null)], [{ holeId: 'B', depth: 0, azimuth: 350, dip: 0 }], 10);
  expect(p.get('A')!.x.at(-1)).toBeCloseTo(100, 6); expect(p.get('B')!.y.at(-1)).toBeCloseTo(100, 6);
});
