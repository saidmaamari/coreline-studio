// Synthetic Cu-Au drilling dataset for the demo / templates.
// Entirely fictional, generated deterministically in the browser.
import { desurveyAll, desurveyHole, positionAt } from '../core/desurvey';
import { dipToNormal, normalToAlphaBeta } from '../core/structures';
import type { Collar, DemLayer, IntervalRow, IntervalTable, LinesLayer, Project, StructureRow, SurveyStation } from '../core/types';
import { emptyProject, newId } from '../store/db';

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const E0 = 432000;
export const N0 = 2621000;

function topo(u: number, v: number): number {
  return 430 + 22 * Math.sin(u / 170) + 14 * Math.cos(v / 130) - 0.04 * v + 6 * Math.sin((u + v) / 60);
}

const TOP_C = topo(0, 0);

/** Smooth 3D noise in -1..1 with bumps about `size` metres across: gives patchy grade and uneven contacts. */
function bumps(x: number, y: number, z: number, size: number, seed: number): number {
  const a = x / size + 1000, b = y / size + 1000, c = z / size + 1000;
  const i = Math.floor(a), j = Math.floor(b), k = Math.floor(c), e = (t: number) => t * t * (3 - 2 * t);
  const fx = e(a - i), fy = e(b - j), fz = e(c - k);
  const at = (p: number, q: number, r: number) => { let n = Math.imul(p, 374761393) ^ Math.imul(q, 668265263) ^ Math.imul(r, 2147483647) ^ Math.imul(seed, 1274126177); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1; };
  const mix = (p: number, q: number, t: number) => p + (q - p) * t;
  const plane = (r: number) => mix(mix(at(i, j, r), at(i + 1, j, r), fx), mix(at(i, j + 1, r), at(i + 1, j + 1, r), fx), fy);
  return mix(plane(k), plane(k + 1), fz);
}

/** Mineralised shoots: long, narrow and steep, with barren rock between them. Metres; `across` is the position at surface. */
const SHOOTS = [
  { across: -4, along: 10, length: 205, depth: 330, half: 13, grade: 1.3 },
  { across: 62, along: -70, length: 120, depth: 230, half: 8, grade: 0.85 },
  { across: -72, along: 85, length: 115, depth: 210, half: 8, grade: 1.0 },
  { across: 24, along: 165, length: 70, depth: 170, half: 6, grade: 0.75 },
];
const STRIKE = (50 * Math.PI) / 180, SLOPE = 1 / Math.tan((68 * Math.PI) / 180);

