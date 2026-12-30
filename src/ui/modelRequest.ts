// What Build model and Model check send to the estimator: the samples of a column, and the parts of the ground its grade is kept in.
import { compositeCategorical, compositeInRuns, compositeNumeric, type Run } from '../core/intervals';
import { positionAt } from '../core/desurvey';
import { blockCentre } from '../core/grid';
import type { HolePath, LinesLayer } from '../core/types';
import { blocksFrom, closedIn, insideOf, type Solid } from '../io/solids';
import type { Aniso, Fit, GridDef, ModelRequest, ModelResult } from '../model/engine';
import { columnOf } from '../models';
import { state } from '../state';

/** Keeps the grade of a column inside rock types or solids. */
export interface Inside {
  by: 'rock' | 'solid';
  /** The rock column, or the dataset of solids. */
  ref: string;
  /** Parts that get a grade. Not set = every rock type, or every solid but not the ground around them. */
  names?: string[];
  /** Metres across a contact from which samples still count. 0 = none, a hard contact. */
  soft: number;
}

/** How one column is estimated. */
export interface Settings {
  method: 'ok' | 'idw';
  composite: number;
  neighbours: number;
  /** Most samples from one hole. */
  perHole?: number;
  maxDist: number;
  power: number;
  aniso: Aniso;
  anisoSet: boolean;
  topCut: boolean;
  /** The user's own top cut; not set = the highest 0.5% of the samples. */
  topCutAt?: number;
  inside?: Inside;
  /** Variograms typed by the user: one for each part, or '' when the ground is not split. */
  fits?: Record<string, Fit>;
  smooth: number;
  /** Geology: smooth implicit surfaces (default) or the classic indicator model. */
  geoMethod?: 'implicit' | 'indicator';
  /** Geology implicit: 1 tight .. 5 very smooth. */
  contactSmooth?: number;
  composites: number; // filled after a build
  /** Raised when the defaults change, so older settings can follow. */
  v?: number;
  /** What the last build used, to skip a column that has not changed. */
  made?: string;
}

/** A whole model: which columns it holds and the blocks they share. */
export interface Plan {
  fields: string[];
  res: 'draft' | 'standard' | 'fine';
  /** 'auto' = size from Resolution; 'match' = exactly the blocks of the imported model; 'size' = blockSize metres. */
  blocks: 'auto' | 'match' | 'size';
  /** East to west. The other two sides are the same unless they are given. */
  blockSize: number;
  blockY?: number;
  blockZ?: number;
  /** Model whose blocks are copied when blocks is 'match'. */
  like?: string;
  /** Dataset of holes that is used, or 'all'. */
  team: string;
  /** Only use holes whose name starts with this (empty = all). */
  holePrefix: string;
  per: Record<string, Settings>;
}

export const kindOf = (ref: string): 'grade' | 'geology' => (state.field(ref)?.kind === 'categorical' ? 'geology' : 'grade');
export const uses = (p: Pick<Plan, 'team' | 'holePrefix'>, holeId: string): boolean => (p.team === 'all' || state.setOf(holeId) === p.team) && (!p.holePrefix || holeId.startsWith(p.holePrefix));
export const CONTACT_SMOOTH = [0.01, 0.03, 0.06, 0.12, 0.25];

/** Way of estimating. Models built with an older one say so. */
export const METHOD = 'v5';
/** One number that changes when any of the values, their places or their order do. */
function fingerprint(...lists: ArrayLike<number>[]): number {
  let k = 7;
  for (const l of lists) for (let i = 0; i < l.length; i++) k = (k * 31 + Math.round((l[i] || 0) * 1e4)) % 4294967291;
  return k;
}

/** Stays the same as long as the settings, the samples and the blocks do. */
export function signOf(s: Settings, q: ModelRequest): string {
  const { composites: _c, made: _m, aniso, ...how } = s;
  return METHOD + JSON.stringify([how, s.anisoSet ? aniso : null, q.grid, q.categories, q.values.length, fingerprint(q.values, q.xs, q.ys, q.zs, q.hole!, q.len!, q.surface!, q.domains?.of ?? [], q.domains?.blocks ?? [])]);
}

