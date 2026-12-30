// Estimates the demo's two block models from the demo's own holes with the app's engine, and writes them to src/demo/models.ts.
// Run again with "npm run demo" whenever the demo deposit, its holes or the engine change.
import { deflateRawSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import { desurveyAll, positionAt } from '../src/core/desurvey';
import { groupByHole, compositeCategorical, compositeNumeric } from '../src/core/intervals';
import { demSample } from '../src/core/layers';
import type { DemLayer } from '../src/core/types';
import { squeeze, type PackedAttr } from '../src/demo/pack';
import { buildDemoProject } from '../src/demo/synth';
import { autoAnisotropy, runModel, type GridDef } from '../src/model/engine';

const p = buildDemoProject(), paths = desurveyAll(p.collars, p.surveys), dem = p.mapLayers!.find((l): l is DemLayer => l.kind === 'dem')!;
console.log(p.collars.filter((c) => c.team === 'gc').length, 'grade control holes,', p.tables[0].rows.length, 'assays');

function build(team: 'exp' | 'gc', size: [number, number, number], reach: number, fields: [string, string][], zLow: number) {
  const holes = p.collars.filter((c) => (c.team ?? 'exp') === team), at = holes.flatMap((c) => { const q = paths.get(c.holeId)!; return [0, 0.5, 1].map((t) => positionAt(q, q.depth * t)); });
  const [dx, dy, dz] = size, snap = (v: number, d: number, up: number) => (up ? Math.ceil(v / d) : Math.floor(v / d)) * d, r = (k: 'x' | 'y' | 'z') => [Math.min(...at.map((q) => q[k])) - reach, Math.max(...at.map((q) => q[k])) + reach];
  const [x0, x1] = r('x'), [y0, y1] = r('y'), z0 = Math.max(zLow, r('z')[0]), z1 = r('z')[1] - reach + dz, X = snap(x0, dx, 0), Y = snap(y0, dy, 0), Z = snap(z0, dz, 0);
  const grid: GridDef = { ox: X + dx / 2, oy: Y + dy / 2, oz: Z + dz / 2, nx: Math.round((snap(x1, dx, 1) - X) / dx), ny: Math.round((snap(y1, dy, 1) - Y) / dy), nz: Math.round((snap(z1, dz, 1) - Z) / dz), dx, dy, dz };
  const surface = new Float32Array(grid.nx * grid.ny).map((_, i) => demSample(dem, grid.ox + (i % grid.nx) * dx, grid.oy + Math.floor(i / grid.nx) * dy));
  const spacing = team === 'gc' ? 10 : 44, blobs: Uint8Array[] = [], attrs: PackedAttr[] = [], per: Record<string, unknown> = {};
  for (const [table, column] of fields) {
    const t = p.tables.find((q) => q.id === table)!, col = t.columns.find((c) => c.name === column)!, by = groupByHole(t.rows), geo = col.kind === 'categorical', comp = geo ? (team === 'gc' ? 5 : 8) : team === 'gc' ? 3 : 2;
    const cats: string[] = [], xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [], ls: number[] = [];
    holes.forEach((c, h) => { const rows = by.get(c.holeId) ?? [], path = paths.get(c.holeId)!; for (const q of geo ? compositeCategorical(rows, column, comp) : compositeNumeric(rows, column, comp)) { const w = positionAt(path, (q.from + q.to) / 2); let v = q.value as number; if (geo) { v = cats.indexOf(String(q.value)); if (v < 0) v = cats.push(String(q.value)) - 1; } xs.push(w.x); ys.push(w.y); zs.push(w.z); vs.push(v); hs.push(h); ls.push(q.to - q.from); } });
    const X_ = Float64Array.from(xs), Y_ = Float64Array.from(ys), Z_ = Float64Array.from(zs), V = Float32Array.from(vs), sorted = [...vs].sort((a, b) => a - b), kind = geo ? 'geology' as const : 'grade' as const;
    const r2 = runModel({ kind, method: 'ok', xs: X_, ys: Y_, zs: Z_, values: V, categories: cats, grid, aniso: geo ? autoAnisotropy(X_, Y_, Z_, V.map((v) => (v === 0 ? 0 : 1)), Math.max(5, spacing / 2)) : null, neighbours: 12, perHole: geo ? undefined : 3, power: 2, maxDist: reach, topCut: geo ? null : sorted[Math.floor(sorted.length * 0.995)], surface, isoLevels: [], smooth: 0, hole: Int32Array.from(hs), len: Float32Array.from(ls), implicitReach: 3.75, contactSmoothing: 0.03, geoMethod: 'implicit' }, () => {});
    const known = r2.values.filter((v) => !Number.isNaN(v) && v >= 0), a: PackedAttr = { field: `${table}::${column}`, label: `${column}${col.unit && !column.toLowerCase().includes(col.unit.toLowerCase()) ? ` (${col.unit})` : ''}`, unit: col.unit ?? '', kind, lo: geo ? 1 : Math.max(1e-3, known.reduce((m, v) => Math.min(m, v), Infinity)), hi: geo ? 2 : known.reduce((m, v) => Math.max(m, v), 0), categories: cats, method: geo ? 'Implicit surfaces (signed distance RBF)' : 'Ordinary kriging' };
    attrs.push(a); blobs.push(squeeze(r2.values, a));
    per[a.field] = { v: 3, method: 'ok', composite: comp, neighbours: 12, perHole: 3, maxDist: reach, power: 2, aniso: r2.aniso, anisoSet: false, topCut: true, smooth: 2, geoMethod: 'implicit', contactSmooth: 2, composites: vs.length, made: 'v5 demo' };
    console.log(team, column, known.length, 'blocks', (r2.elapsedMs / 1000).toFixed(1) + ' s', JSON.stringify(r2.aniso));
  }
  const all = Buffer.concat(blobs), zip = deflateRawSync(all, { level: 9 }).toString('base64');
  console.log(team, grid.nx, grid.ny, grid.nz, 'packed', (zip.length / 1024).toFixed(0), 'KB');
  return { grid, attrs, per, zip };
}
const both = [['assays', 'Cu_pct'], ['assays', 'Au_ppm'], ['lithology', 'Lith'], ['lithology', 'Weathering']] as [string, string][];
const reserve = build('exp', [10, 10, 5], 48, both, 270), gc = build('gc', [5, 5, 5], 15, [...both, ['assays', 'CuAS_ratio'], ['assays', 'Fe_pct'], ['assays', 'Zn_ppm']], 290);
writeFileSync('src/demo/models.ts', `// Written by "npm run demo" (scripts/demo-models.ts): the demo's reserve and grade control models, each estimated from its own holes. Do not edit.\n/* eslint-disable */\nimport type { GridDef } from '../model/engine';\nimport type { PackedAttr } from './pack';\nexport interface PackedModel { grid: GridDef; attrs: PackedAttr[]; per: Record<string, unknown>; zip: string }\nexport const RESERVE: PackedModel = ${JSON.stringify(reserve)};\nexport const GRADE_CONTROL: PackedModel = ${JSON.stringify(gc)};\n`);