/** True rock and grade at a point of the made-up deposit, in metres from its centre. */
export function geology(u: number, v: number, w: number, noise: number): { lith: string; weath: string; cu: number; au: number; mo: number; soluble: number; fe: number; zn: number } {
  const dbs = topo(u, v) - w;
  const depthC = TOP_C - w;
  // Diorite stock with an uneven contact, plunging NE
  const du = u - 0.18 * depthC - 25, dv = v - 0.12 * depthC;
  const ru = du * Math.sin(STRIKE) + dv * Math.cos(STRIKE), rv = du * Math.cos(STRIKE) - dv * Math.sin(STRIKE);
  const inPorph = Math.hypot(ru / 1.7, rv) < 72 + 0.12 * depthC + 16 * bumps(u, v, w, 70, 1) + noise * 4;
  // NW-striking dyke dipping 75 degrees NE, younger than the ore. The shoots step sideways across it.
  const q = Math.PI / 4, dd = (75 * Math.PI) / 180;
  const dPlane = (u + 40) * Math.sin(q) * Math.sin(dd) + (v - 30) * Math.cos(q) * Math.sin(dd) + (w - TOP_C + 100) * Math.cos(dd);
  const inDyke = Math.abs(dPlane) < 4 + 1.5 * bumps(u, v, w, 45, 2);
  const inSed = u < -230 + 0.25 * depthC; // western sediments behind a N-S fault

  const along = u * Math.sin(STRIKE) + v * Math.cos(STRIKE);
  const across = u * Math.cos(STRIKE) - v * Math.sin(STRIKE) - depthC * SLOPE + (dPlane > 0 ? 14 : 0) + 10 * bumps(u, v, w, 95, 3);
  let ore = 0, halo = 0, core = 0;
  SHOOTS.forEach((s, i) => {
    const a = (along - s.along - 0.35 * depthC) / s.length, b = (depthC - s.depth * 0.3) / (s.depth * 0.7);
    const taper = 1 - a * a - b * b;
    if (taper <= -0.6) return;
    const off = Math.abs(across - s.across);
    halo = Math.max(halo, 0.13 * Math.exp(-off / 22) * Math.min(1, taper + 0.6));
    if (off > s.half * 3.5 || taper <= 0) return; // too far out to carry ore
    const half = Math.max(0.5, s.half * Math.sqrt(Math.max(0, taper)) * (1 + 0.95 * bumps(along, 0, w, 42, 10 + i))); // pinch and swell
    const shoot = Math.exp(-((off / half) ** 2.1));
    ore = Math.max(ore, s.grade * shoot * Math.exp(0.95 * bumps(u, v, w, 26, 20 + i)));
    if (i === 0) core = shoot;
  });
  const inBx = core > 0.72 && bumps(u, v, w, 60, 4) > -0.15;

  let lith = 'AND';
  if (inSed) lith = 'SED';
  if (inPorph) lith = 'DIO';
  if (inBx) lith = 'BX';
  if (inDyke) lith = 'DYK';
  if (dbs < 4 + 3 * Math.abs(noise)) lith = 'OVB';
  const wn = 0.5 * bumps(u, v, 0, 80, 5);
  const weath = dbs < 22 + 10 * wn ? 'OX' : dbs < 46 + 14 * wn ? 'TR' : 'FR';

  // Copper: barren background, a thin halo, and the shoots. Leached near surface, enriched just below.
  let cu = 0.018 + 0.012 * bumps(u, v, w, 40, 6) + halo + ore;
  if (inBx) cu *= 1.25;
  if (inSed) cu *= 0.4;
  if (weath === 'OX') cu *= 0.45;
  else if (weath === 'TR') cu *= 1.35;
  if (lith === 'DYK') cu = 0.01;
  if (lith === 'OVB') cu = 0.006;
  const au = cu * 0.5 + (inBx ? 0.3 : 0);
  const mo = 4 + (inPorph ? 22 : 3) + 60 * Math.min(1, ore);
  // What only the mine's lab reports: acid soluble copper as a share of the total, iron and zinc.
  const soluble = Math.max(2, Math.min(95, (weath === 'OX' ? 76 : weath === 'TR' ? 34 : 6) + 12 * bumps(u, v, w, 30, 30)));
  const fe = (lith === 'SED' ? 3.2 : lith === 'DYK' ? 6.5 : lith === 'OVB' ? 4 : 4.6) + 2.2 * Math.min(1.5, ore) + (weath === 'OX' ? 1.2 : 0) + 0.8 * bumps(u, v, w, 50, 31);
  const zn = 70 + 900 * halo * (1 + 0.6 * bumps(u, v, w, 45, 32)) + 160 * Math.min(1, ore);
  return { lith, weath, cu, au, mo, soluble, fe, zn };
}

/** Raised when the demo deposit changes, so saved demo projects can be brought up to date. */
export const DEMO_VERSION = 6;

