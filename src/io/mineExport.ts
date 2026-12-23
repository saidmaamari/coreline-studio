// Files for the field: planned holes (CSV), dig plan (DXF) and a one-image PDF.
import { toCsv } from './parse';
import type { PlannedHole } from '../core/types';
import type { Pt } from '../core/mine';

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Collar and survey tables with the column names mining packages expect. dipDown = 'negative' writes a hole drilled down as -90. */
export function plannedCsv(holes: PlannedHole[], dipDown: 'negative' | 'positive'): { collar: string; survey: string } {
  const dip = (p: PlannedHole) => r3(dipDown === 'negative' ? p.dip : -p.dip);
  return {
    collar: toCsv(['HoleID', 'Easting', 'Northing', 'RL', 'Depth', 'Azimuth', 'Dip', 'Type'], holes.map((p) => [p.name, r3(p.x), r3(p.y), r3(p.z), r3(p.depth), r3(p.azimuth), dip(p), p.type])),
    survey: toCsv(['HoleID', 'Depth', 'Azimuth', 'Dip'], holes.map((p) => [p.name, 0, r3(p.azimuth), dip(p)])),
  };
}

export interface DigBlock { number: string; outline: Pt[]; label: Pt; lines: string[] }

/** DXF R12 (read by every CAD and survey package): closed outlines and text, in mine coordinates at the flitch floor. */
export function digPlanDxf(blocks: DigBlock[], rl: number, textHeight: number): string {
  const o: (string | number)[] = [0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC', 0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, 3];
  for (const [name, col] of [['DIG_OUTLINE', 1], ['DIG_NUMBER', 7], ['DIG_GRADE', 3]] as const) o.push(0, 'LAYER', 2, name, 70, 0, 62, col, 6, 'CONTINUOUS');
  o.push(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');
  const text = (layer: string, x: number, y: number, h: number, s: string) => o.push(0, 'TEXT', 8, layer, 10, r3(x), 20, r3(y), 30, r3(rl), 40, h, 1, s.replace(/[^\x20-\x7e]/g, ''));
  for (const b of blocks) {
    o.push(0, 'POLYLINE', 8, 'DIG_OUTLINE', 66, 1, 10, 0, 20, 0, 30, r3(rl), 70, 1);
    for (const [x, y] of b.outline) o.push(0, 'VERTEX', 8, 'DIG_OUTLINE', 10, r3(x), 20, r3(y), 30, r3(rl));
    o.push(0, 'SEQEND', 8, 'DIG_OUTLINE');
    text('DIG_NUMBER', b.label[0], b.label[1], textHeight * 1.4, b.number);
    b.lines.forEach((s, i) => text('DIG_GRADE', b.label[0], b.label[1] - textHeight * 1.7 * (i + 1), textHeight, s));
  }
  o.push(0, 'ENDSEC', 0, 'EOF');
  return o.join('\r\n') + '\r\n';
}

/** Minimal PDF holding one JPEG that fills the page. */
export function jpegPdf(jpeg: Uint8Array, pxW: number, pxH: number, mmW: number, mmH: number): Blob {
  const enc = new TextEncoder();
  const W = ((mmW / 25.4) * 72).toFixed(2), H = ((mmH / 25.4) * 72).toFixed(2);
  const parts: Uint8Array[] = [], offs: number[] = [];
  let at = 0;
  const put = (d: string | Uint8Array) => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); at += b.length; };
  const obj = (n: number, body: () => void) => { offs[n] = at; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };
  const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  put('%PDF-1.4\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => { put(`<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`); put(jpeg); put('\nendstream'); });
  obj(5, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
  const x = at;
  put(`xref\n0 6\n0000000000 65535 f \n${offs.slice(1).map((v) => `${String(v).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts as BlobPart[], { type: 'application/pdf' });
}
