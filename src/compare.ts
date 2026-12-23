// The comparison itself: which models, which outlines, which level. Used by the Compare screen, the sheet and the dig plan.
import { bbox, densityPerClass, mergeTotals, sumReports, volumeByClass, type ClassTotal, type Pt, type VolumeReport } from './core/mine';
import type { Area } from './core/types';
import { state, type ModelEntry } from './state';

export interface Row { name: string; color: string | null; volume: [number, number]; grade: [number | null, number | null]; tonnes: [number | null, number | null] }
export interface Comparison {
  a: ModelEntry; b: ModelEntry; areas: Area[]; whole: boolean; label: string; lo: number; hi: number; unit: string; field: string;
  reports: [VolumeReport, VolumeReport]; rows: Row[]; ore: Row; tonnesKnown: boolean; /** Tonnes shown, so grades are weighted by tonnes instead of volume. */ byTonnes: boolean;
}
export type Problem = 'no-model' | 'one-model' | 'other-field' | 'no-overlap';

/** A model's own name, cut to fit a table heading. */
export const shortName = (n: string, max = 16) => (n.length > max ? `${n.slice(0, max - 1).trimEnd()}…` : n);

/** Models to compare: the user's choice, else the imported model against the newest one built from the same grade. */
/** Fixed choices of one layout page; anything left out follows the Compare screen and the level bar. */
export interface Setup { area?: string; level?: { lo: number; hi: number } | null; tonnes?: boolean }

export function pickPair(): { a: ModelEntry | null; b: ModelEntry | null; others: ModelEntry[] } {
  const all = state.gradeModels();
  const a = all.find((m) => m.id === state.compare.a) ?? all.find((m) => m.imported) ?? all[0] ?? null;
  const others = a ? all.filter((m) => m !== a && m.meta?.field === a.meta?.field) : [];
  const b = others.find((m) => m.id === state.compare.b) ?? others[others.length - 1] ?? null;
  return { a, b, others };
}

export function chosenAreas(a: ModelEntry, b: ModelEntry, sel = state.compare.area): { areas: Area[]; whole: boolean; label: string } | null {
  const list = state.areas;
  if (sel === 'all' && list.length) return { areas: list, whole: false, label: `All ${list.length} areas` };
  const one = list.find((x) => x.id === sel);
  if (one) return { areas: [one], whole: false, label: one.name };
  const box = (m: ModelEntry) => { const g = m.result!.grid; return [g.ox - g.dx / 2, g.oy - g.dy / 2, g.ox + (g.nx - 0.5) * g.dx, g.oy + (g.ny - 0.5) * g.dy]; };
  const p = box(a), q = box(b);
  const x0 = Math.max(p[0], q[0]), y0 = Math.max(p[1], q[1]), x1 = Math.min(p[2], q[2]), y1 = Math.min(p[3], q[3]);
  if (x1 <= x0 || y1 <= y0) return null;
  return { areas: [{ id: '*', name: 'Where both models overlap', outline: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] }], whole: true, label: 'Where both models overlap' };
}

export const source = (m: ModelEntry) => ({ grid: m.result!.grid, values: m.result!.values, density: m.density });
export const meanGrade = (c: ClassTotal): number | null => (c.volume > 0 ? c.metal / c.volume : null);

export function compareNow(set: Setup = {}): Comparison | Problem {
  const { a, b } = pickPair();
  if (!a) return 'no-model';
  if (!b) return state.gradeModels().length > 1 ? 'other-field' : 'one-model';
  const pick = chosenAreas(a, b, set.area);
  if (!pick) return 'no-overlap';
  const { lo, hi } = set.level === undefined ? state.slice : set.level ?? state.fullRange(), ref = a.meta!.field;
  const mat = state.materials(ref);
  const run = (m: ModelEntry) => sumReports(pick.areas.map((x) => volumeByClass(source(m), x.outline as Pt[], lo, hi, mat.breaks)));
  const ra = run(a), rb = run(b);
  // Tonnes need real density: the model's own, or for a model without any, the other model's average for the same class.
  const own = (r: VolumeReport) => mergeTotals(r.classes).massVolume > 0;
  const da = own(ra) ? densityPerClass(ra) : own(rb) ? densityPerClass(rb) : null, db = own(rb) ? densityPerClass(rb) : own(ra) ? densityPerClass(ra) : null;
  const t = (r: VolumeReport, d: (number | null)[] | null, i: number) => (d && d[i] !== null ? r.classes[i].volume * d[i]! : null);
  const byTonnes = (set.tonnes ?? state.compare.tonnes) && !!da;
  const grade = (c: ClassTotal) => (byTonnes && c.mass > 0 ? c.massMetal / c.mass : meanGrade(c));
  const rows: Row[] = [];
  for (let i = mat.breaks.length; i >= 0; i--) rows.push({ name: mat.names[i], color: mat.colors[i], volume: [ra.classes[i].volume, rb.classes[i].volume], grade: [grade(ra.classes[i]), grade(rb.classes[i])], tonnes: [t(ra, da, i), t(rb, db, i)] });
  const above = (r: VolumeReport) => mergeTotals(r.classes.slice(1)), oa = above(ra), ob = above(rb);
  const ts = (k: 0 | 1) => (da ? rows.slice(0, -1).reduce((s, r) => s + (r.tonnes[k] ?? 0), 0) : null);
  const og = (k: 0 | 1, c: ClassTotal) => {
    const sum = ts(k);
    return byTonnes && sum ? rows.slice(0, -1).reduce((s, r) => s + (r.tonnes[k] ?? 0) * (r.grade[k] ?? 0), 0) / sum : meanGrade(c);
  };
  const f = state.field(ref);
  return {
    a, b, ...pick, lo, hi, unit: f?.unit ?? '', field: f?.column ?? '', reports: [ra, rb], rows, tonnesKnown: !!da, byTonnes,
    ore: { name: `All above ${mat.breaks[0]}`, color: null, volume: [oa.volume, ob.volume], grade: [og(0, oa), og(1, ob)], tonnes: [ts(0), ts(1)] },
  };
}

export const levelText = (lo: number, hi: number, one = !!state.picked) => (one ? `${r2(lo)} to ${r2(hi)} m` : 'all levels');
export const r2 = (v: number) => String(Math.round(v * 100) / 100);
export const int = (v: number) => Math.round(v).toLocaleString('en-US');
export function change(a: number, b: number): string {
  if (Math.round(a) === 0) return Math.round(b) === 0 ? '0%' : 'new';
  const p = ((b - a) / a) * 100;
  return `${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%`;
}
export const signed = (v: number) => `${v >= 0 ? '+' : '−'}${int(Math.abs(v))}`;

/** Map window around outlines with a margin. */
export function windowOf(areas: Area[], pad = 0.08): [number, number, number, number] {
  const b = bbox(areas.flatMap((x) => x.outline as Pt[]));
  const m = Math.max(b[2] - b[0], b[3] - b[1]) * pad + 2;
  return [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
}