export function buildDemoProject(): Project {
  const rnd = mulberry32(1234);
  const gauss = () => {
    let s = 0;
    for (let i = 0; i < 6; i++) s += rnd();
    return (s - 3) / Math.sqrt(0.5);
  };
  const collars: Collar[] = [];
  const surveys: SurveyStation[] = [];
  const assays: IntervalRow[] = [];
  const lith: IntervalRow[] = [];
  let k = 1;
  // Fences across the strike, holes angled north-west to cut the shoots; a few vertical holes test the edges.
  for (let ga = -270; ga <= 270; ga += 45) {
    for (let gc = -190; gc <= 230; gc += 60) {
      if (rnd() < 0.12) continue;
      const a = ga + (rnd() - 0.5) * 10, c0 = gc + (rnd() - 0.5) * 14;
      const u = a * Math.sin(STRIKE) + c0 * Math.cos(STRIKE), v = a * Math.cos(STRIKE) - c0 * Math.sin(STRIKE);
      const central = Math.abs(ga) < 230 && gc > -100;
      const angled = central || rnd() < 0.4;
      const az = angled ? 320 + (rnd() - 0.5) * 12 : 0;
      const dip = angled ? -58 - rnd() * 8 : -90 + rnd() * 2;
      const depth = Math.round((central ? 170 + rnd() * 130 : 110 + rnd() * 70) / 2) * 2;
      const holeId = `MZD${String(k++).padStart(3, '0')}`;
      const c: Collar = {
        holeId,
        x: Math.round((E0 + u) * 10) / 10,
        y: Math.round((N0 + v) * 10) / 10,
        z: Math.round(topo(u, v) * 10) / 10,
        depth,
        azimuth: Math.round(az * 10) / 10,
        dip: Math.round(dip * 10) / 10,
        extra: { Year: 2024 + (k % 3), Type: 'DD' },
      };
      collars.push(c);
      const sv: SurveyStation[] = [];
      for (let d = 0; d <= depth; d += 30) {
        sv.push({ holeId, depth: d, azimuth: Math.round((((az + d * 0.02 + (rnd() - 0.5)) % 360 + 360) % 360) * 10) / 10, dip: Math.round(Math.min(-45, dip + d * 0.015 + (rnd() - 0.5) * 0.4) * 10) / 10 });
      }
      surveys.push(...sv);
      const path = desurveyHole(c, sv);
      // Lithology logged at 1 m resolution then merged into runs
      let runStart = 0;
      let runL = '';
      let runW = '';
      let nz = gauss() * 0.5;
      for (let d = 0; d <= depth; d += 1) {
        nz = nz * 0.9 + gauss() * 0.1;
        const p = d < depth ? positionAt(path, d + 0.5) : null;
        const g = p ? geology(p.x - E0, p.y - N0, p.z, nz) : null;
        if (!g || g.lith !== runL || g.weath !== runW) {
          if (runL && d > runStart) lith.push({ holeId, from: runStart, to: d, values: { Lith: runL, Weathering: runW } });
          if (g) {
            runStart = d;
            runL = g.lith;
            runW = g.weath;
          }
        }
      }
      // Assays every 2 m (starting below overburden)
      for (let d = 4; d + 2 <= depth; d += 2) {
        const p = positionAt(path, d + 1);
        const g = geology(p.x - E0, p.y - N0, p.z, nz);
        const ln = Math.exp(0.38 * gauss());
        const cu = Math.max(0.002, g.cu * ln);
        const au = Math.max(0.005, g.au * Math.exp(0.55 * gauss()));
        const mo = Math.max(1, g.mo * Math.exp(0.5 * gauss()));
        assays.push({ holeId, from: d, to: d + 2, values: { Cu_pct: Math.round(cu * 1000) / 1000, Au_ppm: Math.round(au * 1000) / 1000, Mo_ppm: Math.round(mo) } });
      }
    }
  }
  const p = emptyProject('Demo: Wadi Nahas copper (synthetic)');
  p.crs = 'EPSG:32640';
  p.demoVersion = DEMO_VERSION;
  const gc = demoGradeControl();
  p.collars = [...collars, ...gc.collars];
  p.surveys = [...surveys, ...gc.surveys];
  p.ui = { showHoles: true, showGcHoles: false };
  const tA: IntervalTable = {
    id: 'assays',
    name: 'Assays',
    role: 'assay',
    columns: [
      { name: 'Cu_pct', kind: 'numeric', unit: '%' },
      { name: 'Au_ppm', kind: 'numeric', unit: 'g/t' },
      { name: 'Mo_ppm', kind: 'numeric', unit: 'ppm' },
      { name: 'CuAS_ratio', kind: 'numeric', unit: '%' },
      { name: 'Fe_pct', kind: 'numeric', unit: '%' },
      { name: 'Zn_ppm', kind: 'numeric', unit: 'ppm' },
    ],
    rows: [...assays, ...gc.assays],
  };
  const tL: IntervalTable = {
    id: 'lithology',
    name: 'Lithology',
    role: 'lithology',
    columns: [
      { name: 'Lith', kind: 'categorical' },
      { name: 'Weathering', kind: 'categorical' },
    ],
    rows: [...lith, ...gc.lith],
  };
  p.tables = [tA, tL];
  p.mapLayers = demoMapLayers();
  p.structures = demoStructures(p);
  p.style.categoryColors = {
    'lithology::Lith': { OVB: '#d9c89e', AND: '#4f8f5a', DIO: '#e07b53', BX: '#c9469c', DYK: '#3a3f58', SED: '#8fb3c9' },
    'lithology::Weathering': { OX: '#c0703a', TR: '#e6c35c', FR: '#7d8a99' },
  };
  p.style.numericRanges = {
    'assays::Cu_pct': { min: 0.02, max: 2, log: true, ramp: 'geo', breaks: [0.3, 0.6, 1], colors: ['#8d97a3', '#4a90d0', '#f2b83c', '#d9503f'], names: ['Waste', 'Low grade', 'Medium grade', 'High grade'] },
    'assays::Au_ppm': { min: 0.02, max: 1.5, log: true, ramp: 'geo', breaks: [0.2, 0.4, 0.8], colors: ['#8d97a3', '#4a90d0', '#f2b83c', '#d9503f'], names: ['Waste', 'Low grade', 'Medium grade', 'High grade'] },
    'assays::Mo_ppm': { min: 5, max: 200, log: true, ramp: 'viridis', breaks: [30, 50, 70], colors: ['#8d97a3', '#4a90d0', '#f2b83c', '#d9503f'], names: ['Waste', 'Low grade', 'Medium grade', 'High grade'] },
    'assays::CuAS_ratio': { min: 0, max: 100, log: false, ramp: 'viridis', breaks: [10, 40, 70], colors: ['#5f7f9f', '#6fae8f', '#e0b04a', '#c9653f'], names: ['Sulphide', 'Mixed', 'Mostly oxide', 'Oxide'] },
    'assays::Fe_pct': { min: 2, max: 9, log: false, ramp: 'heat', breaks: [4, 5.5, 7], colors: ['#8d97a3', '#c9a878', '#b8743f', '#8a3f24'], names: ['Low iron', 'Normal', 'Raised', 'High iron'] },
    'assays::Zn_ppm': { min: 50, max: 400, log: true, ramp: 'viridis', breaks: [120, 180, 260], colors: ['#8d97a3', '#7fa7c4', '#4d86b0', '#2c5f8a'], names: ['Background', 'Low', 'Medium', 'High'] },
  };
  return p;
}

