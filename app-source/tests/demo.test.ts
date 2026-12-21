import { it, expect } from 'vitest';
import { buildDemoProject } from '../src/demo/synth';
import { validateProject } from '../src/core/validate';
it('demo validates cleanly', () => {
  const issues = validateProject(buildDemoProject()).filter((i) => i.severity !== 'info');
  console.log(issues.slice(0, 5));
  expect(issues.length).toBe(0);
});
