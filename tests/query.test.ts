import { describe, expect, it } from 'vitest';
import type { VolumeReport } from '../src/core/mine';
import { answerFrom, metalIn } from '../src/ui/queryPanel';

const cls = (volume: number, density: number, grade: number) => ({ volume, mass: volume * density, metal: volume * grade, massMetal: volume * density * grade, massVolume: density ? volume : 0 });
const report = (d: number[]) => ({ classes: [cls(1000, d[0], 0.1), cls(200, d[1], 0.5), cls(100, d[2], 2)], total: 1500, missing: 200 }) as unknown as VolumeReport;
const k = { names: ['Waste', 'Low', 'High'], colors: ['#1', '#2', '#3'], order: [2, 1, 0], from: 1, total: 'All above 0.3' };

describe('Query', () => {
  it('uses one density for everything', () => {
    const { lines, held } = answerFrom(report([0, 0, 0]), k, 2.5, true, '%'), [high, , , ore, all] = lines;
    expect(high.tonnes).toBeCloseTo(250);
    expect(ore.volume).toBeCloseTo(300);
    expect(ore.tonnes).toBeCloseTo(750);
    expect(ore.grade).toBeCloseTo(1);
    expect(all.tonnes).toBeCloseTo(3250);
    expect(held).toMatch(/^8 t|^7\.5 t/);
  });
  it("weights grade by tonnes with the model's own density", () => {
    const [, , , ore] = answerFrom(report([2, 2.5, 4]), k, 'model', true, '%').lines;
    expect(ore.tonnes).toBeCloseTo(900);
    expect(ore.grade).toBeCloseTo((500 * 0.5 + 400 * 2) / 900);
  });
  it('leaves tonnes and metal empty without a density', () => {
    const a = answerFrom(report([0, 0, 0]), k, null, true, '%');
    expect(a.lines.every((l) => l.tonnes === null)).toBe(true);
    expect(a.held).toBeNull();
    expect(a.lines[3].grade).toBeCloseTo(1);
  });
  it('gives metal only for units it knows', () => {
    expect(metalIn(1000, 2, '%')).toBe('20 t');
    expect(metalIn(31103.4768, 1, 'g/t')).toBe('31 kg (1,000 oz)');
    expect(metalIn(1000, 2, '')).toBeNull();
  });
});
