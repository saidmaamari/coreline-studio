import { describe, expect, it } from 'vitest';
import { autoBlockMap, looksLikeBlockModel, openBlockCsv, readBlocks } from '../src/io/blockModel';

// Columns as mine planning software writes them, with made-up values, and enough others to make the file wide.
const HEAD = [...'IJK,XC,YC,ZC,XINC,YINC,ZINC,DENSITY,LITH,OXID,RESCAT,CU,AU,FE,S,AS,ZN,VOLUME,ROCK,REV,PROFIT,PROFIT1,RL,BENCH,TONNES,SLOPEZN,MTYPE,BMNAME,METS'.split(','), ...Array.from({ length: 36 }, (_, i) => `OTHER${i + 1}`)];
function reserveCsv(nx = 12, ny = 10, nz = 6): string {
  const rows = [HEAD.join(',')];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const ore = (i + j + k) % 3 === 0, n = k * ny * nx + j * nx + i, v: Record<string, string | number> = {
      IJK: n, XC: 431002.5 + i * 5, YC: 2620002.5 + j * 5, ZC: 302.5 + k * 5, XINC: 5, YINC: 5, ZINC: 5, DENSITY: 2.7, LITH: 1 + (i % 3), OXID: 1 + (k % 2), RESCAT: 1 + (j % 3), CU: n === 7 ? -99 : ore ? 1.2 : 0.05, VOLUME: 125, TONNES: 337.5,
      PROFIT: ore ? 40.5 : -3.2, PROFIT1: ore ? 100 + i : -(100 + i), RL: 300 - k * 5 - 310, BENCH: 300 + k * 5, MTYPE: ore ? 'HG' : 'WASTE', BMNAME: 'reserve', ROCK: ore ? 0 : 337.5, SLOPEZN: 1 + (i > 5 ? 1 : 0), METS: ore ? 'SUL' : '-',
    };
    rows.push(HEAD.map((h) => v[h] ?? 0.5).join(','));
  }
  return `${rows.join('\n')}\n`;
}

describe('a reserve model with all its columns', () => {
  const f = openBlockCsv(reserveCsv())!, m = autoBlockMap(f), kind = (n: string) => m.attrs.find((a) => f.headers[a.col] === n)?.kind;
  const r = readBlocks(f, m), at = (n: string) => r.attrs.find((a) => f.headers[a.col] === n)!;
  it('knows position, size, density, grades and codes by name', () => {
    expect(looksLikeBlockModel(f)).toBe(true);
    expect([m.x, m.y, m.z, m.dx, m.dy, m.dz, m.density].map((c) => f.headers[c])).toEqual(['XC', 'YC', 'ZC', 'XINC', 'YINC', 'ZINC', 'DENSITY']);
    for (const n of ['CU', 'AU', 'FE', 'S', 'AS', 'ZN', 'PROFIT', 'REV', 'BENCH', 'ROCK']) expect([n, kind(n)]).toEqual([n, 'numeric']);
    for (const n of ['LITH', 'OXID', 'RESCAT', 'MTYPE', 'SLOPEZN', 'BMNAME', 'METS']) expect([n, kind(n)]).toEqual([n, 'categorical']);
    expect([kind('IJK'), kind('VOLUME'), kind('TONNES')]).toEqual([undefined, undefined, undefined]); // worked out from the blocks
    expect([r.grid.nx, r.grid.ny, r.grid.nz, r.grid.dx, r.rows, r.overlaps]).toEqual([12, 10, 6, 5, 720, 0]);
  });
  it('keeps losses and levels below zero, and still empties grades of -99', () => {
    expect(at('PROFIT').values[1]).toBeCloseTo(-3.2, 5);
    expect(at('PROFIT1').values[1]).toBe(-101);
    expect(at('RL').values[0]).toBe(-10);
    expect(at('CU').values[7]).toBeNaN();
    expect(r.negatives).toBe(1);
  });
});
