import { describe, expect, it } from 'vitest';
import { compileFormula, cuEqGoldFactor, FormulaError } from '../src/core/formula';
import { alphaBetaToNormal, normalToAlphaBeta, normalToDip, dipToNormal, poleXY, meanPlane } from '../src/core/structures';

describe('formulas', () => {
  const get = (v: Record<string, number | null>) => (c: string) => v[c] ?? null;
  it('evaluates arithmetic, precedence, functions and bracketed names', () => {
    const f = compileFormula('Cu_pct + 0.5 * [Au ppm] ^ 2 - max(1, 2) / 4', ['Cu_pct', 'Au ppm']);
    expect(f(get({ Cu_pct: 1, 'Au ppm': 2 }))).toBeCloseTo(1 + 0.5 * 4 - 0.5);
    expect(compileFormula('-2^2', [])(get({}))).toBe(-4);
    expect(compileFormula('log10(cu*1000)', ['Cu'])(get({ Cu: 0.1 }))).toBeCloseTo(2);
  });
  it('matches column names regardless of case and gives NaN for missing values', () => {
    const f = compileFormula('cu_PCT / au_ppm', ['Cu_pct', 'Au_ppm']);
    expect(Number.isNaN(f(get({ Cu_pct: 1, Au_ppm: null })))).toBe(true);
  });
  it('rejects unknown columns, functions and broken syntax with clear messages', () => {
    expect(() => compileFormula('Zn + 1', ['Cu'])).toThrow(/No column called "Zn"/);
    expect(() => compileFormula('foo(Cu)', ['Cu'])).toThrow(/Unknown function/);
    expect(() => compileFormula('(Cu + 1', ['Cu'])).toThrow(FormulaError);
    expect(() => compileFormula('Cu +', ['Cu'])).toThrow(FormulaError);
  });
  it('computes a sensible copper-equivalent factor for gold', () => {
    // $4/lb Cu, $2000/oz Au, equal recoveries: 1 g/t Au is worth about 0.73 % Cu.
    expect(cuEqGoldFactor(4, 2000, 1, 1)).toBeCloseTo(0.729, 2);
  });
});

describe('oriented core', () => {
  const axis = (az: number, dip: number): [number, number, number] => {
    const a = (az * Math.PI) / 180, d = (dip * Math.PI) / 180;
    return [Math.cos(d) * Math.sin(a), Math.cos(d) * Math.cos(a), -Math.sin(d)];
  };
  it('a plane at right angles to a hole dipping 60° north dips 30° south', () => {
    const n = alphaBetaToNormal(axis(0, 60), 90, 0)!;
    const o = normalToDip(n);
    expect(o.dip).toBeCloseTo(30, 4);
    expect(o.dipDir).toBeCloseTo(180, 4);
  });
  it('round-trips true orientations through alpha/beta for many hole and plane orientations', () => {
    for (const [haz, hdip] of [[0, 60], [135, 55], [270, 75], [45, 45]])
      for (const [dip, dd] of [[65, 135], [80, 45], [20, 300], [45, 0]]) {
        const ab = normalToAlphaBeta(axis(haz, hdip), dipToNormal(dip, dd))!;
        const o = normalToDip(alphaBetaToNormal(axis(haz, hdip), ab.alpha, ab.beta)!);
        expect(o.dip).toBeCloseTo(dip, 3);
        expect(((o.dipDir - dd + 540) % 360) - 180).toBeCloseTo(0, 3);
      }
  });
  it('cannot orient beta in a vertical hole', () => {
    expect(alphaBetaToNormal([0, 0, -1], 40, 120)).toBeNull();
  });
  it('places poles on the stereonet and averages a set', () => {
    const [x, y] = poleXY(90, 90); // vertical plane dipping east: pole plunges 0 toward west, on the rim
    expect(Math.hypot(x, y)).toBeCloseTo(1, 4);
    expect(x).toBeLessThan(-0.99);
    const m = meanPlane([{ normal: dipToNormal(60, 130) }, { normal: dipToNormal(70, 140) }])!;
    expect(m.dip).toBeCloseTo(65, 0);
    expect(m.dipDir).toBeGreaterThan(130);
    expect(m.dipDir).toBeLessThan(140);
  });
});
