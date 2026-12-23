// Numbers checked against answers worked out another way.
import { describe, expect, it } from 'vitest';
import { desurveyHole, dirVector, positionAt } from '../src/core/desurvey';
import { applyFormula, recomputeFormulas } from '../src/core/formula';
import { runsWithin } from '../src/core/inside';
import { calcIntercepts, parseNumber, toNumber } from '../src/core/intervals';
import { addIntervals } from '../src/core/merge';
import { buildQc, crmCheck } from '../src/core/qaqc';
import { dipToNormal, meanPlane } from '../src/core/structures';
import type { Collar, IntervalTable, LinesLayer } from '../src/core/types';
import { linesFromEntities } from '../src/io/layers';
import { autoMap, buildCollars, buildIntervalTable, buildSurveys, unitFromHeader } from '../src/io/mapping';
import { parseText } from '../src/io/parse';
import { solidsOf } from '../src/io/solids';
import { autoAnisotropy, fitVariogram, planeAniso, runModel, surfaceNets, type ModelRequest } from '../src/model/engine';
import { stepDecimals } from '../src/core/steps';

const collar = (o: Partial<Collar> = {}): Collar => ({ holeId: 'A', x: 0, y: 0, z: 0, depth: 100, azimuth: 0, dip: -90, extra: {}, ...o });
const table = (rows: [number, number, number | string | null][], name = 'Cu_pct'): IntervalTable => ({ id: 't', name: 'Assays', role: 'assay', columns: [{ name, kind: 'numeric' }], rows: rows.map(([from, to, v]) => ({ holeId: 'A', from, to, values: { [name]: v } })) });
const cut = { cutoff: 0.5, minLength: 1, maxDilution: 3, includeCutoff: null };

describe('hole positions', () => {
  it('match the minimum-curvature formula between stations, also through vertical', () => {
    for (const [a, b] of [[[0, -60], [90, -40]], [[0, -88], [180, -88]], [[350, -70], [20, -65]]]) {
      const p = positionAt(desurveyHole(collar(), [{ holeId: 'A', depth: 0, azimuth: a[0], dip: a[1] }, { holeId: 'A', depth: 100, azimuth: b[0], dip: b[1] }]), 100);
      const u = dirVector(a[0], a[1]), v = dirVector(b[0], b[1]), t = Math.acos(u.x * v.x + u.y * v.y + u.z * v.z), k = (50 * 2 * Math.tan(t / 2)) / t;
      expect(p.x).toBeCloseTo(k * (u.x + v.x), 6); expect(p.y).toBeCloseTo(k * (u.y + v.y), 6); expect(p.z).toBeCloseTo(k * (u.z + v.z), 6);
    }
  });
  it('follow the collar direction when the depth is not known', () => {
    const p = positionAt(desurveyHole(collar({ depth: 0, azimuth: 90, dip: -45 }), []), 100);
    expect(p.x).toBeCloseTo(70.71, 2); expect(p.z).toBeCloseTo(-70.71, 2);
  });
  it('cut a hole exactly where it enters and leaves a slab', () => {
    const p = desurveyHole(collar({ azimuth: 90, dip: -45 }), []);
    const r = runsWithin(p, 0, 100, [(_x, _y, z) => z + 20, (_x, _y, z) => -10 - z]);
    expect(r).toHaveLength(1);
    expect(r[0][0]).toBeCloseTo(10 * Math.SQRT2, 6); expect(r[0][1]).toBeCloseTo(20 * Math.SQRT2, 6);
    expect(runsWithin(p, 0, 100, [(x) => x - 500])).toEqual([]);
  });
});

describe('intercepts', () => {
  it('never join over unsampled ground longer than the dilution allowed', () => {
    expect(calcIntercepts(table([[0, 2, 1], [52, 54, 1]]), 'Cu_pct', cut).map((q) => [q.from, q.to])).toEqual(expect.arrayContaining([[0, 2], [52, 54]]));
  });
  it('count a short unsampled gap as zero grade', () => {
    const [q] = calcIntercepts(table([[0, 4, 2], [6, 10, 2]]), 'Cu_pct', cut);
    expect(q).toMatchObject({ from: 0, to: 10, length: 10 });
    expect(q.grade).toBeCloseTo(1.6); expect(q.gramMetres).toBeCloseTo(16);
  });
  it('keep good runs that would not carry the ground between them', () => {
    const r = calcIntercepts(table([[0, 2, 0.6], [2, 5, 0], [5, 7, 0.6]]), 'Cu_pct', cut);
    expect(r).toHaveLength(2);
    for (const q of r) expect(q.grade).toBeCloseTo(0.6);
  });
  it('take a result above the range of the lab as the limit', () => {
    expect(toNumber('>10')).toBe(10); expect(toNumber('< 0.01')).toBeCloseTo(0.005);
    expect(calcIntercepts(table([[0, 1, 2], [1, 2, '>10'], [2, 3, 2]]), 'Cu_pct', cut)[0].grade).toBeCloseTo(14 / 3);
  });
});

