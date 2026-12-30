import { describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import { crsOfWkt, esriWkt, perKind, polygons, readGeoPackage, readGis, readKml, readShapefile, settle, shapefileZip, shortNames, toLonLat, writeGeoPackage, writeKml, writeShapefile, type GisSet } from '../src/io/gis';
import { columnsOf, SqliteFile, writeSqlite } from '../src/io/sqlite';
import { projector, transformer } from '../src/core/crs';

const UTM = 'EPSG:32640';
const points: GisSet = { name: 'Soil samples', crs: UTM, features: [
  { kind: 'point', parts: [[450000.5, 2600000.25, 512.5]], values: { Sample: 'S-001', Au_ppb: 12.5, Note: 'عينة تربة' } },
  { kind: 'point', parts: [[450100, 2600100, 515]], values: { Sample: 'S-002', Au_ppb: null, Note: null } },
] };
const lines: GisSet = { name: 'Veins', crs: UTM, features: [{ kind: 'line', parts: [[0, 0, 1, 10, 0, 2, 10, 10, 3], [20, 20, 4, 30, 30, 5]], values: { Type: 'Quartz' } }] };
const square = (a: number, b: number) => [a, a, 0, b, a, 0, b, b, 0, a, b, 0, a, a, 0];
const areas: GisSet = { name: 'Licence', crs: UTM, features: [{ kind: 'area', parts: [square(0, 100), square(20, 40)], values: { Name: 'Block A' } }] };

describe('shapefile', () => {
  it('gives back the points, heights and values that were written', () => {
    const f = writeShapefile(points), back = readShapefile(f.shp, f.dbf, new TextDecoder().decode(f.prj), 'UTF-8');
    expect(back.crs).toBe(UTM);
    expect(back.features).toEqual(points.features);
  });
  it('keeps the parts of a line and the hole in an area', () => {
    const l = writeShapefile(lines), a = writeShapefile(areas);
    expect(readShapefile(l.shp, l.dbf).features[0].parts).toEqual(lines.features[0].parts);
    const back = readShapefile(a.shp, a.dbf).features[0];
    expect(back.parts.length).toBe(2);
    expect(polygons(back.parts)).toHaveLength(1);
  });
  it('shortens names to ten letters and keeps them different', () => {
    expect(shortNames(['Gold grade ppm', 'Gold grade ppb', 'Au'])).toEqual(['Gold_grade', 'Gold_grad1', 'Au']);
  });
  it('reads a zip, and loose parts chosen together', async () => {
    const zip = shapefileZip([points, areas]), names = Object.keys(unzipSync(zip));
    expect(names).toContain('Soil_samples.dbf');
    const sets = await readGis([new File([zip as BlobPart], 'field.zip')]);
    expect(sets.map((s) => s.name).sort()).toEqual(['Licence', 'Soil_samples']);
    const p = writeShapefile(points), loose = await readGis([new File([p.shp as BlobPart], 'a.shp'), new File([p.dbf as BlobPart], 'A.DBF')]);
    expect(loose[0].features[0].values.Sample).toBe('S-001');
    expect((await readGis([new File([p.shp as BlobPart], 'a.shp')]))[0].note).toMatch(/\.dbf/);
  });
  it('refuses what is not a shapefile', () => { expect(() => readShapefile(new Uint8Array(200))).toThrow(/not a shapefile/); });
});

describe('coordinate systems in files', () => {
  it('knows its own .prj again', () => {
    for (const k of ['EPSG:32640', 'EPSG:32733', 'EPSG:4326']) expect(crsOfWkt(esriWkt(k)!)).toBe(k);
  });
  it('reads a national grid it has no number for', () => {
    const def = crsOfWkt('PROJCS["Site",GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000.0],PARAMETER["False_Northing",0.0],PARAMETER["Central_Meridian",57.0],PARAMETER["Scale_Factor",0.9996],PARAMETER["Latitude_Of_Origin",0.0],UNIT["Meter",1.0]]')!;
    const [x, y] = transformer(def, UTM)!(450000, 2600000);
    expect(x).toBeCloseTo(450000, 3); expect(y).toBeCloseTo(2600000, 3);
  });
  it('finds a system by the name ArcGIS and QGIS give it', () => {
    const w = (n: string) => crsOfWkt(`PROJCS["${n}",GEOGCS["x"]]`);
    expect([w('GDA_1994_MGA_Zone_50'), w('Ain_el_Abd_UTM_Zone_37N'), w('PSD_1993_UTM_Zone_40N')]).toEqual(['EPSG:28350', 'EPSG:20437', 'EPSG:3440']);
  });
  it('puts longitude and latitude in the UTM zone they lie in when the project has no system', () => {
    const [lat, lon] = projector(UTM)!.toLatLon(450000, 2600000);
    const r = settle([{ name: 'a', crs: 'EPSG:4326', features: [{ kind: 'point', parts: [[lon, lat, NaN]], values: {} }] }], null);
    expect(r.crs).toBe(UTM);
    expect(r.sets[0].features[0].parts[0][0]).toBeCloseTo(450000, 3);
  });
  it('does not guess where a local grid is', () => {
    expect(() => settle([{ name: 'a', crs: 'EPSG:4326', features: [] }, ], null, true)).toThrow(/local grid/);
  });
});

describe('GeoPackage', () => {
  it('gives back points, lines and areas with their values', () => {
    const back = readGeoPackage(writeGeoPackage([points, lines, areas]));
    expect(back.map((s) => s.name)).toEqual(['Soil samples', 'Veins', 'Licence']);
    expect(back[0]).toEqual(points);
    expect(back[1].features[0].parts).toEqual([lines.features[0].parts[0]]); // each part of a multi-line is read as its own
    expect(back[2].features[0]).toEqual(areas.features[0]);
  });
  it('holds many rows and long texts, over many pages', async () => {
    const many: GisSet = { name: 'Big "one"', crs: UTM, features: Array.from({ length: 30000 }, (_, i) => ({ kind: 'point' as const, parts: [[i, -i, i / 7]], values: { n: i, t: i % 1000 ? 'x' : 'long '.repeat(3000) } })) };
    const b = writeGeoPackage([many]), back = readGeoPackage(b)[0];
    expect(back.features).toHaveLength(30000);
    expect(back.features[29999]).toEqual(many.features[29999]);
    expect(String(back.features[1000].values.t)).toHaveLength(15000);
    // SQLite itself finds nothing wrong with it.
    const lib = await import('node:' + 'sqlite').catch(() => null);
    if (lib) {
      const { writeFileSync, mkdtempSync } = await import('node:fs'), { tmpdir } = await import('node:os'), at = `${mkdtempSync(`${tmpdir()}/gpkg-`)}/a.gpkg`;
      writeFileSync(at, b);
      const db = new lib.DatabaseSync(at);
      expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
      expect(db.prepare('SELECT srs_id FROM gpkg_spatial_ref_sys ORDER BY srs_id').all().map((r: { srs_id: number }) => r.srs_id)).toEqual([-1, 0, 4326, 32640]);
      db.close();
    }
  });
  it('reads names out of the text that made a table', () => {
    expect(columnsOf('CREATE TABLE "a (b)" ("fid" INTEGER PRIMARY KEY, "x, y" REAL, [z] DECIMAL(4,2), geom BLOB, CONSTRAINT q UNIQUE (z))')).toEqual({ columns: ['fid', 'x, y', 'z', 'geom'], key: 0 });
  });
  it('says so when a file is cut short', () => {
    const b = writeGeoPackage([{ ...points, features: Array.from({ length: 3000 }, () => points.features[0]) }]);
    expect(() => readGeoPackage(b.slice(0, 40000))).toThrow(/damaged/);
    expect(new SqliteFile(writeSqlite([{ name: 't', sql: 'CREATE TABLE t (a)', rows: [[1.5], ['é'], [null]] }])).read('t')!.rows).toEqual([[1.5], ['é'], [null]]);
  });
});

describe('KML', () => {
  it('writes places that it reads back in the same spot', () => {
    const ll = toLonLat([points, lines, areas], UTM)!, back = readKml(writeKml('A & B', [{ ...ll[0], label: 'Sample' }, ll[1], ll[2]]), 'a')[0];
    const p = back.features[0];
    expect(p.values).toMatchObject({ Name: 'S-001', Folder: 'Soil samples', Au_ppb: 12.5, Note: 'عينة تربة' });
    const [x, y] = transformer('EPSG:4326', UTM)!(p.parts[0][0], p.parts[0][1]);
    expect(x).toBeCloseTo(450000.5, 2); expect(y).toBeCloseTo(2600000.25, 2);
    expect(perKind(back).map((s) => s.features.length)).toEqual([2, 2, 1]);
    expect(back.features[4].parts).toHaveLength(2);
  });
  it('reads what Google Earth saves', () => {
    const s = readKml(`<?xml version="1.0"?><kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Document><name>x</name><Folder><name>Camp &amp; roads</name>
      <Placemark><name>Gate 7</name><description><![CDATA[<b>Main</b> gate]]></description><Point><gx:drawOrder>1</gx:drawOrder><coordinates>56.1,23.5,0</coordinates></Point></Placemark></Folder></Document></kml>`, 'x')[0];
    expect(s.features[0].values).toEqual({ Name: 'Gate 7', Folder: 'Camp & roads', Description: 'Main gate' });
    expect(s.features[0].parts[0][2]).toBeNaN();
  });
  it('a name cannot add anything to the file', () => {
    const k = writeKml('t', [{ name: '</name><Icon>', crs: 'EPSG:4326', label: 'n', features: [{ kind: 'point', parts: [[1, 2, NaN]], values: { n: '<script>', '"><b': 'x' } }] }]);
    expect(k).not.toMatch(/<script>|"><b|<\/name><Icon>/);
  });
});
