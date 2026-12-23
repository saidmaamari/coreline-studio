/** Decimals a label needs so that neighbouring lines never read the same. */
export const stepDecimals = (step: number): number => (step < 1 ? Math.min(6, Math.ceil(-Math.log10(step) - 1e-9)) : 0);