describe('reading files', () => {
  it('tells decimal commas from thousands', () => {
    expect([parseNumber('0,45'), parseNumber('1,250'), parseNumber('12,500.5'), parseNumber('1.250,5'), parseNumber('1,250', true), parseNumber('0,125'), parseNumber('1,2,3')]).toEqual([0.45, 1250, 12500.5, 1250.5, 1.25, 0.125, null]);
    const [t] = parseText('assays.csv', 'HoleID;From;To;Cu_pct\n001;0;1,5;0,45\n001;1,5;3;1,250\n001;3;4;<0,01');
    expect(t.rows).toEqual([['001', 0, 1.5, 0.45], ['001', 1.5, 3, 1.25], ['001', 3, 4, '<0.01']]);
  });
  it('leaves out codes for missing results, however they are written', () => {
    expect(parseText('a.csv', 'HoleID,From,To,Cu\nA,0,1,-999.0\nA,1,2,-99').at(0)!.rows.map((r) => r[3])).toEqual([null, null]);
  });
  it('finds the right columns', () => {
    const map = (csv: string) => { const [t] = parseText('x.csv', csv), m = autoMap(t); return { kind: m.kind, on: Object.fromEntries(Object.entries(m.fields).filter(([, i]) => i !== undefined).map(([k, i]) => [k, t.headers[i as number]])) }; };
    expect(map('HoleID,East,North,RL,Total_Depth\nA,1,2,3,150')).toMatchObject({ kind: 'collar', on: { depth: 'Total_Depth' } });
    expect(map('ID,HoleID,From,To,Cu\n1,A,0,1,2')).toMatchObject({ on: { holeId: 'HoleID' } });
    expect(map('ID,From,To,Cu\nA,0,1,2')).toMatchObject({ on: { holeId: 'ID' } });
    expect(map('HoleID,Longitude,Latitude,Easting,Northing\nA,56,24,1,2')).toMatchObject({ on: { x: 'Easting', y: 'Northing' } });
    expect(map('HoleID,Easting,Northing,Start,End\nA,1,2,2024-01-01,2024-01-09')).toMatchObject({ kind: 'collar' });
    expect(unitFromHeader('Copper')).toBeUndefined(); expect(unitFromHeader('Au_g_t')).toBe('g/t'); expect(unitFromHeader('Cu (%)')).toBe('%');
  });
  it('gives a station without azimuth the one next to it, or the collar\'s', () => {
    const [t] = parseText('survey.csv', 'HoleID,Depth,Azimuth,Dip\nA,0,90,-60\nA,50,,-60\nB,0,,-60'), [c] = parseText('collar.csv', 'HoleID,East,North,Azimuth\nB,1,2,45');
    expect(buildSurveys(t, autoMap(t), buildCollars(c, autoMap(c)).collars).surveys.map((s) => s.azimuth)).toEqual([90, 90, 45]);
  });
  it('puts each column in its own when more holes are added', () => {
    const read = (csv: string) => { const [t] = parseText('lithology.csv', csv); return buildIntervalTable(t, autoMap(t), 'x'); };
    const tables = [read('HoleID,From,To,Lithology,Oxidation,Weathering\nA,0,1,AND,OX,W1')];
    addIntervals(tables, read('HoleID,From,To,Lithology,Oxidation,Weathering\nB,0,1,DIO,SUL,W3'));
    expect(tables[0].rows[1].values).toEqual({ Lithology: 'DIO', Oxidation: 'SUL', Weathering: 'W3' });
  });
  it('works calculated fields out again for new and changed samples', () => {
    const a = table([[0, 1, 1]]);
    a.columns.push({ name: 'Twice', kind: 'numeric', formula: 'Cu_pct * 2' }); applyFormula(a, 'Twice', 'Cu_pct * 2');
    const more = table([[0, 1, 9]]); more.rows.push({ holeId: 'B', from: 0, to: 1, values: { Cu_pct: 3 } });
    addIntervals([a], more); recomputeFormulas(a);
    expect(a.rows.map((r) => r.values.Twice)).toEqual([18, 6]);
  });
  it('draws curved polylines and SOLID faces from a DXF', () => {
    const l = linesFromEntities([{ type: 'LWPOLYLINE', shape: true, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0, bulge: 1 }] }, { type: 'SOLID', points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }] }] as Parameters<typeof linesFromEntities>[0], 'a.dxf');
    expect(l.bbox[1]).toBeCloseTo(-5, 1); expect(l.bbox[4]).toBeCloseTo(5, 1);
    for (let i = l.starts[0]; i < l.starts[1]; i++) expect(Math.hypot(l.xyz[3 * i] - 5, l.xyz[3 * i + 1])).toBeCloseTo(5, 6);
    expect(Array.from(l.xyz.slice(3 * l.starts[1]))).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
  });
  it('measures a thin slanting dyke exactly', () => {
    const c = Math.SQRT1_2, p = (u: number, v: number, z: number) => [430000 + (u - v) * c, 2620000 + (u + v) * c, z];
    const q = [p(0, 0, 0), p(1000, 0, 0), p(1000, 2, 0), p(0, 2, 0), p(0, 0, 100), p(1000, 0, 100), p(1000, 2, 100), p(0, 2, 100)];
    const f = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
    const s = solidsOf({ groupNames: ['D'], groupColors: ['#fff'], starts: Uint32Array.from(f.map((_, i) => i * 4).concat(24)), kinds: new Uint8Array(6).fill(2), group: new Uint16Array(6), xyz: Float64Array.from(f.flat().flatMap((i) => q[i])) } as unknown as LinesLayer);
    expect(s[0].closed).toBe(true); expect(s[0].volume).toBeCloseTo(200000, 0);
  });
});

