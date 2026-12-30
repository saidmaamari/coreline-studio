// The variogram as a chart: what the samples show along three directions, and the curve kriging uses.
import type { Fit, Variogram } from '../model/engine';
import { spherical } from '../model/engine';
import { h } from './dom';

const NS = 'http://www.w3.org/2000/svg';
export function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, words?: string): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (words !== undefined) e.textContent = words;
  return e;
}
/** A round number of steps for an axis. */
export function ticks(lo: number, hi: number, n = 4): number[] {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((q) => q * p).find((q) => q >= raw - 1e-12)!, out: number[] = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step * 1e-6 ? 0 : v);
  return out;
}
export const short = (v: number) => (Math.abs(v) >= 10000 ? Math.round(v).toLocaleString('en-US') : String(Number(v.toPrecision(3))));

export function variogramChart(v: Variogram, f: Fit): HTMLElement {
  const W = 270, H = 150, L = 34, B = 18, dirs = v.dirs ?? [], ways = ['Long way', 'Middle', 'Short way'], ranges = [f.range, f.range * f.aniso.ratioSemi, f.range * f.aniso.ratioMinor], total = f.nugget + f.sill;
  const far = Math.max(1, ...dirs.flatMap((d) => d.lags), ...(dirs.length ? [] : v.lags)), top = Math.max(total, ...dirs.flatMap((d) => d.gamma), ...(dirs.length ? [] : v.gamma)) * 1.1 || 1;
  const X = (x: number) => L + (x / far) * (W - L - 6), Y = (y: number) => H - B - (y / top) * (H - B - 6), el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img', 'aria-label': `Variogram: nugget ${short(f.nugget)}, sill ${short(total)}, ranges ${ranges.map((r) => short(r)).join(', ')} m` });
  for (const t of ticks(0, top, 3)) if (Y(t) > 4) el.append(svg('line', { x1: L, x2: W - 6, y1: Y(t), y2: Y(t), class: 'axis', opacity: 0.5 }), svg('text', { x: L - 4, y: Y(t) + 3, 'text-anchor': 'end', class: 'tick' }, short(t)));
  for (const t of ticks(0, far, 4)) el.append(svg('text', { x: X(t), y: H - 5, 'text-anchor': 'middle', class: 'tick' }, `${short(t)}${t === 0 ? ' m' : ''}`));
  const lines = dirs.length ? ranges : [f.range];
  lines.forEach((r, k) => el.append(svg('path', { class: `s${k + 1}`, d: Array.from({ length: 61 }, (_, i) => `${i ? 'L' : 'M'}${X((far * i) / 60).toFixed(1)},${Y(spherical((far * i) / 60 || 1e-6, f.nugget, f.sill, Math.max(r, 1e-6))).toFixed(1)}`).join('') })));
  (dirs.length ? dirs : [v]).forEach((d, k) => d.lags.forEach((l, i) => {
    const x = X(l), y = Y(d.gamma[i]), c = k === 0 ? svg('circle', { cx: x, cy: y, r: 3.2, class: 'd1' }) : k === 1 ? svg('rect', { x: x - 3, y: y - 3, width: 6, height: 6, class: 'd2' }) : svg('path', { d: `M${x},${y - 4}l4,7h-8z`, class: 'd3' });
    c.append(svg('title', {}, `${ways[k]}: ${short(l)} m apart, ${short(d.gamma[i])}, ${d.pairs[i].toLocaleString('en-US')} pairs`));
    el.append(c);
  }));
  return h('div', null, el, h('div', { class: 'chart-key' }, ...lines.map((_, k) => h('span', { style: `--k:var(--s${k + 1})` }, dirs.length ? ways[k] : 'All directions'))));
}
