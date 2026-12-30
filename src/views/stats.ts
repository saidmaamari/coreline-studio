// Drill holes > Statistics: probability plot, scatter plot and the correction for clustered holes.
import { correlation, cumulative, declusterSizes, declusterWeights, normalScore, pairs, quantileOf, weightedMean, type JoinedSample } from '../core/analysis';
import { state } from '../state';
import type { FieldInfo } from '../state';
import type { IntervalTable } from '../core/types';
import { fluid, fmt, h, numInput, select } from '../ui/dom';
import { lookAtInterval } from '../ui/look';
import { cssVar } from '../ui/theme';

interface Dot { x: number; y: number; color: string; tip: string; run: () => void }
interface Axis { lo: number; hi: number; ticks: [number, string][]; name: string }

/** 1, 2 and 5 of every decade, or round steps. */
export function axisOf(values: number[], log: boolean, name: string): Axis {
  let lo = Infinity, hi = -Infinity;
  for (const v of values) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!(hi > lo)) { lo -= log ? 0.5 : Math.abs(lo) * 0.1 + 0.5; hi += log ? 0.5 : Math.abs(hi) * 0.1 + 0.5; }
  const gap = (hi - lo) * 0.03, ticks: [number, string][] = [];
  lo -= gap; hi += gap;
  if (log) {
    const few = hi - lo > 2.2;
    for (let d = Math.floor(lo); d <= hi; d++) for (const m of few ? [1] : hi - lo > 1 ? [1, 3] : [1, 2, 5]) { const t = d + Math.log10(m); if (t >= lo && t <= hi) ticks.push([t, String(Number((m * 10 ** d).toPrecision(3)))]); }
  } else {
    const raw = (hi - lo) / 5, p = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 5, 10].map((q) => q * p).find((q) => q >= raw)!;
    for (let t = Math.ceil(lo / st) * st; t <= hi + 1e-9; t += st) ticks.push([t, String(Number(t.toPrecision(6)))]);
  }
  return { lo, hi, ticks, name };
}
const PERCENT = [0.1, 1, 5, 10, 25, 50, 75, 90, 95, 99, 99.9];
function percentAxis(y: number[]): Axis {
  const e = y.reduce((t, v) => Math.max(t, Math.abs(v)), 1.5) * 1.04;
  return { lo: -e, hi: e, ticks: PERCENT.map((p): [number, string] => [normalScore(p / 100), `${p}`]).filter(([y]) => Math.abs(y) < e), name: '% of samples below' };
}

/** A chart of many points, drawn on a canvas. The nearest point answers to the pointer. */
function dotChart(dots: Dot[], ax: Axis, ay: Axis, label: string, cut?: number): HTMLElement {
  const tip = h('div', { class: 'pick-info hidden' });
  const host = fluid((W) => {
    const H = Math.round(Math.max(200, Math.min(320, W * 0.62))), dpr = Math.min(2, window.devicePixelRatio || 1), L = 46, B = 34, T = 8, R = 10;
    const cv = h('canvas', { class: 'dot-chart', role: 'img', 'aria-label': label }), c = cv.getContext('2d')!;
    cv.width = W * dpr; cv.height = H * dpr; cv.style.height = `${H}px`;
    c.scale(dpr, dpr);
    const X = (v: number) => L + ((v - ax.lo) / (ax.hi - ax.lo)) * (W - L - R), Y = (v: number) => H - B - ((v - ay.lo) / (ay.hi - ay.lo)) * (H - B - T);
    c.font = '11px system-ui'; c.lineWidth = 1; c.strokeStyle = cssVar('--c-grid'); c.fillStyle = cssVar('--c-text-2');
    c.textAlign = 'center';
    for (const [v, t] of ax.ticks) { const x = Math.round(X(v)) + 0.5; c.beginPath(); c.moveTo(x, T); c.lineTo(x, H - B); c.stroke(); c.fillText(t, x, H - B + 13); }
    c.fillText(ax.name, (L + W - R) / 2, H - 4);
    c.textAlign = 'right';
    let last = Infinity;
    for (const [v, t] of ay.ticks) { const y = Math.round(Y(v)) + 0.5; c.beginPath(); c.moveTo(L, y); c.lineTo(W - R, y); c.stroke(); if (last - y > 11) { c.fillText(t, L - 5, y + 4); last = y; } }
    c.save(); c.translate(10, (T + H - B) / 2); c.rotate(-Math.PI / 2); c.textAlign = 'center'; c.fillText(ay.name, 0, 0); c.restore();
    if (cut !== undefined && cut > ax.lo && cut < ax.hi) { c.strokeStyle = cssVar('--c-text'); c.setLineDash([4, 3]); c.beginPath(); c.moveTo(X(cut), T); c.lineTo(X(cut), H - B); c.stroke(); c.setLineDash([]); }
    const r = dots.length > 3000 ? 1.6 : dots.length > 600 ? 2.2 : 3;
    c.globalAlpha = dots.length > 1500 ? 0.55 : 0.8;
    for (const d of dots) { c.fillStyle = d.color; c.beginPath(); c.arc(X(d.x), Y(d.y), r, 0, 7); c.fill(); }
    c.globalAlpha = 1;
    const near = (e: MouseEvent) => {
      const b = cv.getBoundingClientRect(), px = ((e.clientX - b.left) * W) / b.width, py = ((e.clientY - b.top) * H) / b.height;
      let best: Dot | null = null, bd = 100;
      for (const d of dots) { const q = (X(d.x) - px) ** 2 + (Y(d.y) - py) ** 2; if (q < bd) { bd = q; best = d; } }
      return best;
    };
    cv.addEventListener('pointermove', (e) => {
      const d = near(e);
      cv.style.cursor = d ? 'pointer' : '';
      tip.classList.toggle('hidden', !d);
      if (!d) return;
      tip.textContent = d.tip;
      const x = X(d.x), over = x > W * 0.6;
      tip.style.left = over ? '' : `${x + 12}px`; tip.style.right = over ? `${W - x + 12}px` : ''; tip.style.top = `${Y(d.y) + 8}px`;
    });
    cv.addEventListener('pointerleave', () => tip.classList.add('hidden'));
    cv.addEventListener('click', (e) => near(e)?.run());
    return cv;
  });
  return h('div', { class: 'dot-host' }, host, tip);
}

