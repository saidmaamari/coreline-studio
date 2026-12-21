import type { RampName } from './types';

export type RGB = [number, number, number];

const RAMPS: Record<RampName, RGB[]> = {
  // Classic exploration "rainbow" grade ramp: blue → cyan → green → yellow → orange → red → magenta
  geo: [
    [40, 70, 200],
    [0, 175, 220],
    [40, 190, 90],
    [235, 220, 40],
    [250, 150, 20],
    [225, 35, 35],
    [200, 30, 190],
  ],
  turbo: [
    [48, 18, 59],
    [70, 107, 227],
    [40, 187, 236],
    [49, 242, 153],
    [162, 252, 60],
    [237, 208, 58],
    [251, 128, 34],
    [208, 47, 5],
    [122, 4, 3],
  ],
  viridis: [
    [68, 1, 84],
    [65, 68, 135],
    [42, 120, 142],
    [34, 168, 132],
    [122, 209, 81],
    [253, 231, 37],
  ],
  heat: [
    [255, 255, 204],
    [254, 217, 118],
    [253, 141, 60],
    [227, 26, 28],
    [128, 0, 38],
  ],
  grey: [
    [30, 30, 30],
    [235, 235, 235],
  ],
};

export const RAMP_NAMES: RampName[] = ['geo', 'turbo', 'viridis', 'heat', 'grey'];

export function rampColor(ramp: RampName, t: number): RGB {
  const stops = RAMPS[ramp];
  const tt = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0));
  const f = tt * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(f));
  const u = f - i;
  const a = stops[i];
  const b = stops[i + 1];
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
}

export function normalise(v: number, min: number, max: number, log: boolean): number {
  if (log) {
    const lo = Math.log10(Math.max(min, 1e-6));
    const hi = Math.log10(Math.max(max, 1e-6 * 10));
    return (Math.log10(Math.max(v, 1e-6)) - lo) / (hi - lo || 1);
  }
  return (v - min) / (max - min || 1);
}

export function rgbToHex([r, g, b]: RGB): string {
  const h = (n: number) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

export function hexToRgb(hex: string): RGB {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Geology-flavoured categorical palette (distinct, readable on dark backgrounds)
const CAT_PALETTE = [
  '#e6a23c', '#4fa3e0', '#d9534f', '#5cb85c', '#9b6fd6', '#f0e06a', '#35c0b5', '#e57ab8',
  '#a0785a', '#8fb3c9', '#c4d96b', '#ff8c5a', '#6a7fdb', '#b5b5b5', '#7bd389', '#d4a5ff',
];

// Common lithology codes → conventional colours
const LITH_HINTS: [RegExp, string][] = [
  [/^(ovb|ob|over|cover|alluv|soil|grav|tcov|q)/i, '#d9c89e'],
  [/(sand|sst)/i, '#f2d98c'],
  [/(lime|lst|carb|marb)/i, '#9fd3f0'],
  [/(shale|sh\b|mud|silt|slst)/i, '#8a8f99'],
  [/(and|volc|basalt|bas\b|lav)/i, '#4f8f5a'],
  [/(gab|ultra|serp|perid|harz|dun)/i, '#2f6b4f'],
  [/(gran|grd|felsic)/i, '#f0a7a0'],
  [/(dio|porph|qfp|fp\b|intr)/i, '#e07b53'],
  [/(bx|brec)/i, '#c9469c'],
  [/(dyk|dyke|dike|mafic)/i, '#3a3f58'],
  [/(qtz|quartz|vein|qv)/i, '#f5f5f5'],
  [/(fault|shear|gouge)/i, '#d62f2f'],
  [/(oxid|ox\b|leach|goss|lat)/i, '#c0703a'],
  [/(sulph|sulf|massive|ms\b|vms)/i, '#d4b02a'],
];

export function defaultCategoryColor(value: string, index: number): string {
  for (const [re, c] of LITH_HINTS) if (re.test(value)) return c;
  return CAT_PALETTE[index % CAT_PALETTE.length];
}

export function rampCss(ramp: RampName, steps = 12): string {
  const parts: string[] = [];
  for (let i = 0; i <= steps; i++) parts.push(`${rgbToHex(rampColor(ramp, i / steps))} ${((i / steps) * 100).toFixed(0)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}
