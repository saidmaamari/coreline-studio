import type { IntervalTable } from './types';
import { toNumber } from './intervals';

// Calculated fields: a small, safe formula language (no eval).
// Columns by name (Cu_pct) or in brackets ([Cu ppm]); + - * / ^, parentheses, numbers;
// functions: log10, log, ln, exp, sqrt, abs, min, max, round.

type Node =
  | { t: 'num'; v: number }
  | { t: 'col'; name: string }
  | { t: 'neg'; a: Node }
  | { t: 'bin'; op: '+' | '-' | '*' | '/' | '^'; a: Node; b: Node }
  | { t: 'fn'; name: string; args: Node[] };

const FNS: Record<string, { n: [number, number]; f: (...a: number[]) => number }> = {
  log10: { n: [1, 1], f: Math.log10 },
  log: { n: [1, 1], f: Math.log10 },
  ln: { n: [1, 1], f: Math.log },
  exp: { n: [1, 1], f: Math.exp },
  sqrt: { n: [1, 1], f: Math.sqrt },
  abs: { n: [1, 1], f: Math.abs },
  round: { n: [1, 2], f: (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d },
  min: { n: [2, 9], f: Math.min },
  max: { n: [2, 9], f: Math.max },
};

export class FormulaError extends Error {}

interface Tok { k: 'num' | 'id' | 'op' | '(' | ')' | ','; v: string; at: number }

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
      if (!m) throw new FormulaError(`Bad number at position ${i + 1}`);
      out.push({ k: 'num', v: m[0], at: i }); i += m[0].length; continue;
    }
    if (c === '[') {
      const j = src.indexOf(']', i);
      if (j < 0) throw new FormulaError('Missing ] after a column name');
      out.push({ k: 'id', v: src.slice(i + 1, j).trim(), at: i }); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(src.slice(i))!;
      out.push({ k: 'id', v: m[0], at: i }); i += m[0].length; continue;
    }
    if ('+-*/^'.includes(c)) { out.push({ k: 'op', v: c, at: i }); i++; continue; }
    if (c === '(' || c === ')' || c === ',') { out.push({ k: c, v: c, at: i }); i++; continue; }
    throw new FormulaError(`Unexpected "${c}" at position ${i + 1}`);
  }
  return out;
}

export function parseFormula(src: string): Node {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const expect = (k: Tok['k']) => { const t = toks[p]; if (!t || t.k !== k) throw new FormulaError(`Expected "${k}"${t ? ` at position ${t.at + 1}` : ' at the end'}`); p++; return t; };
  const expr = (): Node => {
    let a = term();
    while (peek()?.k === 'op' && (peek().v === '+' || peek().v === '-')) { const op = toks[p++].v as '+' | '-'; a = { t: 'bin', op, a, b: term() }; }
    return a;
  };
  const term = (): Node => {
    let a = unary();
    while (peek()?.k === 'op' && (peek().v === '*' || peek().v === '/')) { const op = toks[p++].v as '*' | '/'; a = { t: 'bin', op, a, b: unary() }; }
    return a;
  };
  const unary = (): Node => {
    if (peek()?.k === 'op' && (peek().v === '-' || peek().v === '+')) { const neg = toks[p++].v === '-'; const a = unary(); return neg ? { t: 'neg', a } : a; }
    return power();
  };
  const power = (): Node => {
    const a = atom();
    if (peek()?.k === 'op' && peek().v === '^') { p++; return { t: 'bin', op: '^', a, b: unary() }; }
    return a;
  };
  const atom = (): Node => {
    const t = peek();
    if (!t) throw new FormulaError('The formula ends too early');
    if (t.k === 'num') { p++; return { t: 'num', v: parseFloat(t.v) }; }
    if (t.k === '(') { p++; const e = expr(); expect(')'); return e; }
    if (t.k === 'id') {
      p++;
      if (peek()?.k === '(') {
        const name = t.v.toLowerCase();
        const fn = FNS[name];
        if (!fn) throw new FormulaError(`Unknown function "${t.v}". Available: ${Object.keys(FNS).join(', ')}`);
        p++;
        const args: Node[] = [];
        if (peek()?.k !== ')') { args.push(expr()); while (peek()?.k === ',') { p++; args.push(expr()); } }
        expect(')');
        if (args.length < fn.n[0] || args.length > fn.n[1]) throw new FormulaError(`${name} takes ${fn.n[0] === fn.n[1] ? fn.n[0] : `${fn.n[0]} to ${fn.n[1]}`} value(s)`);
        return { t: 'fn', name, args };
      }
      return { t: 'col', name: t.v };
    }
    throw new FormulaError(`Unexpected "${t.v}" at position ${t.at + 1}`);
  };
  const tree = expr();
  if (p < toks.length) throw new FormulaError(`Unexpected "${toks[p].v}" at position ${toks[p].at + 1}`);
  return tree;
}

