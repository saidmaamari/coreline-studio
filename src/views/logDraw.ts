// Draws a hole down its length: codes, bars, curves and core photos. The screen and the printed log use the same drawing.
import { normalise, rgbToHex } from '../core/color';
import { toNumber } from '../core/intervals';
import { photosOf } from '../core/photos';
import { stepDecimals } from '../core/steps';
import type { CorePhoto } from '../core/types';
import { state } from '../state';
import type { FieldInfo } from '../state';
import { niceStep } from './three3d';

export const fmtDepth = (p: { from: number; to: number }) => `${p.from} to ${p.to} m`;
export interface Track { key: string; kind: 'codes' | 'bars' | 'curve' | 'photos'; title: string; f?: FieldInfo; w: number }
export interface Hit { x0: number; x1: number; y0: number; y1: number; text: string; photo?: CorePhoto }
export interface Ink { text: string; soft: string; grid: string; frame: string; curve: string }

/** The ends of a column's scale. A curve gets a little room, so that it is not cut flat at its highs. */
function ends(t: Track): { min: number; max: number; log: boolean } {
  const s = state.numericStyle(t.f!.ref);
  if (t.kind !== 'curve' || s.log) return s;
  const pad = (s.max - s.min) * 0.15, round = (v: number) => Number(v.toPrecision(3));
  return { min: s.min >= 0 ? Math.max(0, round(s.min - pad)) : round(s.min - pad), max: round(s.max + pad), log: false };
}

/** Every column that has something in this hole. Datasets are not all assayed for the same things. */
export function tracksOf(id: string): Track[] {
  const has = state.fields().filter((f) => state.rowsFor(f.ref, id).some((r) => { const v = r.values[f.column]; return v !== null && v !== undefined && v !== ''; }));
  const one = (kind: Track['kind'], w: number) => (f: FieldInfo): Track => ({ key: f.ref, kind, title: f.kind === 'categorical' ? f.column : f.label, f, w });
  return [
    ...has.filter((f) => f.kind === 'categorical').map(one('codes', 74)),
    ...(photosOf(state.project?.photos, id).length ? [{ key: 'photos', kind: 'photos', title: 'Core photos', w: 130 } as Track] : []),
    ...has.filter((f) => f.kind === 'numeric' && !f.table.curve).map(one('bars', 90)),
    ...has.filter((f) => f.kind === 'numeric' && f.table.curve).map(one('curve', 90)),
  ];
}
/** What a log shows until someone chooses: not more than fits. */
export function usual(all: Track[]): Set<string> {
  const room = { codes: 4, photos: 1, bars: 8, curve: 6 }, out = new Set<string>();
  for (const t of all) if (room[t.kind]-- > 0) out.add(t.key);
  return out;
}

