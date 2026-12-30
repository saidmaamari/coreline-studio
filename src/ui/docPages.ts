// A written report on A4 pages: headings, facts and tables, broken over pages where they fit.
import { INK, Pen, SOFT } from '../layout/draw';
import { jpegsPdf } from '../io/mineExport';
import type { Part } from '../views/methods';
import { download, toast } from './dom';
import { sendToPrinter } from './logPrint';

const W = 210, H = 297, M = 16, END = H - 18;
export function wrap(p: Pen, s: string, size: number, max: number, bold = false): string[] {
  const out: string[] = [];
  let line = '';
  for (let w of s.split(/\s+/)) {
    while (p.width(w, size, bold) > max && w.length > 1) { let n = w.length - 1; while (n > 1 && p.width(w.slice(0, n), size, bold) > max) n--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
    if (line && p.width(`${line} ${w}`, size, bold) > max) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

/** What to draw on each page. */
export function layDoc(p: Pen, parts: Part[]): (() => void)[][] {
  const pages: (() => void)[][] = [[]], R = W - M;
  let y = M + 4;
  const need = (h: number) => { if (y + h > END && pages[pages.length - 1].length) { pages.push([]); y = M + 4; } }, put = (f: () => void) => pages[pages.length - 1].push(f);
  const text = (s: string, x: number, size: number, o: { bold?: boolean; color?: string } = {}) => { const at = y; put(() => p.text(s, x, at, size, o)); };
  const table = (q: Extract<Part, { kind: 'table' }>) => {
    const size = q.head.length > 6 ? 2.3 : 2.6, ask = q.head.map((t, i) => Math.min(70, Math.max(p.width(t, size, true), ...q.rows.map((r) => p.width(r[i] ?? '', size))) + 3)), all = ask.reduce((s, v) => s + v, 0), w = ask.map((v) => (all > R - M ? (v * (R - M)) / all : v));
    const row = (cells: string[], bold: boolean) => { const l = cells.map((c, i) => wrap(p, c, size, w[i] - 2, bold)), n = Math.max(...l.map((c) => c.length)), hh = n * (size + 1.1) + 1.4; return { hh, draw: () => { const at = y; let x = M; l.forEach((c, i) => { const px = x; put(() => c.forEach((s, j) => p.text(s, px, at + j * (size + 1.1), size, { bold }))); x += w[i]; }); const under = at + hh - size - 0.4; put(() => p.line(M, under, R, under, bold ? 0.25 : 0.1, bold ? INK : '#c5ccd4')); y += hh; } }; };
    const top = row(q.head, true);
    need(top.hh + 6); top.draw();
    for (const r of q.rows) { const d = row(r, false), n = pages.length; need(d.hh); if (pages.length > n) row(q.head, true).draw(); d.draw(); }
    y += 3;
  };
  for (const q of parts) {
    if (q.kind === 'table') { table(q); continue; }
    if (q.kind === 'title') { for (const l of wrap(p, q.text, 6, R - M, true)) { need(9); y += 3; text(l, M, 6, { bold: true }); y += 5.5; } y += 1; }
    else if (q.kind === 'head') { need(30); y += 7; text(q.text, M, 4.2, { bold: true }); const at = y + 1.8; put(() => p.line(M, at, R, at, 0.3)); y += 7; }
    else if (q.kind === 'sub') { need(18); y += 2.5; text(q.text, M, 3.3, { bold: true }); y += 5; }
    else if (q.kind === 'text') { for (const l of wrap(p, q.text, 2.9, R - M)) { need(4.4); text(l, M, 2.9); y += 4.2; } y += 2; }
    else if (q.kind === 'facts') {
      for (const [a, b] of q.rows) { const l = wrap(p, b, 2.9, R - M - 48), k = wrap(p, a, 2.9, 45); need(Math.max(l.length, k.length) * 4 + 1); const at = y; put(() => { k.forEach((s, i) => p.text(s, M, at + i * 4, 2.9, { color: SOFT })); l.forEach((s, i) => p.text(s, M + 48, at + i * 4, 2.9)); }); y += Math.max(l.length, k.length) * 4 + 0.9; }
      y += 2.5;
    }
  }
  return pages;
}

export async function saveDoc(parts: Part[], name: string, print: boolean) {
  const cv = document.createElement('canvas'), k = 200 / 25.4;
  cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  const c = cv.getContext('2d')!, p = new Pen(c, k), pages = layDoc(p, parts), out: Parameters<typeof jpegsPdf>[0] = [];
  for (const [i, page] of pages.entries()) {
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    for (const f of page) f();
    p.text(name, M, H - 10, 2.3, { color: SOFT, max: 130 }); p.text(`Page ${i + 1} of ${pages.length}`, W - M, H - 10, 2.3, { color: SOFT, align: 'right' });
    const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/jpeg', 0.92));
    if (!b) { toast('The pages could not be made.', 'error'); return; }
    out.push({ jpeg: new Uint8Array(await b.arrayBuffer()), pxW: cv.width, pxH: cv.height, mmW: W, mmH: H });
  }
  if (print) sendToPrinter(out, W, H); else { download(`${name}.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), jpegsPdf(out)); toast('The report is in your downloads.', 'ok'); }
}