export interface StatsChoice { log: boolean; cut: number; focus: string | null; x: string; y: string; even: boolean; cell: number; seen?: { key: string; d: ReturnType<typeof declusterSizes> } }
const at = (q: { holeId: string; from: number; to: number }) => `${q.holeId}, ${q.from} to ${q.to} m`;
const key = (names: string[], cols: Record<string, string>) => h('div', { class: 'dot-key' }, ...names.map((n) => h('span', null, h('span', { class: 'swatch', style: `background:${cols[n] ?? '#999'}` }), n)));

export function renderCharts(a: StatsChoice, gf: FieldInfo, group: string, samples: JoinedSample[], order: string[], nums: FieldInfo[], inside: (t: IntervalTable) => IntervalTable, rerender: () => void): HTMLElement[] {
  const unit = gf.unit ? ` ${gf.unit}` : '', cols = group ? state.project?.style.categoryColors[group] ?? {} : {}, plain = cssVar('--accent-2');
  const list = samples.filter((s) => (!a.log || s.value > 0) && (!a.focus || (s.group ?? '(not logged)') === a.focus));

  // Correction for clustered holes
  let w: Float64Array | null = null;
  const on = h('input', { type: 'checkbox', checked: a.even });
  on.addEventListener('change', () => { a.even = on.checked; rerender(); });
  const even = h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, 'Clustered holes'), h('label', { class: 'inline' }, on, 'Correct for clustered holes'),
    h('div', { class: 'hint' }, 'Holes drilled close together, often in rich ground, pull the average their way. This gives every cell of ground the same say, however many holes are in it.'));
  if (a.even) {
    const pts = list.flatMap((s, i) => { const p = state.positionAt(s.holeId, (s.from + s.to) / 2); return p ? [{ x: p.x, y: p.y, z: p.z, len: Math.max(1e-6, s.to - s.from), v: s.value, i }] : []; });
    const id = `${gf.ref}|${a.log}|${a.focus}|${pts.length}|${pts.reduce((t, p) => t + p.v * p.x, 0)}`;
    if (a.seen?.key !== id) a.seen = { key: id, d: declusterSizes(pts) };
    const d = a.seen.d;
    if (!d) even.append(h('div', { class: 'hint warn-text' }, 'There are too few samples, or they are all in one place.'));
    else {
      const size = a.cell > 0 ? a.cell : d.best, dw = declusterWeights(pts, size), len = pts.map((p) => p.len), vals = pts.map((p) => p.v);
      w = new Float64Array(list.length);
      pts.forEach((p, k) => { w![p.i] = dw[k]; });
      const c0 = cumulative(vals, len), c1 = cumulative(vals, dw), above = (q: ArrayLike<number>) => weightedMean(vals.map((v) => (v >= a.cut ? 100 : 0)), q);
      const line = (n: string, x: number, y: number, f: (v: number) => string) => h('tr', null, h('td', null, n), h('td', { class: 'num' }, f(x)), h('td', { class: 'num' }, f(y)));
      const three = (v: number) => fmt(v, 3), pc = (v: number) => `${v.toFixed(0)}%`;
      even.append(
        h('label', { class: 'inline' }, 'Cell size', numInput(size, (v) => { a.cell = v; rerender(); }, { style: 'width:80px', min: 0 }), 'm', a.cell > 0 ? h('button', { class: 'btn link', onclick: () => { a.cell = 0; rerender(); } }, `use ${d.best} m`) : h('span', { class: 'hint' }, 'where the average moves most')),
        h('table', { class: 'grid even-table' }, h('thead', null, h('tr', null, h('th', null, gf.label), h('th', { class: 'num' }, 'As drilled'), h('th', { class: 'num' }, 'Corrected'))),
          h('tbody', null, line('Mean', weightedMean(vals, len), weightedMean(vals, dw), three), line('Median', quantileOf(c0, 0.5), quantileOf(c1, 0.5), three), line('P90', quantileOf(c0, 0.9), quantileOf(c1, 0.9), three), line(`Metres ≥ ${a.cut}${unit}`, above(len), above(dw), pc))),
        dotChart(d.sizes.map((s) => ({ x: Math.log10(s.size), y: s.mean, color: Math.abs(s.size - size) < 1e-9 ? cssVar('--accent') : plain, tip: `Cells of ${s.size} m: mean ${fmt(s.mean, 3)}${unit}`, run: () => { a.cell = s.size; rerender(); } })), axisOf(d.sizes.map((s) => Math.log10(s.size)), true, 'Cell size, m'), axisOf([...d.sizes.map((s) => s.mean), d.plain], false, 'Corrected mean'), 'Corrected mean by cell size'),
        h('div', { class: 'hint' }, 'Click a point to use that cell size. The spacing of your widest regular grid is a good size too. The probability plot follows this correction.'));
    }
  }

  // Probability plot
  const groups = group && !a.focus ? order.filter((g) => g !== '(not logged)').slice(0, 5) : [], dots: Dot[] = [];
  const run = (sub: { s: JoinedSample; w: number }[], color: string) => {
    for (const q of cumulative(sub.map((s) => s.s.value), sub.map((s) => s.w))) {
      const s = sub[q.i].s;
      if (q.p > 0 && q.p < 1) dots.push({ x: a.log ? Math.log10(q.v) : q.v, y: normalScore(q.p), color, tip: `${at(s)}: ${s.value}${unit}, higher than ${(q.p * 100).toFixed(1)}%`, run: () => lookAtInterval(s.holeId, s.from, s.to, gf.table.id) });
    }
  };
  const weigh = list.map((s, i) => ({ s, w: w ? w[i] : 1 }));
  if (groups.length > 1) for (const g of groups) run(weigh.filter((q) => q.s.group === g), cols[g] ?? '#999');
  else run(weigh, a.focus ? cols[a.focus] ?? plain : plain);
  const prob = h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, `Probability plot of ${gf.label}${a.focus ? ` in ${a.focus}` : ''}`),
    dots.length > 2 ? dotChart(dots, axisOf(dots.map((d) => d.x), a.log, gf.label), percentAxis(dots.map((d) => d.y)), 'Probability plot', a.log ? Math.log10(a.cut) : a.cut) : h('div', { class: 'empty' }, 'Too few samples.'),
    groups.length > 1 ? key(groups, cols) : null,
    h('div', { class: 'hint' }, 'A straight line means one population of samples. A bend often marks a second one, or where high values should be capped. Click a point to see its sample in 3D.'));

  // Scatter plot
  if (!nums.some((f) => f.ref === a.x)) a.x = gf.ref;
  if (!nums.some((f) => f.ref === a.y) || a.y === a.x) a.y = (nums.find((f) => f.ref !== a.x && f.table === state.field(a.x)!.table) ?? nums.find((f) => f.ref !== a.x))?.ref ?? '';
  const fx = state.field(a.x)!, fy = state.field(a.y), scatter = h('div', { class: 'panel' }, h('div', { class: 'panel-head' }, 'Scatter plot'));
  if (!fy) scatter.append(h('div', { class: 'empty' }, 'A scatter plot needs two columns of numbers.'));
  else {
    const opts = nums.map((f) => ({ value: f.ref, label: `${f.table.name} · ${f.label}` })), by = group ? new Map(samples.map((s) => [at(s), s.group ?? ''])) : null;
    const all = pairs(inside(fx.table), fx.column, inside(fy.table), fy.column).filter((q) => (!a.log || (q.a > 0 && q.b > 0)) && (!a.focus || (by?.get(at(q)) || '(not logged)') === a.focus)), f = (v: number) => (a.log ? Math.log10(v) : v);
    const X = all.map((q) => f(q.a)), Y = all.map((q) => f(q.b)), r = correlation(X, Y);
    scatter.append(h('div', { class: 'table-tools wrap' }, h('label', { class: 'inline' }, 'Across', select(opts, a.x, (v) => { if (v === a.y) a.y = a.x; a.x = v; rerender(); })), h('label', { class: 'inline' }, 'Up', select(opts, a.y, (v) => { if (v === a.x) a.x = a.y; a.y = v; rerender(); }))),
      all.length > 2 ? dotChart(all.map((q, i) => ({ x: X[i], y: Y[i], color: (by && cols[by.get(at(q)) ?? '']) || plain, tip: `${at(q)}: ${fx.column} ${q.a}, ${fy.column} ${q.b}`, run: () => lookAtInterval(q.holeId, q.from, q.to, fx.table.id) })), axisOf(X, a.log, fx.label), axisOf(Y, a.log, fy.label), 'Scatter plot') : h('div', { class: 'empty' }, 'Too few samples have both.'),
      h('div', { class: 'hint' }, `${all.length.toLocaleString('en-US')} samples${Number.isFinite(r) ? ` · correlation ${r.toFixed(2)}${a.log ? ' on log values' : ''}, where 1 is a straight line and 0 is no link` : ''}. Click a point to see its sample in 3D.`));
  }
  return [prob, scatter, even];
}
