// Block model, its data and the density: the same choices in every tool that turns ground into tonnes.
import { densityPerClass, type VolumeReport } from '../core/mine';
import { classesOf, columnsOf, type Classes } from '../measure';
import { attrOf, through } from '../models';
import { state, type ModelEntry } from '../state';
import { field, h, select } from './dom';
import { hasDensity, type Density } from './queryPanel';

export interface ModelAsk { model: string | null; column: string | null; own: boolean }
export interface ModelChoice { m: ModelEntry | null; k: Classes | null; density: Density; graded: boolean; unit: string; fields: HTMLElement[] }

export function modelChoice(ask: ModelAsk, again: () => void): ModelChoice {
  const models = state.builtModels(), base = ask.model === '' ? null : models.find((m) => m.id === ask.model) ?? (state.activeModel()?.visible ? state.activeModel() : null) ?? models[0] ?? null;
  const column = base && ask.column && attrOf(base, ask.column) ? ask.column : base?.meta?.field ?? null, m = base && column ? through(base, column) : null, k = m ? classesOf(m) : null;
  const known = !!base?.density && hasDensity(base), own = !known || ask.own, typed = state.project!.settings?.density ?? null, density: Density = own ? (typed && typed > 0 ? typed : null) : 'model';
  const fields: HTMLElement[] = [];
  if (models.length) fields.push(field('Block model for tonnes and grade', select([...models.map((q) => ({ value: q.id, label: q.name })), { value: '', label: 'None, only the volume' }], base?.id ?? '', (v) => { ask.model = v; ask.column = null; again(); })));
  if (base && column && base.attrs.length > 1) fields.push(field('Data', select(columnsOf(base).map((q) => ({ value: q.field, label: q.label })), column, (v) => { ask.column = v; again(); })));
  if (known) fields.push(field('Density', select([{ value: 'model', label: 'From the block model' }, { value: 'own', label: 'One value for everything' }], own ? 'own' : 'model', (v) => { ask.own = v === 'own'; again(); })));
  if (own) {
    const box = h('input', { type: 'number', min: '0', step: 'any', value: typed === null ? '' : String(typed), placeholder: 'For example 2.7' });
    box.addEventListener('change', () => { const v = parseFloat(box.value), p = state.project!; p.settings = { ...p.settings, density: v > 0 ? v : undefined }; state.touch(); again(); });
    fields.push(field('Density, t/m³', box, typed === null ? 'Write yours to see tonnes.' : undefined));
  }
  return { m, k, density, graded: m?.kind === 'grade', unit: m?.meta?.unit ?? '', fields };
}

/** Tonnes of ore and waste in counted ground, and the grade of the ore. Ground without blocks is waste, at the density of the other waste. */
export function oreAndWaste(r: VolumeReport, k: Classes, density: Density, graded: boolean): { ore: number; waste: number; grade: number | null; oreVolume: number } | null {
  const per = density === 'model' ? densityPerClass(r) : r.classes.map(() => density);
  let ore = 0, waste = 0, metal = 0, oreVolume = 0, wasteVolume = 0;
  for (let i = 0; i < r.classes.length; i++) {
    const c = r.classes[i];
    if (c.volume <= 0) continue;
    const d = per[i];
    if (d === null) return null;
    if (i >= k.from) { ore += c.volume * d; oreVolume += c.volume; metal += c.volume * d * (density === 'model' && c.mass > 0 ? c.massMetal / c.mass : c.metal / c.volume); } else { waste += c.volume * d; wasteVolume += c.volume; }
  }
  const rest = typeof density === 'number' ? density : wasteVolume > 0 ? waste / wasteVolume : oreVolume > 0 ? ore / oreVolume : null;
  if (r.missing > 0 && rest !== null) waste += r.missing * rest;
  return { ore, waste, grade: graded && ore > 0 ? metal / ore : null, oreVolume };
}