// ---------------------------------------------------------------------------
// Synthetic QA/QC file for the demo: primaries + CRMs, blanks and duplicates,
// with a couple of deliberate problems so the checks have something to find.
export const DEMO_CRMS = [
  { name: 'CRM-LOW', Cu_pct: [0.25, 0.01], Au_ppm: [0.12, 0.008] },
  { name: 'CRM-MED', Cu_pct: [0.85, 0.03], Au_ppm: [0.45, 0.02] },
  { name: 'CRM-HIGH', Cu_pct: [2.1, 0.07], Au_ppm: [1.1, 0.04] },
] as const;

export function demoQcCsv(p: Project): string {
  const rnd = mulberry32(99);
  const gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) / Math.sqrt(0.5); };
  const assays = p.tables.find((t) => t.id === 'assays');
  if (!assays) return '';
  const lines = ['SampleID,HoleID,Batch,QCType,CRM,Original,Cu_pct,Au_ppm'];
  const r3 = (v: number) => Math.max(0.001, Math.round(v * 1000) / 1000);
  const primaries = assays.rows.slice(0, 2400);
  let batchNo = 0;
  for (let i = 0; i < primaries.length; i += 40) {
    batchNo++;
    const batch = `JOB-${String(batchNo).padStart(3, '0')}`;
    const chunk = primaries.slice(i, i + 40);
    for (const r of chunk) lines.push(`${r.holeId}-${r.from},${r.holeId},${batch},Primary,,,${r.values.Cu_pct},${r.values.Au_ppm}`);
    const hole = chunk[0].holeId;
    const crm = DEMO_CRMS[batchNo % 3];
    const bias = batchNo === 7 ? 4.2 : batchNo === 23 ? -3.5 : 0; // two failing batches
    lines.push(`${batch}-STD,${hole},${batch},STD,${crm.name},,${r3(crm.Cu_pct[0] + crm.Cu_pct[1] * (gauss() * 0.9 + bias))},${r3(crm.Au_ppm[0] + crm.Au_ppm[1] * (gauss() * 0.9 + bias))}`);
    const contam = batchNo === 12 ? 0.09 : 0;
    lines.push(`${batch}-BLK,${hole},${batch},BLANK,,,${r3(0.002 + Math.abs(gauss()) * 0.001 + contam)},${r3(0.003 + Math.abs(gauss()) * 0.001 + contam / 2)}`);
    const f = chunk[Math.floor(rnd() * chunk.length)];
    lines.push(`${f.holeId}-${f.from}-FD,${f.holeId},${batch},FDUP,,${f.holeId}-${f.from},${r3((f.values.Cu_pct as number) * Math.exp(0.18 * gauss()))},${r3((f.values.Au_ppm as number) * Math.exp(0.25 * gauss()))}`);
    const q = chunk[Math.floor(rnd() * chunk.length)];
    lines.push(`${q.holeId}-${q.from}-PD,${q.holeId},${batch},PULP DUP,,${q.holeId}-${q.from},${r3((q.values.Cu_pct as number) * Math.exp(0.04 * gauss()))},${r3((q.values.Au_ppm as number) * Math.exp(0.08 * gauss()))}`);
  }
  return lines.join('\n');
}