export const HEAD = 46;
/** `box` holds the headings too. Lengths are in screen pixels; a page scales them. */
export function drawLog(c: CanvasRenderingContext2D, id: string, tracks: Track[], box: { x: number; y: number; w: number; h: number }, d0: number, d1: number, ink: Ink, picture: (p: CorePhoto) => CanvasImageSource | null, most = 160): Hit[] {
  const hits: Hit[] = [], left = box.x + 52, top = box.y + HEAD, bottom = box.y + box.h, right = box.x + box.w, dy = (d: number) => top + ((d - d0) / (d1 - d0)) * (bottom - top);
  const fixed = tracks.filter((t) => t.kind === 'codes').reduce((s, t) => s + t.w + 8, 0), wide = tracks.filter((t) => t.kind !== 'codes'), weight = wide.reduce((s, t) => s + t.w, 0);
  const each = (t: Track) => (t.kind === 'codes' ? t.w : Math.max(t.kind === 'photos' ? 70 : 44, Math.min(most * (t.w / 90), ((right - left - fixed - wide.length * 8) * t.w) / Math.max(1, weight))));
  c.textAlign = 'left'; c.lineWidth = 1;
  c.font = '10px system-ui, Arial, sans-serif'; c.fillStyle = ink.soft; c.strokeStyle = ink.grid;
  const st = niceStep(((d1 - d0) / (bottom - top)) * 45);
  c.beginPath();
  for (let d = Math.ceil(d0 / st - 1e-9) * st; d <= d1 + 1e-9; d += st) { const y = Math.round(dy(d)) + 0.5; c.moveTo(box.x + 44, y); c.lineTo(right, y); c.fillText(`${d.toFixed(stepDecimals(st))} m`, box.x + 4, Math.max(top + 7, y + 3)); }
  c.stroke();
  let x = left;
  for (const t of tracks) {
    const w = each(t);
    c.fillStyle = ink.text; c.font = '600 11px system-ui, Arial, sans-serif';
    let name = t.title;
    while (name.length > 3 && c.measureText(name).width > w + 2) name = `${name.replace(/…$/, '').slice(0, -1)}…`;
    c.fillText(name, x, top - 22);
    c.save(); c.beginPath(); c.rect(x - 1, top, w + 2, bottom - top); c.clip();
    if (t.kind === 'photos') {
      for (const p of photosOf(state.project?.photos, id)) {
        const y0 = dy(p.from), y1 = dy(p.to);
        if (y1 < top || y0 > bottom) continue;
        const im = picture(p), s = Math.min(w / p.w, (y1 - y0) / p.h), pw = p.w * s, ph = p.h * s;
        c.strokeStyle = ink.frame; c.strokeRect(x + 0.5, y0 + 0.5, w - 1, y1 - y0 - 1);
        if (im) c.drawImage(im, x + (w - pw) / 2, y0 + (y1 - y0 - ph) / 2, pw, ph);
        hits.push({ x0: x, x1: x + w, y0: Math.max(top, y0), y1: Math.min(bottom, y1), text: `${fmtDepth(p)}. Click to see it large.`, photo: p });
      }
    } else {
      const f = t.f!, rows = state.rowsFor(f.ref, id);
      if (t.kind === 'codes') {
        const runs: { from: number; to: number; v: string }[] = []; // the same code again goes on in one piece
        for (const r of rows) { const v = r.values[f.column]; if (v === null || v === undefined || v === '') continue; const l = runs[runs.length - 1]; if (l && l.v === String(v) && Math.abs(l.to - r.from) < 0.01) l.to = r.to; else runs.push({ from: r.from, to: r.to, v: String(v) }); }
        for (const r of runs) {
          const rgb = state.colorOf(f.ref, r.v), y0 = dy(r.from), y1 = dy(r.to);
          c.fillStyle = rgb ? rgbToHex(rgb) : '#555'; c.fillRect(x, y0, w, Math.max(1, y1 - y0));
          if (y1 - y0 > 13) { c.fillStyle = rgb && rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11 > 140 ? '#111' : '#fff'; c.font = '600 10px system-ui, Arial, sans-serif'; c.fillText(r.v.slice(0, 11), x + 4, (Math.max(top, y0) + Math.min(bottom, y1)) / 2 + 3); }
          hits.push({ x0: x, x1: x + w, y0, y1, text: `${f.column}: ${r.v}  (${r.from}–${r.to} m)` });
        }
      } else {
        const s = ends(t), part = (v: number) => Math.max(0, Math.min(1, normalise(v, s.min * (s.log ? 0.5 : 1), s.max, s.log)));
        c.strokeStyle = ink.frame; c.strokeRect(x + 0.5, top + 0.5, w - 1, bottom - top - 1);
        if (t.kind === 'curve') { c.beginPath(); c.strokeStyle = ink.curve; c.lineWidth = 1.2; c.lineJoin = 'round'; }
        let was: number | null = null;
        for (const r of rows) {
          const v = toNumber(r.values[f.column]), y0 = dy(r.from), y1 = dy(r.to);
          if (v === null || y1 < top - 20 || y0 > bottom + 20) { was = null; continue; }
          if (t.kind === 'curve') { const px = x + 1 + part(v) * (w - 2), py = (y0 + y1) / 2; if (was !== null && r.from - was < 0.02 + (r.to - r.from)) c.lineTo(px, py); else c.moveTo(px, py); was = r.to; }
          else { const rgb = state.colorOf(f.ref, v); c.fillStyle = rgb ? rgbToHex(rgb) : '#777'; c.fillRect(x + 1, y0, Math.max(0.02, part(v)) * (w - 2), Math.max(1, y1 - y0 - 0.3)); }
          hits.push({ x0: x, x1: x + w, y0, y1, text: `${f.column}: ${v}${f.unit ? ` ${f.unit}` : ''}  (${r.from}–${r.to} m)` });
        }
        if (t.kind === 'curve') { c.stroke(); c.lineWidth = 1; }
      }
    }
    c.restore();
    if (t.kind === 'bars' || t.kind === 'curve') { const s = ends(t); c.fillStyle = ink.soft; c.font = '10px system-ui, Arial, sans-serif'; c.fillText(`${s.log ? 'log ' : ''}${s.min}–${s.max}`, x, top - 8); }
    x += w + 8;
  }
  return hits;
}
