// Conditions that choose blocks of a model by any of its columns, such as Cu from 0.5 and rock SED.
/** One condition. Numbers use `min` and `max`, both included; codes use `codes`. */
export interface BlockFilter { field: string; min?: number; max?: number; codes?: string[] }
/** The column a condition is about. */
export interface FilterColumn { kind: 'grade' | 'geology'; values: Float32Array; categories: string[] }

/** A condition that asks nothing yet lets every block through. */
export const asks = (f: BlockFilter): boolean => f.min !== undefined || f.max !== undefined || !!f.codes?.length;

/** 1 for every block that meets all conditions, or null when nothing is asked. Blocks without a value never meet one. */
export function passing(n: number, filters: BlockFilter[], column: (field: string) => FilterColumn | null): Uint8Array | null {
  let out: Uint8Array | null = null;
  for (const f of filters) {
    const c = asks(f) ? column(f.field) : null;
    if (!c || c.values.length !== n) continue;
    out ??= new Uint8Array(n).fill(1);
    if (c.kind === 'geology') {
      const keep = c.categories.map((q) => f.codes?.includes(q) ?? true);
      for (let i = 0; i < n; i++) if (!(c.values[i] >= 0 && keep[c.values[i]])) out[i] = 0;
    } else { // blocks are stored in single precision, so the limits are compared in it too: 0.7 is 0.7
      const lo = f.min === undefined ? -Infinity : Math.fround(f.min), hi = f.max === undefined ? Infinity : Math.fround(f.max);
      for (let i = 0; i < n; i++) if (!(c.values[i] >= lo && c.values[i] <= hi)) out[i] = 0;
    }
  }
  return out;
}

/** A condition in words: Cu ≥ 0.5, Cu 0.5 to 1, Rock = SED or VOL. */
export function filterText(f: BlockFilter, label: string): string {
  if (f.codes?.length) return `${label} = ${f.codes.length > 3 ? `${f.codes.slice(0, 2).join(', ')} and ${f.codes.length - 2} more` : f.codes.join(' or ')}`;
  return f.min !== undefined && f.max !== undefined ? `${label} ${f.min} to ${f.max}` : f.min !== undefined ? `${label} ≥ ${f.min}` : `${label} ≤ ${f.max}`;
}
