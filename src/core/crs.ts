import proj4 from 'proj4';

export interface CrsOption {
  value: string;
  label: string;
}

export function crsOptions(): CrsOption[] {
  const out: CrsOption[] = [{ value: '', label: 'Local grid (no map projection)' }];
  const popular = [40, 39, 41, 38, 50, 51, 52, 53, 54, 55, 56];
  for (const z of popular) out.push({ value: `EPSG:${32600 + z}`, label: `WGS 84 / UTM ${z}N (EPSG:${32600 + z})` });
  for (const z of popular) out.push({ value: `EPSG:${32700 + z}`, label: `WGS 84 / UTM ${z}S (EPSG:${32700 + z})` });
  for (let z = 1; z <= 60; z++) {
    if (!popular.includes(z)) {
      out.push({ value: `EPSG:${32600 + z}`, label: `WGS 84 / UTM ${z}N (EPSG:${32600 + z})` });
      out.push({ value: `EPSG:${32700 + z}`, label: `WGS 84 / UTM ${z}S (EPSG:${32700 + z})` });
    }
  }
  return out;
}

export function defFor(crs: string): string | null {
  if (crs === 'EPSG:4326') return '+proj=longlat +datum=WGS84 +no_defs';
  const m = /^EPSG:(32[67])(\d\d)$/.exec(crs);
  if (m) return `+proj=utm +zone=${parseInt(m[2], 10)}${m[1] === '327' ? ' +south' : ''} +datum=WGS84 +units=m +no_defs`;
  if (crs.startsWith('proj4:')) return crs.slice(6);
  return null;
}

export type Projector = { toLatLon: (x: number, y: number) => [number, number]; fromLatLon: (lat: number, lon: number) => [number, number] };

export function projector(crs: string | null): Projector | null {
  if (!crs) return null;
  const def = defFor(crs);
  if (!def) return null;
  try {
    const p = proj4(def, 'WGS84');
    return {
      toLatLon: (x, y) => {
        const [lon, lat] = p.forward([x, y]);
        return [lat, lon];
      },
      fromLatLon: (lat, lon) => {
        const [x, y] = p.inverse([lon, lat]);
        return [x, y];
      },
    };
  } catch {
    return null;
  }
}

/** Guess a CRS: looks like lat/lon? UTM-sized numbers? */
export function guessCrs(xs: number[], ys: number[]): string | null {
  if (!xs.length) return null;
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
  const my = ys.reduce((a, b) => a + b, 0) / ys.length;
  if (mx > 160000 && mx < 840000 && my > 0 && my < 10000000) return 'utm?';
  return null;
}

/** Point transform between two CRS keys (EPSG:326xx/327xx, EPSG:4326 or proj4:...). Null if either is unknown. */
export function transformer(from: string, to: string): ((x: number, y: number) => [number, number]) | null {
  const a = defFor(from), b = defFor(to);
  if (!a || !b) return null;
  try {
    const t = proj4(a, b);
    return (x, y) => { const r = t.forward([x, y]); return [r[0], r[1]]; };
  } catch {
    return null;
  }
}
