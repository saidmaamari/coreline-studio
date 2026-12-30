import { describe, expect, it } from 'vitest';
import { find, fit } from '../src/core/find';

describe('search box', () => {
  it('finds holes without their dashes, spaces and leading zeros', () => {
    expect(fit('rc 12', 'RC-0012')).toBe(0);
    expect(fit('RC-0012', 'RC0012')).toBe(0);
    expect(fit('rc1', 'RC-0012')).toBe(1.5);
    expect(fit('gc', 'RC-0012')).toBeNull();
    expect(fit('100', 'RC100')).toBe(3);
  });
  it('puts the name before the words around it', () => {
    const tools = [{ name: 'Query', also: 'Volume, tonnes and grade' }, { name: 'Volumes', also: 'Volume and grade of every material' }, { name: 'Volume', also: 'Volume of a solid' }, { name: 'Undo' }];
    expect(find('volume', tools, 5).best.map((t) => t.name)).toEqual(['Volume', 'Volumes', 'Query']);
    expect(find('model grade', tools, 5).best).toEqual([]);
  });
  it('counts what is left out', () => {
    const holes = Array.from({ length: 30 }, (_, i) => ({ name: `RC${i}` }));
    expect(find('rc', holes, 7)).toMatchObject({ more: 23, score: 1 });
    expect(find('zz', holes, 7)).toMatchObject({ best: [], more: 0 });
  });
});
