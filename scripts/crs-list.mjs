// Makes src/core/crsList.ts from the EPSG register. To renew it: put `all.json` of the npm package epsg-index
// somewhere and run: node scripts/crs-list.mjs path/to/all.json
import { readFileSync, writeFileSync } from 'node:fs';
import proj4 from 'proj4';

const all = JSON.parse(readFileSync(process.argv[2], 'utf8')), datums = [], areas = [], at = (l, v) => { const i = l.indexOf(v); return i < 0 ? l.push(v) - 1 : i; };
const rows = [], why = {};
const no = (k) => { why[k] = (why[k] ?? 0) + 1; };
for (const v of Object.values(all)) {
  if (v.kind !== 'CRS-PROJCRS' || !v.proj4) continue;
  if (v.unit && v.unit !== 'metre') { no('not metres'); continue; }
  if (!/\+units=m( |$)/.test(v.proj4)) { no('not metres'); continue; }
  if (/nadgrids/.test(v.proj4)) { no('needs a correction file'); continue; }
  if (/^WGS 84 \/ UTM zone/.test(v.name)) { no('written by the app'); continue; }
  const def = v.proj4.replace(/ ?\+(units=m|no_defs|type=crs)\b/g, '').trim();
  const [n, w, s, e] = v.bbox ?? [], lat = (n + s) / 2, lon = w <= e ? (w + e) / 2 : ((w + e + 360) / 2 + 540) % 360 - 180;
  try {
    const p = proj4('WGS84', `${def} +units=m +no_defs`), q = p.forward([lon, lat]), b = p.inverse(q);
    if (!q.every(Number.isFinite) || Math.abs(b[1] - lat) > 1e-6 || Math.abs((b[0] - lon + 540) % 360 - 180) > 1e-6) { no('not drawn right here'); continue; }
  } catch { no('unknown projection'); continue; }
  const parts = def.split(' '), datum = parts.filter((q) => /^\+(ellps|towgs84|datum|a|b|rf|pm)=/.test(q)).join(' '), rest = parts.filter((q) => !/^\+(ellps|towgs84|datum|a|b|rf|pm)=/.test(q)).map((q) => q.slice(1)).join(' ').replace(/^proj=/, '');
  const area = (v.area ?? '').split(' - ')[0].replace(/[.|\n]+$/g, '').replace(/\|/g, ' ').slice(0, 60);
  rows.push([Number(v.code), v.name.replace(/\|/g, ' '), rest, at(datums, datum), at(areas, area)]);
}
rows.sort((a, b) => a[0] - b[0]);
let last = 0;
const text = rows.map(([c, n, r, d, a]) => { const t = `${(c - last).toString(36)}|${n}|${r}|${d.toString(36)}|${a.toString(36)}`; last = c; return t; }).join('\n');
const q = (s) => '`' + s.replace(/[\\`$]/g, (c) => '\\' + c) + '`';
writeFileSync(new URL('../src/core/crsList.ts', import.meta.url), `// Made by scripts/crs-list.mjs from the EPSG Geodetic Parameter Dataset (epsg.org), by way of the npm package epsg-index. Do not edit.
// One system a line: code (steps, base 36) | name | projection | datum | where it is used. The WGS 84 UTM zones are not in it.
export const DATUMS = ${q(datums.join('\n'))};
export const AREAS = ${q(areas.join('\n'))};
export const SYSTEMS = ${q(text)};
`);
console.log(rows.length, 'systems', datums.length, 'datums', areas.length, 'areas', text.length, 'characters', why);
