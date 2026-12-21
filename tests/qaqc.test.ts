import { describe, expect, it } from 'vitest';
import { blankCheck, buildQc, classifyType, crmCheck, dupCheck, failedBatches } from '../src/core/qaqc';
import { buildDemoProject, demoQcCsv, DEMO_CRMS } from '../src/demo/synth';
import { parseText } from '../src/io/parse';

describe('qaqc', () => {
  it('classifies QC codes', () => {
    expect(classifyType('STD')).toBe('crm');
    expect(classifyType('OREAS 501d')).toBe('crm');
    expect(classifyType('BLK')).toBe('blank');
    expect(classifyType('PULP DUP')).toBe('pulp-dup');
    expect(classifyType('Coarse reject dup')).toBe('coarse-dup');
    expect(classifyType('FDUP')).toBe('field-dup');
    expect(classifyType('Primary')).toBe('other');
  });
  it('finds the planted problems in the demo QC data', () => {
    const p = buildDemoProject();
    const [t] = parseText('qc.csv', demoQcCsv(p));
    const qc = buildQc(t);
    expect(qc.elements).toEqual(['Cu_pct', 'Au_ppm']);
    for (const c of DEMO_CRMS) { const cert = qc.certs.find((x) => x.name === c.name && x.element === 'Cu_pct')!; cert.value = c.Cu_pct[0]; cert.sd = c.Cu_pct[1]; }
    const fails = DEMO_CRMS.map((c) => crmCheck(qc, c.name, 'Cu_pct').fail).reduce((a, b) => a + b, 0);
    expect(fails).toBeGreaterThanOrEqual(1);
    expect(blankCheck(qc, 'Cu_pct').fails).toBe(1);
    const fd = dupCheck(qc, 'Cu_pct', 'field-dup');
    expect(fd.pairs.length).toBeGreaterThan(20);
    expect(fd.withinPct).toBeGreaterThan(80);
    const fb = failedBatches(qc, 'Cu_pct').map((b) => b.batch);
    expect(fb).toContain('JOB-012');
    expect(fb).toContain('JOB-007');
  });
});