/**
 * The mine's own holes, drilled later: RC on about 10 x 10 m over the ore zone, down to the pit floor, sampled every 2.5 m.
 * They see the same rock as the exploration holes, only much closer together, and the lab was asked for more elements.
 */
function demoGradeControl(): { collars: Collar[]; surveys: SurveyStation[]; assays: IntervalRow[]; lith: IntervalRow[] } {
  const rnd = mulberry32(4321), gauss = () => { let s = 0; for (let i = 0; i < 6; i++) s += rnd(); return (s - 3) / Math.sqrt(0.5); };
  const out: ReturnType<typeof demoGradeControl> = { collars: [], surveys: [], assays: [], lith: [] };
  const AZ = (320 * Math.PI) / 180, DIP = (60 * Math.PI) / 180, floor = 305, len = 2.5, r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (let ga = -215; ga <= 265; ga += 10) for (let gc = -130; gc <= 240; gc += 10) {
    const a = ga + (rnd() - 0.5) * 1.5, c0 = gc + (rnd() - 0.5) * 1.5, u = a * Math.sin(STRIKE) + c0 * Math.cos(STRIKE), v = a * Math.cos(STRIKE) - c0 * Math.sin(STRIKE), top = topo(u, v);
    const depth = Math.min(150, Math.floor((top - floor) / Math.sin(DIP) / len) * len);
    if (depth < 20) continue;
    const at = (d: number): [number, number, number] => [u + d * Math.cos(DIP) * Math.sin(AZ), v + d * Math.cos(DIP) * Math.cos(AZ), top - d * Math.sin(DIP)];
    // Only where the reserve model shows ore: the pattern was planned on it.
    let hits = 0;
    for (let d = 5; d < depth; d += 5) if (geology(...at(d), 0).cu > 0.3) hits++;
    if (hits < 2) continue;
    const holeId = `RC${String(out.collars.length + 1).padStart(4, '0')}`;
    out.collars.push({ holeId, team: 'gc', x: Math.round((E0 + u) * 10) / 10, y: Math.round((N0 + v) * 10) / 10, z: Math.round(top * 10) / 10, depth, azimuth: 320, dip: -60, extra: { Year: 2026, Type: 'RC' } });
    out.surveys.push({ holeId, depth: 0, azimuth: 320, dip: -60 });
    let run: IntervalRow | null = null;
    for (let d = 0; d < depth; d += len) {
      const g = geology(...at(d + len / 2), 0), near = (q: number, sd: number) => q * Math.exp(sd * gauss());
      if (run && run.values.Lith === g.lith && run.values.Weathering === g.weath) run.to = d + len;
      else out.lith.push((run = { holeId, from: d, to: d + len, values: { Lith: g.lith, Weathering: g.weath } }));
      out.assays.push({ holeId, from: d, to: d + len, values: { Cu_pct: r3(Math.max(0.002, near(g.cu, 0.22))), Au_ppm: r3(Math.max(0.005, near(g.au, 0.35))), CuAS_ratio: Math.round(Math.max(1, Math.min(98, g.soluble + 3 * gauss())) * 10) / 10, Fe_pct: Math.round(Math.max(0.5, near(g.fe, 0.05)) * 100) / 100, Zn_ppm: Math.round(near(g.zn, 0.15)) } });
    }
  }
  return out;
}

