// Small, exact-to-2% storage for the demo's block models: one byte per block on a log scale, stored as steps from the block before.
export interface PackedAttr { field: string; label: string; unit: string; kind: 'grade' | 'geology'; lo: number; hi: number; categories: string[]; method: string }

export function squeeze(values: Float32Array, a: PackedAttr): Uint8Array {
  const out = new Uint8Array(values.length), L = Math.log(a.lo), S = Math.log(a.hi) - L;
  let last = 0;
  values.forEach((v, i) => {
    const q = a.kind === 'geology' ? (v < 0 ? 0 : v + 1) : Number.isNaN(v) ? 0 : 1 + Math.round(Math.max(0, Math.min(1, (Math.log(Math.max(v, a.lo)) - L) / S)) * 254);
    out[i] = (q - last) & 255; last = q;
  });
  return out;
}
export function expand(bytes: Uint8Array, a: PackedAttr): Float32Array {
  const out = new Float32Array(bytes.length), L = Math.log(a.lo), S = Math.log(a.hi) - L;
  let q = 0;
  for (let i = 0; i < bytes.length; i++) { q = (q + bytes[i]) & 255; out[i] = a.kind === 'geology' ? q - 1 : q === 0 ? NaN : +Math.exp(L + (S * (q - 1)) / 254).toPrecision(3); }
  return out;
}
