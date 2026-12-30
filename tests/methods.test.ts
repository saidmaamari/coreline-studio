import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Pen } from '../src/layout/draw';
import { layDoc, wrap } from '../src/ui/docPages';
import type { Part } from '../src/views/methods';

vi.stubGlobal('window', globalThis);
const drawn: { s: string; y: number }[] = [];
const pen = { width: (s: string, size: number) => s.length * size * 0.2, text: (s: string, _x: number, y: number) => { drawn.push({ s, y }); }, line: () => {}, rect: () => {}, clip: (s: string) => s } as unknown as Pen;

describe('written pages', () => {
  it('wraps words to a width and keeps every one', () => {
    const lines = wrap(pen, 'one two three four five six seven', 10, 20);
    expect(lines.join(' ')).toBe('one two three four five six seven');
    expect(Math.max(...lines.map((l) => pen.width(l, 10)))).toBeLessThanOrEqual(20);
  });
  it('breaks a long report over pages, loses nothing and stays on the paper', () => {
    const parts: Part[] = [{ kind: 'title', text: 'Report' }, { kind: 'head', text: 'Settings' }, { kind: 'facts', rows: Array.from({ length: 90 }, (_, i): [string, string] => [`Key${i}`, `Val${i}`]) }, { kind: 'table', head: ['A', 'B'], rows: Array.from({ length: 80 }, (_, i) => [`a${i}`, `b${i}`]) }];
    const pages = layDoc(pen, parts);
    expect(pages.length).toBeGreaterThan(1);
    drawn.length = 0;
    pages.forEach((p) => p.forEach((f) => f()));
    const said = new Set(drawn.map((d) => d.s));
    for (let i = 0; i < 90; i++) expect(said.has(`Val${i}`)).toBe(true);
    for (let i = 0; i < 80; i++) expect(said.has(`b${i}`)).toBe(true);
    expect(Math.max(...drawn.map((d) => d.y))).toBeLessThan(297 - 10);
  });
});

describe('lessons', () => {
  it('point only at tools that exist, on the tab where they are', async () => {
    const { LESSONS } = await import('../src/ui/lessons');
    const main = readFileSync('src/main.ts', 'utf8');
    for (const l of LESSONS) for (const s of l.steps) {
      const id = s.at?.match(/data-tool="([^"]+)"/)?.[1];
      if (!id) continue;
      expect(s.tab, `${l.id}: ${id} has a tab`).toBeTruthy();
      const found = id.startsWith('data-') ? main.includes(`dataTool('${id.slice(5)}'`) : main.includes(`{ id: '${id}'`);
      expect(found, `${l.id}: ${id}`).toBe(true);
    }
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
  });
});
