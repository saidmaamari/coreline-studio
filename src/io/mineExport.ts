// Files for the field: planned holes (CSV) and a one-image PDF.
import { toCsv } from './parse';
import type { PlannedHole } from '../core/types';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Collar and survey tables with the column names mining packages expect. dipDown = 'negative' writes a hole drilled down as -90. */
export function plannedCsv(holes: PlannedHole[], dipDown: 'negative' | 'positive'): { collar: string; survey: string } {
  const dip = (p: PlannedHole) => r3(dipDown === 'negative' ? p.dip : -p.dip);
  return {
    collar: toCsv(['HoleID', 'Easting', 'Northing', 'RL', 'Depth', 'Azimuth', 'Dip', 'Type'], holes.map((p) => [p.name, r3(p.x), r3(p.y), r3(p.z), r3(p.depth), r3(p.azimuth), dip(p), p.type])),
    survey: toCsv(['HoleID', 'Depth', 'Azimuth', 'Dip'], holes.map((p) => [p.name, 0, r3(p.azimuth), dip(p)])),
  };
}

/** Minimal PDF holding one JPEG that fills the page. */
export const jpegPdf = (jpeg: Uint8Array, pxW: number, pxH: number, mmW: number, mmH: number): Blob => jpegsPdf([{ jpeg, pxW, pxH, mmW, mmH }]);
/** One picture on each page. */
export function jpegsPdf(pages: { jpeg: Uint8Array; pxW: number; pxH: number; mmW: number; mmH: number }[]): Blob {
  const enc = new TextEncoder(), parts: Uint8Array[] = [], offs: number[] = [], pt = (mm: number) => ((mm / 25.4) * 72).toFixed(2);
  let at = 0;
  const put = (d: string | Uint8Array) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); at += b.length; };
  const obj = (n: number, body: () => void) => { offs[n] = at; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
  put('%PDF-1.4\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put(`<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`));
  pages.forEach((p, i) => {
    const n = 3 + i * 3, W = pt(p.mmW), H = pt(p.mmH), draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(n, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`));
    obj(n + 1, () => { put(`<< /Type /XObject /Subtype /Image /Width ${p.pxW} /Height ${p.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`); put(p.jpeg); put('\nendstream'); });
    obj(n + 2, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
  });
  const x = at, size = 3 + pages.length * 3;
  put(`xref\n0 ${size}\n0000000000 65535 f \n${offs.slice(1).map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
