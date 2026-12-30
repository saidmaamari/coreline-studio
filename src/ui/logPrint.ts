// The hole log on paper: one page per hole, or several at a fixed scale, as a PDF or straight to the printer.
import { calcIntercepts, fmtIntercept } from '../core/intervals';
import { photosOf } from '../core/photos';
import { crsName } from '../core/crs';
import type { Collar, CorePhoto } from '../core/types';
import { jpegsPdf } from '../io/mineExport';
import { INK, Pen, SOFT } from '../layout/draw';
import { state } from '../state';
import { drawLog, fmtDepth, tracksOf, usual, type Track } from '../views/logDraw';
import { ask, download, field, h, modal, select, toast } from './dom';

/** Decoded pictures of the hole on screen. */
export class Pictures {
  private map = new Map<Uint8Array, ImageBitmap | null>();
  private hole = '';
  get(p: CorePhoto, ready: () => void): ImageBitmap | null {
    if (p.holeId !== this.hole) { this.clear(); this.hole = p.holeId; }
    const had = this.map.get(p.data);
    if (had === undefined) { this.map.set(p.data, null); void this.read(p).then(ready, () => {}); }
    return had ?? null;
  }
  private async read(p: CorePhoto) { const b = await createImageBitmap(new Blob([p.data as BlobPart], { type: 'image/jpeg' })); if (p.holeId === this.hole) this.map.set(p.data, b); else b.close(); }
  async all(l: CorePhoto[]) { this.clear(); this.hole = l[0]?.holeId ?? ''; for (const p of l) await this.read(p).catch(() => {}); }
  now(p: CorePhoto) { return this.map.get(p.data) ?? null; }
  clear() { for (const b of this.map.values()) b?.close(); this.map.clear(); }
}

export interface PrintChoice { paper: 'A4' | 'A3'; scale: number; /** Core photos again, large, after the log. */ large: boolean }
const SIZE = { A4: [210, 297], A3: [297, 420] } as const, M = 10, U = 0.21; // mm in a screen pixel: 10 px words are 2.1 mm
const INKS = { text: INK, soft: SOFT, grid: '#d5dbe2', frame: '#aab4c0', curve: '#1a68b3' };
const num = (v: number | null, d = 1) => (v === null ? '–' : v.toFixed(d));

interface Plan { hole: Collar; pages: ({ from: number; to: number } | { photos: { p: CorePhoto; x: number; y: number; w: number; h: number }[] })[]; tracks: Track[]; legend: { title: string; items: [string, string][] }[]; best: string[]; head: number; foot: number }

/** Depth of the hole as far as anything is known about it. */
const endOf = (c: Collar, tracks: Track[]) => Math.max(1, c.depth, state.paths.get(c.holeId)?.depth ?? 0, ...tracks.flatMap((t) => (t.f ? state.rowsFor(t.f.ref, c.holeId).slice(-1).map((r) => r.to) : [])), ...photosOf(state.project?.photos, c.holeId).slice(-1).map((p) => p.to));

export function planLog(c: Collar, o: PrintChoice, chosen: Set<string> | null): Plan {
  const all = tracksOf(c.holeId), on = chosen ?? usual(all), tracks = all.filter((t) => on.has(t.key)), [W, H] = SIZE[o.paper];
  const legend = tracks.filter((t) => t.kind === 'codes').map((t) => { const seen = [...new Set(state.rowsFor(t.f!.ref, c.holeId).map((r) => r.values[t.f!.column]).filter((v) => v !== null && v !== undefined && v !== '').map(String))]; return { title: t.title, items: seen.slice(0, 24).map((v): [string, string] => [v, state.project?.style.categoryColors[t.f!.ref]?.[v] ?? '#999999']) }; });
  const ip = state.intercept, fi = state.field(ip.field);
  const best = fi?.kind === 'numeric' ? calcIntercepts({ ...fi.table, rows: state.rowsFor(fi.ref, c.holeId) }, fi.column, ip).slice(0, 4).sort((a, b) => a.from - b.from).map((i) => fmtIntercept(i, fi.unit, 2, state.trueWidth(i))) : [];
  const extra = Object.entries(c.extra).filter(([, v]) => v !== null && v !== '').slice(0, 6).length, across = W > 250 ? 8 : 6;
  const head = 14 + Math.ceil((6 + extra) / across) * 8.5 + (best.length ? 5 + best.length * 3.8 : 0), rows = legend.reduce((n, l) => n + Math.ceil(l.items.length / Math.floor((W - 2 * M - 26) / 21)), 0), foot = 7 + rows * 4.6 + (rows ? 2 : 0);
  const end = endOf(c, tracks), room = H - 2 * M - head - foot - 46 * U, per = o.scale ? (room * o.scale) / 1000 : end, pages: Plan['pages'] = [];
  for (let d = 0; d < end - 1e-6; d += per) pages.push({ from: d, to: o.scale ? d + per : end });
  if (o.large) {
    let y = Infinity, now: { p: CorePhoto; x: number; y: number; w: number; h: number }[] = [];
    for (const p of photosOf(state.project?.photos, c.holeId)) {
      const s = Math.min((W - 2 * M) / p.w, (H - 60) / 2 / p.h), w = p.w * s, ph = p.h * s;
      if (y + ph + 8 > H - M - 7) { pages.push({ photos: (now = []) }); y = M + 14; }
      now.push({ p, x: M, y: y + 4, w, h: ph });
      y += ph + 8;
    }
  }
  return { hole: c, pages, tracks, legend, best, head, foot };
}

