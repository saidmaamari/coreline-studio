// What the user will see with the files they have chosen, before anything is imported: where the holes are, how they run, and what colours them.
import { toNumber } from '../core/intervals';
import type { CellValue, Collar, IntervalTable, SurveyStation } from '../core/types';
import { collarsFromIntervals, type FieldKey, type TableKind, type TableMapping } from './mapping';
import type { RawTable } from './parse';

export interface FileMap { raw: RawTable; map: TableMapping }
/** What the project holds already. */
export interface Here { collars: Collar[]; surveys: SurveyStation[]; tables: IntervalTable[] }
/** `ok`: works as it is. `note`: works, and more is possible. `check`: works, but something in the file looks wrong. `need`: this part will not show, or a choice is missing. */
export interface Outlook { tone: 'ok' | 'note' | 'check' | 'need'; title: string; text: string; /** The collar columns could colour whole holes. */ whole?: FileMap }

/** Columns a table cannot do without. */
export const NEEDED: Record<TableKind, FieldKey[]> = { surface: ['x', 'y'], collar: ['holeId', 'x', 'y'], survey: ['holeId', 'depth', 'dip'], assay: ['holeId', 'from', 'to'], lithology: ['holeId', 'from', 'to'], interval: ['holeId', 'from', 'to'], ignore: [] };
/** Columns that add something. */
export const EXTRA: Record<TableKind, FieldKey[]> = { surface: ['z', 'sample'], collar: ['z', 'depth', 'azimuth', 'dip'], survey: ['azimuth'], assay: ['x', 'y', 'z'], lithology: ['x', 'y', 'z'], interval: ['x', 'y', 'z'], ignore: [] };
export const FIELD_NAME: Record<FieldKey, string> = { sample: 'Sample name', holeId: 'Hole ID', x: 'Easting (X)', y: 'Northing (Y)', z: 'Elevation (Z, RL)', depth: 'Depth', azimuth: 'Azimuth', dip: 'Dip', from: 'From', to: 'To' };

export const isSamples = (k: TableKind): boolean => k === 'assay' || k === 'lithology' || k === 'interval';
/** Named longitude and latitude, and small enough to be. */
export const inDegrees = (f: FileMap): boolean => { const { x, y } = f.map.fields; return x !== undefined && y !== undefined && /lon|lat/i.test(`${f.raw.headers[x]} ${f.raw.headers[y]}`) && f.raw.rows.every((r) => Math.abs(toNumber(r[x]) ?? 0) <= 180 && Math.abs(toNumber(r[y]) ?? 0) <= 90); };
export const missingFields = (m: TableMapping): FieldKey[] => NEEDED[m.kind].filter((k) => m.fields[k] === undefined);

const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const list = (a: string[], max = 3) => (a.length > max ? `${a.slice(0, max).join(', ')} and ${(a.length - max).toLocaleString('en-US')} more` : a.join(', '));
const plain = (id: string) => id.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/(^|[a-z])0+(?=\d)/g, '$1');

interface Hole { x: number; y: number; z: boolean; depth: number; turned: boolean; /** Has a dip but no azimuth. */ blind: boolean }