/** Demo map layers: a 5 m DEM of the synthetic ground surface and a CAD pit design (benches + licence boundary). */
export function demoMapLayers(): [DemLayer, LinesLayer] {
  const cell = 5, half = 640;
  const nx = (2 * half) / cell + 1, ny = nx;
  const z = new Float32Array(nx * ny);
  let zmin = Infinity, zmax = -Infinity;
  for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
    const u = -half + ix * cell, v = -half + iy * cell;
    // Same surface as the collars, plus small gullies so the shaded relief looks real.
    const h = topo(u, v) + 1.6 * Math.sin(u / 23 + Math.cos(v / 41)) * Math.cos(v / 31) + 0.8 * Math.sin((u - v) / 13);
    z[iy * nx + ix] = h;
    if (h < zmin) zmin = h;
    if (h > zmax) zmax = h;
  }
  const dem: DemLayer = { id: newId(), kind: 'dem', name: 'Drone DEM (demo)', source: 'demo_dem.tif', visible: true, opacity: 0.85, ox: E0 - half, oy: N0 - half, dx: cell, dy: cell, nx, ny, z, zmin, zmax };
  const xyz: number[] = [], starts: number[] = [0], kinds: number[] = [], group: number[] = [];
  const rot = (45 * Math.PI) / 180;
  for (let rl = 440, i = 0; rl >= 305; rl -= 15, i++) {
    const rx = 300 - i * 24, ry = 215 - i * 19;
    if (ry < 30) break;
    for (let k = 0; k < 72; k++) {
      const t = (k / 72) * Math.PI * 2;
      const f = 1 + 0.05 * Math.sin(3 * t + 0.6) + 0.03 * Math.sin(5 * t + 2 + i * 0.1); // walls follow the ground, not a perfect oval
      const a = rx * f * Math.cos(t), b = ry * f * Math.sin(t);
      xyz.push(E0 + a * Math.cos(rot) - b * Math.sin(rot), N0 + a * Math.sin(rot) + b * Math.cos(rot), rl);
    }
    starts.push(xyz.length / 3); kinds.push(1); group.push(0);
  }
  for (const [u, v] of [[-560, -560], [560, -560], [560, 560], [-560, 560]]) xyz.push(E0 + u, N0 + v, NaN); // no elevation: draped
  starts.push(xyz.length / 3); kinds.push(1); group.push(1);
  const arr = new Float64Array(xyz);
  const pit: LinesLayer = {
    id: newId(), kind: 'lines', name: 'Pit design (demo)', source: 'demo_pit.dxf', visible: true, opacity: 1,
    note: 'licence boundary has no elevations, draped on the topography',
    xyz: arr, starts: new Uint32Array(starts), kinds: new Uint8Array(kinds), group: new Uint16Array(group),
    groupNames: ['PIT_BENCHES', 'LICENCE'], groupColors: ['#ffb347', '#4fd1c5'], draped: false,
    bbox: [E0 - 560, N0 - 560, 305, E0 + 560, N0 + 560, 440],
  };
  return [dem, pit];
}

/** Demo oriented-core measurements on the angled holes: a NE-trending vein set, a steep fault set and scattered joints, logged as alpha/beta. */
export function demoStructures(p: Project): { source: string; rows: StructureRow[] } {
  const rnd = mulberry32(77);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const paths = desurveyAll(p.collars, p.surveys);
  const rows: StructureRow[] = [];
  const sets = [
    { type: 'Vein', dip: 65, dd: 135, sd: 7, every: 9 },
    { type: 'Fault', dip: 80, dd: 45, sd: 5, every: 45 },
    { type: 'Joint', dip: 0, dd: 0, sd: 0, every: 25 },
  ];
  for (const c of p.collars) {
    if (c.team === 'gc' || Math.abs(c.dip ?? -90) > 85) continue; // vertical holes are not oriented
    const path = paths.get(c.holeId);
    if (!path) continue;
    for (const s of sets) {
      for (let d = 10 + rnd() * s.every; d < c.depth - 2; d += s.every * (0.6 + rnd() * 0.8)) {
        const dip = s.type === 'Joint' ? 20 + rnd() * 70 : Math.min(89, Math.max(5, s.dip + gauss() * s.sd));
        const dd = s.type === 'Joint' ? rnd() * 360 : (s.dd + gauss() * s.sd * 1.5 + 360) % 360;
        const p0 = positionAt(path, Math.max(0, d - 1)), p1 = positionAt(path, d + 1);
        const ab = normalToAlphaBeta([p1.x - p0.x, p1.y - p0.y, p1.z - p0.z], dipToNormal(dip, dd));
        if (!ab) continue;
        rows.push({ holeId: c.holeId, depth: Math.round(d * 10) / 10, alpha: Math.round(ab.alpha), beta: Math.round(ab.beta), dip: null, dipDir: null, type: s.type });
      }
    }
  }
  return { source: 'demo_structures.csv', rows };
}