export function drawLogPage(plan: Plan, n: number, o: PrintChoice, cv: HTMLCanvasElement, dpi: number, picture: (p: CorePhoto) => CanvasImageSource | null) {
  const [W, H] = SIZE[o.paper], k = dpi / 25.4, c = cv.getContext('2d')!, page = plan.pages[n], hole = plan.hole, s = state.project?.settings;
  cv.width = Math.round(W * k); cv.height = Math.round(H * k);
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  const p = new Pen(c, k), R = W - M;
  p.text(`${'photos' in page ? 'Core photos' : 'Drill hole log'} ${hole.holeId}`, M, M + 5, 5, { bold: true, max: W * 0.55 });
  p.text([s?.company, state.project?.name].filter(Boolean).join(' · '), R, M + 3, 2.9, { align: 'right', max: W * 0.38 });
  p.text(`${crsName(state.project?.crs ?? null)}`, R, M + 7, 2.3, { align: 'right', color: SOFT, max: W * 0.38 });
  p.line(M, M + 9, R, M + 9, 0.4);
  if (!('photos' in page)) {
    const cells: [string, string][] = [['Easting', num(hole.x)], ['Northing', num(hole.y)], ['Elevation', num(hole.z)], ['Depth, m', num(hole.depth)], ['Azimuth', num(hole.azimuth)], ['Dip', num(hole.dip)], ...Object.entries(hole.extra).filter(([, v]) => v !== null && v !== '').slice(0, 6).map(([a, b]): [string, string] => [a, String(b)])];
    const across = W > 250 ? 8 : 6, w = (R - M) / across;
    cells.forEach(([a, b], i) => { const x = M + (i % across) * w, y = M + 12.5 + Math.floor(i / across) * 8.5; p.text(a, x, y, 2.1, { color: SOFT, max: w - 2 }); p.text(b, x, y + 3.9, 3, { bold: true, max: w - 2 }); });
    let y = M + 14 + Math.ceil(cells.length / across) * 8.5;
    if (plan.best.length) { p.text(`Best intercepts, ${state.field(state.intercept.field)?.column} at or above ${state.intercept.cutoff}`, M, y, 2.1, { color: SOFT }); for (const b of plan.best) { y += 3.8; p.text(b, M, y, 2.6, { max: R - M }); } }
    const top = M + plan.head, high = H - 2 * M - plan.head - plan.foot, end = endOf(hole, plan.tracks);
    // The last page at a fixed scale stops where the hole does.
    const to = Math.min(page.to, Math.max(end, page.from + (page.to - page.from) * 0.05)), hh = 46 * U + (high - 46 * U) * ((to - page.from) / (page.to - page.from));
    c.save(); c.scale(k * U, k * U);
    drawLog(c, hole.holeId, plan.tracks, { x: M / U, y: top / U, w: (R - M) / U, h: hh / U }, page.from, to, INKS, picture, 260);
    c.restore();
    if (end <= page.to + 1e-6) p.line(M, top + hh, R, top + hh, 0.4);
    let ly = H - M - plan.foot + 5;
    for (const l of plan.legend) { p.text(l.title, M, ly, 2.2, { bold: true, max: 24 }); const per = Math.floor((W - 2 * M - 26) / 21); l.items.forEach(([v, color], i) => { const x = M + 26 + (i % per) * 21, y1 = ly + Math.floor(i / per) * 4.6; p.rect(x, y1 - 2.4, 3, 3, { fill: color, line: 0.15 }); p.text(v, x + 4, y1, 2.2, { max: 16.5 }); }); ly += Math.ceil(l.items.length / per) * 4.6; }
  } else for (const q of page.photos) {
    p.text(fmtDepth(q.p), q.x, q.y - 1, 3, { bold: true });
    const im = picture(q.p);
    if (im) c.drawImage(im, q.x * k, q.y * k, q.w * k, q.h * k);
    p.rect(q.x, q.y, q.w, q.h, { line: 0.2 });
  }
  p.line(M, H - M - 4, R, H - M - 4, 0.2);
  p.text([s?.preparedBy && `Prepared by ${s.preparedBy}`, new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }), 'photos' in page ? '' : o.scale ? `Scale 1:${o.scale}` : ''].filter(Boolean).join(' · '), M, H - M, 2.3, { color: SOFT });
  p.text(`${hole.holeId}, page ${n + 1} of ${plan.pages.length}`, R, H - M, 2.3, { color: SOFT, align: 'right' });
}

