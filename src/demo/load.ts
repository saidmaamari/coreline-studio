// The demo as it opens: exploration holes with the reserve model, grade control holes with the mine's own model.
import type { Project } from '../core/types';
import { adopt, type ModelAttr } from '../models';
import type { ModelEntry } from '../state';
import { GRADE_CONTROL, RESERVE, type PackedModel } from './models';
import { expand } from './pack';
import { buildDemoProject } from './synth';

export { DEMO_VERSION } from './synth';

async function unpack(m: PackedModel): Promise<ModelAttr[]> {
  const raw = Uint8Array.from(atob(m.zip), (c) => c.charCodeAt(0));
  const all = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), n = m.grid.nx * m.grid.ny * m.grid.nz;
  return m.attrs.map((a, i) => ({ kind: a.kind, meta: { field: a.field, label: a.label, unit: a.unit, sg: 0, method: a.method }, result: { kind: a.kind, grid: { ...m.grid }, values: expand(all.subarray(i * n, (i + 1) * n), a), meshes: [], variogram: null, elapsedMs: 0, categories: a.categories, proportions: a.kind === 'geology' ? [] : [] } }));
}

export async function buildDemo(): Promise<Project> {
  const p = buildDemoProject(), [ra, ga] = await Promise.all([unpack(RESERVE), unpack(GRADE_CONTROL)]);
  // Density of the reserve model from its own rock and weathering
  const code = (f: string) => { const a = ra.find((q) => q.meta.field === f)!; return (i: number) => a.result.categories[a.result.values[i]]; }, rock = code('lithology::Lith'), weath = code('lithology::Weathering');
  const density = Float32Array.from(ra[0].result.values, (v, i) => (Number.isNaN(v) ? NaN : rock(i) === 'OVB' ? 1.9 : weath(i) === 'OX' ? 2.45 : rock(i) === 'BX' ? 2.8 : 2.65));
  for (const a of [...ra, ...ga]) if (a.kind === 'geology') a.result.proportions = a.result.categories.map((_, c) => { let n = 0, k = 0; for (const v of a.result.values) if (v >= 0) { n++; if (v === c) k++; } return n ? k / n : 0; });
  const size = (m: PackedModel) => `${m.grid.dx} × ${m.grid.dy} × ${m.grid.dz} m`, holes = (t: 'gc' | undefined) => p.collars.filter((c) => c.team === t).length;
  p.models = ([
    { id: 'demo-reserve', name: 'Reserve model', role: 'reserve', kind: 'grade', visible: false, imported: true, density, settings: null, summary: '', note: `Made up. From exploration, estimated from ${holes(undefined)} wide-spaced holes on blocks of ${size(RESERVE)}. Has density.`, attrs: ra, result: null, meta: null },
    { id: 'demo-gc', name: 'Grade control model', role: 'gc', kind: 'grade', visible: false, density: null, summary: `Made up. Built from ${holes('gc')} grade control holes on about 10 × 10 m, blocks of ${size(GRADE_CONTROL)}`, attrs: ga, result: null, meta: null,
      settings: { fields: ga.map((a) => a.meta.field), res: 'standard', blocks: 'size', blockSize: 5, team: 'gc', holePrefix: '', per: GRADE_CONTROL.per } },
  ] satisfies ModelEntry[]).map((m) => adopt(m));
  return p;
}
