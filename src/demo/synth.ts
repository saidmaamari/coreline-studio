// Synthetic porphyry Cu–Au drilling dataset for the demo / templates.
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

const E0 = 432000;
const N0 = 2621000;

function topo(u: number, v: number): number {
  return 430 + 22 * Math.sin(u / 170) + 14 * Math.cos(v / 130) - 0.04 * v + 6 * Math.sin((u + v) / 60);
}

const TOP_C = topo(0, 0);

function geology(u: number, v: number, w: number, noise: number): { lith: string; weath: string; cu: number; au: number; mo: number } {
  const surf = topo(u, v);
  const dbs = surf - w;
  const depthC = TOP_C - w;
  // Porphyry stock plunging NE, widening with depth
  const cx = 0.18 * depthC;
  const cy = 0.12 * depthC;
  const ang = (40 * Math.PI) / 180;
  const du = u - cx;
  const dv = v - cy;
  const ru = du * Math.cos(ang) - dv * Math.sin(ang);
  const rv = du * Math.sin(ang) + dv * Math.cos(ang);
  const rad = 95 + 0.28 * Math.max(0, depthC);
  const dist = Math.sqrt((ru / 1.35) ** 2 + rv ** 2);
  const inPorph = dist < rad + noise * 6;
  // Breccia ellipsoid
  const bu = (u - 70) * Math.cos(ang) - (v - 50) * Math.sin(ang);
  const bv = (u - 70) * Math.sin(ang) + (v - 50) * Math.cos(ang);
  const bw = w - (TOP_C - 160);
  const inBx = (bu / 95) ** 2 + (bv / 45) ** 2 + (bw / 75) ** 2 < 1;
  // NW-striking post-mineral dyke dipping 75° NE
  const n = { x: Math.sin((45 * Math.PI) / 180) * Math.sin((75 * Math.PI) / 180), y: Math.cos((45 * Math.PI) / 180) * Math.sin((75 * Math.PI) / 180), z: Math.cos((75 * Math.PI) / 180) };
  const dPlane = (u + 40) * n.x + (v - 30) * n.y + (w - TOP_C + 100) * n.z;
  const inDyke = Math.abs(dPlane) < 5;
  // Western sediments behind a N-S fault
  const inSed = u < -230 + 0.25 * depthC;

  let lith = 'AND';
  if (inSed) lith = 'SED';
  if (inPorph) lith = 'DIO';
  if (inBx) lith = 'BX';
  if (inDyke) lith = 'DYK';
  if (dbs < 4 + 3 * Math.abs(noise)) lith = 'OVB';

  const weath = dbs < 28 + 6 * noise ? 'OX' : dbs < 60 + 8 * noise ? 'TR' : 'FR';

  // Copper: shell around the porphyry contact + breccia, supergene/leach profile
  const dc = dist - rad;
  let cu = 0.04 + 0.85 * Math.exp(-((dc / 65) ** 2)) + (inPorph ? 0.25 * Math.exp(-((Math.max(0, -dc) / 120) ** 2)) : 0);
  if (inBx) cu += 0.55;
  if (inSed) cu *= 0.35;
  if (weath === 'OX') cu *= 0.25;
  else if (weath === 'TR') cu *= 1.9;
  if (lith === 'DYK') cu = 0.01;
  if (lith === 'OVB') cu = 0.005;
  let au = cu * 0.55 + (inBx ? 0.35 : 0);
  if (weath === 'OX') au *= 1.2;
  const mo = (inPorph ? 120 : 25) * Math.exp(-((Math.max(0, dc + 60) / 90) ** 2)) + 4;
  return { lith, weath, cu, au, mo };
}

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
  for (let gv = -240; gv <= 240; gv += 60) {
    for (let gu = -300; gu <= 300; gu += 60) {
      if (rnd() < 0.18) continue;
      const u = gu + (rnd() - 0.5) * 18;
      const v = gv + (rnd() - 0.5) * 18;
      const central = Math.hypot(u, v) < 230;
      const angled = central && rnd() < 0.55;
      const az = angled ? (rnd() < 0.5 ? 225 : 315) + (rnd() - 0.5) * 20 : 0;
      const dip = angled ? -60 - rnd() * 10 : -90 + rnd() * 2;
      const depth = Math.round((central ? 260 + rnd() * 160 : 140 + rnd() * 120) / 2) * 2;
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
  const p = emptyProject('Demo: Wadi Nahas porphyry (synthetic)');
  p.crs = 'EPSG:32640';
  p.collars = collars;
  p.surveys = surveys;
  const tA: IntervalTable = {
    id: 'assays',
    name: 'Assays',
    role: 'assay',
    columns: [
      { name: 'Cu_pct', kind: 'numeric', unit: '%' },
      { name: 'Au_ppm', kind: 'numeric', unit: 'g/t' },
      { name: 'Mo_ppm', kind: 'numeric', unit: 'ppm' },
    ],
    rows: assays,
  };
  const tL: IntervalTable = {
    id: 'lithology',
    name: 'Lithology',
    role: 'lithology',
    columns: [
      { name: 'Lith', kind: 'categorical' },
      { name: 'Weathering', kind: 'categorical' },
    ],
    rows: lith,
  };
  p.tables = [tA, tL];
  p.mapLayers = demoMapLayers();
  p.structures = demoStructures(p);
  p.models = [demoReserve()];
  p.style.categoryColors = {
    'lithology::Lith': { OVB: '#d9c89e', AND: '#4f8f5a', DIO: '#e07b53', BX: '#c9469c', DYK: '#3a3f58', SED: '#8fb3c9' },
    'lithology::Weathering': { OX: '#c0703a', TR: '#e6c35c', FR: '#7d8a99' },
  };
  p.style.numericRanges = {
    'assays::Cu_pct': { min: 0.05, max: 1.5, log: true, ramp: 'geo' },
    'assays::Au_ppm': { min: 0.02, max: 1.5, log: true, ramp: 'geo' },
    'assays::Mo_ppm': { min: 5, max: 200, log: true, ramp: 'viridis' },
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

/** A made-up reserve model on 5 m blocks: the same deposit as an earlier, wider-spaced estimate would see it (smoother and slightly shifted). */
export function demoReserve() {
  const d = 5, nx = 88, ny = 80, nz = 28, u0 = -220, v0 = -200, w0 = 300;
  const values = new Float32Array(nx * ny * nz).fill(NaN), density = new Float32Array(nx * ny * nz).fill(NaN);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const u = u0 + (i + 0.5) * d, v = v0 + (j + 0.5) * d, w = w0 + (k + 0.5) * d;
    if (w > topo(u, v)) continue;
    let cu = 0;
    for (const [a, b, c] of [[0, 0, 0], [16, 0, 0], [-16, 0, 0], [0, 16, 0], [0, -16, 0], [0, 0, 9], [0, 0, -9]]) cu += geology(u + a - 9, v + b + 6, Math.min(w + c, topo(u, v) - 1), 0).cu / 7;
    const at = (k * ny + j) * nx + i, g = geology(u, v, w, 0);
    values[at] = Math.round(cu * 1000) / 1000;
    density[at] = g.lith === 'OVB' ? 1.9 : g.weath === 'OX' ? 2.45 : g.lith === 'BX' ? 2.8 : 2.65;
  }
  return {
    id: 'demo-reserve', kind: 'grade', name: 'Reserve model', visible: false, imported: true, density, settings: null, summary: '', note: 'Demo, made up · blocks of 5.00 × 5.00 × 5.00 m · has density',
    result: { kind: 'grade', grid: { ox: E0 + u0 + d / 2, oy: N0 + v0 + d / 2, oz: w0 + d / 2, nx, ny, nz, dx: d, dy: d, dz: d }, values, meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] },
    meta: { field: 'assays::Cu_pct', label: 'Cu_pct (%)', unit: '%', sg: 0, method: 'Imported' },
  };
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
      const a = rx * Math.cos(t), b = ry * Math.sin(t);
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
    if (Math.abs(c.dip ?? -90) > 85) continue; // vertical holes are not oriented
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