/** Column names a formula uses. */
export function formulaColumns(n: Node, out = new Set<string>()): Set<string> {
  if (n.t === 'col') out.add(n.name);
  else if (n.t === 'neg') formulaColumns(n.a, out);
  else if (n.t === 'bin') { formulaColumns(n.a, out); formulaColumns(n.b, out); }
  else if (n.t === 'fn') n.args.forEach((a) => formulaColumns(a, out));
  return out;
}

/** Compile to a function of a value getter. Missing values give NaN. */
export function compileFormula(src: string, available: string[]): (get: (col: string) => number | null) => number {
  const tree = parseFormula(src);
  const lookup = new Map(available.map((c) => [c.toLowerCase(), c]));
  for (const c of formulaColumns(tree)) {
    if (!lookup.has(c.toLowerCase())) throw new FormulaError(`No column called "${c}". Columns: ${available.join(', ')}`);
  }
  const ev = (n: Node, get: (col: string) => number | null): number => {
    switch (n.t) {
      case 'num': return n.v;
      case 'col': { const v = get(lookup.get(n.name.toLowerCase())!); return v === null ? NaN : v; }
      case 'neg': return -ev(n.a, get);
      case 'bin': {
        const a = ev(n.a, get), b = ev(n.b, get);
        return n.op === '+' ? a + b : n.op === '-' ? a - b : n.op === '*' ? a * b : n.op === '/' ? a / b : a ** b;
      }
      case 'fn': return FNS[n.name].f(...n.args.map((x) => ev(x, get)));
    }
  };
  return (get) => ev(tree, get);
}

/**
 * Copper-equivalent factor for gold: CuEq % = Cu % + factor x Au g/t.
 * 1 % Cu in a tonne = 10 kg = 22.046 lb; 1 g/t Au = 1 g = 1/31.1035 troy oz.
 */
export function cuEqGoldFactor(cuPricePerLb: number, auPricePerOz: number, cuRecovery: number, auRecovery: number): number {
  return ((auPricePerOz / 31.1035) * auRecovery) / (22.0462 * cuPricePerLb * cuRecovery);
}


/** Compute (or recompute) a calculated column on every row of its table. Returns how many rows got a value. */
export function applyFormula(t: IntervalTable, column: string, formula: string): number {
  const sources = t.columns.filter((c) => c.name !== column).map((c) => c.name);
  const f = compileFormula(formula, sources);
  let n = 0;
  for (const r of t.rows) {
    const v = f((c) => toNumber(r.values[c] ?? null));
    if (Number.isFinite(v)) { r.values[column] = Math.round(v * 1e6) / 1e6; n++; } else r.values[column] = null;
  }
  return n;
}

/** Recompute every calculated column of a table (after the source data was edited). */
export function recomputeFormulas(t: IntervalTable): void {
  for (const c of t.columns) if (c.formula) { try { applyFormula(t, c.name, c.formula); } catch { /* keep old values if a source column was removed */ } }
}
