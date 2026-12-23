import { expect, it } from 'vitest';
import type { ModelResult } from '../src/model/engine';
import { packed, reopen, type ModelAttr } from '../src/models';
import type { ModelEntry } from '../src/state';
import { deserialiseProject, emptyProject, serialiseProject } from '../src/store/db';

const grid = { ox: 0, oy: 0, oz: 0, nx: 1, ny: 1, nz: 2, dx: 1, dy: 1, dz: 1 };
const attr = (field: string, v: number): ModelAttr => ({ kind: 'grade', meta: { field, label: field, unit: '%', sg: 0, method: '' }, result: { kind: 'grade', grid, values: Float32Array.of(v, v), meshes: [], variogram: null, elapsedMs: 0, categories: [], proportions: [] } as ModelResult });
const entry = (attrs: ModelAttr[], shown = attrs[0]): ModelEntry => ({ id: 'm', name: 'M', kind: shown.kind, visible: true, attrs, result: shown.result, meta: shown.meta, settings: null, summary: '' });

it('stores a model so that the one-column version can still open it', () => {
  const m = structuredClone(packed(entry([attr('assays::Cu', 1), attr('assays::Au', 2)])));
  expect(m.result?.values[0]).toBe(1);
  expect(m.meta?.field).toBe('assays::Cu');
  expect(m.result === m.attrs[0].result).toBe(true); // held once, not twice
  expect(reopen(m).attrs).toHaveLength(2);
});

it('gives the one-column version a column from the holes, and remembers which one was on screen', () => {
  const rqd = attr('model::RQD', 80), m = structuredClone(packed(entry([attr('assays::Cu', 1), rqd], rqd)));
  expect(m.meta?.field).toBe('assays::Cu');
  expect(reopen(m).meta?.field).toBe('model::RQD');
});

it('takes over a column that the one-column version built again', () => {
  const m = structuredClone(packed(entry([attr('assays::Cu', 1), attr('assays::Au', 2)])));
  m.result = attr('assays::Cu', 9).result;
  expect(reopen(m).attrs.map((a) => a.result.values[0])).toEqual([9, 2]);
});

it('writes each column once to a project file and reads it back', async () => {
  const p = emptyProject('P');
  p.models = [packed(entry([attr('assays::Cu', 1), attr('assays::Au', 2)]))];
  const blob = serialiseProject(p), text = await blob.text();
  expect(text.match(/"__ta"/g)).toHaveLength(2);
  const back = await deserialiseProject(new File([blob], 'p.json')), m = reopen(back.models![0] as ModelEntry);
  expect(m.attrs.map((a) => a.result.values[0])).toEqual([1, 2]);
  expect(m.meta?.field).toBe('assays::Cu');
});