describe('lab checks and structures', () => {
  const [t] = parseText('qc.csv', 'SampleID,QCType,CRM,Cu\n1,BLANK,,<0.01\n2,BLANK,,0.03\n3,STD,OREAS,0.5');
  it('sets the blank limit from the detection limit and does not pass unchecked standards', () => {
    const qc = buildQc(t);
    expect(qc.blankLimit.Cu).toBeCloseTo(0.05);
    expect(crmCheck(qc, 'OREAS', 'Cu')).toMatchObject({ checked: 0 });
  });
  it('averages steep planes that dip either way, whatever comes first', () => {
    const m = meanPlane([[80, 0], [88, 90], [88, 270], [89, 90], [89, 270]].map(([d, a]) => ({ normal: dipToNormal(d, a) })))!;
    expect(m.dip).toBeGreaterThan(80); expect(Math.abs((m.dipDir % 180) - 90)).toBeLessThan(20);
  });
  it('labels lines closer than a metre with decimals', () => expect([5, 1, 0.5, 0.2, 0.05].map(stepDecimals)).toEqual([0, 0, 1, 1, 2]));
});

describe('models', () => {
  const holes = (at: number[], code: (x: number, z: number) => number, depth = 100, step = 2) => {
    const xs: number[] = [], ys: number[] = [], zs: number[] = [], v: number[] = [], h: number[] = [];
    let n = 0;
    for (const x of at) for (const y of at) { n++; for (let d = step / 2; d < depth; d += step) { xs.push(x); ys.push(y); zs.push(-d); v.push(code(x, -d)); h.push(n); } }
    return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), values: Float32Array.from(v), hole: Int32Array.from(h) };
  };
  const base: Omit<ModelRequest, 'xs' | 'ys' | 'zs' | 'values' | 'hole' | 'grid'> = { kind: 'geology', method: 'ok', categories: ['A', 'B', 'C'], aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 1 }, neighbours: 12, power: 2, maxDist: 44, topCut: null, surface: null, isoLevels: [], smooth: 0, geoMethod: 'implicit', implicitReach: 3.75, contactSmoothing: 0.03 };
  const grid = { ox: 2.5, oy: 2.5, oz: -98, nx: 24, ny: 24, nz: 25, dx: 5, dy: 5, dz: 4 };
  const meshVolume = (p: Float32Array, t: Uint32Array) => { let v = 0; for (let i = 0; i < t.length; i += 3) { const [a, b, c] = [t[i] * 3, t[i + 1] * 3, t[i + 2] * 3]; v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) + p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); } return Math.abs(v) / 6; };
  it('gives a thin rock unit a solid as big as its blocks', () => {
    const r = runModel({ ...base, ...holes([0, 40, 80, 120], (x, z) => (z > -40 - x / 4 ? 0 : z > -48 - x / 4 ? 1 : 2)), grid }, () => {});
    r.meshes.forEach((m, c) => { const blocks = r.values.filter((v) => v === c).length * 100, k = meshVolume(m.positions, m.indices) / blocks; expect(k).toBeGreaterThan(0.8); expect(k).toBeLessThan(1.1); });
  });
  it('smooths solids without shrinking them', () => {
    const g = { ox: 0, oy: 0, oz: 0, nx: 20, ny: 20, nz: 20, dx: 1, dy: 1, dz: 1 }, f = new Float32Array(8000);
    for (let i = 0; i < 8000; i++) f[i] = 4 - Math.hypot((i % 20) - 9.5, (Math.floor(i / 20) % 20) - 9.5, Math.floor(i / 400) - 9.5);
    const [raw, soft] = [0, 3].map((n) => { const m = surfaceNets(f, g, n); return meshVolume(m.positions, m.indices); });
    expect(soft / raw).toBeGreaterThan(0.97); expect(soft / raw).toBeLessThan(1.03);
  });
  it('does not turn back to the commonest unit under the bottom one', () => {
    const r = runModel({ ...base, ...holes([0, 40, 80, 120], (_x, z) => (z > -90 ? 0 : 1)), categories: ['TOP', 'BASE'], aniso: { azimuth: 0, plunge: 0, tilt: 0, ratioSemi: 1, ratioMinor: 0.3 }, grid: { ...grid, oz: -138, nz: 12 } }, () => {});
    expect(r.values.filter((v) => v === 0).length).toBe(0);
  });
  it('finds the dip of a dyke and not the drill pattern', () => {
    const h = holes([0, 40, 80, 120, 160, 200, 240], (x, z) => (Math.abs((x - 120) * Math.sin(Math.PI / 3) + (z + 100) * Math.cos(Math.PI / 3)) < 15 ? 1 : 0), 200);
    const a = autoAnisotropy(h.xs, h.ys, h.zs, h.values, 20), want = planeAniso(90, 60, 0, 1, 0.3);
    const normal = (q: typeof a) => { const [A, P, T] = [q.azimuth, q.plunge, q.tilt].map((d) => (d * Math.PI) / 180); const v = [Math.cos(A), -Math.sin(A), 0], w = [Math.sin(A) * Math.sin(P), Math.cos(A) * Math.sin(P), Math.cos(P)]; return v.map((k, i) => k * Math.sin(T) + w[i] * Math.cos(T)); };
    const [p, q] = [normal(a), normal(want)];
    expect(Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2])).toBeGreaterThan(Math.cos((10 * Math.PI) / 180));
  });
  it('leaves no block within reach blank, for flat shapes and past every corner', () => {
    const h = holes([0, 50, 100], (x) => x / 50, 40), g = { ox: -47.5, oy: -47.5, oz: -87.5, nx: 40, ny: 40, nz: 28, dx: 5, dy: 5, dz: 5 };
    for (const ratioMinor of [1, 0.1]) {
      const r = runModel({ ...base, ...h, kind: 'grade', categories: [], method: 'idw', perHole: 3, maxDist: 50, aniso: { azimuth: 30, plunge: 20, tilt: 10, ratioSemi: 1, ratioMinor }, grid: g }, () => {});
      let blank = 0;
      for (let i = 0; i < r.values.length; i++) {
        const x = g.ox + (i % 40) * 5, y = g.oy + (Math.floor(i / 40) % 40) * 5, z = g.oz + Math.floor(i / 1600) * 5;
        if (Number.isNaN(r.values[i]) && h.xs.some((q, k) => Math.hypot(q - x, h.ys[k] - y, h.zs[k] - z) < 49.99)) blank++;
      }
      expect(blank).toBe(0);
    }
  });
  it('can fit a nugget above half of the variance', () => {
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, n = 1200, p = new Float64Array(n * 3), v = new Float32Array(n);
    for (let i = 0; i < n; i++) { p[3 * i] = rnd() * 400; p[3 * i + 1] = rnd() * 400; v[i] = Math.sin(p[3 * i] / 40) * 0.63 + (rnd() + rnd() + rnd() - 1.5) * 1.79; } // 0.2 of the variance is regular, 0.8 is noise
    const f = fitVariogram(p, v, 120);
    expect(f.nugget / (f.nugget + f.sill)).toBeGreaterThan(0.6);
  });
});