/** Name of the ground around the solids. */
export const AROUND = 'Around them';
const solidsLayer = (id: string): LinesLayer | null => state.mapLayers.find((l): l is LinesLayer => l.kind === 'lines' && l.id === id && closedIn(l).length > 0) ?? null;

/** The parts the ground is split in, and the ones that get a grade. Null when nothing limits the grade, or what did is gone. */
export function partsOf(s: Settings): { by: Inside; names: string[]; chosen: string[]; what: string } | null {
  const by = s.inside;
  if (!by) return null;
  let names: string[], what: string;
  if (by.by === 'rock') {
    const f = state.field(by.ref);
    if (!f || f.kind !== 'categorical') return null;
    const met = new Set(f.table.rows.map((r) => String(r.values[f.column] ?? '')));
    names = state.categories(by.ref).filter((c) => met.has(c)); what = f.column;
  } else {
    const l = solidsLayer(by.ref);
    if (!l) return null;
    names = [...new Set(closedIn(l).map((q) => q.name)), AROUND]; what = l.name;
  }
  const chosen = names.filter((n) => (by.names ? by.names.includes(n) : n !== AROUND));
  return { by, names, chosen, what };
}

/** Stretches of a hole in each part. Ground that is not logged is code -1. */
function runsOf(by: Inside, names: string[], step: number): (holeId: string, path: HolePath) => Run[] {
  if (by.by === 'rock') {
    const column = columnOf(by.ref), code = new Map(names.map((n, i) => [n, i]));
    return (holeId, path) => {
      const out: Run[] = [];
      let at = 0;
      for (const r of compositeCategorical(state.rowsFor(by.ref, holeId), column, Infinity)) { if (r.from > at + 1e-6) out.push({ from: at, to: r.from, code: -1 }); out.push({ from: r.from, to: r.to, code: code.get(r.value) ?? -1 }); at = r.to; }
      if (path.depth > at + 1e-6) out.push({ from: at, to: path.depth, code: -1 });
      return out;
    };
  }
  // The smallest solid a point is in is the one that counts, as it does for the blocks.
  const list = closedIn(solidsLayer(by.ref)!).sort((a, b) => a.volume - b.volume).map((q: Solid) => ({ code: names.indexOf(q.name), has: insideOf(q) })), around = names.indexOf(AROUND);
  return (_holeId, path) => {
    const codeAt = (d: number) => { const q = positionAt(path, d); return list.find((s) => s.has(q.x, q.y, q.z))?.code ?? around; };
    const n = Math.max(1, Math.ceil(path.depth / step)), out: Run[] = [];
    let from = 0, code = codeAt(0);
    for (let i = 1; i <= n; i++) {
      const d = (path.depth * i) / n, c = codeAt(d);
      if (c === code) continue;
      let lo = (path.depth * (i - 1)) / n, hi = d;
      while (hi - lo > 0.005) { const mid = (lo + hi) / 2; if (codeAt(mid) === code) lo = mid; else hi = mid; }
      out.push({ from, to: hi, code }); from = hi; code = c;
    }
    out.push({ from, to: path.depth, code });
    return out;
  };
}