export function outlook(files: FileMap[], here: Here): Outlook[] {
  const out: Outlook[] = [], used = files.filter((f) => f.map.kind !== 'ignore');
  for (const f of files) {
    if (f.map.kind === 'ignore') { out.push({ tone: 'check', title: `${f.raw.source} is left out`, text: 'Its columns were not recognised. If you need it, choose what it holds under "This file holds".' }); continue; }
    const gone = missingFields(f.map);
    if (gone.length) out.push({ tone: 'need', title: `${f.raw.source} needs a column`, text: `Choose the column for ${gone.map((k) => FIELD_NAME[k]).join(', ')}.${f.map.kind === 'collar' && gone.includes('holeId') ? ' If this is a block model, save it as .csv and add it again.' : ''}` });
  }
  const whole = used.filter((f) => !missingFields(f.map).length), ready = whole.filter((f) => f.map.kind !== 'surface');
  for (const f of whole) if (f.map.kind === 'surface') {
    const at = (r: CellValue[], k: FieldKey) => { const i = f.map.fields[k]; return i === undefined ? null : toNumber(r[i]); }, ok = f.raw.rows.filter((r) => at(r, 'x') !== null && at(r, 'y') !== null), lost = f.raw.rows.length - ok.length, cols = f.map.dataColumns.map((i) => f.raw.headers[i]);
    if (!ok.length) { out.push({ tone: 'need', title: `${f.raw.source}: no sample has a place`, text: 'No row has a number for Easting and Northing. Check these columns.' }); continue; }
    out.push({ tone: 'ok', title: `${many(ok.length, 'surface sample')} on the map and in 3D`, text: `${cols.length ? `You can colour them by ${list(cols, 5)}, and make a grid from any number.` : 'They have no values to colour by.'}${f.map.fields.z === undefined ? ' They have no elevation, so they lie on the ground.' : f.map.fields.sample === undefined && /xlsx/i.test(f.raw.source) ? ' If this is a block model, save it as .csv and add it again.' : ''}` });
    if (lost) out.push({ tone: 'check', title: `${many(lost, 'sample')} without coordinates`, text: 'These rows have no number for Easting or Northing and are left out.' });
    if (inDegrees(f)) out.push({ tone: 'ok', title: 'Longitude and latitude', text: 'They are converted to metres when you import them.' });
  }
  if (!ready.length) return out;

  const text = (f: FileMap, r: CellValue[], k: FieldKey) => { const i = f.map.fields[k], v = i === undefined ? null : r[i]; return v === null ? '' : String(v).trim(); };
  const val = (f: FileMap, r: CellValue[], k: FieldKey) => { const i = f.map.fields[k]; return i === undefined ? null : toNumber(r[i]); };

  const known = new Map<string, Hole>(), fresh = new Set<string>(), twice = new Set<string>(), moving = new Set<string>();
  for (const c of here.collars) known.set(c.holeId, { x: c.x, y: c.y, z: true, depth: c.depth, turned: c.azimuth !== null || c.dip !== null, blind: c.azimuth === null });
  let blank = 0;
  for (const f of ready) if (f.map.kind === 'collar') for (const r of f.raw.rows) {
    const id = text(f, r, 'holeId'), x = val(f, r, 'x'), y = val(f, r, 'y');
    if (!id) continue;
    if (x === null || y === null) { blank++; continue; }
    if (fresh.has(id)) twice.add(id);
    fresh.add(id);
    known.set(id, { x, y, z: val(f, r, 'z') !== null, depth: val(f, r, 'depth') ?? 0, turned: val(f, r, 'azimuth') !== null || val(f, r, 'dip') !== null, blind: val(f, r, 'azimuth') === null });
  }
  for (const f of ready) if (isSamples(f.map.kind)) {
    const own = collarsFromIntervals(f.raw, f.map);
    for (const c of own.collars) if (!known.has(c.holeId)) { fresh.add(c.holeId); known.set(c.holeId, { x: c.x, y: c.y, z: f.map.fields.z !== undefined, depth: 0, turned: false, blind: true }); }
    for (const id of own.moving) if (!known.has(id)) moving.add(id);
  }

  // Which holes each file speaks of, and how deep it goes.
  const deepest = new Map<string, number>(), surveyed = new Set(here.surveys.map((s) => s.holeId)), sampled = new Set<string>(), lost = new Map<string, Set<string>>(), about = new Set(fresh);
  // Holes whose dip is known but not which way they lean.
  const aimed = new Set(here.surveys.map((s) => s.holeId));
  const deeper = (id: string, d: number) => { if (d > (deepest.get(id) ?? 0)) deepest.set(id, d); };
  for (const s of here.surveys) deeper(s.holeId, s.depth);
  for (const t of here.tables) for (const r of t.rows) { sampled.add(r.holeId); deeper(r.holeId, r.to); }
  for (const f of ready) if (f.map.kind !== 'collar') for (const r of f.raw.rows) {
    const id = text(f, r, 'holeId'), survey = f.map.kind === 'survey', d = val(f, r, survey ? 'depth' : 'to');
    if (!id || d === null || val(f, r, survey ? 'dip' : 'from') === null) continue;
    if (!known.has(id)) { let s = lost.get(f.raw.source); if (!s) lost.set(f.raw.source, (s = new Set())); s.add(id); continue; }
    about.add(id);
    deeper(id, d);
    if (survey && val(f, r, 'azimuth') !== null) aimed.add(id);
    (survey ? surveyed : sampled).add(id);
  }

  const ids = [...about], n = ids.length;
  if (!n) {
    out.push(moving.size && !here.collars.length
      ? { tone: 'need', title: 'The holes will not show yet', text: 'The coordinates in this file are different on every sample, so they do not say where each hole starts. Add a collar file with Hole ID, Easting and Northing.' }
      : { tone: 'need', title: 'The holes will not show yet', text: ready.some((f) => f.map.kind === 'collar') ? 'No row has a hole name with a number for Easting and Northing. Check these columns.' : 'Nothing says where these holes are. Add a collar file with Hole ID, Easting and Northing, now or later.' });
    if (!here.collars.length) return out;
  } else out.push({ tone: 'ok', title: `${many(n, 'hole')} on the map and in 3D`, text: fresh.size === n ? 'Each one is placed at its collar.' : fresh.size ? `${many(fresh.size, 'new hole')}, and more data for ${many(n - fresh.size, 'hole')} already here.` : 'These files add to holes that are already here.' });

  for (const [source, names] of lost) {
    const near = new Map([...known.keys()].map((k) => [plain(k), k])), miss = [...names], like = miss.find((q) => near.has(plain(q)));
    out.push({ tone: 'need', title: `${many(names.size, 'hole')} in ${source} ${names.size === 1 ? 'has' : 'have'} no collar`, text: `${names.size === 1 ? 'It' : 'They'} will not show until a collar is added: ${list(miss)}.${like ? ` Hole names must match exactly: this file says ${like}, the collars say ${near.get(plain(like))}.` : ''}` });
  }
  if (blank) out.push({ tone: 'check', title: `${many(blank, 'collar')} without coordinates`, text: 'These rows have no number for Easting or Northing and are left out.' });
  if (twice.size) out.push({ tone: 'check', title: `${many(twice.size, 'hole')} listed more than once`, text: `Check the collar file: ${list([...twice])}.` });
  if (!n) return out;

  const holes = ids.map((id) => ({ id, ...known.get(id)! }));
  if (fresh.size && holes.every((q) => Math.abs(q.x) <= 180 && Math.abs(q.y) <= 90) && ready.some((f) => f.map.kind === 'collar' && /lon|lat/i.test(`${f.raw.headers[f.map.fields.x!]} ${f.raw.headers[f.map.fields.y!]}`)))
    out.push({ tone: 'need', title: 'The coordinates are in degrees', text: 'Depths are in metres, so 3D will look wrong with longitude and latitude. Use Easting and Northing in metres, such as UTM.' });

  const flat = holes.filter((q) => !q.z).length;
  if (flat) out.push({ tone: 'note', title: flat === n ? 'All collars at 0 m elevation' : `${many(flat, 'collar')} at 0 m elevation`, text: 'There is no elevation for them. Add an Elevation (Z, RL) column to put them at the right height.' });

  const own = holes.filter((q) => q.depth > 0).length, from = holes.filter((q) => !(q.depth > 0) && (deepest.get(q.id) ?? 0) > 0).length, none = n - own - from;
  if (none) out.push({ tone: 'note', title: none === n ? 'Holes show as points' : `${many(none, 'hole')} ${none === 1 ? 'shows as a point' : 'show as points'}`, text: 'Their length is not known. Add a Depth column to the collars, or any file with depths.' });
  else out.push({ tone: 'ok', title: 'Length', text: from ? `${own ? `From the collar depth, and for ${many(from, 'hole')} from` : 'From'} the deepest sample or survey.` : 'From the depth in the collar file.' });

  if (none < n) {
    const bent = holes.filter((q) => surveyed.has(q.id)).length, straight = holes.filter((q) => !surveyed.has(q.id) && q.turned).length, down = n - bent - straight;
    const parts = [bent ? (n === 1 ? 'The hole follows its survey' : bent === n ? 'All holes follow their survey' : `${bent.toLocaleString('en-US')} of ${n.toLocaleString('en-US')} holes ${bent === 1 ? 'follows its' : 'follow their'} survey`) : '', straight ? `${bent ? many(straight, 'hole') : n === 1 ? 'The hole' : straight === n ? 'All holes' : many(straight, 'hole')} ${straight === 1 ? 'is' : 'are'} straight, using the azimuth and dip of the collar` : '', down ? `${down === n ? (n === 1 ? 'The hole is' : 'All holes are') : `${many(down, 'hole')} ${down === 1 ? 'is' : 'are'}`} drawn straight down` : ''].filter(Boolean).join('. ');
    out.push(down ? { tone: 'note', title: 'Direction', text: `${parts}, because nothing says how they lean. That is right for vertical holes. For the others, add a survey, or Azimuth and Dip in the collar file.` } : { tone: 'ok', title: 'Direction', text: `${parts}.` });
  }

  const north = holes.filter((q) => q.blind && !aimed.has(q.id) && (surveyed.has(q.id) || q.turned)).length;
  if (north) out.push({ tone: 'check', title: `${many(north, 'hole')} without an azimuth`, text: 'Their dip is known but not which way they lean, so they are drawn towards north. Add an Azimuth column to the survey or the collars.' });

  const cols = [...new Set(ready.flatMap((f) => (isSamples(f.map.kind) || f.map.whole ? f.map.dataColumns.map((i) => f.raw.headers[i]) : [])))];
  const offer = ready.find((f) => f.map.kind === 'collar' && !f.map.whole && f.map.dataColumns.length && f.map.fields.depth !== undefined);
  const spare = offer ? ` ${list(offer.map.dataColumns.map((i) => offer.raw.headers[i]))} ${offer.map.dataColumns.length === 1 ? 'is' : 'are'} kept with each hole. If ${offer.map.dataColumns.length === 1 ? 'it describes' : 'they describe'} the whole hole, as in blast holes, you can colour by ${offer.map.dataColumns.length === 1 ? 'it' : 'them'}.` : '';
  const filled = holes.filter((q) => sampled.has(q.id) || (cols.length && q.depth > 0 && ready.some((f) => f.map.whole))).length;
  if (filled && cols.length) out.push({ tone: 'ok', title: 'Colour', text: `By ${list(cols, 5)}.${filled < n ? ` ${many(n - filled, 'hole')} without data ${n - filled === 1 ? 'is' : 'are'} plain grey.` : ''}` });
  else if (!filled) out.push({ tone: 'note', title: 'Holes are plain grey', text: `Add assays to colour them by grade, or logging to colour them by rock.${spare}`, whole: offer });
  return out;
}
