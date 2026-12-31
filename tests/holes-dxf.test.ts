import DxfParser from 'dxf-parser';
import { describe, expect, it } from 'vitest';
import { holesDxf, letterHeight } from '../src/io/holesDxf';
import { linesFromEntities } from '../src/io/layers';
import { holeFiles } from '../src/ui/holeExport';
import type { PlannedHole } from '../src/core/types';

const hole = (v: Partial<PlannedHole>): PlannedHole => ({ id: v.name ?? '1', name: 'PH-1', x: 431600, y: 2620600, z: 420, depth: 100, azimuth: 90, dip: -60, type: 'RC', color: '#fff', ...v });
const holes = [hole({}), hole({ name: 'PH-2', x: 431650, dip: -90, azimuth: 0, depth: 30 }), hole({ name: 'حفرة', y: 2620650, azimuth: 225, dip: -45, type: 'Blast hole' })];
const read = (t: string) => new DxfParser().parseSync(t) as any;

describe('planned holes for Deswik', () => {
  it('draws each hole in 3D from its collar to its toe', () => {
    const d = read(holesDxf(holes, '3d')), l = linesFromEntities(d.entities, 'a.dxf'), p = [...l.xyz].map((v) => +v.toFixed(2));
    expect(l.starts.length - 1).toBe(3);
    expect(p.slice(0, 6)).toEqual([431600, 2620600, 420, 431650, 2620600, 333.4]); // 100 m at 60° to the east
    expect(p.slice(6, 12)).toEqual([431650, 2620600, 420, 431650, 2620600, 390]);
    expect(p.slice(15)).toEqual([431550, 2620600, 349.29]); // 225°: to the south-west
    expect(l.groupNames).toEqual(['HOLES_RC', 'HOLES_BLAST_HOLE']);
  });
  it('carries name, depth, azimuth and dip with the hole', () => {
    const t = holesDxf(holes, '3d').replace(/\r\n/g, '|');
    expect(t).toContain('|1001|HOLEID|1000|PH-1|1001|DEPTH|1040|100|1001|AZIMUTH|1040|90|1001|DIP|1040|-60|1001|COLLAR_RL|1040|420|1001|TYPE|1000|RC|');
    expect(holesDxf(holes, '3d', 'positive').replace(/\r\n/g, '|')).toContain('|DIP|1040|60|');
    expect(t).toContain('\\U+062D');
  });
  it('draws the plan flat, with the numbers in words', () => {
    const d = read(holesDxf(holes, 'plan')), words = d.entities.filter((e: any) => e.type === 'TEXT').map((e: any) => e.text);
    expect(words.slice(0, 4)).toEqual(['PH-1', 'RL 420.0', '100 m', 'Az 90, dip -60']);
    expect(d.entities.filter((e: any) => e.type === 'CIRCLE')).toHaveLength(3);
    const z = d.entities.flatMap((e: any) => [...(e.vertices ?? []), e.center, e.startPoint].filter(Boolean).map((q: any) => q.z));
    expect(new Set(z)).toEqual(new Set([0]));
    expect(d.entities.filter((e: any) => e.type === 'POLYLINE')).toHaveLength(2); // a vertical hole is only its circle
  });
  it('keeps letters smaller than the space between holes', () => {
    expect(letterHeight([hole({})])).toBe(2);
    expect(letterHeight([hole({}), hole({ x: 431605 })]) * 9).toBeLessThan(5);
  });
  it('makes only the files asked for', () => {
    expect(holeFiles(holes, new Set(['3d', 'plan', 'csv']), 'negative', 'Holes: A').map((f) => f[0])).toEqual(['Holes A 3D.dxf', 'Holes A 2D plan.dxf', 'Holes A collar.csv', 'Holes A survey.csv']);
    expect(holeFiles(holes, new Set(['plan']), 'negative', 'A')).toHaveLength(1);
  });
});
