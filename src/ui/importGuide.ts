// What each kind of file needs and what it gives, in the words of the import window.
import { icon, type IconName } from './icons';
import { h } from './dom';
import type { Outlook } from '../io/outlook';

interface Row { name: string; needs: string; more: string; gives: string }
const GROUPS: { title: string; icon: IconName; note: string; rows: Row[] }[] = [
  { title: 'Drill holes', icon: 'holes', note: 'Only collars are needed. Add the rest if you have it, now or later. Separate files, one Excel workbook with a sheet for each, or one file with everything all work.', rows: [
    { name: 'Collars', needs: 'Hole ID, Easting, Northing', more: 'Elevation, Depth, Azimuth, Dip', gives: 'Where each hole starts, and a straight line for its length' },
    { name: 'Survey', needs: 'Hole ID, Depth, Dip', more: 'Azimuth', gives: 'The real path of holes that lean or bend' },
    { name: 'Assays', needs: 'Hole ID, From, To', more: 'Any grades: Cu, Au, Fe…', gives: 'Holes coloured by grade' },
    { name: 'Logging', needs: 'Hole ID, From, To', more: 'Any codes: rock type, weathering…', gives: 'Holes coloured by rock' },
    { name: 'Geophysics', needs: 'A LAS file, or a table with Hole ID and Depth', more: 'Any readings: gamma, density, calliper…', gives: 'Curves on the hole log. They colour the holes too' },
    { name: 'Core photos', needs: 'JPG or PNG, named with the hole and depths, such as DH001_12.0-15.0.jpg', more: 'Other names work: you fill in the depths', gives: 'Photos beside the hole log, also when printed' },
  ] },
  { title: 'Surface samples', icon: 'samples', note: 'Soil, rock chips and trenches. A trench that has From and To can also go in as a drill hole with a dip of 0.', rows: [
    { name: 'Samples', needs: 'Easting, Northing', more: 'Elevation, sample name, any grades and codes', gives: 'Points coloured by grade, and a grid between them' },
  ] },
  { title: 'Block model', icon: 'blocks', note: 'Any model saved as .csv: reserve, grade control or other. Large files are fine. From Datamine (.dmx), save as CSV first. No drill holes needed.', rows: [
    { name: 'Blocks', needs: 'X, Y, Z of block centres, and one column of data', more: 'Block sizes, density, more grades and codes', gives: 'Blocks in 3D, on maps and sections, with volumes. Density adds tonnes' },
  ] },
  { title: 'Surfaces, solids and maps', icon: 'lines', note: '', rows: [
    { name: 'Shapefile, GeoPackage, KML', needs: 'Points, lines or areas from QGIS, ArcGIS or Google Earth. For a shapefile, choose the .shp, .dbf and .prj together, or a .zip of them', more: '', gives: 'Field maps and outlines in place, and points as collars or samples' },
    { name: 'DUF, DXF, OBJ', needs: 'Lines, surfaces or solids. From Datamine (.dmx), save as DXF first', more: '', gives: 'Pit surfaces and designs, ore outlines and solids' },
    { name: 'GeoTIFF', needs: 'An elevation grid or a picture', more: '', gives: 'The ground surface, or a photo on the map' },
  ] },
];

export function importGuide(): HTMLElement {
  return h('div', { class: 'guide' }, h('table', null,
    h('thead', null, h('tr', null, ...['File', 'Needs', 'Can also have', 'What you see'].map((x) => h('th', { scope: 'col' }, x)))),
    ...GROUPS.map((g) => h('tbody', null,
      h('tr', { class: 'guide-head' }, h('th', { colspan: 4, scope: 'colgroup' }, h('span', null, icon(g.icon, 20), g.title), g.note ? h('span', { class: 'hint' }, g.note) : null)),
      ...g.rows.map((r) => h('tr', null, h('th', { scope: 'row' }, r.name), h('td', { 'data-label': 'Needs' }, r.needs), h('td', { 'data-label': 'Can also have', class: r.more ? '' : 'none' }, r.more), h('td', { 'data-label': 'What you see' }, r.gives))))),
  ), h('div', { class: 'hint' }, 'Your columns can have other names: you check them before anything is added.'));
}

const TONE = { ok: 'Ready', note: 'Could add', check: 'Check', need: 'Missing' } as const;
/** The result of the chosen files, before they are added. */
export function outlookList(lines: Outlook[], useWhole: (l: Outlook) => void): HTMLElement {
  return h('section', { class: 'outlook', 'aria-label': 'What you will see' }, h('h3', null, 'What you will see'),
    h('ul', null, ...lines.map((l) => h('li', { class: l.tone }, h('span', { class: 'tone' }, TONE[l.tone]), h('div', null, h('b', null, l.title), h('span', null, l.text),
      l.whole ? h('button', { class: 'btn small', onclick: () => useWhole(l) }, 'Colour the holes by these') : null)))));
}