/** Samples of a column. With parts, a composite never crosses from one into the next, and `of` says which one it is in. */
export function samplesOf(ref: string, comp: number, p: Pick<Plan, 'team' | 'holePrefix'>, s?: Settings) {
  const f = state.field(ref)!, geo = kindOf(ref) === 'geology', part = s && !geo ? partsOf(s) : null, runs = part && runsOf(part.by, part.names, Math.min(0.5, comp / 4));
  const xs: number[] = [], ys: number[] = [], zs: number[] = [], vs: number[] = [], hs: number[] = [], ls: number[] = [], of: number[] = [], ids: string[] = [''];
  const met = new Set(geo ? f.table.rows.map((r) => String(r.values[f.column] ?? '')) : []);
  const cats = geo ? state.categories(ref).filter((c) => met.has(c)) : []; // only codes that were logged
  const ci = new Map(cats.map((c, i) => [c, i]));
  for (const c of state.project!.collars) {
    if (!uses(p, c.holeId)) continue;
    const path = state.paths.get(c.holeId);
    if (!path) continue;
    const rows = state.rowsFor(ref, c.holeId);
    if (!rows.length) continue;
    const comps: { from: number; to: number; value: number | string; code?: number }[] = geo ? compositeCategorical(rows, f.column, comp) : runs ? compositeInRuns(rows, f.column, runs(c.holeId, path), comp) : compositeNumeric(rows, f.column, comp);
    ids.push(c.holeId);
    for (const cp of comps) {
      const q = positionAt(path, (cp.from + cp.to) / 2), v = geo ? ci.get(cp.value as string) : (cp.value as number);
      if (v === undefined || !Number.isFinite(v)) continue;
      xs.push(q.x); ys.push(q.y); zs.push(q.z); vs.push(v); hs.push(ids.length - 1); ls.push(cp.to - cp.from); of.push(cp.code ?? 0);
    }
  }
  return { xs: Float64Array.from(xs), ys: Float64Array.from(ys), zs: Float64Array.from(zs), vals: Float32Array.from(vs), cats, hole: Int32Array.from(hs), len: Float32Array.from(ls), of: Int32Array.from(of), /** Name of hole number i. */ ids };
}
export type Samples = ReturnType<typeof samplesOf>;

/** Ground level over every column of blocks. */
export function groundOver(g: GridDef): Float32Array {
  const out = new Float32Array(g.nx * g.ny);
  for (let iy = 0; iy < g.ny; iy++) for (let ix = 0; ix < g.nx; ix++) out[iy * g.nx + ix] = state.topoAt(...blockCentre(g, ix, iy));
  return out;
}

/** Part of every block: from the rock model on the same blocks, or from the solids themselves. */
function blockParts(by: Inside, names: string[], grid: GridDef, rock: ModelResult | null): Float32Array {
  if (by.by === 'solid') {
    const list = closedIn(solidsLayer(by.ref)!), around = names.indexOf(AROUND);
    return blocksFrom(list, list.map((q) => names.indexOf(q.name)), grid).map((v) => (v < 0 ? around : v));
  }
  if (!rock) throw new Error(`Build ${columnOf(by.ref)} in the same model first`);
  const code = rock.categories.map((c) => names.indexOf(c));
  return rock.values.map((v) => (v < 0 ? -1 : code[v]));
}

/** The whole question for one column. `rock` is the finished rock column on the same blocks, when the grade is kept inside rock types. */
export function requestFor(ref: string, s: Settings, smp: Samples, grid: GridDef, surface: Float32Array, rock: ModelResult | null): ModelRequest {
  const grade = kindOf(ref) === 'grade', part = grade ? partsOf(s) : null, own = s.anisoSet ? { ...s.aniso } : null;
  // A direction typed under Advanced settings goes for every part; a typed variogram keeps its own three ranges.
  const fit = (name: string): Fit | undefined => { const f = s.fits?.[name]; return f && { ...f, aniso: { ...(own ?? f.aniso), ratioSemi: f.aniso.ratioSemi, ratioMinor: f.aniso.ratioMinor } }; };
  return {
    kind: grade ? 'grade' : 'geology', method: s.method, xs: smp.xs, ys: smp.ys, zs: smp.zs, values: smp.vals, categories: smp.cats, grid: { ...grid }, aniso: grade ? own : { ...s.aniso },
    neighbours: s.neighbours, perHole: grade ? s.perHole ?? 3 : undefined, power: s.power, maxDist: s.maxDist,
    topCut: grade && s.topCut && s.topCutAt !== undefined ? s.topCutAt : null, topCutShare: grade && s.topCut && s.topCutAt === undefined ? 0.995 : undefined,
    surface, isoLevels: [], smooth: s.smooth,
    geoMethod: grade ? undefined : s.geoMethod ?? 'implicit', hole: smp.hole, len: smp.len, implicitReach: 3.75, contactSmoothing: CONTACT_SMOOTH[(s.contactSmooth ?? 2) - 1],
    ...(part ? { domains: { list: part.chosen.map((name) => ({ name, code: part.names.indexOf(name), fit: fit(name) })), blocks: blockParts(part.by, part.names, grid, rock), of: smp.of, soft: part.by.soft } } : grade ? { fit: fit('') } : {}),
  };
}

