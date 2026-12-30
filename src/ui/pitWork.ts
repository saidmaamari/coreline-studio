// From the numbers of a pit design to its lines, its faces and what is inside it.
import { between, type Between, type Surface } from '../core/betweenSurfaces';
import { cutSurfaces } from '../core/kernel';
import { demSample } from '../core/layers';
import { solidLayer } from '../core/makeSolid';
import { bbox, type BlockSource, type Pt } from '../core/mine';
import { designPit, underGround, type Pit, type PitPlan } from '../core/pitDesign';
import { heightOn, loose, type Tin } from '../core/tin';
import type { LinesLayer } from '../core/types';
import { state } from '../state';
import { facesAt, groundGrid, plateOver, shapeOf, tinFrom, type Group, type Piece } from './shapes';

export const PIT_GROUPS: Group[] = [{ name: 'Faces', color: '#b9a48a' }, { name: 'Crests', color: '#d9534f' }, { name: 'Toes', color: '#3f7fbf' }, { name: 'Ramp', color: '#3f9b5f' }];
type Box4 = [number, number, number, number];
type LinesOrGrid = Exclude<ReturnType<typeof state.mapLayers.at>, undefined>;

/** What a design is cut off at. Null when the surface is not there any more. */
export interface Ground { name: string; at: ((x: number, y: number) => number) | null; tin(box: Box4): Tin; surface(box: Box4): Surface }
export function groundOf(plan: Pick<PitPlan, 'ground' | 'top' | 'floor' | 'bench'>): Ground | null {
  const asLayer = (t: Tin) => solidLayer('ground', 'Ground', loose(t), '#000000', '');
  if (plan.ground === null) {
    const z = Math.max(plan.top ?? plan.floor + plan.bench, plan.floor + plan.bench), t = (b: Box4) => plateOver(b, () => z, 1);
    return { name: `the level ${z} m`, at: null, tin: t, surface: (b) => asLayer(t(b)) };
  }
  const l: LinesOrGrid | null = plan.ground === 'topo' ? groundGrid() : state.mapLayers.find((q) => q.id === plan.ground) ?? null;
  if (l?.kind === 'dem') return { name: l.name, at: (x, y) => demSample(l, x, y), tin: (b) => tinFrom(l, b, 60_000).tin, surface: () => l };
  if (l?.kind === 'lines') return { name: l.name, at: (x, y) => facesAt(l).at(x, y), tin: () => facesAt(l).tin, surface: () => l };
  if (plan.ground !== 'topo') return null;
  const t = (b: Box4) => plateOver(b, (x, y) => state.topoAt(x, y), 60);
  return { name: 'the ground between the collars', at: (x, y) => state.topoAt(x, y), tin: t, surface: (b) => asLayer(t(b)) };
}

export interface Built { shape: ReturnType<typeof shapeOf>; pit: Pit; box: Box4; /** Reaches above the ground at no place, or lies above it. */ note: string | null }
/** Room around a design, so that the ground reaches past its edge. */
const around = (rim: Pt[]): Box4 => { const b = bbox(rim), m = Math.max(5, (b[2] - b[0] + b[3] - b[1]) * 0.02); return [b[0] - m, b[1] - m, b[2] + m, b[3] + m]; };

export async function buildPit(plan: PitPlan): Promise<Built> {
  const g = groundOf(plan);
  if (!g) throw new Error('The surface this design was cut off at is gone. Choose another one.');
  const pit = await designPit(plan, g.at), box = around(pit.rim);
  let faces = loose(pit.tin), lines = pit.lines, note: string | null = null;
  if (g.at) {
    const t = g.tin(box), cut = t.tri.length ? await cutSurfaces(pit.tin, t, 'below') : null;
    if (!cut) throw new Error(`The pit bottom at ${plan.floor} m is above ${g.name}. Use a lower floor.`);
    faces = cut.tris;
    const at = heightOn(t);
    lines = pit.lines.flatMap((l) => underGround(l, at));
    if (cut.walls || pit.open === 'unknown') note = `The edge of the pit reaches past ${g.name}, so the design ends there with an open side. Its volume counts only where the ground is known.`;
    else if (pit.open === 'high') note = 'The ground is not reached after 80 benches. Use higher benches.';
  }
  const group = { crest: 1, toe: 2, ramp: 3 }, rest = lines.map((l): Piece => ({ group: group[l.kind], kind: l.closed ? 1 : 0, xyz: l.line }));
  return { shape: shapeOf(faces, rest), pit, box, note };
}

/** Rock between the ground and the design, on each of its benches from the top down. */
export function insidePit(l: LinesLayer, plan: PitPlan, box: Box4, model: BlockSource | null, breaks: number[] | undefined, lines: number): (Between & { benches: { lo: number; hi: number }[] }) | null {
  const g = groundOf(plan);
  if (!g) return null;
  let benches: { lo: number; hi: number }[] = [];
  const r = between(g.surface(box), l, (_lo, hi) => { benches = []; for (let z = plan.floor; z < hi - 1e-6 && benches.length < 200; z += plan.bench) benches.push({ lo: z, hi: z + plan.bench }); return benches; }, { model, breaks, lines });
  return r && { ...r, benches };
}
export async function rockIn(l: LinesLayer, plan: PitPlan, box: Box4): Promise<{ tris: Float64Array; volume: number } | null> {
  const g = groundOf(plan);
  if (!g) return null;
  const r = await cutSurfaces(facesAt(l).tin, g.tin(box), 'between');
  return r && { tris: r.tris, volume: r.volume! };
}
