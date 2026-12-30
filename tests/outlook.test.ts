// What the import window promises, and that the import can keep it.
import { describe, expect, it } from 'vitest';
import { autoMap, buildCollars, collarsFromIntervals, wholeHoles } from '../src/io/mapping';
import { outlook, type FileMap, type Here } from '../src/io/outlook';
import { parseText } from '../src/io/parse';

const file = (name: string, text: string): FileMap => { const raw = parseText(name, text)[0]; return { raw, map: autoMap(raw) }; };
const none: Here = { collars: [], surveys: [], tables: [] };
const find = (o: ReturnType<typeof outlook>, re: RegExp) => o.find((l) => re.test(`${l.title} ${l.text}`));
const full = file('collars.csv', 'HoleID,Easting,Northing,RL,Depth,Azimuth,Dip\nA1,1000,2000,300,50,90,-60\nA2,1010,2000,300,60,90,-60\n');
const bare = file('collars.csv', 'HoleID,Easting,Northing\nA1,1000,2000\nA2,1010,2000\n');
const assays = file('assays.csv', 'HoleID,From,To,Cu_pct\nA1,0,10,0.5\nA1,10,20,0.7\nA2,0,15,0.2\n');

describe('what the user will see', () => {
  it('collars alone: placed, straight and grey, with nothing in the way', () => {
    const o = outlook([full], none);
    expect(find(o, /2 holes on the map/)!.tone).toBe('ok');
    expect(find(o, /azimuth and dip of the collar/)!.tone).toBe('ok');
    expect(find(o, /plain grey/)!.tone).toBe('note');
    expect(o.some((l) => l.tone === 'need')).toBe(false);
  });
  it('only hole ID, X and Y: points at 0 m', () => {
    const o = outlook([bare], none);
    expect(find(o, /show as points/)).toBeTruthy();
    expect(find(o, /0 m elevation/)).toBeTruthy();
    expect(find(o, /Direction/)).toBeUndefined();
  });
  it('samples give the length and the colour; without a survey the holes go straight down', () => {
    const o = outlook([bare, assays], none);
    expect(find(o, /deepest sample/)).toBeTruthy();
    expect(find(o, /straight down/)!.tone).toBe('note');
    expect(find(o, /^Colour By Cu_pct\.$/)!.tone).toBe('ok');
  });
  it('a survey bends only the holes it lists', () => {
    const o = outlook([full, file('survey.csv', 'HoleID,Depth,Azimuth,Dip\nA1,0,90,-60\nA1,50,92,-58\n')], none);
    expect(find(o, /1 of 2 holes follows its survey/)!.text).toMatch(/1 hole is straight/);
  });
  it('says when holes lean north only because no azimuth is known', () => {
    const dips = file('survey.csv', 'HoleID,Depth,Dip\nA1,0,-60\nA1,50,-50\n');
    expect(find(outlook([bare, dips], none), /1 hole without an azimuth/)!.tone).toBe('check');
    expect(find(outlook([full, dips], none), /without an azimuth/)).toBeUndefined(); // the collar has it
  });
  it('samples alone say what is missing', () => {
    expect(outlook([assays], none)).toEqual([expect.objectContaining({ tone: 'need', text: expect.stringMatching(/collar file/) })]);
  });
  it('hole names written another way are pointed out', () => {
    const o = outlook([full, file('assays.csv', 'HoleID,From,To,Cu_pct\nA-01,0,10,0.5\nA2,0,10,0.5\n')], none);
    expect(find(o, /no collar/)!.text).toMatch(/this file says A-01, the collars say A1/);
  });
  it('samples added to a project join the holes that are there', () => {
    const o = outlook([assays], { ...none, collars: buildCollars(full.raw, full.map).collars });
    expect(find(o, /2 holes on the map/)!.text).toMatch(/already here/);
    expect(o.some((l) => l.tone === 'need')).toBe(false);
  });
  it('a file it cannot place, a missing column and degrees are explained', () => {
    expect(outlook([file('x.csv', 'Name,Colour\na,b\n')], none)[0].title).toMatch(/left out/);
    expect(outlook([file('blocks.xlsx', 'X,Y,Z,Cu\n1,2,3,4\n')], none)[0].text).toMatch(/colour them by Cu.*block model/);
    expect(find(outlook([file('c.csv', 'HoleID,Longitude,Latitude,Depth\nA,56.5,23.1,50\n')], none), /degrees/)).toBeTruthy();
  });
});

describe('one file with everything', () => {
  it('takes the collar from samples that repeat it', () => {
    const f = file('all.csv', 'HoleID,East,North,RL,From,To,Cu\nA1,1000,2000,300,0,10,1\nA1,1000,2000,300,10,20,2\n');
    expect(f.map.dataColumns.map((i) => f.raw.headers[i])).toEqual(['Cu']);
    expect(collarsFromIntervals(f.raw, f.map).collars).toEqual([expect.objectContaining({ holeId: 'A1', x: 1000, y: 2000, z: 300 })]);
    expect(find(outlook([f], none), /1 hole on the map/)).toBeTruthy();
  });
  it('works the collar back from sample middles in a vertical hole', () => {
    const f = file('all.csv', 'HoleID,X,Y,Z,From,To,Cu\nA1,1000,2000,295,0,10,1\nA1,1000,2000,285,10,20,2\n');
    expect(collarsFromIntervals(f.raw, f.map).collars[0].z).toBe(300);
  });
  it('does not take sample positions along an inclined hole for collars', () => {
    const f = file('all.csv', 'HoleID,X,Y,Z,From,To,Cu\nA1,1000,2000,295,0,10,1\nA1,1005,2000,287,10,20,2\n');
    expect(collarsFromIntervals(f.raw, f.map)).toEqual({ collars: [], moving: ['A1'] });
    expect(outlook([f], none)[0].text).toMatch(/different on every sample/);
  });
  it('leaves a lone Y (yttrium) as data', () => {
    const f = file('assays.csv', 'HoleID,From,To,Y,Zr\nA1,0,10,20,100\n');
    expect(f.map.fields.y).toBeUndefined();
    expect(f.map.dataColumns).toHaveLength(2);
  });
});

describe('one value per hole', () => {
  const blast = file('blast.csv', 'HoleID,X,Y,Z,Depth,Cu_pct,Rock\nB1,0,0,400,10,0.5,ORE\nB2,5,0,400,0,0.1,WST\n');
  it('is offered, and colours the hole from top to bottom once chosen', () => {
    expect(find(outlook([blast], none), /blast holes/)!.whole).toBe(blast);
    const t = wholeHoles(blast.map, blast.raw, buildCollars(blast.raw, blast.map).collars, 't');
    expect(t.rows).toEqual([{ holeId: 'B1', from: 0, to: 10, values: { Cu_pct: 0.5, Rock: 'ORE' } }]); // a hole of unknown length gets no made-up sample
    expect(t.columns.map((c) => c.kind)).toEqual(['numeric', 'categorical']);
    expect(find(outlook([{ ...blast, map: { ...blast.map, whole: true } }], none), /By Cu_pct, Rock/)).toBeTruthy();
  });
});