export function openLogPrint(ids: string[], now: string | null, chosen: Set<string> | null) {
  const p = state.project;
  if (!p || !ids.length) { toast('There are no holes to print.', 'info'); return; }
  const one = now && ids.includes(now) ? now : null, o: PrintChoice & { who: string } = { paper: 'A4', scale: 0, large: false, who: one ? 'one' : 'all' };
  const list = () => { const w = new Set(o.who === 'one' ? [one!] : ids), seen = new Set<string>(); return p.collars.filter((c) => w.has(c.holeId) && !seen.has(c.holeId) && !!seen.add(c.holeId)); };
  const shots = (p.photos ?? []).some((q) => ids.includes(q.holeId)), big = h('input', { type: 'checkbox' }) as HTMLInputElement, note = h('div', { class: 'hint' }), look = h('canvas', { class: 'print-look', 'aria-label': 'First page' }), pics = new Pictures();
  let turn = 0;
  const show = async () => {
    const me = ++turn, l = list(), first = planLog(l[0], o, chosen);
    note.textContent = l.length === 1 ? `${first.pages.length} ${first.pages.length === 1 ? 'page' : 'pages'}` : `${l.length} holes, ${o.scale || o.large ? 'each on as many pages as it needs' : `${l.length} pages`}`;
    await pics.all(photosOf(p.photos, l[0].holeId));
    if (me === turn) drawLogPage(first, 0, o, look, 90, (q) => pics.now(q));
  };
  big.addEventListener('change', () => { o.large = big.checked; void show(); });
  const make = async (print: boolean): Promise<boolean> => {
    const l = list(), plans = l.map((c) => planLog(c, o, chosen)), n = plans.reduce((s, q) => s + q.pages.length, 0);
    if (n > 150 && !(await ask(`Make ${n} pages?`, 'This can take a few minutes and gives a large file. A smaller scale, or one page per hole, makes fewer.', 'Make them'))) return false;
    const cv = document.createElement('canvas'), out: Parameters<typeof jpegsPdf>[0] = [], [mmW, mmH] = SIZE[o.paper], dpi = n > 60 ? 150 : o.paper === 'A3' ? 180 : 220;
    toast(`Making ${n === 1 ? 'the page' : `${n} pages`}…`, 'info', 2500);
    for (const q of plans) {
      await pics.all(photosOf(p.photos, q.hole.holeId));
      for (let i = 0; i < q.pages.length; i++) {
        drawLogPage(q, i, o, cv, dpi, (x) => pics.now(x));
        const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, 'image/jpeg', 0.9));
        if (!b) { toast('The log could not be saved.', 'error'); return false; }
        out.push({ jpeg: new Uint8Array(await b.arrayBuffer()), pxW: cv.width, pxH: cv.height, mmW, mmH });
      }
    }
    pics.clear();
    if (print) sendToPrinter(out, mmW, mmH); else { download(`${l.length === 1 ? l[0].holeId : p.name} log.pdf`.replace(/[\\/:*?"<>|]+/g, ' '), jpegsPdf(out)); toast('The log is in your downloads.', 'ok'); }
    return true;
  };
  const side = h('div', null,
    one ? field('Holes', select([{ value: 'one', label: `Only ${one}` }, { value: 'all', label: `All ${ids.length} holes in the list` }], o.who, (v) => { o.who = v; void show(); })) : null,
    field('Length', select([{ value: '0', label: 'Each hole on one page' }, ...[50, 100, 200, 250, 500, 1000].map((s) => ({ value: String(s), label: `Scale 1:${s}` }))], '0', (v) => { o.scale = +v; void show(); })),
    field('Paper', select([{ value: 'A4', label: 'A4' }, { value: 'A3', label: 'A3' }], 'A4', (v) => { o.paper = v as 'A4' | 'A3'; void show(); })),
    shots ? h('label', { class: 'inline' }, big, 'Core photos again, large, after the log') : null, note, h('div', { class: 'hint' }, 'The columns are those on screen. Change them with Columns. Company and your name come from Settings.'));
  modal('Save or print the log', h('div', { class: 'print-set' }, side, look), [{ label: 'Cancel', onClick: () => pics.clear() }, { label: 'Print', onClick: () => make(true) }, { label: 'Save PDF', primary: true, onClick: () => make(false) }], true, () => pics.clear());
  void show();
}

/** The pages as pictures, alone on the sheet. The page itself comes back once the printer window is closed. */
export function sendToPrinter(pages: { jpeg: Uint8Array }[], w: number, hh: number) {
  const urls = pages.map((q) => URL.createObjectURL(new Blob([q.jpeg as BlobPart], { type: 'image/jpeg' })));
  const css = h('style', null, `@page { size: ${w}mm ${hh}mm; margin: 0 } @media print { body > :not(.print-pages) { display: none !important } .print-pages { display: block !important } .print-pages img { width: ${w}mm; height: ${hh - 0.5}mm } }`), box = h('div', { class: 'print-pages' }, ...urls.map((u) => h('img', { src: u, alt: '' })));
  document.head.append(css); document.body.append(box);
  const done = () => { css.remove(); box.remove(); urls.forEach((u) => URL.revokeObjectURL(u)); };
  window.addEventListener('afterprint', () => setTimeout(done, 500), { once: true });
  void Promise.all([...box.querySelectorAll('img')].map((i) => i.decode().catch(() => {}))).then(() => window.print());
}
